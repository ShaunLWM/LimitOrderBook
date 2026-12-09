import { roundFloat } from "../lib/Helper.js";
import type { OrderId, OrderSide, OrderType, Quote } from "../types/index.js";
import type OrderList from "./OrderList.js";

export default class Order<Id extends OrderId> {
	readonly type: OrderType;
	readonly orderId: Id;
	readonly side: OrderSide;
	readonly price: number;
	time: number;
	quantity: number;

	nextOrder: Order<Id> | null = null;
	prevOrder: Order<Id> | null = null;
	orderList: OrderList<Id>;

	constructor(quote: Quote<Id>, orderList: OrderList<Id>) {
		this.time = quote.time;
		this.quantity = quote.quantity;
		this.price = quote.price;
		this.orderId = quote.orderId;
		this.orderList = orderList;
		this.side = quote.side;
		this.type = quote.type;
	}

	updateQuantity(quantity: number, timestamp: number) {
		if (quantity > this.quantity && this.orderList.tailOrder !== this) {
			this.orderList.moveToTail(this);
		}

		this.orderList.volume = roundFloat(this.orderList.volume - (this.quantity - quantity));
		this.time = timestamp;
		this.quantity = quantity;
	}

	toString() {
		return `${this.time}-${this.quantity}-${this.price}-${this.orderId}`;
	}
}
