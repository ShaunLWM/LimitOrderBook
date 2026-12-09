import { beforeEach, describe, expect, it } from "vitest";
import OrderBook from "../model/OrderBook.js";
import type { OrderQuote, Quote } from "../types/index.js";

describe("Input validation", () => {
	let book: OrderBook<string>;
	let idCalls: number;

	beforeEach(() => {
		idCalls = 0;
		book = new OrderBook({ idGenerator: () => String(++idCalls) });
	});

	const rejects = (quote: unknown, message: string) => {
		expect(() => book.processOrder(quote as OrderQuote)).toThrow(message);
		expect(idCalls).toBe(0);
		expect(book.getOrderCount()).toBe(0);
	};

	describe("processOrder", () => {
		it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "5", undefined])(
			"rejects non-finite quantity %s",
			(quantity) => {
				rejects({ type: "limit", side: "bid", quantity, price: 100 }, "quantity must be a finite number");
				rejects({ type: "market", side: "bid", quantity }, "quantity must be a finite number");
			},
		);

		it.each([0, -1])("rejects quantity %s without consuming an ID", (quantity) => {
			rejects({ type: "limit", side: "bid", quantity, price: 100 }, "quantity must be greater than 0");
		});

		it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, "100", undefined])(
			"rejects non-finite limit price %s",
			(price) => {
				rejects({ type: "limit", side: "bid", quantity: 1, price }, "price must be a finite number");
			},
		);

		it("rejects an invalid side before generating an ID", () => {
			rejects(
				{ type: "limit", side: "x", quantity: 1, price: 100 },
				'processLimitOrder() given neither "bid" nor "ask"',
			);
			rejects({ type: "market", side: "x", quantity: 1 }, 'processMarketOrder() given neither "bid" nor "ask"');
		});

		it("rejects an invalid type before generating an ID", () => {
			rejects(
				{ type: "stop", side: "bid", quantity: 1, price: 100 },
				"orderType for processOrder() is neither 'market' or 'limit'",
			);
		});

		it("rejects an invalid timeInForce", () => {
			rejects(
				{ type: "limit", side: "bid", quantity: 1, price: 100, timeInForce: "DAY" },
				"timeInForce must be 'GTC', 'IOC' or 'FOK'",
			);
		});

		it("checks quantity before type, side and price", () => {
			rejects({ type: "stop", side: "x", quantity: 0, price: Number.NaN }, "quantity must be greater than 0");
			rejects({ type: "stop", side: "x", quantity: 1, price: Number.NaN }, "orderType for processOrder() is neither");
			rejects({ type: "limit", side: "x", quantity: 1, price: Number.NaN }, "processLimitOrder() given neither");
		});

		it("still accepts zero and negative limit prices", () => {
			book.processOrder({ type: "limit", side: "bid", quantity: 1, price: 0 });
			book.processOrder({ type: "limit", side: "bid", quantity: 1, price: -5 });
			expect(book.getOrderCount()).toBe(2);
		});

		it("ignores the price of a market order", () => {
			book.processOrder({ type: "limit", side: "ask", quantity: 1, price: 100 });
			const { trades } = book.processOrder({
				type: "market",
				side: "bid",
				quantity: 1,
				price: Number.NaN,
			} as unknown as OrderQuote);
			expect(trades).toHaveLength(1);
		});
	});

	describe("processLimitOrder / processMarketOrder", () => {
		const quote = (overrides: Partial<Record<keyof Quote<string>, unknown>>) =>
			({ type: "limit", side: "bid", quantity: 1, price: 100, orderId: "a", time: 0, ...overrides }) as Quote<string>;

		it("validates quantity, side and price", () => {
			expect(() => book.processLimitOrder(quote({ quantity: Number.NaN }))).toThrow("quantity must be a finite number");
			expect(() => book.processLimitOrder(quote({ price: Number.NaN }))).toThrow("price must be a finite number");
			expect(() => book.processLimitOrder(quote({ side: "x" }))).toThrow(
				'processLimitOrder() given neither "bid" nor "ask"',
			);
			expect(() => book.processMarketOrder(quote({ type: "market", quantity: 0 }))).toThrow(
				"quantity must be greater than 0",
			);
			expect(() => book.processMarketOrder(quote({ type: "market", side: "x" }))).toThrow(
				'processMarketOrder() given neither "bid" nor "ask"',
			);
			expect(book.getOrderCount()).toBe(0);
		});
	});

	describe("modifyOrder", () => {
		beforeEach(() => {
			book.processOrder({ type: "limit", side: "bid", quantity: 5, price: 100 });
		});

		const modify = (overrides: Partial<Record<keyof Quote<string>, unknown>>) =>
			book.modifyOrder("1", {
				type: "limit",
				side: "bid",
				quantity: 5,
				price: 100,
				orderId: "1",
				time: 0,
				...overrides,
			} as Quote<string>);

		it.each([Number.NaN, Number.POSITIVE_INFINITY])("rejects price %s and leaves the order untouched", (price) => {
			expect(() => modify({ price })).toThrow("price must be a finite number");
			expect(book.getDepth().bids).toEqual([{ price: 100, volume: 5 }]);
		});

		it.each([0, -3])("rejects quantity %s and leaves the order untouched", (quantity) => {
			expect(() => modify({ quantity })).toThrow("quantity must be greater than 0");
			expect(book.getOrder("1")?.quantity).toBe(5);
		});

		it("ignores invalid price and quantity when the order no longer exists", () => {
			expect(() =>
				book.modifyOrder("gone", {
					type: "limit",
					side: "bid",
					quantity: 0,
					price: Number.NaN,
					orderId: "gone",
					time: 0,
				}),
			).not.toThrow();
		});

		it("rejects an invalid side", () => {
			expect(() => modify({ side: "x" })).toThrow('modifyOrder() given neither "bid" nor "ask"');
		});

		it("rejects an invalid side on cancelOrder", () => {
			expect(() => book.cancelOrder("x" as "bid", "1")).toThrow("cancelOrder given neither 'bid' nor 'ask'");
			expect(book.getOrderCount()).toBe(1);
		});
	});
});
