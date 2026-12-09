import Denque from "denque";
import type EventQueue from "../lib/EventQueue.js";
import { roundFloat } from "../lib/Helper.js";
import { collectAscending, collectBestFirst, formatBook } from "../lib/Snapshot.js";
import { type IdType, assertDepthLevels, assertIdType, idTypeOf } from "../lib/Validation.js";
import type { OrderId, OrderSide, Quote, SimpleBook, TransactionRecord } from "../types/index.js";
import OrderTree from "./OrderTree.js";

/** Book state and read-only queries. OrderBook adds the operations that change it. */
export default class BookView<Id extends OrderId> {
	tape: Denque<TransactionRecord<Id>>;
	bids: OrderTree<Id>;
	asks: OrderTree<Id>;
	private idType: IdType | null;

	constructor(events: EventQueue | null, idType: IdType | null) {
		this.tape = new Denque<TransactionRecord<Id>>();
		this.bids = new OrderTree<Id>("bid", events);
		this.asks = new OrderTree<Id>("ask", events);
		this.idType = idType;
	}

	/** Reject an ID entering the book whose type differs from the book's; the first one sets it. */
	protected acceptId(orderId: Id): Id {
		if (this.idType === null) this.idType = idTypeOf(orderId);
		else assertIdType(orderId, this.idType);
		return orderId;
	}

	/** Reject a lookup by an ID of the wrong type, which could never match. */
	protected checkId(orderId: Id) {
		if (this.idType !== null) assertIdType(orderId, this.idType);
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
	getOrder(orderId: Id): Quote<Id> | null {
		this.checkId(orderId);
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
