import type { OrderQuote, OrderSide, TimeInForce } from "../types/index.js";

export const assertQuantity = (quantity: number) => {
	if (!Number.isFinite(quantity)) throw new Error("quantity must be a finite number");
	if (quantity <= 0) throw new Error("quantity must be greater than 0");
};

export const assertPrice = (price: number) => {
	if (!Number.isFinite(price)) throw new Error("price must be a finite number");
};

export const assertSide = (side: OrderSide, caller: string) => {
	switch (side) {
		case "bid":
		case "ask":
			return;
		default:
			throw new Error(`${caller} given neither "bid" nor "ask"`);
	}
};

export const assertTimeInForce = (timeInForce: TimeInForce | undefined) => {
	switch (timeInForce) {
		case undefined:
		case "GTC":
		case "IOC":
		case "FOK":
			return;
		default:
			throw new Error("timeInForce must be 'GTC', 'IOC' or 'FOK'");
	}
};

export const assertLimitOrder = (quote: { side: OrderSide; quantity: number; price: number }) => {
	assertQuantity(quote.quantity);
	assertSide(quote.side, "processLimitOrder()");
	assertPrice(quote.price);
};

export const assertMarketOrder = (quote: { side: OrderSide; quantity: number }) => {
	assertQuantity(quote.quantity);
	assertSide(quote.side, "processMarketOrder()");
};

/** Reject a new order before it consumes an ID or touches the book. */
export const assertOrder = (quote: OrderQuote) => {
	switch (quote.type) {
		case "market":
			assertMarketOrder(quote);
			return;
		case "limit":
			assertLimitOrder(quote);
			assertTimeInForce(quote.timeInForce);
			return;
		default:
			assertQuantity((quote as OrderQuote).quantity);
			throw new Error("orderType for processOrder() is neither 'market' or 'limit'");
	}
};

export const assertTapeLength = (maxTapeLength: number) => {
	if (maxTapeLength === Number.POSITIVE_INFINITY) return;
	if (!Number.isInteger(maxTapeLength) || maxTapeLength < 0) {
		throw new Error("maxTapeLength must be a non-negative integer");
	}
};
