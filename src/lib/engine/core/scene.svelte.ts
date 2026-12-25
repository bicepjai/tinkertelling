/**
 * `Scene`: Pure mathematical & Anime.js v4 `Timeline` orchestrator.
 *
 * Core rules:
 *  - Powered directly by Anime.js v4 `createTimeline({ autoplay: false })`.
 *  - Beats are keyed by string `id` (`scene.beat('loop', ...)`).
 *  - Active beat interval is `[startMs, endMs)` (and `[startMs, durationMs]` on the final beat).
 *  - Everything is a deterministic function of `(timeMs, params)` via `scene.seek(ms)`,
 *    with a separate `tickIdle(wallSec)` channel for ambient motion while paused.
 *  - Beat-scoped `Param` overrides blend cleanly via `applyBeatParams(beatIndex, weight)`.
 *  - Zero hex colors, zero CSS/fonts, zero UI card placement, and zero device/layout knowledge.
 */
import { createTimeline, type EasingParam, type Timeline } from 'animejs';
import { Camera, type CameraPose } from './camera.svelte.ts';
import { flushCompileBatch, SignalCell, withCompileBatch } from './compile-batch.svelte.ts';
import { clamp, type Bounds3D, type CustomRoleSpec, type Vec3 } from './math.ts';
import { Param } from './param.svelte.ts';
import { smooth, type RateFunc } from '../motion/rate-functions.ts';
import { Shape, type RenderTier } from '../shapes/shape.svelte.ts';
import {
	DEFAULT_RUN_TIME,
	compileToTimeline,
	naturalDurationSec,
	sortSpecsByCompileOrder,
	type AnimSpec,
	type MotionTiming,
	type SceneTimingDefaults
} from './timeline.ts';

/** Engine-level binding associating a `Param` with a beat for scoped override blending & reset. */
export type BeatParamBinding =
	| Param
	| {
			param: Param;
			discrete?: boolean;
	  };

export type NormalizedBeatParam = {
	param: Param;
	discrete: boolean;
};

function normalizeBeatParam(binding: BeatParamBinding): NormalizedBeatParam {
	return binding instanceof Param
		? { param: binding, discrete: binding.defaultDiscrete }
		: {
				param: binding.param,
				discrete: Boolean(binding.discrete || binding.param.defaultDiscrete)
			};
}

/** Timed narration / caption / sound cue inside a beat. */
export type TimelineCue = {
	/** Offset in seconds from the start of the enclosing beat. */
	at: number;
	duration?: number;
	caption?: string;
	sound?: string;
};

export type BeatConfig = {
	/** Short timeline label (defaults to `id`). */
	label?: string;
	/** Relative pacing multiplier (`1` by default). */
	weight?: number;
	/** Optional `Param`s scoped to this beat for override blending & reset hygiene. */
	params?: readonly BeatParamBinding[];
	cues?: TimelineCue[];
};

export type BeatDef = Omit<BeatConfig, 'params'> & {
	id: string;
	label: string;
	weight: number;
	params: NormalizedBeatParam[];
	index: number;
	startMs: number;
	/** Cursor timestamp right after the beat's last `play()` (before trailing `wait()`). */
	settledMs: number;
	endMs: number;
};

export type ActiveCue = {
	beatId: string;
	caption?: string;
	sound?: string;
	startMs: number;
	endMs: number;
};

export type SceneOptions = {
	title: string;
	frameWidth?: number;
	frameHeight?: number;
	camera?: Partial<CameraPose>;
	defaults?: Partial<SceneTimingDefaults>;
	/** Optional lesson-defined named `ColorRole`s (`{ harmonic3: { dark: [r, g, b], paper?: [r, g, b] } }`). */
	roles?: Record<string, CustomRoleSpec>;
	/** Initial viewer fidelity tier (`'mobile' | 'desktop' | 'video'`, defaults to `'desktop'`). */
	renderTier?: RenderTier;
};

