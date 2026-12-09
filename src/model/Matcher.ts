import type Denque from "denque";
import type EventQueue from "../lib/EventQueue.js";
import { roundFloat } from "../lib/Helper.js";
import type { IdGenerator, OrderId, OrderSide, Quote, TimeInForce, TransactionRecord } from "../types/index.js";
import type OrderList from "./OrderList.js";
import type OrderTree from "./OrderTree.js";

/** Book state the matcher reads on every call, so reassigning a public book field stays visible. */
type BookState<Id extends OrderId> = {
	bids: OrderTree<Id>;
	asks: OrderTree<Id>;
	tape: Denque<TransactionRecord<Id>>;
};

/** Price-time priority matching against the resting book. */
export default class Matcher<Id extends OrderId> {
	private book: BookState<Id>;
	private generateId: IdGenerator<Id>;
	private events: EventQueue | null;
	private maxTapeLength: number;

	constructor(book: BookState<Id>, generateId: IdGenerator<Id>, events: EventQueue | null, maxTapeLength: number) {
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
		tree: OrderTree<Id>,
		orderList: OrderList<Id>,
		quantity: number,
		makerSide: OrderSide,
		takerId: Id,
		now: number,
		trades: TransactionRecord<Id>[],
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
			switch (Math.sign(diff)) {
				case 1:
					traded = remaining;
					remaining = 0;
					tree.reduceOrder(head, diff);
					break;
				case 0:
					traded = Math.min(head.quantity, remaining);
					remaining = 0;
					tree.removeOrder(head);
					break;
				default:
					traded = head.quantity;
					remaining = roundFloat(remaining - traded);
					tree.removeOrder(head);
			}

			const trade: TransactionRecord<Id> = {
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
	private contraTree(side: OrderSide): OrderTree<Id> {
		return side === "bid" ? this.book.asks : this.book.bids;
	}

	executeMarket(quote: Quote<Id>, now: number): TransactionRecord<Id>[] {
		const trades: TransactionRecord<Id>[] = [];
		const contra = this.contraTree(quote.side);
		let remaining = quote.quantity;
		let level = contra.bestPriceList();
		while (remaining > 0 && level !== null) {
			remaining = this.matchLevel(contra, level, remaining, contra.side, quote.orderId, now, trades);
			level = contra.bestPriceList();
		}
		return trades;
	}

	private canFillCompletely(contra: OrderTree<Id>, quantity: number, price: number): boolean {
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
	 * A partially filled remainder gets a new ID unless `keepId` is true.
	 */
	executeLimit(quote: Quote<Id>, timeInForce: TimeInForce, now: number, ownsQuote = false, keepId = false) {
		const trades: TransactionRecord<Id>[] = [];
		const { side, price } = quote;
		const contra = this.contraTree(side);
		const isBid = side === "bid";
		let orderInBook: Quote<Id> | null = null;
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
					: { ...quote, orderId: matched && !keepId ? this.generateId() : quote.orderId, quantity: remaining };
			(isBid ? this.book.bids : this.book.asks).insertOrder(orderInBook);
		}

		return { trades, orderInBook };
	}

	/**
	 * Apply a modification to a resting order on `tree`. A new price that crosses the opposite
	 * side cancels the order and resubmits it as a GTC limit order under the same ID, so it
	 * trades instead of leaving the book crossed.
	 */
	modify(tree: OrderTree<Id>, update: Quote<Id>): { trades: TransactionRecord<Id>[]; orderInBook: Quote<Id> | null } {
		const order = tree.getOrder(update.orderId);
		if (order === undefined) throw new Error("Order does not exist");
		const best = this.contraTree(update.side).bestPrice();
		const crosses =
			update.price !== order.price &&
			best !== null &&
			(update.side === "bid" ? update.price >= best : update.price <= best);
		if (!crosses) {
			tree.updateOrder(update);
			return { trades: [], orderInBook: update };
		}
		tree.removeOrder(order);
		return this.executeLimit(update, "GTC", update.time, true, true);
	}
}
