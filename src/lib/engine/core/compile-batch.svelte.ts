/**
 * Signal batching & state-revision tracking for `Scene` compilation and `Scene.seek(ms)`.
 *
 * - During `scene.add()`, `scene.beat()`, `scene.play()`, and `scene.build()`, timeline
 *   compilation probes dozens of intermediate keyframes across hundreds of shapes/glyphs
 *   before any component has subscribed.
 * - During `scene.seek(ms)`, backward seeks and `onIdle` resets call `timeline.reset()`
 *   followed by `timeline.seek(ms)`. Buffering intermediate writes in `#raw` and committing
 *   each touched `SignalCell` at most once in `flushCompileBatch()` prevents redundant `0 -> v`
 *   reactive churn while keeping direct JS reads exact at all times.
 */

let compileDepth = 0;
const dirtyCells = new Set<{ commit(): void }>();

export function withCompileBatch<T>(fn: () => T): T {
	compileDepth += 1;
	try {
		return fn();
	} finally {
		compileDepth -= 1;
	}
}

export function flushCompileBatch(): void {
	if (dirtyCells.size === 0) return;
	const snapshot = [...dirtyCells];
	dirtyCells.clear();
	for (const cell of snapshot) {
		cell.commit();
	}
}

export class SignalCell<T> {
	#sig: T;
	#raw: T;
	#dirty = false;

	constructor(initial: T) {
		this.#sig = $state.raw(initial);
		this.#raw = initial;
	}

	get value(): T {
		if (compileDepth > 0) return this.#raw;
		if (this.#dirty) {
			if ($effect.tracking()) {
				void this.#sig;
			}
			return this.#raw;
		}
		return this.#sig;
	}

	set value(next: T) {
		this.#raw = next;
		if (compileDepth > 0) {
			this.#dirty = true;
			dirtyCells.add(this);
			return;
		}
		if (this.#dirty) {
			this.#dirty = false;
			dirtyCells.delete(this);
		}
		this.#sig = next;
	}

	commit(): void {
		if (!this.#dirty) return;
		this.#dirty = false;
		this.#sig = this.#raw;
	}
}
