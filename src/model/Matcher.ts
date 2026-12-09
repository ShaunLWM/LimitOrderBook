import type Denque from "denque";
import type EventQueue from "../lib/EventQueue.js";
import { roundFloat } from "../lib/Helper.js";
import type { IdGenerator, OrderSide, Quote, TimeInForce, TransactionRecord } from "../types/index.js";
import type OrderList from "./OrderList.js";
import type OrderTree from "./OrderTree.js";

/** Book state the matcher reads on every call, so reassigning a public book field stays visible. */
type BookState = {
	bids: OrderTree;
	asks: OrderTree;
	tape: Denque<TransactionRecord>;
};

/** Price-time priority matching against the resting book. */
export default class Matcher {
	private book: BookState;
	private generateId: IdGenerator;
	private events: EventQueue | null;
	private maxTapeLength: number;

	constructor(book: BookState, generateId: IdGenerator, events: EventQueue | null, maxTapeLength: number) {
		this.book = book;
		this.generateId = generateId;
		this.events = events;
		this.maxTapeLength = maxTapeLength;
	}

	/**
	 * Fill against a single price level, head first. Appends trades to `trades`
	 * and returns the quantity still unfilled.
	 */
	matchLevel(
		tree: OrderTree,
		orderList: OrderList,
		quantity: number,
		makerSide: OrderSide,
		takerId: string,
		now: number,
		trades: TransactionRecord[],
	): number {
		const { tape } = this.book;
		const { events, maxTapeLength } = this;
		const takerSide: OrderSide = makerSide === "ask" ? "bid" : "ask";
		let remaining = quantity;
		while (remaining > 0) {
			const head = orderList.headOrder;
			if (head === null) break;

			const txId = this.generateId();
			const price = head.price;
			const makerId = head.orderId;
			const diff = roundFloat(head.quantity - remaining);
			let traded: number;
			if (diff > 0) {
				traded = remaining;
				remaining = 0;
				tree.reduceOrder(head, diff);
			} else if (diff === 0) {
				traded = Math.min(head.quantity, remaining);
				remaining = 0;
				tree.removeOrder(head);
			} else {
				traded = head.quantity;
				remaining = roundFloat(remaining - traded);
				tree.removeOrder(head);
			}

			const trade: TransactionRecord = {
				txId,
				time: now,
				price,
				quantity: traded,
				party1: { orderId: makerId, side: makerSide, quantity: traded, price },
				party2: { orderId: takerId, side: takerSide },
			};

			events?.push("transaction:new", trade);
			if (tape.push(trade) > maxTapeLength) tape.shift();
			trades.push(trade);
		}

		return remaining;
	}

	/** The resting side an incoming order on `side` trades against. Callers validate `side`. */
	private contraTree(side: OrderSide): OrderTree {
		return side === "bid" ? this.book.asks : this.book.bids;
	}

	executeMarket(quote: Quote, now: number): TransactionRecord[] {
		const trades: TransactionRecord[] = [];
		const contra = this.contraTree(quote.side);
		let remaining = quote.quantity;
		let level = contra.bestPriceList();
		while (remaining > 0 && level !== null) {
			remaining = this.matchLevel(contra, level, remaining, contra.side, quote.orderId, now, trades);
			level = contra.bestPriceList();
		}
		return trades;
	}

	private canFillCompletely(contra: OrderTree, quantity: number, price: number): boolean {
		let available = 0;
		const isBid = contra.side === "ask";
		contra.forEachLevelBestFirst((levelPrice, orderList) => {
			if (isBid ? levelPrice > price : levelPrice < price) return true;
			available += orderList.volume;
			return available >= quantity;
		});
		return available >= quantity;
	}

	/**
	 * Match a limit order, then rest any remainder (GTC). When `ownsQuote` is true the caller
	 * created `quote` internally, so an unmatched order can rest as-is without being copied.
	 */
	executeLimit(quote: Quote, timeInForce: TimeInForce, now: number, ownsQuote = false) {
		const trades: TransactionRecord[] = [];
		const { side, price } = quote;
		const contra = this.contraTree(side);
		const isBid = side === "bid";
		let orderInBook: Quote | null = null;
		let remaining = quote.quantity;
		let matched = false;

		if (timeInForce === "FOK" && !this.canFillCompletely(contra, remaining, price)) {
			return { trades, orderInBook };
		}

		let best = contra.bestPrice();
		while (best !== null && (isBid ? price >= best : price <= best) && remaining > 0) {
			const level = contra.bestPriceList();
			if (level === null) break;
			remaining = this.matchLevel(contra, level, remaining, contra.side, quote.orderId, now, trades);
			best = contra.bestPrice();
			matched = true;
		}

		if (remaining > 0 && timeInForce === "GTC") {
			orderInBook =
				ownsQuote && !matched
					? quote
					: { ...quote, orderId: matched ? this.generateId() : quote.orderId, quantity: remaining };
			(isBid ? this.book.bids : this.book.asks).insertOrder(orderInBook);
		}

		return { trades, orderInBook };
	}
}
