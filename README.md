[![npm](https://img.shields.io/npm/dt/lob.js.svg)](https://github.com/ShaunLWM/lob.js/releases)
[![npm](https://img.shields.io/npm/v/lob.js.svg)](https://www.npmjs.com/package/lob.js)

# lob.js

A high-performance Limit Order Book for TypeScript/JavaScript.

Ported from [OrderBook](https://github.com/dyn4mik3/OrderBook), rewritten with a chunked sorted price ladder, O(1) price-level lookup, native number arithmetic, and optional event emission.

## Install

```sh
pnpm add lob.js
```

## Usage

```typescript
import { OrderBook } from "lob.js";

const book = new OrderBook();

// Add a limit order
const { trades, orderInBook } = book.processOrder({
  type: "limit",
  side: "bid",
  quantity: 5,
  price: 100.50,
});

// Add a market order
const { trades: marketTrades } = book.processOrder({
  type: "market",
  side: "ask",
  quantity: 3,
});

// Cancel an order
book.cancelOrder("bid", orderInBook.orderId);

// Modify an existing order
book.modifyOrder(orderInBook.orderId, {
  type: "limit",
  side: "bid",
  quantity: 10,
  price: 101.00,
  orderId: orderInBook.orderId,
  time: Date.now(),
});

// Query the book
book.getBestBid();   // highest bid price
book.getBestAsk();   // lowest ask price
book.getSimpleBook(); // { bids: [{ price, volume }], asks: [{ price, volume }] }
book.getVolumeAtPrice("bid", 100.50);
```

## Options

```typescript
const book = new OrderBook({
  enableEvents: false,    // disable events for max performance (default: true)
  idGenerator: createIdGenerator(1_000), // ID source (default: per-book counter 1, 2, 3, ...)
  maxTapeLength: 10_000,  // keep only the most recent trades on book.tape (default: unbounded)
  clock: () => simTime,   // timestamp source in ms for orders and trades (default: Date.now)
});
```

### `enableEvents`

When `true` (default), the order book emits events via EventEmitter2. Set to `false` to skip all event overhead — useful for high-frequency scenarios like backtesting or simulation.

### `idGenerator`

By default, order and transaction IDs are numbers from a counter owned by each book (`1`, `2`, `3`, ...). Provide a custom function to use UUIDs, snowflake IDs, or any other scheme. A book's IDs are all numbers or all strings; a string generator needs the type argument, since inferring it from the function would narrow it to a literal type:

```typescript
import { randomUUID } from "node:crypto";

const book = new OrderBook<string>({
  idGenerator: () => randomUUID(),
});
```

The book locks to the type of the first ID it issues or accepts. An ID of the other type (`cancelOrder("bid", "1")` on a numeric book, or a generator that switches type) throws `orderId must be a number` / `orderId must be a string` instead of silently matching nothing.

`createIdGenerator(start)` returns the default counter starting after `start`, so a restored book can continue numbering without collisions:

```typescript
import { OrderBook, createIdGenerator } from "lob.js";

const book = new OrderBook({ idGenerator: createIdGenerator(lastIssuedId) });
```

### `maxTapeLength`

`book.tape` keeps every trade by default, which grows without bound in a long-running process. Set `maxTapeLength` to keep only the most recent trades (`0` keeps none). Trades are still returned from `processOrder` and emitted as `transaction:new`.

### `clock`

Orders, modifications and trades are stamped with `Date.now()` by default. Pass `clock` to use another time source, such as simulated time in a backtest so replays produce identical timestamps.

## Validation

Invalid input throws before an ID is generated or the book changes: quantities must be finite and greater than 0, limit prices must be finite (zero and negative prices are allowed), `side` must be `"bid"` or `"ask"`, `type` must be `"limit"` or `"market"`, and `timeInForce` must be `GTC`, `IOC` or `FOK`. `modifyOrder` applies the same checks to the new price and quantity.

## Events

Events are emitted when `enableEvents` is `true`:

| Event | Payload | Description |
|---|---|---|
| `order:new` | `Quote` | New order added to the book |
| `order:update` | `Quote` | Existing order modified |
| `order:remove` | `Order` | Order removed from the book |
| `price:new` | `{ price }` | New price level created |
| `price:remove` | `{ price }` | Price level removed (no more orders) |
| `transaction:new` | `TransactionRecord` | Trade executed |

```typescript
book.on("transaction:new", (trade) => {
  console.log(`Trade: ${trade.quantity}@${trade.price}`);
});

book.onAny((event, data) => {
  console.log(event, data);
});
```

Events are queued while an operation changes the book and delivered once it has finished, so a listener always sees a consistent book and may call `processOrder`, `cancelOrder` or `modifyOrder` itself. Events from such nested calls are delivered after the outer operation's events, in the order the changes happened.

A throwing listener cannot leave the book half-updated, and it never makes the operation throw: the operation has already changed the book, so its result is always returned. The error is passed to `error` listeners when any are registered and logged with `console.error` otherwise (as is an error thrown by an `error` listener). A throwing listener still prevents later listeners of the same event from running. Wildcard listeners that match `error` (`"*"`, `"**"`) count as `error` listeners; `onAny` does not.

```typescript
book.on("error", (err) => logger.error(err));
```

## API

| Method | Returns | Description |
|---|---|---|
| `processOrder(quote)` | `{ trades, orderInBook }` | Submit a limit or market order |
| `cancelOrder(side, orderId)` | `void` | Cancel an order by side and ID |
| `modifyOrder(orderId, quote)` | `{ trades, orderInBook } \| null` | Modify a resting order; a new price that crosses the spread trades immediately and the remainder keeps its ID. `null` if the order does not exist |
| `getOrder(orderId)` | `Quote \| null` | Look up a resting order |
| `getBestBid()` | `number \| null` | Highest bid price |
| `getBestAsk()` | `number \| null` | Lowest ask price |
| `getWorstBid()` | `number \| null` | Lowest bid price |
| `getWorstAsk()` | `number \| null` | Highest ask price |
| `getSpread()` | `number \| null` | Best ask minus best bid |
| `getMidPrice()` | `number \| null` | Midpoint of best bid and best ask |
| `getDepth(levels?)` | `SimpleBook` | Top `levels` price levels per side, best first (all if omitted) |
| `getVolumeAtPrice(side, price)` | `number` | Total volume at a price level |
| `getOrderCount()` | `number` | Resting orders in the book |
| `getPriceLevelCount(side?)` | `number` | Distinct price levels, on one side or both |
| `getSimpleBook()` | `SimpleBook` | Aggregated bids and asks, ascending by price |
| `on(event, listener)` / `off(event, listener)` / `onAny(listener)` | `this` | Subscribe to [events](#events) |
| `toString()` | `string` | Human-readable book state |

## Types

```typescript
import type {
  OrderBook,
  OrderBookOptions,
  IdGenerator,
  OrderId,
  OrderQuote,
  Quote,
  LimitQuote,
  MarketQuote,
  OrderSide,
  OrderType,
  TransactionRecord,
  TransactionPartyDetail,
  SimpleBook,
  SimpleBookRecord,
} from "lob.js";
```

`OrderBook`, `Quote`, `TransactionRecord`, `TransactionPartyDetail`, `IdGenerator` and `OrderBookOptions` take the ID type as a parameter, defaulting to `number`.

## Performance

Benchmarked on Apple Silicon (Node.js 24), events disabled unless noted:

| Scenario | Ops | Time |
|---|---|---|
| 10K mixed operations | 10,000 | ~2.1ms |
| 10K insert-only | 10,000 | ~2.7ms |
| 100K inserts into 50K price levels | 100,000 | ~64ms |
| 500K insert then cancel all | 1,000,000 | ~208ms |
| 1M match-heavy (crossing limit orders) | 1,000,000 | ~257ms |
| 1M mixed ops on pre-populated book | 1,000,000 | ~372ms |
| 500K distinct levels, random cancel | 1,000,000 | ~857ms |
| 1M resting orders swept by market orders | 1,010,000 | ~478ms |
| 200K orders with an event listener | 200,000 | ~90ms |
| `getSimpleBook` on 200 levels | 1,000 calls | ~1.1ms |

Run benchmarks yourself:

```sh
pnpm run bench
```

## Author

**ShaunLWM**

- Website: <https://shaunlwm.me>
- Github: [@ShaunLWM](https://github.com/ShaunLWM)

## License

MIT
