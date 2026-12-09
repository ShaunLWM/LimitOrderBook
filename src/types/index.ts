export type OrderSide = "bid" | "ask";
export type OrderType = "limit" | "market";
export type TimeInForce = "GTC" | "IOC" | "FOK";

/** Order and trade IDs. A book uses one type: numbers by default, or strings from a custom `idGenerator`. */
export type OrderId = string | number;

export interface BaseQuote<Id extends OrderId = number> {
	orderId: Id;
	time: number;
}

export interface LimitQuote {
	type: "limit";
	price: number;
	side: OrderSide;
	quantity: number;
	timeInForce?: TimeInForce;
}

export interface MarketQuote {
	type: "market";
	price: never;
	side: OrderSide;
	quantity: number;
}

/** An order as submitted to `processOrder`. A market order has no price. */
export type OrderQuote = LimitQuote | (Omit<MarketQuote, "price"> & { price?: never });

export type Quote<Id extends OrderId = number> = (MarketQuote | LimitQuote) & BaseQuote<Id>;

export type TransactionPartyDetail<Id extends OrderId = number> = Pick<
	Quote<Id>,
	"orderId" | "side" | "quantity" | "price"
>;

export interface TransactionRecord<Id extends OrderId = number> {
	price: number;
	quantity: number;
	time: number;
	txId: Id;
	party1: TransactionPartyDetail<Id>;
	party2: Omit<TransactionPartyDetail<Id>, "quantity" | "price">;
}

export interface SimpleBookRecord {
	price: number;
	volume: number;
}

export interface SimpleBook {
	bids: SimpleBookRecord[];
	asks: SimpleBookRecord[];
}

export type IdGenerator<Id extends OrderId = number> = () => Id;

export type OrderBookOptions<Id extends OrderId = number> = {
	enableEvents?: boolean;
	/**
	 * Source of order and trade IDs. Default: a per-book counter returning 1, 2, 3, ...
	 * Not used to infer the book's ID type, which would narrow to literal types such as a UUID
	 * template: a string generator needs `new OrderBook<string>(...)`.
	 */
	idGenerator?: IdGenerator<NoInfer<Id>>;
	/** Keep at most this many trades on the tape, dropping the oldest. Default: unbounded. */
	maxTapeLength?: number;
	/** Timestamp source for orders and trades, in milliseconds. Default: `Date.now`. */
	clock?: () => number;
};
