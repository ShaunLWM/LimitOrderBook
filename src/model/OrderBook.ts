import { BookEmitter, type EventEmitter2 } from "../lib/Emitter.js";
import EventQueue from "../lib/EventQueue.js";
import { createIdGenerator } from "../lib/Helper.js";
import {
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
	OrderId,
	OrderQuote,
	OrderSide,
	Quote,
	TimeInForce,
	TransactionRecord,
} from "../types/index.js";
import BookView from "./BookView.js";
import Matcher from "./Matcher.js";
import type OrderList from "./OrderList.js";

type OrderResult<Id extends OrderId> = { trades: TransactionRecord<Id>[]; orderInBook: Quote<Id> | null };

/**
 * Limit order book with price-time priority matching. `Id` is the order and trade ID type:
 * `number` by default; a string `options.idGenerator` needs `new OrderBook<string>(...)`.
 */
export default class OrderBook<Id extends OrderId = number> extends BookView<Id> {
	emitter: EventEmitter2 | null;
	private generateId: IdGenerator<Id>;
	private now: () => number;
	private events: EventQueue | null;
	private matcher: Matcher<Id>;

	/**
	 * @param options.enableEvents Enable event emission (default: true). Set false for max throughput.
	 * @param options.idGenerator ID source; every ID it returns must share one type, string or number (default: per-book counter 1, 2, 3, ...).
	 * @param options.maxTapeLength Keep at most this many trades on the tape (default: unbounded).
	 * @param options.clock Timestamp source in milliseconds (default: `Date.now`), e.g. simulated time in a backtest.
	 */
	constructor(options?: OrderBookOptions<Id>) {
		const enableEvents = options?.enableEvents ?? true;
		const maxTapeLength = options?.maxTapeLength ?? Number.POSITIVE_INFINITY;
		assertTapeLength(maxTapeLength);
		const events = enableEvents ? new EventQueue() : null;
		const custom = options?.idGenerator;
		super(events, custom === undefined ? "number" : null);
		this.events = events;
		this.generateId =
			custom === undefined ? (createIdGenerator() as unknown as IdGenerator<Id>) : () => this.acceptId(custom());
		const clock = options?.clock;
		this.now = clock === undefined ? Date.now : () => clock();
		this.emitter = enableEvents ? new BookEmitter({ wildcard: true, delimiter: ":" }) : null;
		this.matcher = new Matcher(this, this.generateId, this.events, maxTapeLength);
	}

	/** Deliver the events queued by the operation that just finished. */
	private settle() {
		this.events?.drain(this.emitter);
	}

	/** Deliver events for the work a failed operation completed, then rethrow its error. */
	private abort(error: unknown): never {
		this.events?.drain(this.emitter);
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
	processOrder(qte: OrderQuote): OrderResult<Id> {
		assertOrder(qte);
		const quote = { ...qte, time: this.now(), orderId: this.generateId() } as Quote<Id>;
		let result: OrderResult<Id>;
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

	processOrderList(side: OrderSide, orderList: OrderList<Id> | null, quantityStillToTrade: number, quote: Quote<Id>) {
		const trades: TransactionRecord<Id>[] = [];
		if (orderList === null) return { trades, quantityToTrade: quantityStillToTrade };
		this.acceptId(quote.orderId);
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

	processMarketOrder(quote: Quote<Id>) {
		assertMarketOrder(quote);
		this.acceptId(quote.orderId);
		let trades: TransactionRecord<Id>[];
		try {
			trades = this.matcher.executeMarket(quote, this.now());
		} catch (error) {
			this.abort(error);
		}
		this.settle();
		return { trades };
	}

	processLimitOrder(quote: Quote<Id>, timeInForce: TimeInForce = "GTC") {
		assertLimitOrder(quote);
		assertTimeInForce(timeInForce);
		this.acceptId(quote.orderId);
		let result: OrderResult<Id>;
		try {
			result = this.matcher.executeLimit(quote, timeInForce, this.now());
		} catch (error) {
			this.abort(error);
		}
		this.settle();
		return result;
	}

	/** Cancel an order by side and ID. No-op if the order does not exist. */
	cancelOrder(side: OrderSide, orderId: Id) {
		this.checkId(orderId);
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
	modifyOrder(orderId: Id, orderUpdate: Quote<Id>): OrderResult<Id> | null {
		assertSide(orderUpdate.side, "modifyOrder()");
		this.checkId(orderId);
		const tree = orderUpdate.side === "bid" ? this.bids : this.asks;
		if (!tree.orderExists(orderId)) return null;
		assertQuantity(orderUpdate.quantity);
		assertPrice(orderUpdate.price);
		let result: OrderResult<Id>;
		try {
			result = this.matcher.modify(tree, { ...orderUpdate, orderId, time: this.now() });
		} catch (error) {
			this.abort(error);
		}
		this.settle();
		return result;
	}
}