export class Scene {
	readonly title: string;
	readonly camera: Camera;
	readonly defaults: SceneTimingDefaults;
	readonly roles: Readonly<Record<string, CustomRoleSpec>>;

	readonly #shapes = new SignalCell<Shape[]>([]);
	readonly #beats = new SignalCell<BeatDef[]>([]);
	readonly #renderTier = new SignalCell<RenderTier>('desktop');
	get shapes(): Shape[] {
		return this.#shapes.value;
	}
	set shapes(v: Shape[]) {
		this.#shapes.value = v;
	}
	get beats(): BeatDef[] {
		return this.#beats.value;
	}
	set beats(v: BeatDef[]) {
		this.#beats.value = v;
	}
	get renderTier(): RenderTier {
		return this.#renderTier.value;
	}
	/** Updates active viewer `RenderTier` (`'mobile' | 'desktop' | 'video'`). */
	setRenderTier(tier: RenderTier): this {
		this.#renderTier.value = tier;
		return this;
	}
	readonly #idleHandlers: ((beatIdleSec: number, dtSec: number) => void)[] = [];

	/** Reactive timeline state read by UI components. */
	currentTimeMs = $state(0);
	beatIdleSec = $state(0);
	durationMs = $state(1000);
	activeBeatIndex = $state(0);

	readonly #timeline: Timeline;
	#cursorMs = 0;
	#built = false;
	#buildError: unknown = null;
	#authoringBeatId = '(setup)';
	#lastWallSec: number | null = null;
	#beatIdleSec = 0;
	#lastSeekMs = -1;
	#compiledStateAtMs: number | null = null;
	#compiledMinDirtyMs = Infinity;
	#activeParamBeatIndex: number | null = null;
	#playPreStepShifts: Map<Shape, Vec3> | null = null;

	constructor(options: SceneOptions) {
		this.title = options.title;
		this.camera = new Camera(options.frameWidth ?? 8.2, options.frameHeight ?? 6.8, options.camera);
		this.defaults = {
			runTime: options.defaults?.runTime ?? DEFAULT_RUN_TIME,
			ease: options.defaults?.ease ?? smooth
		};
		this.roles = options.roles ?? {};
		if (options.renderTier) {
			this.#renderTier.value = options.renderTier;
		}
		this.#timeline = createTimeline({ autoplay: false });
	}

	/** Optional subclass hook. */
	construct(): void {}

	build(): this {
		if (this.#buildError) throw this.#buildError;
		if (this.#built) return this;
		try {
			withCompileBatch(() => {
				this.construct();
				this.#closeCurrentBeat();
				for (const beat of this.beats) {
					if (beat.endMs <= beat.startMs) {
						this.#authoringBeatId = beat.id;
						throw new Error(
							`Beat "${beat.id}" has zero duration (no play() or wait() calls). Every beat must advance the timeline.`
						);
					}
				}
				this.beats = [...this.beats];
				this.durationMs = Math.max(1, this.#cursorMs, this.#timeline.duration);
				this.#timeline.reset();
				this.#timeline.init();
				for (const shape of this.shapes) {
					for (const node of shape.family()) {
						node.freezePivot();
					}
				}
			});
			flushCompileBatch();
			this.#built = true;
			this.#lastSeekMs = 0;
			this.seek(0);
		} catch (err) {
			this.#built = false;
			const wrapped = this.#wrapError(err, this.#authoringBeatId);
			this.#buildError = wrapped;
			throw wrapped;
		}
		return this;
	}

	#prepareCompileAt = (ms: number): void => {
		if (this.#compiledStateAtMs === ms && ms < this.#compiledMinDirtyMs) {
			const sec = ms / 1000;
			for (const shape of this.shapes) {
				shape.runUpdaters(sec, 0);
			}
			return;
		}
		if (this.#timeline.duration > 0) {
			if (
				this.#compiledStateAtMs === null ||
				ms < this.#compiledStateAtMs ||
				ms >= this.#compiledMinDirtyMs
			) {
				this.#timeline.reset();
			}
			if (ms > 0) {
				this.#timeline.seek(ms, true);
			}
		}
		const sec = ms / 1000;
		for (const shape of this.shapes) {
			shape.runUpdaters(sec, 0);
		}
		this.#compiledStateAtMs = ms;
		this.#compiledMinDirtyMs = Infinity;
	};

	#onCompileTweenAdded = (localStartMs: number, mutatedAtStart: boolean): void => {
		const dirtyFrom = mutatedAtStart ? localStartMs : localStartMs + 1e-6;
		if (dirtyFrom < this.#compiledMinDirtyMs) {
			this.#compiledMinDirtyMs = dirtyFrom;
		}
	};

	#wrapError(err: unknown, beatId: string): Error {
		const msg = err instanceof Error ? err.message : String(err);
		if (msg.includes(`[Scene "${this.title}"`)) {
			return err instanceof Error ? err : new Error(msg);
		}
		return new Error(`[Scene "${this.title}" · beat "${beatId}"] ${msg}`, {
			cause: err
		});
	}

