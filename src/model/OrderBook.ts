import Denque from "denque";
import { BookEmitter, type EventEmitter2 } from "../lib/Emitter.js";
import EventQueue from "../lib/EventQueue.js";
import { createIdGenerator, roundFloat } from "../lib/Helper.js";
import { collectAscending, collectBestFirst, formatBook } from "../lib/Snapshot.js";
import {
	assertDepthLevels,
	assertLimitOrder,
	assertMarketOrder,
	assertOrder,
	assertPrice,
	assertQuantity,
	assertSide,
	assertTapeLength,
	assertTimeInForce,
} from "../lib/Validation.js";
import type {
	IdGenerator,
	OrderBookOptions,
	OrderQuote,
	OrderSide,
	Quote,
	SimpleBook,
	TimeInForce,
	TransactionRecord,
} from "../types/index.js";
import Matcher from "./Matcher.js";
import type OrderList from "./OrderList.js";
import OrderTree from "./OrderTree.js";

/** Limit order book with price-time priority matching. */
export default class OrderBook {
	tape: Denque<TransactionRecord>;
	bids: OrderTree;
	asks: OrderTree;
	emitter: EventEmitter2 | null;
	private generateId: IdGenerator;
	private now: () => number;
	private events: EventQueue | null;
	private matcher: Matcher;

	/**
	 * @param options.enableEvents Enable event emission (default: true). Set false for max throughput.
	 * @param options.idGenerator Custom ID generator function (default: per-book monotonic counter).
	 * @param options.maxTapeLength Keep at most this many trades on the tape (default: unbounded).
	 * @param options.clock Timestamp source in milliseconds (default: `Date.now`), e.g. simulated time in a backtest.
	 */
	constructor(options?: OrderBookOptions) {
		const enableEvents = options?.enableEvents ?? true;
		const maxTapeLength = options?.maxTapeLength ?? Number.POSITIVE_INFINITY;
		assertTapeLength(maxTapeLength);
		this.generateId = options?.idGenerator ?? createIdGenerator();
		const clock = options?.clock;
		this.now = clock === undefined ? Date.now : () => clock();
		this.tape = new Denque<TransactionRecord>();
		this.emitter = enableEvents ? new BookEmitter({ wildcard: true, delimiter: ":" }) : null;
		this.events = enableEvents ? new EventQueue() : null;
		this.bids = new OrderTree("bid", this.events);
		this.asks = new OrderTree("ask", this.events);
		this.matcher = new Matcher(this, this.generateId, this.events, maxTapeLength);
	}

	/** Deliver the events queued by the operation that just finished. */
	private settle() {
		this.events?.drain(this.emitter);
	}

	/** Deliver events for the work a failed operation completed, then rethrow its error. */
	private abort(error: unknown): never {
		this.events?.drainQuietly(this.emitter);
		throw error;
	}

	on(event: string, listener: (...args: unknown[]) => void) {
		this.emitter?.on(event, listener);
		return this;
	}

	off(event: string, listener: (...args: unknown[]) => void) {
		this.emitter?.off(event, listener);
		return this;
	}

	emit(event: string, ...args: unknown[]) {
		return this.emitter?.emit(event, ...args) ?? false;
	}

	onAny(listener: (event: string | string[], ...args: unknown[]) => void) {
		this.emitter?.onAny(listener);
		return this;
	}

	/**
	 * Submit a limit or market order. Limit orders support timeInForce: GTC (default), IOC, or FOK.
	 * Invalid input throws before an ID is generated or the book changes.
	 */
	processOrder(qte: OrderQuote): { trades: TransactionRecord[]; orderInBook: Quote | null } {
		assertOrder(qte);
		const quote: Quote = { ...qte, time: this.now(), orderId: this.generateId() };
		let result: { trades: TransactionRecord[]; orderInBook: Quote | null };
		try {
			result =
				quote.type === "market"
					? { trades: this.matcher.executeMarket(quote, quote.time), orderInBook: null }
					: this.matcher.executeLimit(quote, quote.timeInForce ?? "GTC", quote.time, true);
		} catch (error) {
			this.abort(error);
		}
		this.settle();
		return result;
	}

	processOrderList(side: OrderSide, orderList: OrderList | null, quantityStillToTrade: number, quote: Quote) {
		const trades: TransactionRecord[] = [];
		if (orderList === null) return { trades, quantityToTrade: quantityStillToTrade };
		let quantityToTrade: number;
		try {
			const tree = side === "bid" ? this.bids : this.asks;
			const now = this.now();
			quantityToTrade = this.matcher.matchLevel(
				tree,
				orderList,
				quantityStillToTrade,
				side,
				quote.orderId,
				now,
				trades,
			);
		} catch (error) {
			this.abort(error);
		}
		this.settle();
		return { trades, quantityToTrade };
	}

	processMarketOrder(quote: Quote) {
		assertMarketOrder(quote);
		let trades: TransactionRecord[];
		try {
			trades = this.matcher.executeMarket(quote, this.now());
		} catch (error) {
			this.abort(error);
		}
		this.settle();
		return { trades };
	}

