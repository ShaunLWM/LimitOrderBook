import { roundFloat } from "../lib/Helper.js";
import type { OrderId } from "../types/index.js";
import type Order from "./Order.js";

export default class OrderList<Id extends OrderId> {
	headOrder: Order<Id> | null = null;
	tailOrder: Order<Id> | null = null;
	length: number;
	volume: number;

	constructor() {
		this.length = 0;
		this.volume = 0;
	}

	*[Symbol.iterator]() {
		let current = this.headOrder;
		while (current) {
			yield current;
			current = current.nextOrder;
		}
	}

	getHeadOrder() {
		return this.headOrder;
	}

	appendOrder(order: Order<Id>) {
		const tail = this.tailOrder;
		order.nextOrder = null;
		order.prevOrder = tail;
		if (tail === null) {
			this.headOrder = order;
		} else {
			tail.nextOrder = order;
		}

		this.tailOrder = order;
		this.length += 1;
		this.volume = roundFloat(this.volume + order.quantity);
	}

	removeOrder(order: Order<Id>) {
		this.volume = roundFloat(this.volume - order.quantity);
		this.length -= 1;
		const { nextOrder, prevOrder } = order;
		if (prevOrder === null) {
			this.headOrder = nextOrder;
		} else {
			prevOrder.nextOrder = nextOrder;
		}

		if (nextOrder === null) {
			this.tailOrder = prevOrder;
		} else {
			nextOrder.prevOrder = prevOrder;
		}

		order.nextOrder = null;
		order.prevOrder = null;
	}

	moveToTail(order: Order<Id>) {
		if (order.prevOrder) {
			order.prevOrder.nextOrder = order.nextOrder;
		} else {
			this.headOrder = order.nextOrder;
		}

		if (order.nextOrder) {
			order.nextOrder.prevOrder = order.prevOrder;
		}

		order.prevOrder = this.tailOrder;
		order.nextOrder = null;

		if (this.tailOrder) {
			this.tailOrder.nextOrder = order;
		}
		this.tailOrder = order;
	}

	toString() {
		let str = "";
		for (const element of this) {
			str += `Order: [${element.orderId}] Price - ${element.price}, Quantity - ${element.quantity}, Timestamp - ${element.time}\n`;
		}

		return str;
	}
}
