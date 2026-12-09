import Denque from "denque";
import { EventEmitter2 } from "../lib/Emitter.js";
import { defaultIdGenerator, getCurrentUnix, roundFloat } from "../lib/Helper.js";
import { collectAscending, collectBestFirst, formatBook } from "../lib/Snapshot.js";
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
	private matcher: Matcher;

	/** @param options.enableEvents Enable event emission (default: true). Set false for max throughput. */
	/** @param options.idGenerator Custom ID generator function (default: monotonic counter). */
	constructor(options?: OrderBookOptions) {
		const enableEvents = options?.enableEvents ?? true;
		this.generateId = options?.idGenerator ?? defaultIdGenerator;
		this.tape = new Denque<TransactionRecord>();
		this.emitter = enableEvents ? new EventEmitter2({ wildcard: true, delimiter: ":" }) : null;
		this.bids = new OrderTree("bid", this.emitter);
		this.asks = new OrderTree("ask", this.emitter);
		this.matcher = new Matcher(this, this.generateId);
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

	/** Submit a limit or market order. Limit orders support timeInForce: GTC (default), IOC, or FOK. */
	processOrder(qte: OrderQuote) {
		if (qte.quantity <= 0) {
			throw new Error("quantity must be greater than 0");
		}

		const quote: Quote = {
			...qte,
			time: getCurrentUnix(),
			orderId: this.generateId(),
		};

		switch (quote.type) {
			case "market":
				return { trades: this.matcher.executeMarket(quote, quote.time), orderInBook: null };
			case "limit":
				return this.matcher.executeLimit(quote, quote.timeInForce ?? "GTC", quote.time, true);
			default:
				throw new Error(`orderType for processOrder() is neither 'market' or 'limit'`);
		}
	}

	processOrderList(side: OrderSide, orderList: OrderList | null, quantityStillToTrade: number, quote: Quote) {
		const trades: TransactionRecord[] = [];
		const quantityToTrade =
			orderList === null
				? quantityStillToTrade
				: this.matcher.matchLevel(
						side === "bid" ? this.bids : this.asks,
						orderList,
						quantityStillToTrade,
						side,
						quote.orderId,
						getCurrentUnix(),
						trades,
					);
		return { trades, quantityToTrade };
	}

	processMarketOrder(quote: Quote) {
		return { trades: this.matcher.executeMarket(quote, getCurrentUnix()) };
	}

	processLimitOrder(quote: Quote, timeInForce: TimeInForce = "GTC") {
		return this.matcher.executeLimit(quote, timeInForce, getCurrentUnix());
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
	}

	/** Modify an existing order's price/quantity. No-op if the order does not exist. */
	modifyOrder(orderId: string, orderUpdate: Quote) {
		const { side } = orderUpdate;
		const updated: Quote = {
			...orderUpdate,
			orderId,
			time: getCurrentUnix(),
		};

		switch (side) {
			case "bid":
				if (this.bids.orderExists(orderId)) {
					this.bids.updateOrder(updated);
				}
				break;

			case "ask":
				if (this.asks.orderExists(orderId)) {
					this.asks.updateOrder(updated);
				}
				break;

			default:
				throw new Error(`modifyOrder() given neither "bid" nor "ask"`);
		}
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
		return { bids: collectBestFirst(this.bids, levels), asks: collectBestFirst(this.asks, levels) };
	}

	/** Look up an order by ID. Returns the order as a Quote, or null if not found. */
	getOrder(orderId: string): Quote | null {
		const bidOrder = this.bids.getOrder(orderId);
		if (bidOrder) {
			return {
				type: "limit",
				side: "bid",
				quantity: bidOrder.quantity,
				price: bidOrder.price,
				orderId: bidOrder.orderId,
				time: bidOrder.time,
			};
		}
		const askOrder = this.asks.getOrder(orderId);
		if (askOrder) {
			return {
				type: "limit",
				side: "ask",
				quantity: askOrder.quantity,
				price: askOrder.price,
				orderId: askOrder.orderId,
				time: askOrder.time,
			};
		}
		return null;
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
