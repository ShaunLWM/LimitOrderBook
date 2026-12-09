import { bench, describe } from "vitest";
import { OrderBook } from "../src/index.js";

const mulberry32 = (seed: number) => {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
};

describe("OrderBook - heavy load: deep book churn", () => {
	bench(
		"500K distinct price levels at random positions, then cancel all in random order",
		() => {
			const rnd = mulberry32(3);
			const book = new OrderBook({ enableEvents: false });
			const ids: Array<{ orderId: string; side: "bid" | "ask" }> = [];
			for (let i = 0; i < 500_000; i++) {
				const side = i % 2 === 0 ? "bid" : "ask";
				const offset = Math.floor(rnd() * 5_000_000) / 100 + 1;
				const { orderInBook } = book.processOrder({
					type: "limit",
					side,
					quantity: 1 + (i % 50),
					price: side === "bid" ? 100_000 - offset : 100_000 + offset,
				});
				if (orderInBook) ids.push({ orderId: orderInBook.orderId, side });
			}
			for (let i = ids.length - 1; i > 0; i--) {
				const j = Math.floor(rnd() * (i + 1));
				const tmp = ids[i] as (typeof ids)[number];
				ids[i] = ids[j] as (typeof ids)[number];
				ids[j] = tmp;
			}
			for (const { side, orderId } of ids) book.cancelOrder(side, orderId);
		},
		{ iterations: 3 },
	);
});

describe("OrderBook - heavy load: wide book sweep", () => {
	bench(
		"1M resting orders on 2K levels, swept by 10K market orders",
		() => {
			const book = new OrderBook({ enableEvents: false });
			for (let i = 0; i < 1_000_000; i++) {
				const side = i % 2 === 0 ? "bid" : "ask";
				const offset = (1 + (i % 1000)) / 100;
				book.processOrder({
					type: "limit",
					side,
					quantity: 1 + (i % 50),
					price: side === "bid" ? 100 - offset : 100 + offset,
				});
			}
			for (let i = 0; i < 10_000; i++) {
				book.processOrder({ type: "market", side: i % 2 === 0 ? "bid" : "ask", quantity: 2500 });
			}
		},
		{ iterations: 3 },
	);
});

describe("OrderBook - heavy load: events enabled", () => {
	bench(
		"200K crossing/resting orders with a listener attached",
		() => {
			const rnd = mulberry32(11);
			const book = new OrderBook();
			let seen = 0;
			book.on("transaction:new", () => {
				seen++;
			});
			for (let i = 0; i < 200_000; i++) {
				const side = rnd() < 0.5 ? "bid" : "ask";
				const offset = Math.round((rnd() - 0.3) * 100) / 100;
				book.processOrder({
					type: "limit",
					side,
					quantity: 1 + Math.floor(rnd() * 20),
					price: side === "bid" ? 100 + offset : 100 - offset,
				});
			}
			if (seen < 0) throw new Error("unreachable");
		},
		{ iterations: 3 },
	);
});
