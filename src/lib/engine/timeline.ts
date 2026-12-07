/**
 * Declarative Animation Spec & Anime.js v4 `Timeline` Compiler.
 *
 * Compiles all motion specs directly onto an Anime.js v4 `Timeline` (`tl.add(...)`):
 *  - Advances the in-progress timeline to `localStartMs` before resolving dynamic `props()`,
 *    promoting scalar targets to explicit `[fromAtStart, to]` tuples so Anime.js `reset()`
 *    never clobbers chained motions.
 *  - Fits staggered/parallel/sequential groups cleanly to explicit `runTime` while preserving
 *    explicit child `rateFunc`s and combining `window` + `delay`.
 */
import type { EasingParam, Timeline } from 'animejs';
import { clamp } from './math.ts';
import { smooth, toAnimeEase, toReturnWave, type RateFunc } from './rate-functions.ts';

export const DEFAULT_RUN_TIME = 1.0;

export type SceneTimingDefaults = {
	runTime: number;
	ease: RateFunc | EasingParam;
};

export type MotionTiming = {
	runTime?: number;
	rateFunc?: RateFunc | EasingParam;
	delay?: number;
	/** Optional normalized sub-window `[start, end]` (`0..1`) within the enclosing `play()` step. */
	window?: [number, number];
};

export type TweenSpec = MotionTiming & {
	kind: 'tween';
	label: string;
	target: Record<string, any>;
	props:
		| Record<string, any>
		| ((localStartMs: number, durationMs: number) => Record<string, any>);
	/** Fallback easing used when neither `spec.rateFunc` nor an enclosing group/play `rateFunc` is provided. */
	defaultRateFunc?: RateFunc | EasingParam;
	/** Enforces a `0 -> 1 -> 0` return-to-baseline wave (`pulse`, `indicate`) even when `play()` passes a monotonic `rateFunc`. */
	returnToStart?: boolean;
	/** Optional oscillatory wave `u => value` (`wiggle`) whose time argument `u` is shaped by `rateFunc`. */
	waveFn?: RateFunc;
	/** Set when `props` returns explicit `[from, to]` tuples already captured from an earlier prepare step. */
	skipPrepare?: boolean;
};

export type GroupSpec = MotionTiming & {
	kind: 'group';
	label: string;
	animations: AnimSpec[];
	lagRatio: number;
};

export type AnimSpec = TweenSpec | GroupSpec;

/** Computes the unscaled natural duration (seconds) of an `AnimSpec`. */
export function naturalDurationSec(spec: AnimSpec, defaults: SceneTimingDefaults): number {
	if (spec.runTime !== undefined) return spec.runTime;
	if (spec.kind === 'tween') return defaults.runTime;
	if (spec.animations.length === 0) return 0;

	let cursor = 0;
	let maxEnd = 0;
	for (const child of spec.animations) {
		const childSpan = naturalDurationSec(child, defaults) + (child.delay ?? 0);
		maxEnd = Math.max(maxEnd, cursor + childSpan);
		cursor += childSpan * spec.lagRatio;
	}
	return maxEnd > 0 ? maxEnd : defaults.runTime;
}

