import { describe, expect, it } from "vitest";
import OrderBook from "../model/OrderBook.js";
import type OrderTree from "../model/OrderTree.js";
import type { OrderId, OrderSide } from "../types/index.js";

const mulberry32 = (seed: number) => {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
};

/** Every order in the map is reachable from its level, links are consistent, and level volumes add up. */
const assertTreeConsistent = (tree: OrderTree<OrderId>) => {
	let reachable = 0;
	let totalVolume = 0;
	tree.forEachLevelAscending((price, orderList) => {
		let count = 0;
		let volume = 0;
		let prev = null;
		for (const order of orderList) {
			expect(order.price).toBe(price);
			expect(order.prevOrder).toBe(prev);
			expect(tree.getOrder(order.orderId)).toBe(order);
			prev = order;
			count++;
			volume += order.quantity;
		}
		expect(count).toBeGreaterThan(0);
		expect(count).toBe(orderList.length);
		expect(orderList.volume).toBeCloseTo(volume, 6);
		reachable += count;
		totalVolume += volume;
		return false;
	});
	expect(reachable).toBe(tree.length);
	expect(tree.volume).toBeCloseTo(totalVolume, 3);
};

type Op = "insert" | "market" | "cancel" | "modify";

const pickOp = (roll: number): Op => {
	if (roll < 0.55) return "insert";
	if (roll < 0.7) return "market";
	if (roll < 0.9) return "cancel";
	return "modify";
};

describe("Heavy load", () => {
	it("stays consistent across 200k mixed operations including price-changing modifies", () => {
		const rnd = mulberry32(99);
		let counter = 0;
		const book = new OrderBook<string>({ enableEvents: false, idGenerator: () => String(++counter) });
		const live: Array<{ orderId: string; side: OrderSide }> = [];

		for (let i = 0; i < 200_000; i++) {
			const side: OrderSide = rnd() < 0.5 ? "bid" : "ask";
			switch (pickOp(rnd())) {
				case "insert": {
					const offset = Math.round(Math.abs(rnd() * 3) * 100) / 100;
					const price = side === "bid" ? 100 - offset : 100 + offset;
					const { orderInBook } = book.processOrder({
						type: "limit",
						side,
						quantity: 1 + Math.floor(rnd() * 40),
						price,
					});
					if (orderInBook) live.push({ orderId: orderInBook.orderId, side });
					break;
				}
				case "market":
					book.processOrder({ type: "market", side, quantity: 1 + Math.floor(rnd() * 60) });
					break;
				case "cancel": {
					if (live.length === 0) break;
					const idx = Math.floor(rnd() * live.length);
					const target = live[idx];
					if (target) book.cancelOrder(target.side, target.orderId);
					live[idx] = live[live.length - 1] as (typeof live)[number];
					live.pop();
					break;
				}
				case "modify": {
					if (live.length === 0) break;
					const target = live[Math.floor(rnd() * live.length)];
					const existing = target ? book.getOrder(target.orderId) : null;
					if (target && existing) {
						const price = rnd() < 0.5 ? existing.price : Math.round((existing.price + (rnd() - 0.5)) * 100) / 100;
						book.modifyOrder(target.orderId, { ...existing, price, quantity: 1 + Math.floor(rnd() * 40) });
					}
					break;
				}
			}
		}

		assertTreeConsistent(book.bids);
		assertTreeConsistent(book.asks);
		const bestBid = book.getBestBid();
		const bestAsk = book.getBestAsk();
		if (bestBid !== null && bestAsk !== null) expect(bestBid).toBeLessThan(bestAsk);
	});

	it("handles 200k distinct price levels with random-order cancellation", () => {
		const rnd = mulberry32(7);
		const book = new OrderBook({ enableEvents: false });
		const ids: Array<{ orderId: number; side: OrderSide }> = [];
		for (let i = 0; i < 200_000; i++) {
			const side: OrderSide = i % 2 === 0 ? "bid" : "ask";
			const price = side === "bid" ? 1000 - (i >>> 1) / 100 - 0.01 : 1000 + (i >>> 1) / 100 + 0.01;
			const { orderInBook } = book.processOrder({ type: "limit", side, quantity: 1, price });
			if (orderInBook) ids.push({ orderId: orderInBook.orderId, side });
		}
		expect(book.getPriceLevelCount()).toBe(200_000);
		expect(book.getBestBid()).toBe(999.99);
		expect(book.getBestAsk()).toBe(1000.01);

		for (let i = ids.length - 1; i > 0; i--) {
			const j = Math.floor(rnd() * (i + 1));
			const tmp = ids[i] as (typeof ids)[number];
			ids[i] = ids[j] as (typeof ids)[number];
			ids[j] = tmp;
		}
		for (const [n, { side, orderId }] of ids.entries()) {
			book.cancelOrder(side, orderId);
			if (n === 150_000) {
				const depth = book.getDepth(5);
				expect(depth.bids[0]?.price).toBe(book.getBestBid());
				expect(depth.asks[0]?.price).toBe(book.getBestAsk());
			}
		}
		expect(book.getOrderCount()).toBe(0);
		expect(book.getPriceLevelCount()).toBe(0);
		expect(book.getBestBid()).toBeNull();
		expect(book.getBestAsk()).toBeNull();
	});
});
