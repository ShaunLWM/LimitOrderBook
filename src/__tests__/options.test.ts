import { describe, expect, it } from "vitest";
import { createIdGenerator } from "../index.js";
import OrderBook from "../model/OrderBook.js";

describe("ID generation", () => {
	it("numbers each book independently", () => {
		const a = new OrderBook();
		const b = new OrderBook();
		expect(a.processOrder({ type: "limit", side: "bid", quantity: 1, price: 1 }).orderInBook?.orderId).toBe("1");
		expect(b.processOrder({ type: "limit", side: "bid", quantity: 1, price: 1 }).orderInBook?.orderId).toBe("1");
		expect(a.processOrder({ type: "limit", side: "bid", quantity: 1, price: 2 }).orderInBook?.orderId).toBe("2");
	});

	it("continues from a seed", () => {
		const next = createIdGenerator(41);
		expect(next()).toBe("42");
		expect(next()).toBe("43");
		const book = new OrderBook({ idGenerator: createIdGenerator(100) });
		expect(book.processOrder({ type: "limit", side: "ask", quantity: 1, price: 1 }).orderInBook?.orderId).toBe("101");
	});

	it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])("rejects seed %s", (seed) => {
		expect(() => createIdGenerator(seed)).toThrow("start must be a non-negative safe integer");
	});
});

describe("maxTapeLength", () => {
	const fill = (book: OrderBook, trades: number) => {
		for (let i = 0; i < trades; i++) {
			book.processOrder({ type: "limit", side: "ask", quantity: 1, price: 100 });
			book.processOrder({ type: "limit", side: "bid", quantity: 1, price: 100 });
		}
	};

	it("is unbounded by default", () => {
		const book = new OrderBook({ enableEvents: false });
		fill(book, 50);
		expect(book.tape.length).toBe(50);
	});

	it("keeps only the most recent trades", () => {
		const book = new OrderBook({ enableEvents: false, maxTapeLength: 3 });
		fill(book, 10);
		expect(book.tape.length).toBe(3);
		expect(book.tape.toArray().map((t) => t.party2.orderId)).toEqual(["23", "26", "29"]);
	});

	it("records nothing with a cap of 0 but still returns trades", () => {
		const book = new OrderBook({ enableEvents: false, maxTapeLength: 0 });
		book.processOrder({ type: "limit", side: "ask", quantity: 1, price: 100 });
		const { trades } = book.processOrder({ type: "limit", side: "bid", quantity: 1, price: 100 });
		expect(trades).toHaveLength(1);
		expect(book.tape.length).toBe(0);
	});

	it.each([-1, 2.5, Number.NaN])("rejects %s", (maxTapeLength) => {
		expect(() => new OrderBook({ maxTapeLength })).toThrow("maxTapeLength must be a non-negative integer");
	});

	it("accepts Infinity", () => {
		expect(() => new OrderBook({ maxTapeLength: Number.POSITIVE_INFINITY })).not.toThrow();
	});
});

describe("clock", () => {
	it("stamps orders, modifications and trades with the injected clock", () => {
		let now = 1_000;
		const book = new OrderBook({ enableEvents: false, clock: () => now });
		const { orderInBook } = book.processOrder({ type: "limit", side: "ask", quantity: 2, price: 100 });
		expect(orderInBook?.time).toBe(1_000);

		now = 2_000;
		book.modifyOrder("1", { type: "limit", side: "ask", quantity: 3, price: 100, orderId: "1", time: 0 });
		expect(book.getOrder("1")?.time).toBe(2_000);

		now = 3_000;
		const { trades } = book.processOrder({ type: "market", side: "bid", quantity: 1 });
		expect(trades[0]?.time).toBe(3_000);
	});

	it("does not call the clock with the book as this", () => {
		let receiver: unknown = "unset";
		const clock = function (this: unknown) {
			receiver = this;
			return 1;
		};
		const book = new OrderBook({ enableEvents: false, clock });
		book.processOrder({ type: "limit", side: "ask", quantity: 1, price: 1 });
		expect(receiver).toBeUndefined();
	});

	it("defaults to Date.now", () => {
		const before = Date.now();
		const book = new OrderBook({ enableEvents: false });
		const time = book.processOrder({ type: "limit", side: "ask", quantity: 1, price: 1 }).orderInBook?.time ?? 0;
		expect(time).toBeGreaterThanOrEqual(before);
		expect(time).toBeLessThanOrEqual(Date.now());
	});
});
