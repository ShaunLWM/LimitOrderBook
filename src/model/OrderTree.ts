import type { EventEmitter2 } from "../lib/Emitter.js";
import PriceLadder from "../lib/PriceLadder.js";
import type { OrderSide, Quote } from "../types/index.js";
import Order from "./Order.js";
import OrderList from "./OrderList.js";

type LevelVisitor = (price: number, orderList: OrderList) => boolean;

/**
 * One side of the book. `levels` serves O(1) price lookups on the hot path; `ladder` keeps
 * prices ordered and is only touched when a level is created or removed. Ladder keys are
 * oriented (price for bids, -price for asks) so the best price is always the ladder's last key.
 */
export default class OrderTree {
	readonly side: OrderSide;
	levels: Map<number, OrderList>;
	orderMap: Map<string, Order>;
	volume: number;
	emitter: EventEmitter2 | null;
	private ladder: PriceLadder<OrderList>;
	private dir: 1 | -1;

	constructor(side: OrderSide, emitter: EventEmitter2 | null = null) {
		this.side = side;
		this.dir = side === "bid" ? 1 : -1;
		this.ladder = new PriceLadder<OrderList>();
		this.levels = new Map();
		this.orderMap = new Map();
		this.volume = 0;
		this.emitter = emitter;
	}

	get length(): number {
		return this.orderMap.size;
	}

	get depth(): number {
		return this.levels.size;
	}

	getPriceList(price: number): OrderList | null {
		return this.levels.get(price) ?? null;
	}

	getOrder(orderId: string) {
		return this.orderMap.get(orderId);
	}

	createPrice(price: number): OrderList {
		const orderList = new OrderList();
		this.ladder.insert(price * this.dir, orderList);
		this.levels.set(price, orderList);
		this.emitter?.emit("price:new", { price });
		return orderList;
	}

	removePrice(price: number) {
		this.ladder.delete(price * this.dir);
		this.levels.delete(price);
		this.emitter?.emit("price:remove", { price });
	}

	priceExists(price: number) {
		return this.levels.has(price);
	}

	orderExists(order: Quote | string) {
		return this.orderMap.has(typeof order === "string" ? order : order.orderId);
	}

	insertOrder(quote: Quote): Order {
		const existing = this.orderMap.get(quote.orderId);
		if (existing !== undefined) {
			this.removeOrder(existing);
		}

		const orderList = this.levels.get(quote.price) ?? this.createPrice(quote.price);
		const order = new Order(quote, orderList);
		orderList.appendOrder(order);
		this.orderMap.set(order.orderId, order);
		this.volume += order.quantity;
		this.emitter?.emit("order:new", quote);
		return order;
	}

	updateOrder(orderUpdate: Quote) {
		const order = this.orderMap.get(orderUpdate.orderId);
		if (!order) {
			throw new Error("Order does not exist");
		}

		if (orderUpdate.price !== order.price) {
			this.insertOrder(orderUpdate);
		} else {
			const originalQuantity = order.quantity;
			order.updateQuantity(orderUpdate.quantity, orderUpdate.time);
			this.volume += order.quantity - originalQuantity;
		}

		this.emitter?.emit("order:update", orderUpdate);
	}

	/** Reduce a resting order's quantity in place (partial fill). Keeps queue position. */
	reduceOrder(order: Order, quantity: number) {
		this.volume -= order.quantity - quantity;
		order.updateQuantity(quantity, order.time);
	}

	removeOrder(order: Order) {
		const { orderList } = order;
		this.volume -= order.quantity;
		orderList.removeOrder(order);
		if (orderList.length === 0) {
			this.removePrice(order.price);
		}
		this.orderMap.delete(order.orderId);
		this.emitter?.emit("order:remove", order);
	}

	removeOrderById(orderId: string) {
		const order = this.orderMap.get(orderId);
		if (!order) {
			throw new Error("Order does not exist");
		}
		this.removeOrder(order);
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

	bestPriceList(): OrderList | null {
		return this.ladder.lastValue() ?? null;
	}

	maxPrice(): number | null {
		return this.dir === 1 ? this.bestPrice() : this.worstPrice();
	}

	minPrice(): number | null {
		return this.dir === 1 ? this.worstPrice() : this.bestPrice();
	}

	maxPriceList() {
		const price = this.maxPrice();
		return price === null ? null : (this.levels.get(price) ?? null);
	}

	minPriceList() {
		const price = this.minPrice();
		return price === null ? null : (this.levels.get(price) ?? null);
	}

	getPrice(price: number) {
		return this.getPriceList(price);
	}

	/** Visit levels from best to worst price. Stops when the visitor returns true. */
	forEachLevelBestFirst(visit: LevelVisitor) {
		const dir = this.dir;
		this.ladder.forEachDescending((key, orderList) => visit(key * dir, orderList));
	}

	/** Visit levels in ascending price order. Stops when the visitor returns true. */
	forEachLevelAscending(visit: LevelVisitor) {
		const dir = this.dir;
		const walk = (key: number, orderList: OrderList) => visit(key * dir, orderList);
		if (dir === 1) this.ladder.forEachAscending(walk);
		else this.ladder.forEachDescending(walk);
	}
}
