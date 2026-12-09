import type { EventEmitter2 } from "./Emitter.js";

/**
 * Buffers book events while an operation mutates state and delivers them once the book is
 * consistent. Operations started from a listener append to the same queue and are delivered by
 * the outer drain, so listeners always see events in the order the changes happened.
 *
 * A throwing listener does not stop delivery. Its error goes to "error" listeners when any are
 * registered; otherwise the first unhandled error is rethrown once the queue is empty. Errors are
 * isolated per event, not per listener: a throwing listener still skips later listeners of the
 * same event, as in EventEmitter2.
 */
export default class EventQueue {
	private names: string[] = [];
	private payloads: unknown[] = [];
	private size = 0;
	private draining = false;

	/** Slots are overwritten rather than the arrays truncated, so their backing stores are reused. */
	push(name: string, payload: unknown) {
		const i = this.size++;
		this.names[i] = name;
		this.payloads[i] = payload;
	}

	/** Deliver queued events, rethrowing the first listener error nobody handled. */
	drain(emitter: EventEmitter2 | null) {
		const unhandled = this.deliver(emitter);
		if (unhandled !== null) throw unhandled.error;
	}

	/** Deliver queued events after an operation failed. Listener errors must not mask the original. */
	drainQuietly(emitter: EventEmitter2 | null) {
		this.deliver(emitter);
	}

	private deliver(emitter: EventEmitter2 | null): { error: unknown } | null {
		if (this.draining || this.size === 0) return null;
		const { names, payloads } = this;
		this.draining = true;
		let first: { error: unknown } | null = null;
		try {
			for (let i = 0; i < this.size; i++) {
				const payload = payloads[i];
				payloads[i] = undefined;
				if (emitter === null) continue;
				try {
					emitter.emit(names[i] as string, payload);
				} catch (error) {
					const unhandled = this.route(emitter, error);
					if (first === null) first = unhandled;
				}
			}
		} finally {
			this.size = 0;
			this.draining = false;
		}
		return first;
	}

	private route(emitter: EventEmitter2, error: unknown): { error: unknown } | null {
		if (emitter.listeners("error").length === 0) return { error };
		try {
			emitter.emit("error", error);
			return null;
		} catch (routeError) {
			return { error: routeError };
		}
	}
}
