import { BookEmitter, type EventEmitter2 } from "./Emitter.js";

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
	private listened = new Map<string, boolean>();
	private cachedFor: BookEmitter | null = null;
	private revision = -1;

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
				if (emitter === null || !this.hasListeners(emitter, names[i] as string)) continue;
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

	/**
	 * Whether emitting `name` would reach a listener. Cached per BookEmitter and revision; other
	 * emitters (a reassigned `book.emitter`) are always emitted to.
	 */
	private hasListeners(emitter: EventEmitter2, name: string): boolean {
		if (!(emitter instanceof BookEmitter)) return true;
		if (emitter !== this.cachedFor || emitter.revision !== this.revision) {
			this.cachedFor = emitter;
			this.revision = emitter.revision;
			this.listened.clear();
		}
		let listened = this.listened.get(name);
		if (listened === undefined) {
			listened = emitter.listenersAny().length > 0 || emitter.listeners(name).length > 0;
			this.listened.set(name, listened);
		}
		return listened;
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