	processLimitOrder(quote: Quote, timeInForce: TimeInForce = "GTC") {
		assertLimitOrder(quote);
		assertTimeInForce(timeInForce);
		let result: { trades: TransactionRecord[]; orderInBook: Quote | null };
		try {
			result = this.matcher.executeLimit(quote, timeInForce, this.now());
		} catch (error) {
			this.abort(error);
		}
		this.settle();
		return result;
	}

	/** Cancel an order by side and ID. No-op if the order does not exist. */
	cancelOrder(side: OrderSide, orderId: string) {
		switch (side) {
			case "bid": {
				const order = this.bids.getOrder(orderId);
				if (order) this.bids.removeOrder(order);
				break;
			}

			case "ask": {
				const order = this.asks.getOrder(orderId);
				if (order) this.asks.removeOrder(order);
				break;
			}

			default:
				throw new Error("cancelOrder given neither 'bid' nor 'ask'");
		}
		this.settle();
	}

	/**
	 * Modify a resting order's price or quantity. A new price that crosses the spread trades
	 * immediately and any remainder rests under the same ID. Returns null (and does nothing)
	 * if the order does not exist.
	 */
	modifyOrder(orderId: string, orderUpdate: Quote): { trades: TransactionRecord[]; orderInBook: Quote | null } | null {
		assertSide(orderUpdate.side, "modifyOrder()");
		const tree = orderUpdate.side === "bid" ? this.bids : this.asks;
		if (!tree.orderExists(orderId)) return null;
		assertQuantity(orderUpdate.quantity);
		assertPrice(orderUpdate.price);
		let result: { trades: TransactionRecord[]; orderInBook: Quote | null };
		try {
			result = this.matcher.modify(tree, { ...orderUpdate, orderId, time: this.now() });
		} catch (error) {
			this.abort(error);
		}
		this.settle();
		return result;
	}

	/** Total volume at a given price level. Returns 0 if the price level does not exist. */
	getVolumeAtPrice(side: OrderSide, price: number) {
		switch (side) {
			case "bid":
				return this.bids.getPriceList(price)?.volume ?? 0;
			case "ask":
				return this.asks.getPriceList(price)?.volume ?? 0;
			default:
				throw new Error(`getVolumeAtPrice() given neither "bid" nor "ask"`);
		}
	}

	/** Highest bid price, or null if no bids. */
	getBestBid() {
		return this.bids.bestPrice();
	}

	/** Lowest bid price, or null if no bids. */
	getWorstBid() {
		return this.bids.worstPrice();
	}

	/** Lowest ask price, or null if no asks. */
	getBestAsk() {
		return this.asks.bestPrice();
	}

	/** Highest ask price, or null if no asks. */
	getWorstAsk() {
		return this.asks.worstPrice();
	}

	/** Bid-ask spread (bestAsk - bestBid), or null if either side is empty. */
	getSpread(): number | null {
		const bestBid = this.getBestBid();
		const bestAsk = this.getBestAsk();
		if (bestBid === null || bestAsk === null) return null;
		return roundFloat(bestAsk - bestBid);
	}

	/** Mid price ((bestBid + bestAsk) / 2), or null if either side is empty. */
	getMidPrice(): number | null {
		const bestBid = this.getBestBid();
		const bestAsk = this.getBestAsk();
		if (bestBid === null || bestAsk === null) return null;
		return roundFloat((bestBid + bestAsk) / 2);
	}

	/** Top N price levels per side. Bids are sorted descending, asks ascending. Returns all levels if no limit given. */
	getDepth(levels?: number): SimpleBook {
		if (levels !== undefined) assertDepthLevels(levels);
		return { bids: collectBestFirst(this.bids, levels), asks: collectBestFirst(this.asks, levels) };
	}

	/** Look up an order by ID. Returns the order as a Quote, or null if not found. */
	getOrder(orderId: string): Quote | null {
		const order = this.bids.getOrder(orderId) ?? this.asks.getOrder(orderId);
		if (order === undefined) return null;
		const { side, quantity, price, time } = order;
		return { type: "limit", side, quantity, price, orderId, time };
	}

	/** Total number of resting orders in the book. */
	getOrderCount(): number {
		return this.bids.length + this.asks.length;
	}

	/** Number of distinct price levels. Optionally filter by side. */
	getPriceLevelCount(side?: OrderSide): number {
		switch (side) {
			case "bid":
				return this.bids.depth;
			case "ask":
				return this.asks.depth;
			default:
				return this.bids.depth + this.asks.depth;
		}
	}

	getSimpleBids() {
		return collectAscending(this.bids);
	}

	getSimpleAsks() {
		return collectAscending(this.asks);
	}

	/** Aggregated bids and asks as { price, volume } arrays. */
	getSimpleBook(): SimpleBook {
		return { bids: this.getSimpleBids(), asks: this.getSimpleAsks() };
	}

	toString() {
		return formatBook(this.asks, this.bids, this.tape);
	}
}
