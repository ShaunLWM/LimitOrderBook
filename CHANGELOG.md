# Changelog

## [Unreleased]

### Added

- `getSpread()` — bid-ask spread
- `getMidPrice()` — mid price between best bid and ask
- `getDepth(levels?)` — top N price levels per side (bids descending, asks ascending)
- `getOrder(orderId)` — look up a resting order by ID
- `getOrderCount()` — total resting orders in the book
- `getPriceLevelCount(side?)` — number of distinct price levels
- Time-in-force support for limit orders: `GTC` (default), `IOC`, `FOK`
- JSDoc comments on all public OrderBook methods
- Comprehensive test coverage: API methods, TIF orders, edge cases, events
- `createIdGenerator(start?)` — the default ID counter, seedable so a restored book can continue numbering
- `maxTapeLength` option — cap `book.tape` to the most recent trades
- `error` event — receives errors thrown by other listeners
- `clock` option — inject the timestamp source (default `Date.now`)

### Fixed

- ESM build failed to load in Node: `eventemitter2` is CommonJS and Node cannot expose its `EventEmitter2` named export (upstream issue #281); the class is now read from the default export
- Limit orders never matched when the best opposing price was `0` (truthiness check on the best price)
- `modifyOrder` with a new price removed the order twice, dropping other orders at the old price or throwing `Order does not exist`
- `OrderTree.volume` was not reduced on partial fills
- `OrderList.removeOrder` left stale head/tail links when emptying a list
- `processMarketOrder` infinite loop when order quantity exceeds available liquidity
- `modifyOrder` passing full Quote object to `orderExists` instead of orderId string
- A throwing listener could leave the book half-updated (maker order removed, trade missing from the tape)
- `NaN` prices were inserted into the price ladder and corrupted level order; `NaN` quantities were silently dropped
- Invalid side or type consumed an ID before throwing
- `modifyOrder` to a price that crossed the spread left the book crossed (best bid above best ask); the order now trades as a GTC limit order and any remainder keeps its ID
- Market orders without a `price` field did not type-check (`MarketQuote.price` was a required `never`); `processOrder` now accepts them
- `OrderTree.volume` drifted with fractional quantities (`0.1 + 0.2 - 0.1 - 0.2` left a non-zero volume); it is rounded like level volumes
- `OrderTree.createPrice` for an existing price added a second ladder entry, leaving a phantom level after the order was removed; it now returns the existing level
- A fill where the two quantities differed only by float noise (`0.1 + 0.2` against `0.3`) traded more than the smaller of them

### Changed

- Price levels are ordered by a chunked sorted array (`PriceLadder`) with an O(1) `Map` for level lookup, replacing the `sorted-btree` B+ tree; best-price access, level creation at the top of book and snapshots are O(1)/linear without tree traversal
- Matching logic moved from `OrderBook` into `Matcher`
- Both trees share the book's single event pipeline instead of forwarding through `onAny`
- `OrderTree.priceMap` (B+ tree) replaced by `OrderTree.levels` (`Map<number, OrderList>`); ordered traversal via `forEachLevelBestFirst` / `forEachLevelAscending`, plus `bestPrice()` / `worstPrice()` / `bestPriceList()`
- All trades produced by one `processOrder` call share a single timestamp
- `getDepth(0)` returns no levels
- `modifyOrder` returns `{ trades, orderInBook }`, or `null` when the order does not exist
- **Breaking:** order input is validated before an ID is generated. Non-finite quantities (including `Infinity` on market orders) and non-finite limit prices throw; an unknown `timeInForce` throws instead of behaving like `IOC`; `getDepth` levels must be a non-negative integer or `Infinity` (`NaN` used to return the whole book, `2.5` three levels); `modifyOrder` rejects an invalid side, and an invalid price or quantity for an order that exists (a missing order stays a no-op)
- **Breaking:** the default ID counter is per book; two books no longer share one sequence
- **Breaking:** default order and trade IDs are numbers (`1`, `2`, ...) instead of strings (`"1"`, `"2"`, ...), as is `createIdGenerator()`. `OrderBook`, `Quote`, `TransactionRecord`, `TransactionPartyDetail`, `IdGenerator` and `OrderBookOptions` take the ID type as a parameter defaulting to `number`; a string `idGenerator` needs `new OrderBook<string>(...)` (the published types use `NoInfer`, so TypeScript 5.4 or later). A book locks to the type of its first ID and throws on an ID of the other type (about 18% faster with events off and 11% with events on, default generator)
- **Breaking:** events are delivered after the operation completes instead of during it; a throwing listener no longer makes the operation throw; its error goes to `error` listeners, or `console.error` when there are none
- Read-only queries moved to a `BookView` base class of `OrderBook`
- `OrderTree.orderExists` takes an order ID only, no longer a `Quote`
- `OrderTree` constructor is now `(side, events)` and pushes to the book's event queue; `OrderTree.emitter` replaced by `OrderTree.events`
- A trade's ID is generated before the maker order is touched, so a throwing `idGenerator` leaves that level intact
- Events nobody listens to are dropped before reaching `EventEmitter2`; listener presence is cached per event name and invalidated whenever a listener is added or removed (about 15% faster with events enabled and no listeners)
- `getCurrentUnix` helper removed from `lib/Helper` (internal)

### Removed

- `sorted-btree` dependency
- `OrderBook.setupListeners()` (trees push to the shared event queue directly)
- Dead `numOrders` field from `OrderTree` (redundant with `length` getter)
- `OrderTree` methods `maxPrice`, `minPrice`, `maxPriceList`, `minPriceList`, `getPrice` and `removeOrderById` (reachable through `book.bids` / `book.asks`); use `bestPrice`, `worstPrice`, `bestPriceList`, `getPriceList` and `removeOrder(getOrder(id))`
