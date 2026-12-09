import { describe, expect, it } from "vitest";
import PriceLadder from "../lib/PriceLadder.js";

const mulberry32 = (seed: number) => {
	let a = seed;
	return () => {
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
};

const ascending = (ladder: PriceLadder<string>) => {
	const keys: number[] = [];
	ladder.forEachAscending((key, value) => {
		expect(value).toBe(`v${key}`);
		keys.push(key);
		return false;
	});
	return keys;
};

const descending = (ladder: PriceLadder<string>) => {
	const keys: number[] = [];
	ladder.forEachDescending((key, value) => {
		expect(value).toBe(`v${key}`);
		keys.push(key);
		return false;
	});
	return keys;
};

describe("PriceLadder", () => {
	it("returns null extremes when empty", () => {
		const ladder = new PriceLadder<string>();
		expect(ladder.first()).toBeNull();
		expect(ladder.last()).toBeNull();
		expect(ladder.delete(1)).toBe(false);
	});

	it("stops iteration when the visitor returns true", () => {
		const ladder = new PriceLadder<string>();
		for (const k of [5, 1, 3, 2, 4]) ladder.insert(k, `v${k}`);
		const seen: number[] = [];
		ladder.forEachDescending((key) => {
			seen.push(key);
			return seen.length === 2;
		});
		expect(seen).toEqual([5, 4]);
	});

	it("matches a reference sorted array under heavy random churn", () => {
		const rnd = mulberry32(1234);
		const ladder = new PriceLadder<string>();
		const reference = new Set<number>();
		let mismatches = 0;

		for (let round = 0; round < 6; round++) {
			const growing = round % 2 === 0;
			for (let i = 0; i < 20_000; i++) {
				const key = Math.round((rnd() * 4000 - 2000) * 100) / 100;
				if (growing ? rnd() < 0.8 : rnd() < 0.2) {
					if (!reference.has(key)) {
						reference.add(key);
						ladder.insert(key, `v${key}`);
					}
				} else {
					if (ladder.delete(key) !== reference.delete(key)) mismatches++;
				}
			}

			const sorted = [...reference].sort((a, b) => a - b);
			expect(mismatches).toBe(0);
			expect(ladder.size).toBe(sorted.length);
			expect(ascending(ladder)).toEqual(sorted);
			expect(descending(ladder)).toEqual([...sorted].reverse());
			expect(ladder.first()).toBe(sorted[0] ?? null);
			expect(ladder.last()).toBe(sorted[sorted.length - 1] ?? null);
			expect(ladder.lastValue()).toBe(sorted.length ? `v${sorted[sorted.length - 1]}` : undefined);
		}
	});

	it("handles monotonic inserts and drains from either end", () => {
		const ladder = new PriceLadder<string>();
		for (let i = 0; i < 5000; i++) ladder.insert(i, `v${i}`);
		for (let i = 4999; i >= 2500; i--) {
			expect(ladder.last()).toBe(i);
			expect(ladder.delete(i)).toBe(true);
		}
		for (let i = 0; i < 2500; i++) {
			expect(ladder.first()).toBe(i);
			expect(ladder.delete(i)).toBe(true);
		}
		expect(ladder.size).toBe(0);
		expect(ladder.last()).toBeNull();
	});
});