export function compileToTimeline(
	tl: Timeline,
	spec: AnimSpec,
	startMs: number,
	defaults: SceneTimingDefaults = { runTime: DEFAULT_RUN_TIME, ease: smooth },
	targetRunTimeSec?: number,
	inheritedGroupEase?: RateFunc | EasingParam,
	prepareAtMs?: (ms: number) => void,
	windowRefSec?: number,
	onTweenAdded?: (localStartMs: number, mutatedAtStart: boolean) => void
): number {
	let localStartMs = startMs;
	let requestedDurSec = targetRunTimeSec ?? spec.runTime;

	if (spec.window) {
		const w0 = clamp(spec.window[0], 0, 1);
		const w1 = clamp(spec.window[1], w0 + 0.001, 1);
		const referenceSec = windowRefSec ?? targetRunTimeSec ?? spec.runTime ?? defaults.runTime;
		const stepMs = Math.max(16, Math.round(referenceSec * 1000));
		localStartMs = startMs + Math.round(w0 * stepMs);
		requestedDurSec = ((w1 - w0) * stepMs) / 1000;
	}

	if (spec.delay) {
		localStartMs += Math.round(spec.delay * 1000);
	}

	if (spec.kind === 'tween') {
		const minDurMs = spec.window || targetRunTimeSec !== undefined ? 4 : 16;
		const durMs = Math.max(minDurMs, Math.round((requestedDurSec ?? defaults.runTime) * 1000));
		const rawEase = spec.rateFunc ?? inheritedGroupEase ?? spec.defaultRateFunc ?? defaults.ease;
		const ease: EasingParam = spec.waveFn
			? (t: number) => {
					if (t <= 0 || t >= 1) return 0;
					const u =
						typeof rawEase === 'function' && Math.abs(rawEase(1) - 1) < 1e-3
							? rawEase(t)
							: t;
					return spec.waveFn!(u);
				}
			: spec.returnToStart
				? toReturnWave(rawEase)
				: toAnimeEase(rawEase);

		const isDynamicProps = typeof spec.props === 'function';
		const needsTargetRead =
			!spec.skipPrepare &&
			(isDynamicProps || Object.values(spec.props).some((v) => typeof v === 'number'));
		if (needsTargetRead) {
			prepareAtMs?.(localStartMs);
		}
		const rawProps = isDynamicProps
			? (spec.props as (s: number, d: number) => Record<string, any>)(localStartMs, durMs)
			: spec.props;

		// Validate target property names and promote scalar numeric targets to explicit
		// `[valueAtStartMs, to]` tuples so `tl.reset()` + `tl.init()` never clobbers chained motions.
		const CALLBACK_KEYS = new Set(['onBegin', 'onUpdate', 'onRender', 'onComplete']);
		const explicitProps: Record<string, any> = {};
		let mutatedAtStart = isDynamicProps;
		for (const [key, val] of Object.entries(rawProps)) {
			if (val === undefined) continue;
			if (CALLBACK_KEYS.has(key)) {
				mutatedAtStart = true;
			} else if (!(key in spec.target)) {
				const targetName =
					typeof spec.target?.name === 'string'
						? spec.target.name
						: typeof spec.target?.label === 'string'
							? spec.target.label
							: spec.label;
				throw new Error(`Unknown property "${key}" in tween "${spec.label}" on ${targetName}.`);
			}
			if (typeof val === 'number' && typeof spec.target[key] === 'number') {
				explicitProps[key] = [spec.target[key], val];
			} else {
				if (Array.isArray(val) && val.length >= 1 && spec.target[key] !== val[0]) {
					mutatedAtStart = true;
				}
				explicitProps[key] = val;
			}
		}

		tl.add(
			spec.target,
			{
				...explicitProps,
				duration: durMs,
				ease
			},
			localStartMs
		);
		onTweenAdded?.(localStartMs, mutatedAtStart);
		return localStartMs + durMs;
	}

	const count = spec.animations.length;
	if (count === 0) return localStartMs;

	const natSpan = naturalDurationSec(
		{ ...spec, runTime: undefined },
		defaults
	);
	const scaleFactor =
		requestedDurSec !== undefined && natSpan > 1e-6 ? requestedDurSec / natSpan : 1;
	const nextGroupEase = spec.rateFunc ?? inheritedGroupEase;

	let cursorOffsetMs = 0;
	const groupSpanSec = requestedDurSec ?? natSpan;
	let maxEndMs = localStartMs + Math.round(groupSpanSec * 1000);

	const orderedChildren =
		spec.lagRatio === 0
			? [
					...spec.animations.filter((a) => !(a.kind === 'tween' && a.label === 'frameCamera')),
					...spec.animations.filter((a) => a.kind === 'tween' && a.label === 'frameCamera')
				]
			: spec.animations;

	for (const child of orderedChildren) {
		const childNatSec = naturalDurationSec(child, defaults);
		const childTargetSec = childNatSec * scaleFactor;
		const scaledDelaySec = (child.delay ?? 0) * scaleFactor;
		const scaledChild: AnimSpec =
			child.delay !== undefined && scaleFactor !== 1
				? { ...child, delay: scaledDelaySec }
				: child;
		const childStartMs = localStartMs + Math.round(cursorOffsetMs);

		const end = compileToTimeline(
			tl,
			scaledChild,
			childStartMs,
			defaults,
			childTargetSec,
			nextGroupEase,
			prepareAtMs,
			spec.lagRatio === 0 ? groupSpanSec : childTargetSec,
			onTweenAdded
		);
		maxEndMs = Math.max(maxEndMs, end);
		cursorOffsetMs += (childTargetSec + scaledDelaySec) * 1000 * spec.lagRatio;
	}
	return maxEndMs;
}