	#assertUnbuilt(method: string): void {
		if (this.#built) {
			throw this.#wrapError(
				new Error(`Cannot call scene.${method}() after scene.build() has completed.`),
				this.#authoringBeatId
			);
		}
	}

	// ---- Authoring API ----

	add(...items: Shape[]): this {
		this.#assertUnbuilt('add');
		for (const item of items) {
			item.sceneRef = this;
		}
		withCompileBatch(() => {
			this.shapes = [...this.shapes, ...items];
		});
		return this;
	}

	/** Registers an ambient callback receiving `(beatIdleSec, dtSec)` measured smoothly from beat entry. */
	onIdle(fn: (beatIdleSec: number, dtSec: number) => void): this {
		this.#idleHandlers.push(fn);
		return this;
	}

	get hasIdleHandlers(): boolean {
		return this.#idleHandlers.length > 0;
	}

	/** Starts a named beat `[startMs, endMs)` keyed by unique string `id`. */
	beat(id: string, config: BeatConfig = {}): this {
		this.#assertUnbuilt('beat');
		if (!id || typeof id !== 'string') {
			throw this.#wrapError(new Error('Beat id must be a non-empty string.'), '(beat)');
		}
		if (this.beats.some((b) => b.id === id)) {
			throw this.#wrapError(new Error(`Duplicate beat id "${id}".`), id);
		}
		this.#closeCurrentBeat();
		this.#authoringBeatId = id;
		const index = this.beats.length;
		withCompileBatch(() => {
			this.beats = [
				...this.beats,
				{
					...config,
					id,
					label: config.label ?? id,
					weight: config.weight ?? 1,
					params: config.params ? config.params.map(normalizeBeatParam) : [],
					index,
					startMs: this.#cursorMs,
					settledMs: this.#cursorMs,
					endMs: this.#cursorMs
				}
			];
		});
		return this;
	}

	/** Associates `Param` bindings with an authored beat `id` (used by `defineStory`). */
	setBeatParams(beatId: string, params: readonly BeatParamBinding[]): this {
		const target = this.beats.find((b) => b.id === beatId);
		if (!target) {
			throw this.#wrapError(new Error(`Unknown beat id "${beatId}" in setBeatParams().`), beatId);
		}
		target.params = params.map(normalizeBeatParam);
		return this;
	}

	play(...args: (AnimSpec | { runTime?: number; rateFunc?: RateFunc | EasingParam })[]): this {
		this.#assertUnbuilt('play');
		try {
			return withCompileBatch(() => {
				const anims: AnimSpec[] = [];
				let opts: { runTime?: number; rateFunc?: RateFunc | EasingParam } = {};
				for (const arg of args) {
					if ('kind' in arg) anims.push(arg);
					else opts = arg;
				}
				if (anims.length === 0) return this;

				const startMs = this.#cursorMs;
				if (startMs === 0) {
					for (const shape of this.shapes) {
						for (const node of shape.family()) {
							void node.localPivot;
							node.resolveRestScale();
						}
					}
				}
				const stepRefSec =
					opts.runTime ??
					Math.max(...anims.map((a) => naturalDurationSec(a, this.defaults) + (a.delay ?? 0)));
				let maxEnd = startMs + Math.max(16, Math.round(stepRefSec * 1000));
				this.#prepareCompileAt(startMs);
				const preStepShifts = new Map<Shape, Vec3>();
				for (const root of this.shapes) {
					for (const node of root.family()) {
						preStepShifts.set(node, [node.shiftX, node.shiftY, node.shiftZ]);
					}
				}
				this.#playPreStepShifts = preStepShifts;
				const orderedAnims = sortSpecsByCompileOrder(anims);
				try {
					for (const anim of orderedAnims) {
						let childSpec = anim;
						let childTargetSec = opts.runTime;
						if (opts.runTime !== undefined && anim.delay) {
							const nat = naturalDurationSec(anim, this.defaults);
							const total = nat + anim.delay;
							const scale = total > 1e-6 ? opts.runTime / total : 1;
							childSpec = { ...anim, delay: anim.delay * scale };
							childTargetSec = nat * scale;
						}
						const end = compileToTimeline(
							this.#timeline,
							childSpec,
							startMs,
							this.defaults,
							childTargetSec,
							opts.rateFunc,
							this.#prepareCompileAt,
							stepRefSec,
							this.#onCompileTweenAdded
						);
						maxEnd = Math.max(maxEnd, end);
					}
				} finally {
					this.#playPreStepShifts = null;
				}
				this.#cursorMs = maxEnd;
				this.#prepareCompileAt(this.#cursorMs);
				const currBeat = this.beats[this.beats.length - 1];
				if (currBeat) currBeat.settledMs = maxEnd;
				return this;
			});
		} catch (err) {
			throw this.#wrapError(err, this.#authoringBeatId);
		}
	}

	wait(seconds = 0.45): this {
		this.#assertUnbuilt('wait');
		const startMs = this.#cursorMs;
		const ms = Math.max(16, Math.round(seconds * 1000));
		this.#timeline.add({ hold: 0 }, { hold: 1, duration: ms, ease: 'linear' }, startMs);
		this.#cursorMs += ms;
		return this;
	}

	/** Animates the 3D camera pose explicitly (ignoring `undefined` fields). */
	moveCamera(pose: Partial<CameraPose>, opts: MotionTiming = {}): AnimSpec {
		const cleanPose: Partial<CameraPose> = {};
		for (const [k, v] of Object.entries(pose) as [keyof CameraPose, number | undefined][]) {
			if (v !== undefined) cleanPose[k] = v;
		}
		return {
			kind: 'tween',
			label: 'moveCamera',
			target: this.camera,
			props: cleanPose,
			...opts
		};
	}

	/**
	 * Points and zooms the camera automatically to frame `targets` inside the safe frustum.
	 * Reads `targets`' bounds at the start of the step; pass an explicit `Bounds3D` box if
	 * `targets` also move or grow within the same `play()` step.
	 */
	frameCamera(
		targets: Shape | readonly Shape[] | Bounds3D,
		opts: MotionTiming & { padding?: number; yaw?: number; pitch?: number } = {}
	): AnimSpec {
		try {
			this.camera.validateTargets(targets);
		} catch (err) {
			throw this.#wrapError(err, this.#authoringBeatId);
		}
		return {
			kind: 'tween',
			label: 'frameCamera',
			target: this.camera,
			compileOrder: 2,
			props: (localStartMs: number) => {
				const shapeList: Shape[] =
					'min' in (targets as object)
						? []
						: Array.isArray(targets)
							? [...targets]
							: [targets as Shape];
				return Shape.withRestingTransforms(shapeList, localStartMs, this.#playPreStepShifts, () =>
					this.camera.poseForTargets(targets, {
						padding: opts.padding,
						yaw: opts.yaw,
						pitch: opts.pitch
					})
				);
			},
			...opts
		};
	}

	// ---- Readouts, Tinkering Hygiene & Single `seek(ms)` Clock ----

	get progress(): number {
		return this.durationMs > 0 ? clamp(this.currentTimeMs / this.durationMs, 0, 1) : 0;
	}

	get activeBeat(): BeatDef | undefined {
		return this.beats[this.activeBeatIndex];
	}

	get activeBeatId(): string {
		return this.activeBeat?.id ?? '';
	}

	beatById(id: string): BeatDef | undefined {
		return this.beats.find((b) => b.id === id);
	}

	/** Resolves active narration/caption cue at `currentTimeMs` (#31). */
	get activeCue(): ActiveCue | null {
		const beat = this.activeBeat;
		if (!beat?.cues?.length) return null;
		for (let i = 0; i < beat.cues.length; i++) {
			const c = beat.cues[i];
			const startMs = beat.startMs + c.at * 1000;
			const nextStart =
				i + 1 < beat.cues.length ? beat.startMs + beat.cues[i + 1].at * 1000 : beat.endMs;
			const endMs = c.duration !== undefined ? startMs + c.duration * 1000 : nextStart;
			const isFinal = i === beat.cues.length - 1 && endMs >= this.durationMs;
			const inCue =
				endMs <= startMs
					? Math.abs(this.currentTimeMs - startMs) < 1e-3
					: isFinal
						? this.currentTimeMs >= startMs && this.currentTimeMs <= endMs
						: this.currentTimeMs >= startMs && this.currentTimeMs < endMs;
			if (inCue) {
				return {
					beatId: beat.id,
					caption: c.caption,
					sound: c.sound,
					startMs,
					endMs
				};
			}
		}
		return null;
	}

	/** Re-runs all shape updaters at `currentTimeMs` (call after live `Param.tinker(...)` edits). */
	refresh(): void {
		const activeId = this.activeBeat?.id ?? '(refresh)';
		try {
			const secTime = this.currentTimeMs / 1000;
			for (const shape of this.shapes) {
				shape.runUpdaters(secTime, this.#beatIdleSec);
			}
		} catch (err) {
			throw this.#wrapError(err, activeId);
		}
	}

	/**
	 * Applies beat-scoped `Param` override weights (`1` when active, `(0..1)` while unwinding,
	 * `0` outside — clearing `overrideValue` once weight reaches `0`).
	 * Handles `Param`s shared across multiple beats by collecting the active beat's `Param` set first.
	 */
	applyBeatParams(beatIndex: number | null, weight: number): void {
		const w = clamp(Number.isFinite(weight) ? weight : 0, 0, 1);
		const prevBeatIdx = this.#activeParamBeatIndex;
		const nextBeatIdx = beatIndex !== null && w > 0 ? beatIndex : null;
		const switchedDirectly =
			prevBeatIdx !== null && nextBeatIdx !== null && prevBeatIdx !== nextBeatIdx;
		this.#activeParamBeatIndex = nextBeatIdx;

		const activeParams = new Set<Param>();

		if (nextBeatIdx !== null) {
			const bindings = this.beats[nextBeatIdx]?.params ?? [];
			for (const { param, discrete } of bindings) {
				if (switchedDirectly && param.hasRawOverride) {
					param.reset();
				}
				activeParams.add(param);
				param.activeDiscrete = discrete;
				param.tinkerWeight = w;
			}
		}

		for (let i = 0; i < this.beats.length; i++) {
			const bindings = this.beats[i].params;
			if (!bindings?.length) continue;
			for (const { param } of bindings) {
				if (activeParams.has(param)) continue;
				param.activeDiscrete = param.defaultDiscrete;
				if (param.hasRawOverride) {
					param.reset();
				}
				param.tinkerWeight = 0;
			}
		}
		this.refresh();
	}

	/**
	 * The single deterministic timeline clock entry point:
	 *  - Seeks the Anime.js v4 `Timeline` to `targetMs` (calling `reset()` on backward jumps
	 *    so multi-tween gaps always reset cleanly).
	 *  - Evaluates active beat via `opts.beatIndex` (when supplied by a player holding a beat's
	 *    settled end frame) or `[startMs, endMs)`.
	 *  - Beat-scoped `Param` overrides are managed via `applyBeatParams(...)`.
	 */
	seek(targetMs: number, opts?: { beatIndex?: number; skipRefresh?: boolean }): void {
		if (!Number.isFinite(targetMs)) {
			throw new Error(
				`Scene.seek() requires a finite timestamp in milliseconds (got ${targetMs}).`
			);
		}
		if (!this.#built) this.build();
		const ms = clamp(targetMs, 0, this.durationMs);
		const prevIdx = this.activeBeatIndex;
		const timeChanged = this.#lastSeekMs < 0 || Math.abs(ms - this.#lastSeekMs) > 1e-4;

		// Active beat rule: explicit `opts.beatIndex`, else `[startMs, endMs)` (`<= durationMs` on final beat; `-1` before Beat 0)
		const last = this.beats.length - 1;
		let active = last >= 0 && ms < this.beats[0].startMs ? -1 : 0;
		if (opts?.beatIndex !== undefined && last >= 0) {
			active = clamp(opts.beatIndex, 0, last);
		} else if (active >= 0) {
			for (let i = 0; i <= last; i++) {
				const b = this.beats[i];
				const inSpan = i < last ? ms >= b.startMs && ms < b.endMs : ms >= b.startMs;
				if (inSpan) {
					active = i;
					break;
				}
			}
		}

		// Only clear ambient `onIdle` state when idle was actually active (`hadIdle`)
		const hadIdle = this.#beatIdleSec > 0 || this.#lastWallSec !== null;
		const willResetIdle = hadIdle && (active !== prevIdx || timeChanged);
		if (willResetIdle) {
			this.#beatIdleSec = 0;
			this.#lastWallSec = null;
			this.beatIdleSec = 0;
			for (const shape of this.shapes) {
				for (const node of shape.family()) {
					node.idleRotAngle = 0;
				}
			}
		}

		withCompileBatch(() => {
			if (this.#lastSeekMs < 0 || ms < this.#lastSeekMs) {
				this.#timeline.reset();
			}
			this.#timeline.seek(ms);
			if (willResetIdle && this.#idleHandlers.length > 0) {
				// Replay `onIdle(0, 0)` with fresh `Param`s at `ms`, then re-apply completed timeline tweens
				for (const fn of this.#idleHandlers) {
					fn(0, 0);
				}
				this.#timeline.reset();
				this.#timeline.seek(ms);
			}
		});
		flushCompileBatch();
		this.#lastSeekMs = ms;
		this.currentTimeMs = ms;
		this.activeBeatIndex = active;
		if (!opts?.skipRefresh) {
			this.refresh();
		}
	}

	/** Separate ambient channel measured smoothly from beat entry while playback is paused. */
	tickIdle(wallSec: number): void {
		const rawDt = this.#lastWallSec === null ? 0 : wallSec - this.#lastWallSec;
		const dt = rawDt > 0 && rawDt < 0.25 ? rawDt : 0;
		this.#lastWallSec = wallSec;
		this.#beatIdleSec += dt;
		this.beatIdleSec = this.#beatIdleSec;
		for (const fn of this.#idleHandlers) {
			fn(this.#beatIdleSec, dt);
		}
		const secTime = this.currentTimeMs / 1000;
		for (const shape of this.shapes) {
			shape.runUpdaters(secTime, this.#beatIdleSec);
		}
	}

	#closeCurrentBeat(): void {
		const prev = this.beats[this.beats.length - 1];
		if (prev) prev.endMs = this.#cursorMs;
	}
}
