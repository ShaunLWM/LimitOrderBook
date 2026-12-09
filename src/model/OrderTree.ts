import type EventQueue from "../lib/EventQueue.js";
import { roundFloat } from "../lib/Helper.js";
import PriceLadder from "../lib/PriceLadder.js";
import type { OrderId, OrderSide, Quote } from "../types/index.js";
import Order from "./Order.js";
import OrderList from "./OrderList.js";

type LevelVisitor<Id extends OrderId> = (price: number, orderList: OrderList<Id>) => boolean;

/**
 * One side of the book. `levels` serves O(1) price lookups on the hot path; `ladder` keeps
 * prices ordered and is only touched when a level is created or removed. Ladder keys are
 * oriented (price for bids, -price for asks) so the best price is always the ladder's last key.
 */
export default class OrderTree<Id extends OrderId> {
	readonly side: OrderSide;
	levels: Map<number, OrderList<Id>>;
	orderMap: Map<Id, Order<Id>>;
	volume: number;
	events: EventQueue | null;
	private ladder: PriceLadder<OrderList<Id>>;
	private dir: 1 | -1;

	constructor(side: OrderSide, events: EventQueue | null = null) {
		this.side = side;
		this.dir = side === "bid" ? 1 : -1;
		this.ladder = new PriceLadder<OrderList<Id>>();
		this.levels = new Map();
		this.orderMap = new Map();
		this.volume = 0;
		this.events = events;
	}

	get length(): number {
		return this.orderMap.size;
	}

	get depth(): number {
		return this.levels.size;
	}

	getPriceList(price: number): OrderList<Id> | null {
		return this.levels.get(price) ?? null;
	}

	getOrder(orderId: Id) {
		return this.orderMap.get(orderId);
	}

	/** The level at `price`, created if it does not exist. */
	createPrice(price: number): OrderList<Id> {
		const existing = this.levels.get(price);
		if (existing !== undefined) return existing;
		const orderList = new OrderList<Id>();
		this.ladder.insert(price * this.dir, orderList);
		this.levels.set(price, orderList);
		this.events?.push("price:new", { price });
		return orderList;
	}

	removePrice(price: number) {
		this.ladder.delete(price * this.dir);
		this.levels.delete(price);
		this.events?.push("price:remove", { price });
	}

	priceExists(price: number) {
		return this.levels.has(price);
	}

	orderExists(orderId: Id) {
		return this.orderMap.has(orderId);
	}

	insertOrder(quote: Quote<Id>): Order<Id> {
		const existing = this.orderMap.get(quote.orderId);
		if (existing !== undefined) {
			this.removeOrder(existing);
		}

		const orderList = this.createPrice(quote.price);
		const order = new Order(quote, orderList);
		orderList.appendOrder(order);
		this.orderMap.set(order.orderId, order);
		this.volume = roundFloat(this.volume + order.quantity);
		this.events?.push("order:new", quote);
		return order;
	}

	updateOrder(orderUpdate: Quote<Id>) {
		const order = this.orderMap.get(orderUpdate.orderId);
		if (!order) {
			throw new Error("Order does not exist");
		}

		if (orderUpdate.price !== order.price) {
			this.insertOrder(orderUpdate);
		} else {
			const originalQuantity = order.quantity;
			order.updateQuantity(orderUpdate.quantity, orderUpdate.time);
			this.volume = roundFloat(this.volume + order.quantity - originalQuantity);
		}

		this.events?.push("order:update", orderUpdate);
	}

	/** Reduce a resting order's quantity in place (partial fill). Keeps queue position. */
	reduceOrder(order: Order<Id>, quantity: number) {
		this.volume = roundFloat(this.volume - (order.quantity - quantity));
		order.updateQuantity(quantity, order.time);
	}

	removeOrder(order: Order<Id>) {
		const { orderList } = order;
		this.volume = roundFloat(this.volume - order.quantity);
		orderList.removeOrder(order);
		if (orderList.length === 0) {
			this.removePrice(order.price);
		}
		this.orderMap.delete(order.orderId);
		this.events?.push("order:remove", order);
	}

	/** Best price: highest bid or lowest ask. */
	bestPrice(): number | null {
		const key = this.ladder.last();
		return key === null ? null : key * this.dir;
	}

	/** Worst price: lowest bid or highest ask. */
	worstPrice(): number | null {
		const key = this.ladder.first();
		return key === null ? null : key * this.dir;
	}

	bestPriceList(): OrderList<Id> | null {
		return this.ladder.lastValue() ?? null;
	}

	/** Visit levels from best to worst price. Stops when the visitor returns true. */
	forEachLevelBestFirst(visit: LevelVisitor<Id>) {
		const dir = this.dir;
		this.ladder.forEachDescending((key, orderList) => visit(key * dir, orderList));
	}

	/** Visit levels in ascending price order. Stops when the visitor returns true. */
	forEachLevelAscending(visit: LevelVisitor<Id>) {
		const dir = this.dir;
		const walk = (key: number, orderList: OrderList<Id>) => visit(key * dir, orderList);
		if (dir === 1) this.ladder.forEachAscending(walk);
		else this.ladder.forEachDescending(walk);
	}
}
