const CAPACITY = 512;
const MERGE_BELOW = CAPACITY >>> 3;
const MERGE_LIMIT = CAPACITY >>> 1;

/** Keys plus the slot id of each key's value. Both are typed arrays so shifts are plain memmoves. */
type Chunk = { keys: Float64Array; ids: Int32Array; len: number };

const lowerBound = (arr: Float64Array, len: number, key: number): number => {
	let lo = 0;
	let hi = len;
	while (lo < hi) {
		const mid = (lo + hi) >>> 1;
		if ((arr[mid] as number) < key) lo = mid + 1;
		else hi = mid;
	}
	return lo;
};

const newChunk = (): Chunk => ({ keys: new Float64Array(CAPACITY), ids: new Int32Array(CAPACITY), len: 0 });

/**
 * Sorted map from numeric keys to values, stored as a list of fixed-capacity ascending chunks.
 * Inserts/removals at the high end are O(1); elsewhere they cost two binary searches plus a
 * shift bounded by CAPACITY, independent of total size. Under-filled neighbours are merged
 * so the chunk count stays proportional to size under arbitrary churn. Values live in a flat
 * slot table referenced by id, keeping object pointers out of the shifted arrays.
 */
export default class PriceLadder<V> {
	private chunks: Chunk[] = [];
	private maxes: number[] = [];
	private slots: (V | undefined)[] = [];
	private freeSlots: number[] = [];
	size = 0;

	first(): number | null {
		const chunk = this.chunks[0];
		return chunk === undefined ? null : (chunk.keys[0] as number);
	}

	last(): number | null {
		const n = this.maxes.length;
		return n === 0 ? null : (this.maxes[n - 1] as number);
	}

	lastValue(): V | undefined {
		const chunk = this.chunks[this.chunks.length - 1];
		return chunk === undefined ? undefined : this.slots[chunk.ids[chunk.len - 1] as number];
	}

	/** Index of the first chunk whose max is >= key, clamped to the last chunk. */
	private chunkIndex(key: number): number {
		const maxes = this.maxes;
		let hi = maxes.length - 1;
		if ((maxes[hi] as number) <= key) return hi;
		let lo = 0;
		while (lo < hi) {
			const mid = (lo + hi) >>> 1;
			if ((maxes[mid] as number) < key) lo = mid + 1;
			else hi = mid;
		}
		return lo;
	}

	private allocSlot(value: V): number {
		const id = this.freeSlots.pop();
		if (id === undefined) return this.slots.push(value) - 1;
		this.slots[id] = value;
		return id;
	}

	/** Insert a key that is not already present. */
	insert(key: number, value: V) {
		this.size += 1;
		const id = this.allocSlot(value);
		if (this.chunks.length === 0) {
			const chunk = newChunk();
			chunk.keys[0] = key;
			chunk.ids[0] = id;
			chunk.len = 1;
			this.chunks.push(chunk);
			this.maxes.push(key);
			return;
		}

		const ci = this.chunkIndex(key);
		const chunk = this.chunks[ci] as Chunk;
		const { keys, ids, len } = chunk;
		if (key > (this.maxes[ci] as number)) {
			keys[len] = key;
			ids[len] = id;
			this.maxes[ci] = key;
		} else {
			const pos = lowerBound(keys, len, key);
			keys.copyWithin(pos + 1, pos, len);
			ids.copyWithin(pos + 1, pos, len);
			keys[pos] = key;
			ids[pos] = id;
		}

		chunk.len = len + 1;
		if (chunk.len === CAPACITY) this.split(ci);
	}

	private split(ci: number) {
		const chunk = this.chunks[ci] as Chunk;
		const half = CAPACITY >>> 1;
		const upper = newChunk();
		upper.keys.set(chunk.keys.subarray(half, CAPACITY));
		upper.ids.set(chunk.ids.subarray(half, CAPACITY));
		upper.len = CAPACITY - half;
		chunk.len = half;
		this.chunks.splice(ci + 1, 0, upper);
		this.maxes.splice(ci, 0, chunk.keys[half - 1] as number);
	}

	delete(key: number): boolean {
		if (this.size === 0) return false;
		const ci = this.chunkIndex(key);
		const chunk = this.chunks[ci] as Chunk;
		const { keys, ids, len } = chunk;
		const lastIdx = len - 1;
		const pos = keys[lastIdx] === key ? lastIdx : lowerBound(keys, len, key);
		if (pos >= len || keys[pos] !== key) return false;

		const id = ids[pos] as number;
		this.slots[id] = undefined;
		this.freeSlots.push(id);
		if (pos !== lastIdx) {
			keys.copyWithin(pos, pos + 1, len);
			ids.copyWithin(pos, pos + 1, len);
		}
		chunk.len = lastIdx;
		this.size -= 1;
		if (this.size === 0) {
			this.slots = [];
			this.freeSlots = [];
		}

		if (lastIdx === 0) {
			this.chunks.splice(ci, 1);
			this.maxes.splice(ci, 1);
			return true;
		}

		if (pos === lastIdx) this.maxes[ci] = keys[lastIdx - 1] as number;
		if (lastIdx < MERGE_BELOW) this.mergeWithNext(ci > 0 ? ci - 1 : ci);
		return true;
	}

	/** Fold chunk ci+1 into chunk ci when the pair is small. */
	private mergeWithNext(ci: number) {
		const left = this.chunks[ci];
		const right = this.chunks[ci + 1];
		if (left === undefined || right === undefined || left.len + right.len > MERGE_LIMIT) return;
		left.keys.set(right.keys.subarray(0, right.len), left.len);
		left.ids.set(right.ids.subarray(0, right.len), left.len);
		left.len += right.len;
		this.chunks.splice(ci + 1, 1);
		this.maxes.splice(ci, 1);
	}

	/** Visit entries in ascending key order. Stops when the callback returns true. */
	forEachAscending(visit: (key: number, value: V) => boolean) {
		const { chunks, slots } = this;
		for (let c = 0; c < chunks.length; c++) {
			const { keys, ids, len } = chunks[c] as Chunk;
			for (let i = 0; i < len; i++) {
				if (visit(keys[i] as number, slots[ids[i] as number] as V)) return;
			}
		}
	}

	/** Visit entries in descending key order. Stops when the callback returns true. */
	forEachDescending(visit: (key: number, value: V) => boolean) {
		const { chunks, slots } = this;
		for (let c = chunks.length - 1; c >= 0; c--) {
			const { keys, ids, len } = chunks[c] as Chunk;
			for (let i = len - 1; i >= 0; i--) {
				if (visit(keys[i] as number, slots[ids[i] as number] as V)) return;
			}
		}
	}
}
