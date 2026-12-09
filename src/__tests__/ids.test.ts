import { describe, expect, it } from "vitest";
import { OrderBook } from "../index.js";

const rest = { type: "limit", side: "ask", quantity: 1, price: 100 } as const;
const asAny = (id: unknown) => id as never;

describe("Order IDs", () => {
	it("defaults to numbers for orders and trades", () => {
		const book = new OrderBook({ enableEvents: false });
		expect(book.processOrder(rest).orderInBook?.orderId).toBe(1);
		const { trades } = book.processOrder({ type: "market", side: "bid", quantity: 1 });
		expect(trades[0]).toMatchObject({ txId: 3, party1: { orderId: 1 }, party2: { orderId: 2 } });
	});

	it("uses whatever type a custom generator returns", () => {
		let n = 0;
		const book = new OrderBook<string>({ enableEvents: false, idGenerator: () => `o${++n}` });
		expect(book.processOrder(rest).orderInBook?.orderId).toBe("o1");
		expect(book.getOrder("o1")?.quantity).toBe(1);
	});

	it.each([
		["cancelOrder", (book: OrderBook) => book.cancelOrder("ask", asAny("1"))],
		["getOrder", (book: OrderBook) => book.getOrder(asAny("1"))],
		["modifyOrder", (book: OrderBook) => book.modifyOrder(asAny("1"), { ...rest, orderId: asAny("1"), time: 0 })],
		["processLimitOrder", (book: OrderBook) => book.processLimitOrder({ ...rest, orderId: asAny("x"), time: 0 })],
		[
			"processMarketOrder",
			(book: OrderBook) =>
				book.processMarketOrder({ type: "market", side: "bid", quantity: 1, orderId: asAny("x"), time: 0 } as never),
		],
	])("%s rejects a string ID on a numeric book", (_, call) => {
		const book = new OrderBook({ enableEvents: false });
		book.processOrder(rest);
		expect(() => call(book)).toThrow("orderId must be a number");
		expect(book.getOrderCount()).toBe(1);
	});

	it("rejects a numeric ID on a string book", () => {
		const book = new OrderBook<string>({ enableEvents: false, idGenerator: () => "a" });
		book.processOrder(rest);
		expect(() => book.cancelOrder("ask", asAny(1))).toThrow("orderId must be a string");
	});

	it("locks to the first generated type and rejects a generator that changes it", () => {
		const ids: unknown[] = [1, "2"];
		const book = new OrderBook({ enableEvents: false, idGenerator: () => ids.shift() as number });
		book.processOrder(rest);
		expect(() => book.processOrder({ ...rest, price: 101 })).toThrow("orderId must be a number");
		expect(book.getOrderCount()).toBe(1);
	});

	it.each([undefined, null, {}])("rejects a generated ID of %s", (id) => {
		const book = new OrderBook({ enableEvents: false, idGenerator: () => id as never });
		expect(() => book.processOrder(rest)).toThrow("orderId must be a string or a number");
		expect(book.getOrderCount()).toBe(0);
	});

	it("takes its type from a caller-supplied ID when nothing was generated yet", () => {
		const book = new OrderBook({ enableEvents: false, idGenerator: () => asAny("gen") });
		expect(book.getOrder(asAny(7))).toBeNull();
		book.processLimitOrder({ ...rest, orderId: asAny(7), time: 0 });
		expect(() => book.processOrder(rest)).toThrow("orderId must be a number");
	});
});
