import { beforeEach, describe, expect, it, vi } from "vitest";
import OrderBook from "../model/OrderBook.js";

describe("Edge Cases", () => {
	let book: OrderBook<string>;
	let counter: number;

	beforeEach(() => {
		counter = 0;
		book = new OrderBook({ idGenerator: () => String(++counter) });
	});

	describe("Empty book", () => {
		it("should return null for best/worst prices", () => {
			expect(book.getBestBid()).toBeNull();
			expect(book.getBestAsk()).toBeNull();
			expect(book.getWorstBid()).toBeNull();
			expect(book.getWorstAsk()).toBeNull();
		});

		it("should return null for spread and mid price", () => {
			expect(book.getSpread()).toBeNull();
			expect(book.getMidPrice()).toBeNull();
		});

		it("should return empty simple book", () => {
			const simple = book.getSimpleBook();
			expect(simple.bids).toHaveLength(0);
			expect(simple.asks).toHaveLength(0);
		});

		it("should return 0 for counts", () => {
			expect(book.getOrderCount()).toBe(0);
			expect(book.getPriceLevelCount()).toBe(0);
		});
	});

	describe("Market order on empty book", () => {
		it("should return empty trades for bid market order (no infinite loop)", () => {
			const { trades } = book.processOrder({ type: "market", side: "bid", quantity: 10 });
			expect(trades).toHaveLength(0);
		});

		it("should return empty trades for ask market order (no infinite loop)", () => {
			const { trades } = book.processOrder({ type: "market", side: "ask", quantity: 10 });
			expect(trades).toHaveLength(0);
		});
	});

	describe("Market order partial fill", () => {
		it("should fill only available quantity for bid", () => {
			book.processOrder({ type: "limit", side: "ask", quantity: 3, price: 100 });
			const { trades } = book.processOrder({ type: "market", side: "bid", quantity: 10 });
			expect(trades).toHaveLength(1);
			expect(trades[0].quantity).toBe(3);
			expect(book.getBestAsk()).toBeNull();
		});

		it("should fill only available quantity for ask", () => {
			book.processOrder({ type: "limit", side: "bid", quantity: 5, price: 100 });
			const { trades } = book.processOrder({ type: "market", side: "ask", quantity: 10 });
			expect(trades).toHaveLength(1);
			expect(trades[0].quantity).toBe(5);
			expect(book.getBestBid()).toBeNull();
		});
	});

	describe("cancelOrder edge cases", () => {
		it("should be a no-op for non-existent order", () => {
			expect(() => book.cancelOrder("bid", "nonexistent")).not.toThrow();
		});

		it("should be a no-op on empty book", () => {
			expect(() => book.cancelOrder("ask", "1")).not.toThrow();
		});
	});

	describe("modifyOrder edge cases", () => {
		it("keeps other orders at the old price when an order moves to a new price", () => {
			const moved = book.processOrder({ type: "limit", side: "bid", quantity: 5, price: 100 }).orderInBook;
			const stays = book.processOrder({ type: "limit", side: "bid", quantity: 7, price: 100 }).orderInBook;
			if (!moved || !stays) throw new Error("expected resting orders");

			book.modifyOrder(moved.orderId, { ...moved, price: 99 });

			expect(book.getDepth()).toEqual({
				bids: [
					{ price: 100, volume: 7 },
					{ price: 99, volume: 5 },
				],
				asks: [],
			});
			expect(book.getOrder(stays.orderId)?.price).toBe(100);
			const { trades } = book.processOrder({ type: "limit", side: "ask", quantity: 12, price: 99 });
			expect(trades.map((t) => [t.party1.orderId, t.price, t.quantity])).toEqual([
				[stays.orderId, 100, 7],
				[moved.orderId, 99, 5],
			]);
			expect(book.getOrderCount()).toBe(0);
		});

		describe("a new price that crosses the spread", () => {
			const reprice = (orderId: string, quantity: number, price: number) =>
				book.modifyOrder(orderId, { type: "limit", side: "bid", quantity, price, orderId, time: 0 });

			beforeEach(() => {
				book.processOrder({ type: "limit", side: "ask", quantity: 3, price: 10 });
				book.processOrder({ type: "limit", side: "ask", quantity: 3, price: 11 });
				book.processOrder({ type: "limit", side: "bid", quantity: 5, price: 5 });
			});

			it("trades and rests the remainder under the same ID", () => {
				const result = reprice("3", 5, 10);
				expect(result?.trades.map((t) => [t.party1.orderId, t.party2.orderId, t.price, t.quantity])).toEqual([
					["1", "3", 10, 3],
				]);
				expect(result?.orderInBook).toMatchObject({ orderId: "3", price: 10, quantity: 2 });
				expect(book.getOrder("3")).toMatchObject({ price: 10, quantity: 2 });
				expect(book.getSpread()).toBe(1);
				expect(book.tape.length).toBe(1);
			});

			it("returns no resting order when the modification fills completely", () => {
				const result = reprice("3", 6, 11);
				expect(result?.trades.map((t) => t.quantity)).toEqual([3, 3]);
				expect(result?.orderInBook).toBeNull();
				expect(book.getOrderCount()).toBe(0);
			});

			it("emits the cancel, the trades and the resting remainder", () => {
				const events: string[] = [];
				book.onAny((event) => events.push(String(event)));
				reprice("3", 5, 10);
				expect(events).toEqual([
					"price:remove",
					"order:remove",
					"price:remove",
					"order:remove",
					"transaction:new",
					"price:new",
					"order:new",
				]);
			});

			it("still updates in place when the new price does not cross", () => {
				const result = reprice("3", 5, 9);
				expect(result).toMatchObject({ trades: [], orderInBook: { orderId: "3", price: 9 } });
				expect(book.getSpread()).toBe(1);
			});
		});

		it("returns null for a non-existent order", () => {
			expect(
				book.modifyOrder("nonexistent", {
					type: "limit",
					side: "bid",
					quantity: 5,
					price: 100,
					orderId: "nonexistent",
					time: 0,
				}),
			).toBeNull();
		});

		it("should be a no-op for non-existent order", () => {
			expect(() =>
				book.modifyOrder("nonexistent", {
					type: "limit",
					side: "bid",
					quantity: 5,
					price: 100,
					orderId: "nonexistent",
					time: Date.now(),
				}),
			).not.toThrow();
		});

		it("should correctly update an existing order (regression: string vs object)", () => {
			const { orderInBook } = book.processOrder({ type: "limit", side: "bid", quantity: 5, price: 100 });
			book.modifyOrder(orderInBook?.orderId, {
				type: "limit",
				side: "bid",
				quantity: 10,
				price: 100,
				orderId: orderInBook?.orderId,
				time: Date.now(),
			});
			const order = book.getOrder(orderInBook?.orderId);
			expect(order).not.toBeNull();
			expect(order?.quantity).toBe(10);
		});
	});

	describe("Event emission", () => {
		it("should emit events when enabled", () => {
			const eventBook = new OrderBook<string>({
				enableEvents: true,
				idGenerator: () => String(++counter),
			});
			const events: string[] = [];
			eventBook.onAny((event) => {
				events.push(typeof event === "string" ? event : event.join(":"));
			});

			eventBook.processOrder({ type: "limit", side: "bid", quantity: 5, price: 100 });
			expect(events).toContain("price:new");
			expect(events).toContain("order:new");
		});

		it("should emit transaction:new on trade", () => {
			const eventBook = new OrderBook<string>({
				enableEvents: true,
				idGenerator: () => String(++counter),
			});
			const trades: unknown[] = [];
			eventBook.on("transaction:new", (trade) => {
				trades.push(trade);
			});

			eventBook.processOrder({ type: "limit", side: "ask", quantity: 5, price: 100 });
			eventBook.processOrder({ type: "limit", side: "bid", quantity: 3, price: 100 });
			expect(trades).toHaveLength(1);
		});

		it("should not throw with events disabled", () => {
			const noEventBook = new OrderBook<string>({
				enableEvents: false,
				idGenerator: () => String(++counter),
			});
			expect(() => {
				noEventBook.processOrder({ type: "limit", side: "bid", quantity: 5, price: 100 });
				noEventBook.processOrder({ type: "limit", side: "ask", quantity: 3, price: 100 });
				noEventBook.processOrder({ type: "limit", side: "bid", quantity: 3, price: 100 });
			}).not.toThrow();
		});

		it("should not call listeners when events disabled", () => {
			const noEventBook = new OrderBook<string>({
				enableEvents: false,
				idGenerator: () => String(++counter),
			});
			const listener = vi.fn();
			noEventBook.onAny(listener);
			noEventBook.processOrder({ type: "limit", side: "bid", quantity: 5, price: 100 });
			expect(listener).not.toHaveBeenCalled();
		});
	});

	describe("Invalid inputs", () => {
		it("should throw on zero quantity", () => {
			expect(() => book.processOrder({ type: "limit", side: "bid", quantity: 0, price: 100 })).toThrow(
				"quantity must be greater than 0",
			);
		});

		it("should throw on negative quantity", () => {
			expect(() => book.processOrder({ type: "limit", side: "bid", quantity: -1, price: 100 })).toThrow(
				"quantity must be greater than 0",
			);
		});
	});

	describe("Zero and negative prices", () => {
		it("matches a crossing limit order when the best ask is 0", () => {
			book.processOrder({ type: "limit", side: "ask", quantity: 5, price: 0 });
			const { trades, orderInBook } = book.processOrder({ type: "limit", side: "bid", quantity: 5, price: 0 });
			expect(trades).toHaveLength(1);
			expect(trades[0]?.price).toBe(0);
			expect(orderInBook).toBeNull();
			expect(book.getOrderCount()).toBe(0);
		});

		it("matches a crossing limit order when the best bid is 0", () => {
			book.processOrder({ type: "limit", side: "bid", quantity: 5, price: 0 });
			const { trades } = book.processOrder({ type: "limit", side: "ask", quantity: 3, price: -1 });
			expect(trades).toHaveLength(1);
			expect(book.getVolumeAtPrice("bid", 0)).toBe(2);
		});

		it("matches across negative price levels", () => {
			book.processOrder({ type: "limit", side: "ask", quantity: 2, price: -2 });
			book.processOrder({ type: "limit", side: "ask", quantity: 2, price: -1 });
			const { trades } = book.processOrder({ type: "limit", side: "bid", quantity: 4, price: -1 });
			expect(trades.map((t) => t.price)).toEqual([-2, -1]);
		});
	});
});

describe("OrderTree", () => {
	it("returns the existing level from createPrice instead of adding a second one", () => {
		const book = new OrderBook({ enableEvents: false });
		book.processOrder({ type: "limit", side: "bid", quantity: 1, price: 100 });
		const level = book.bids.getPriceList(100);
		expect(book.bids.createPrice(100)).toBe(level);
		book.cancelOrder("bid", 1);
		expect(book.getPriceLevelCount("bid")).toBe(0);
		expect(book.getBestBid()).toBeNull();
	});

	it("keeps tree volume exact across fractional fills", () => {
		const book = new OrderBook({ enableEvents: false });
		book.processOrder({ type: "limit", side: "ask", quantity: 0.1, price: 100 });
		book.processOrder({ type: "limit", side: "ask", quantity: 0.2, price: 101 });
		expect(book.asks.volume).toBe(0.3);
		book.processOrder({ type: "market", side: "bid", quantity: 0.3 });
		expect(book.asks.volume).toBe(0);
	});
});
