/**
 * Compile-time checks for the book's ID type. Not a vitest file: `pnpm typecheck` compiles it,
 * since tsconfig excludes *.test.ts.
 */
import { expectTypeOf } from "vitest";
import { type IdGenerator, OrderBook, type Quote, type TransactionRecord, createIdGenerator } from "../index.js";

const numeric = new OrderBook();
expectTypeOf(numeric).toEqualTypeOf<OrderBook<number>>();
expectTypeOf(createIdGenerator()).toEqualTypeOf<IdGenerator<number>>();
expectTypeOf(new OrderBook({ idGenerator: createIdGenerator(10) })).toEqualTypeOf<OrderBook<number>>();

const result = numeric.processOrder({ type: "limit", side: "bid", quantity: 1, price: 1 });
expectTypeOf(result.orderInBook).toEqualTypeOf<Quote<number> | null>();
expectTypeOf(result.trades).toEqualTypeOf<TransactionRecord<number>[]>();
expectTypeOf(numeric.getOrder(1)).toEqualTypeOf<Quote<number> | null>();

let uuid = 0;
const named = new OrderBook<string>({ idGenerator: () => `order-${++uuid}` });
expectTypeOf(named.processOrder({ type: "limit", side: "ask", quantity: 1, price: 1 }).trades).toEqualTypeOf<
	TransactionRecord<string>[]
>();
expectTypeOf(named.getOrder("order-1")).toEqualTypeOf<Quote<string> | null>();

// @ts-expect-error a string generator needs an explicit OrderBook<string>
new OrderBook({ idGenerator: () => "id" });

// @ts-expect-error a numeric book takes numeric IDs
numeric.cancelOrder("bid", "1");
// @ts-expect-error a string book takes string IDs
named.getOrder(1);

numeric.processOrder({ type: "market", side: "bid", quantity: 1 });
// @ts-expect-error a market order has no price
numeric.processOrder({ type: "market", side: "bid", quantity: 1, price: 5 });
