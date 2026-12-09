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

### Fixed

- ESM build failed to load in Node: `eventemitter2` is CommonJS and Node cannot expose its `EventEmitter2` named export (upstream issue #281); the class is now read from the default export
- Limit orders never matched when the best opposing price was `0` (truthiness check on the best price)
- `modifyOrder` with a new price removed the order twice, dropping other orders at the old price or throwing `Order does not exist`
- `OrderTree.volume` was not reduced on partial fills
- `OrderList.removeOrder` left stale head/tail links when emptying a list
- `processMarketOrder` infinite loop when order quantity exceeds available liquidity
- `modifyOrder` passing full Quote object to `orderExists` instead of orderId string

### Changed

- Price levels are ordered by a chunked sorted array (`PriceLadder`) with an O(1) `Map` for level lookup, replacing the `sorted-btree` B+ tree; best-price access, level creation at the top of book and snapshots are O(1)/linear without tree traversal
- Matching logic moved from `OrderBook` into `Matcher`
- `OrderTree` constructor is now `(side, emitter)`; both trees share the book's single `EventEmitter2` instead of forwarding through `onAny`
- `OrderTree.priceMap` (B+ tree) replaced by `OrderTree.levels` (`Map<number, OrderList>`); ordered traversal via `forEachLevelBestFirst` / `forEachLevelAscending`, plus `bestPrice()` / `worstPrice()` / `bestPriceList()`
- All trades produced by one `processOrder` call share a single timestamp
- `getDepth(0)` returns no levels
- `OrderTree.depth` is now a computed getter over `priceMap.size` instead of a manually tracked field

### Removed

- `sorted-btree` dependency
- `OrderBook.setupListeners()` (trees emit on the shared emitter directly)
- Dead `numOrders` field from `OrderTree` (redundant with `length` getter)
