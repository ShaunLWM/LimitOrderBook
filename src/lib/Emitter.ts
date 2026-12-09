import eventemitter2 from "eventemitter2";

/**
 * eventemitter2 is CommonJS and attaches `EventEmitter2` to `module.exports` at runtime, which
 * Node's ESM loader cannot expose as a named export (upstream issue #281, no fix released).
 * Reading it off the default export works under Node ESM, CommonJS and bundlers.
 */
export const { EventEmitter2 } = eventemitter2;
export type EventEmitter2 = InstanceType<typeof EventEmitter2>;

type Method = (this: BookEmitter, ...args: unknown[]) => unknown;

/**
 * EventEmitter2 that counts listener changes in `revision`, so the book can cache whether an
 * event has listeners and skip EventEmitter2's wildcard lookup for events nobody listens to.
 */
export class BookEmitter extends EventEmitter2 {
	revision = 0;
}

/**
 * Every listener addition in EventEmitter2 (on, once, many, prepend*, onAny, waitFor, ...) goes
 * through `_on` or `_onAny`; removals go through the rest. `removeListener` is an alias captured
 * before patching, so it is wrapped separately. A missed removal only costs an unneeded emit.
 */
const TRACKED = ["_on", "_onAny", "off", "removeListener", "offAny", "removeAllListeners"] as const;
const base = EventEmitter2.prototype as unknown as Record<string, Method | undefined>;
const patched = BookEmitter.prototype as unknown as Record<string, Method>;
for (const name of TRACKED) {
	const original = base[name];
	if (typeof original !== "function") throw new Error(`eventemitter2 no longer provides ${name}()`);
	patched[name] = function (this: BookEmitter, ...args: unknown[]) {
		this.revision += 1;
		return original.apply(this, args);
	};
}
