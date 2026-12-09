import { BookEmitter, type EventEmitter2 } from "./Emitter.js";

/**
 * Buffers book events while an operation mutates state and delivers them once the book is
 * consistent. Operations started from a listener append to the same queue and are delivered by
 * the outer drain, so listeners always see events in the order the changes happened.
 *
 * Delivery never throws: by the time it runs the operation has changed the book, so throwing
 * would hide its result from the caller. A listener's error goes to "error" listeners when any
 * are registered and is logged with console.error otherwise, as is an error thrown by an "error"
 * listener. Errors are isolated per event, not per listener: a throwing listener still skips
 * later listeners of the same event, as in EventEmitter2.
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

	/** Deliver queued events. Called after every operation, including one that failed. */
	drain(emitter: EventEmitter2 | null) {
		if (this.draining || this.size === 0) return;
		const { names, payloads } = this;
		this.draining = true;
		try {
			for (let i = 0; i < this.size; i++) {
				const payload = payloads[i];
				payloads[i] = undefined;
				if (emitter === null || !this.hasListeners(emitter, names[i] as string)) continue;
				try {
					emitter.emit(names[i] as string, payload);
				} catch (error) {
					route(emitter, error);
				}
			}
		} finally {
			this.size = 0;
			this.draining = false;
		}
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
}

const report = (error: unknown) => {
	console.error("lob.js: unhandled error in an event listener", error);
};

/** Hand a listener's error to "error" listeners, or log it when there are none or they throw. */
const route = (emitter: EventEmitter2, error: unknown) => {
	if (emitter.listeners("error").length === 0) {
		report(error);
		return;
	}
	try {
		emitter.emit("error", error);
	} catch (routeError) {
		report(routeError);
	}
};
