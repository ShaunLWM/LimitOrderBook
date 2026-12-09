import { beforeEach, describe, expect, it, vi } from "vitest";
import OrderBook from "../model/OrderBook.js";

const eventName = (event: string | string[]) => (typeof event === "string" ? event : event.join(":"));

describe("Event delivery", () => {
	let book: OrderBook;
	let counter: number;

	beforeEach(() => {
		counter = 0;
		book = new OrderBook({ idGenerator: () => String(++counter) });
		book.processOrder({ type: "limit", side: "ask", quantity: 5, price: 100 });
		book.processOrder({ type: "limit", side: "ask", quantity: 5, price: 101 });
	});

	it("delivers events after the operation has finished", () => {
		const seen: { orders: number; tape: number }[] = [];
		book.on("transaction:new", () => seen.push({ orders: book.getOrderCount(), tape: book.tape.length }));
		book.processOrder({ type: "limit", side: "bid", quantity: 10, price: 101 });
		expect(seen).toEqual([
			{ orders: 0, tape: 2 },
			{ orders: 0, tape: 2 },
		]);
	});

	it("keeps the book consistent when a listener throws and rethrows the first error", () => {
		const later = vi.fn();
		book.on("transaction:new", () => {
			throw new Error("listener failed");
		});
		book.on("price:remove", later);

		expect(() => book.processOrder({ type: "limit", side: "bid", quantity: 10, price: 101 })).toThrow(
			"listener failed",
		);
		expect(book.getOrderCount()).toBe(0);
		expect(book.tape.length).toBe(2);
		expect(later).toHaveBeenCalledTimes(2);
	});

	it("routes listener errors to an error listener instead of throwing", () => {
		const errors: unknown[] = [];
		book.on("transaction:new", () => {
			throw new Error("listener failed");
		});
		book.on("error", (error) => errors.push(error));

		const { trades } = book.processOrder({ type: "limit", side: "bid", quantity: 10, price: 101 });
		expect(trades).toHaveLength(2);
		expect(errors).toHaveLength(2);
		expect((errors[0] as Error).message).toBe("listener failed");
	});

	it("rethrows when the error listener itself throws", () => {
		book.on("transaction:new", () => {
			throw new Error("listener failed");
		});
		book.on("error", () => {
			throw new Error("error listener failed");
		});
		expect(() => book.processOrder({ type: "limit", side: "bid", quantity: 1, price: 101 })).toThrow(
			"error listener failed",
		);
		expect(book.tape.length).toBe(1);
	});

	it("treats a wildcard listener that matches 'error' as an error handler", () => {
		const received: unknown[] = [];
		book.on("*", (payload) => received.push(payload));
		book.on("transaction:new", () => {
			throw new Error("listener failed");
		});
		expect(() => book.processOrder({ type: "limit", side: "bid", quantity: 1, price: 101 })).not.toThrow();
		expect((received[0] as Error).message).toBe("listener failed");
	});

	it("does not treat an onAny listener as an error handler", () => {
		book.onAny(() => {});
		book.on("transaction:new", () => {
			throw new Error("listener failed");
		});
		expect(() => book.processOrder({ type: "limit", side: "bid", quantity: 1, price: 101 })).toThrow("listener failed");
	});

	it("delivers events from re-entrant calls after the outer operation's events", () => {
		const events: string[] = [];
		book.onAny((event) => events.push(eventName(event)));
		let fired = false;
		book.on("transaction:new", () => {
			if (fired) return;
			fired = true;
			expect(book.getOrderCount()).toBe(1);
			book.cancelOrder("ask", "2");
			expect(book.getOrderCount()).toBe(0);
		});

		book.processOrder({ type: "limit", side: "bid", quantity: 5, price: 100 });
		expect(events).toEqual(["price:remove", "order:remove", "transaction:new", "price:remove", "order:remove"]);
		expect(book.getOrderCount()).toBe(0);
	});

	it("lets a listener place orders that match against the updated book", () => {
		const trades: unknown[] = [];
		let fired = false;
		book.on("transaction:new", () => {
			if (fired) return;
			fired = true;
			trades.push(...book.processOrder({ type: "market", side: "bid", quantity: 5 }).trades);
		});
		book.processOrder({ type: "limit", side: "bid", quantity: 5, price: 100 });
		expect(trades).toHaveLength(1);
		expect(book.getOrderCount()).toBe(0);
		expect(book.tape.length).toBe(2);
	});

	it("delivers events for completed work when an operation fails, and the original error wins", () => {
		let calls = 0;
		const failing = new OrderBook({
			idGenerator: () => {
				calls += 1;
				if (calls === 5) throw new Error("id exhausted");
				return String(calls);
			},
		});
		failing.processOrder({ type: "limit", side: "ask", quantity: 1, price: 100 });
		failing.processOrder({ type: "limit", side: "ask", quantity: 1, price: 101 });
		const events: string[] = [];
		failing.onAny((event) => events.push(eventName(event)));
		failing.on("transaction:new", () => {
			throw new Error("listener failed");
		});

		expect(() => failing.processOrder({ type: "limit", side: "bid", quantity: 2, price: 101 })).toThrow("id exhausted");
		expect(events).toEqual(["price:remove", "order:remove", "transaction:new"]);
		expect(failing.getDepth().asks).toEqual([{ price: 101, volume: 1 }]);
		expect(failing.tape.length).toBe(1);

		events.length = 0;
		failing.cancelOrder("ask", "2");
		expect(events).toEqual(["price:remove", "order:remove"]);
	});
});
