import { beforeEach, describe, expect, it, vi } from "vitest";
import { BookEmitter } from "../lib/Emitter.js";
import OrderBook from "../model/OrderBook.js";

describe("Listener lookup cache", () => {
	let book: OrderBook<string>;
	let counter: number;
	const trade = () => {
		book.processOrder({ type: "limit", side: "ask", quantity: 1, price: 100 });
		book.processOrder({ type: "limit", side: "bid", quantity: 1, price: 100 });
	};

	beforeEach(() => {
		counter = 0;
		book = new OrderBook({ idGenerator: () => String(++counter) });
	});

	it("does not call emit for events nobody listens to", () => {
		const emit = vi.spyOn(book.emitter as NonNullable<typeof book.emitter>, "emit");
		trade();
		expect(emit).not.toHaveBeenCalled();
		book.on("transaction:new", () => {});
		trade();
		expect(emit.mock.calls.map(([name]) => name)).toEqual(["transaction:new"]);
	});

	it("does not reuse the cache for a replacement emitter at the same revision", () => {
		const replacement = new BookEmitter({ wildcard: true, delimiter: ":" });
		const seen: unknown[] = [];
		replacement.on("transaction:new", (t) => seen.push(t));
		(book.emitter as BookEmitter).revision = replacement.revision;
		trade();
		book.emitter = replacement;
		trade();
		expect(seen).toHaveLength(1);
	});

	it("delivers to listeners added after events were skipped", () => {
		trade();
		const seen: unknown[] = [];
		book.on("transaction:new", (t) => seen.push(t));
		trade();
		expect(seen).toHaveLength(1);
	});

	it.each([
		["on", (b: OrderBook<string>, fn: () => void) => b.emitter?.on("transaction:new", fn)],
		["addListener", (b: OrderBook<string>, fn: () => void) => b.emitter?.addListener("transaction:new", fn)],
		["prependListener", (b: OrderBook<string>, fn: () => void) => b.emitter?.prependListener("transaction:new", fn)],
		["many", (b: OrderBook<string>, fn: () => void) => b.emitter?.many("transaction:new", 5, fn)],
		["once", (b: OrderBook<string>, fn: () => void) => b.emitter?.once("transaction:new", fn)],
		["onAny", (b: OrderBook<string>, fn: () => void) => b.emitter?.onAny(fn)],
		["prependAny", (b: OrderBook<string>, fn: () => void) => b.emitter?.prependAny(fn)],
		["wildcard *:new", (b: OrderBook<string>, fn: () => void) => b.emitter?.on("*:new", fn)],
		["wildcard **", (b: OrderBook<string>, fn: () => void) => b.emitter?.on("**", fn)],
	])("picks up listeners registered with %s", (_name, register) => {
		trade();
		let calls = 0;
		register(book, () => {
			calls++;
		});
		trade();
		expect(calls).toBeGreaterThan(0);
	});

	it("stops delivering after off, offAny and removeAllListeners, and resumes on re-add", () => {
		let calls = 0;
		const fn = () => {
			calls++;
		};
		book.on("transaction:new", fn);
		trade();
		book.off("transaction:new", fn);
		trade();
		expect(calls).toBe(1);

		book.onAny(fn);
		trade();
		const afterAny = calls;
		book.emitter?.offAny(fn);
		trade();
		expect(calls).toBe(afterAny);

		book.on("transaction:new", fn);
		book.emitter?.removeAllListeners();
		trade();
		expect(calls).toBe(afterAny);

		book.on("transaction:new", fn);
		trade();
		expect(calls).toBe(afterAny + 1);
	});

	it("delivers later events of the same operation to a listener added during delivery", () => {
		book.processOrder({ type: "limit", side: "ask", quantity: 1, price: 100 });
		book.processOrder({ type: "limit", side: "ask", quantity: 1, price: 101 });
		const late: string[] = [];
		let added = false;
		book.on("transaction:new", () => {
			if (added) return;
			added = true;
			book.on("price:remove", () => late.push("price:remove"));
		});
		book.processOrder({ type: "limit", side: "bid", quantity: 2, price: 101 });
		expect(late).toEqual(["price:remove"]);
	});
});
