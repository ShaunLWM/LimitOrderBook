import type Denque from "denque";
import type OrderTree from "../model/OrderTree.js";
import type { OrderId, SimpleBookRecord, TransactionRecord } from "../types/index.js";

const TAPE_PREVIEW = 10;

/** Aggregate levels from best to worst price, up to `limit` levels. */
export const collectBestFirst = (tree: OrderTree<OrderId>, limit?: number): SimpleBookRecord[] => {
	const out: SimpleBookRecord[] = [];
	if (limit !== undefined && limit <= 0) return out;
	tree.forEachLevelBestFirst((price, orderList) => {
		out.push({ price, volume: orderList.volume });
		return limit !== undefined && out.length >= limit;
	});
	return out;
};

/** Aggregate all levels in ascending price order. */
export const collectAscending = (tree: OrderTree<OrderId>): SimpleBookRecord[] => {
	const out: SimpleBookRecord[] = [];
	tree.forEachLevelAscending((price, orderList) => {
		out.push({ price, volume: orderList.volume });
		return false;
	});
	return out;
};

const formatSide = (tree: OrderTree<OrderId>): string => {
	let str = "";
	tree.forEachLevelAscending((_price, orderList) => {
		str += orderList.toString();
		return false;
	});
	return str;
};

/** Human-readable dump of both sides plus the first trades on the tape. */
export const formatBook = (
	asks: OrderTree<OrderId>,
	bids: OrderTree<OrderId>,
	tape: Denque<TransactionRecord<OrderId>>,
): string => {
	let str = "\n*** Asks (btm small) ***\n";
	str += formatSide(asks);
	str += "\n*** Bids (top big) ***\n";
	str += formatSide(bids);
	str += "\n***Transactions (first 10)***\n";
	const shown = Math.min(tape.length, TAPE_PREVIEW);
	for (let i = 0; i < shown; i++) {
		const entry = tape.peekAt(i);
		if (entry === undefined) break;
		str += `Trans: ${entry.price}x${entry.quantity} From: ${entry.party1.orderId}, To: ${entry.party2.orderId}\n`;
	}
	return `${str}\n`;
};
