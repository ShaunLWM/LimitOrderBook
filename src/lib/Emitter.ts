import eventemitter2 from "eventemitter2";

/**
 * eventemitter2 is CommonJS and attaches `EventEmitter2` to `module.exports` at runtime, which
 * Node's ESM loader cannot expose as a named export (upstream issue #281, no fix released).
 * Reading it off the default export works under Node ESM, CommonJS and bundlers.
 */
export const { EventEmitter2 } = eventemitter2;
export type EventEmitter2 = InstanceType<typeof EventEmitter2>;
