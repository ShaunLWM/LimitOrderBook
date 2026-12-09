import type { IdGenerator } from "../types/index.js";

export const getCurrentUnix = () => Date.now();

/**
 * Monotonic string IDs starting after `start`. Pass the highest ID already issued (for example
 * after restoring a book) to continue numbering without collisions.
 */
export const createIdGenerator = (start = 0): IdGenerator => {
	if (!Number.isSafeInteger(start) || start < 0) throw new Error("start must be a non-negative safe integer");
	let last = start;
	return () => String(++last);
};

const ROUND_DIGITS = 10;
const ROUND_FACTOR = 10 ** ROUND_DIGITS;
export const roundFloat = (n: number): number => Math.round(n * ROUND_FACTOR) / ROUND_FACTOR;
