import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import OrderBook from "../model/OrderBook.js";

const eventName = (event: string | string[]) => (typeof event === "string" ? event : event.join(":"));

describe("Event delivery", () => {
	let book: OrderBook<string>;
	let counter: number;
	let logged: ReturnType<typeof vi.spyOn>;

	afterEach(() => {
		vi.restoreAllMocks();
	});

	beforeEach(() => {
		logged = vi.spyOn(console, "error").mockImplementation(() => {});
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

	it("returns the result and logs the error when a listener throws and nothing handles it", () => {
		const later = vi.fn();
		book.on("transaction:new", () => {
			throw new Error("listener failed");
		});
		book.on("price:remove", later);

		const { trades } = book.processOrder({ type: "limit", side: "bid", quantity: 10, price: 101 });
		expect(trades).toHaveLength(2);
		expect(book.getOrderCount()).toBe(0);
		expect(book.tape.length).toBe(2);
		expect(later).toHaveBeenCalledTimes(2);
		expect(logged).toHaveBeenCalledTimes(2);
		expect((logged.mock.calls[0]?.[1] as Error).message).toBe("listener failed");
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
		expect(logged).not.toHaveBeenCalled();
		expect((errors[0] as Error).message).toBe("listener failed");
	});

	it("logs the error listener's own error", () => {
		book.on("transaction:new", () => {
			throw new Error("listener failed");
		});
		book.on("error", () => {
			throw new Error("error listener failed");
		});
		const { trades } = book.processOrder({ type: "limit", side: "bid", quantity: 1, price: 101 });
		expect(trades).toHaveLength(1);
		expect((logged.mock.calls[0]?.[1] as Error).message).toBe("error listener failed");
	});

	it("treats a wildcard listener that matches 'error' as an error handler", () => {
		const received: unknown[] = [];
		book.on("*", (payload) => received.push(payload));
		book.on("transaction:new", () => {
			throw new Error("listener failed");
		});
		book.processOrder({ type: "limit", side: "bid", quantity: 1, price: 101 });
		expect((received[0] as Error).message).toBe("listener failed");
		expect(logged).not.toHaveBeenCalled();
	});

	it("does not treat an onAny listener as an error handler", () => {
		book.onAny(() => {});
		book.on("transaction:new", () => {
			throw new Error("listener failed");
		});
		book.processOrder({ type: "limit", side: "bid", quantity: 1, price: 101 });
		expect((logged.mock.calls[0]?.[1] as Error).message).toBe("listener failed");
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
		const failing = new OrderBook<string>({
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
		expect((logged.mock.calls[0]?.[1] as Error).message).toBe("listener failed");
		expect(failing.getDepth().asks).toEqual([{ price: 101, volume: 1 }]);
		expect(failing.tape.length).toBe(1);

		events.length = 0;
		failing.cancelOrder("ask", "2");
		expect(events).toEqual(["price:remove", "order:remove"]);
	});
});
