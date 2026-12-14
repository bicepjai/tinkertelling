/**
 * Plain-English Tinkertelling Motion Verbs:
 * `draw`, `erase`, `drawThenFill`, `fadeIn`, `fadeOut`, `morph`, `replace`,
 * `transformMatching`, `recolor`, `restore`, `rotate`, `growFrom`, `moveAlong`,
 * `setWireframe`, `pulse`, `flash`, `parallel`, `sequence`, and `stagger`.
 *
 * Notice:
 *  - Lifecycle visibility uses `shape.presence` (`0..1`), leaving `shape.opacity`
 *    intact for material translucency.
 *  - `morph` works uniformly on both multi-piece `Curve`s and 3D `Surface`s.
 *  - `rotate` composes arbitrary multi-axis 3D rotations via quaternions.
 *  - `recolor`, `restore`, and `transformMatching` stay 100% scrub-safe.
 *  - `moveAlong` is strictly scoped to its `[startMs, endMs]` window.
 */
import { Curve } from '../shapes/curve.svelte.ts';
import {
	OUT,
	conjQuat,
	lenVec,
	lerp,
	lerpVec,
	mulQuat,
	quatToAxisAngle,
	subVec,
	type ColorRole,
	type PathInput,
	type Quat,
	type Vec3
} from '../core/math.ts';
import { Param } from '../core/param.svelte.ts';
import { linear, smooth, type RateFunc } from './rate-functions.ts';
import {
	Group,
	Shape,
	resolvePoint,
	type ColorTarget,
	type MorphStepOptions,
	type MorphTierOptions,
	type MorphableShape,
	type SavedShapeState
} from '../shapes/shape.svelte.ts';
import { Solid, Surface } from '../shapes/surface.svelte.ts';
import { onceAtStart, type AnimSpec, type MotionTiming, type TweenSpec } from '../core/timeline.ts';

function progressStep(
	label: string,
	opts: MotionTiming & {
		min?: number;
		max?: number;
		defaultRateFunc?: RateFunc;
		returnToStart?: boolean;
		waveFn?: (u: number) => number;
	},
	setup: (progress: Param, localStartMs: number, durationMs: number) => void
): TweenSpec {
	const { min = 0, max = 1, returnToStart, waveFn, ...timing } = opts;
	const progress = new Param(0, { label, min, max });
	return {
		kind: 'tween',
		label,
		target: progress,
		returnToStart,
		waveFn,
		props: onceAtStart(label, (localStartMs, durMs) => {
			setup(progress, localStartMs, durMs);
			return { baseValue: [0, 1] };
		}),
		...timing
	};
}

function pushRotationTo(shape: Shape, targetLocalQuat: Quat, progress: Param, about?: Vec3): void {
	const qDelta = mulQuat(targetLocalQuat, conjQuat(shape.timelineQuat));
	const { axis, angleRad } = quatToAxisAngle(qDelta);
	if (Math.abs(angleRad) > 1e-6) {
		shape.rotSteps.push({ axis, angleRad, progress, about });
	}
}

function isSameMorphablePair(a: Shape, b: Shape): a is Curve | Surface {
	return (
		(a instanceof Curve && b instanceof Curve) || (a instanceof Surface && b instanceof Surface)
	);
}

// ---- Creation & Presence ----

/** Progressively draws a `Curve` from start to end (`presence: 0 -> 1`, `drawEnd: 0 -> 1`). */
export function draw(curve: Curve, opts: MotionTiming = {}): AnimSpec {
	return {
		kind: 'group',
		label: `draw(${curve.name})`,
		lagRatio: 0,
		runTime: opts.runTime,
		rateFunc: opts.rateFunc,
		window: opts.window,
		delay: opts.delay,
		animations: [
			{
				kind: 'tween',
				label: `draw.presence(${curve.name})`,
				target: curve,
				props: { presence: [0, 1] },
				window: [0, 0.08],
				rateFunc: linear
			},
			{
				kind: 'tween',
				label: `draw.stroke(${curve.name})`,
				target: curve,
				props: { drawEnd: [0, 1] },
				rateFunc: opts.rateFunc
			}
		]
	};
}

/** Erases a `Curve` back to zero length and clears its `presence`. */
export function erase(curve: Curve, opts: MotionTiming = {}): AnimSpec {
	const total = opts.runTime ?? 0.8;
	return {
		...sequence(
			{
				kind: 'tween',
				label: `erase.stroke(${curve.name})`,
				target: curve,
				props: { drawEnd: 0 },
				runTime: total * 0.92,
				rateFunc: opts.rateFunc
			},
			{
				kind: 'tween',
				label: `erase.presence(${curve.name})`,
				target: curve,
				props: { presence: 0 },
				runTime: Math.max(0.04, total * 0.08),
				rateFunc: linear
			}
		),
		runTime: opts.runTime,
		rateFunc: opts.rateFunc,
		window: opts.window,
		delay: opts.delay
	};
}

/** Draws a closed curve's border, then fades in its interior fill. */
export function drawThenFill(curve: Curve, fillOpacity = 0.25, opts: MotionTiming = {}): AnimSpec {
	const total = opts.runTime ?? 1.2;
	return {
		...sequence(draw(curve, { runTime: total * 0.65, rateFunc: opts.rateFunc }), {
			kind: 'tween',
			label: `fill(${curve.name})`,
			target: curve,
			props: { fillOpacity: [0, fillOpacity] },
			runTime: total * 0.35,
			rateFunc: opts.rateFunc
		}),
		runTime: opts.runTime,
		rateFunc: opts.rateFunc,
		window: opts.window,
		delay: opts.delay
	};
}

/**
 * Writes a `Formula`, `Group` of curves, or single `Curve` onto the stage:
 * traces each glyph's vector outline (`drawEnd: 0 -> 1`), fills its interior (`fillOpacity: 0 -> rest`),
 * and tapers the temporary outline stroke back to its resting width, staggered left-to-right.
 * Note: `opts.fillOpacity` applies only to closed curves (`defaultClosed`); open lines/arcs
 * inside a group remain stroke-only.
 */
export function write(
	target: Shape,
	opts: MotionTiming & { lagRatio?: number; outlineWidth?: number; fillOpacity?: number } = {}
): AnimSpec {
	const outlineW = opts.outlineWidth ?? 1.55;
	const subgroups =
		target instanceof Group ? target.family().filter((s): s is Group => s instanceof Group) : [];
	const leaves =
		target instanceof Curve
			? [target]
			: target.family().filter((s): s is Curve => s instanceof Curve);

	if (leaves.length === 0) {
		return fadeIn(target, opts);
	}

	const n = leaves.length;
	const lag = n > 1 ? (opts.lagRatio ?? Math.min(0.14, 2.4 / n)) : 0;
	const unitSpan = 1 / (1 + (n - 1) * lag);
	const animations: AnimSpec[] = [];

	let capturedAll = false;
	const groupInitPresence = new Map<Group, number>();
	const glyphRest = new Map<
		Curve,
		{ initFill: number; restFill: number; restStroke: number; initPresence: number }
	>();
	const captureAllAtStart = () => {
		if (capturedAll) return;
		capturedAll = true;
		for (const grp of subgroups) {
			groupInitPresence.set(grp, grp.presence);
		}
		for (const glyph of leaves) {
			const initFill = glyph.fillOpacity;
			const canApplyFillOpt = glyph.defaultClosed || initFill > 1e-4;
			const restFill =
				opts.fillOpacity !== undefined && canApplyFillOpt ? opts.fillOpacity : initFill;
			glyphRest.set(glyph, {
				initFill,
				restFill,
				restStroke: glyph.strokeWidth,
				initPresence: glyph.presence
			});
		}
	};

	const guardWriteReuse = onceAtStart(`write(${target.name})`, captureAllAtStart);
	let guardAttached = false;

	subgroups.forEach((grp, gIdx) => {
		const isFirst = !guardAttached;
		guardAttached = true;
		animations.push({
			kind: 'tween',
			label: `write.group(${grp.name})`,
			target: grp,
			skipPrepare: gIdx > 0,
			props: () => {
				if (isFirst) guardWriteReuse(0, 0);
				else captureAllAtStart();
				return { presence: [groupInitPresence.get(grp) ?? grp.presence, 1] };
			},
			window: [0, 0.02],
			rateFunc: linear
		});
	});

	leaves.forEach((glyph, idx) => {
		const s = idx * lag * unitSpan;
		const e = Math.min(1, s + unitSpan);
		const span = Math.max(1e-3, e - s);
		const drawEndWin = s + span * 0.55;
		const fillStartWin = drawEndWin;
		const taperStartWin = s + span * 0.68;

		const shouldAnimateFill = (initFill: number) =>
			(opts.fillOpacity !== undefined && (glyph.defaultClosed || initFill > 1e-4)) ||
			initFill > 1e-4;

		const isFirst = !guardAttached;
		guardAttached = true;
		animations.push({
			kind: 'tween',
			label: `write.presence(${glyph.name})`,
			target: glyph,
			skipPrepare: subgroups.length > 0 || idx > 0,
			props: () => {
				if (isFirst) guardWriteReuse(0, 0);
				else captureAllAtStart();
				const r = glyphRest.get(glyph)!;
				return { presence: [r.initPresence, 1] };
			},
			window: [0, 0.02],
			rateFunc: linear
		});

		if (s > 1e-4) {
			animations.push({
				kind: 'tween',
				label: `write.wait(${glyph.name})`,
				target: glyph,
				skipPrepare: true,
				props: () => {
					const r = glyphRest.get(glyph)!;
					return shouldAnimateFill(r.initFill)
						? { drawEnd: [0, 0], fillOpacity: [0, 0], strokeWidth: [0, 0] }
						: { drawEnd: [0, 0], strokeWidth: [0, 0] };
				},
				window: [0, s],
				rateFunc: linear
			});
		} else {
			animations.push({
				kind: 'tween',
				label: `write.preFill(${glyph.name})`,
				target: glyph,
				skipPrepare: true,
				props: () => {
					const r = glyphRest.get(glyph)!;
					return shouldAnimateFill(r.initFill) ? { fillOpacity: [0, 0] } : {};
				},
				window: [0, fillStartWin],
				rateFunc: linear
			});
		}

		animations.push(
			{
				kind: 'tween',
				label: `write.trace(${glyph.name})`,
				target: glyph,
				skipPrepare: true,
				props: { drawEnd: [0, 1] },
				window: [s, drawEndWin]
			},
			{
				kind: 'tween',
				label: `write.strokeHold(${glyph.name})`,
				target: glyph,
				skipPrepare: true,
				props: () => {
					const r = glyphRest.get(glyph)!;
					const peak = Math.max(outlineW, r.restStroke);
					return { strokeWidth: [peak, peak] };
				},
				window: [s, taperStartWin],
				rateFunc: linear
			},
			{
				kind: 'tween',
				label: `write.strokeTaper(${glyph.name})`,
				target: glyph,
				skipPrepare: true,
				props: () => {
					const r = glyphRest.get(glyph)!;
					const peak = Math.max(outlineW, r.restStroke);
					return { strokeWidth: [peak, r.restStroke] };
				},
				window: [taperStartWin, e]
			},
			{
				kind: 'tween',
				label: `write.fill(${glyph.name})`,
				target: glyph,
				skipPrepare: true,
				props: () => {
					const r = glyphRest.get(glyph)!;
					return shouldAnimateFill(r.initFill) ? { fillOpacity: [0, r.restFill] } : {};
				},
				window: [fillStartWin, e]
			}
		);
	});

	return {
		kind: 'group',
		label: `write(${target.name})`,
		lagRatio: 0,
		runTime: opts.runTime ?? Math.min(2.2, Math.max(0.75, 0.45 + n * 0.06)),
		rateFunc: opts.rateFunc,
		window: opts.window,
		delay: opts.delay,
		animations
	};
}

export function fadeIn(
	shape: Shape,
	opts: MotionTiming & { shift?: Vec3; targetPresence?: number } = {}
): AnimSpec {
	return {
		kind: 'tween',
		label: `fadeIn(${shape.name})`,
		target: shape,
		props: () => {
			const p: Record<string, any> = { presence: [0, opts.targetPresence ?? 1] };
			const [dx, dy, dz] = opts.shift ?? [0, 0, 0];
			const sx = shape.shiftX;
			const sy = shape.shiftY;
			const sz = shape.shiftZ;
			if (sx !== 0 || dx !== 0) p.shiftX = [sx - dx, 0];
			if (sy !== 0 || dy !== 0) p.shiftY = [sy - dy, 0];
			if (sz !== 0 || dz !== 0) p.shiftZ = [sz - dz, 0];
			return p;
		},
		...opts
	};
}

export function fadeOut(shape: Shape, opts: MotionTiming & { shift?: Vec3 } = {}): AnimSpec {
	if (!opts.shift) {
		return {
			kind: 'tween',
			label: `fadeOut(${shape.name})`,
			target: shape,
			props: () => ({ presence: [shape.presence, 0] }),
			...opts
		};
	}

	const [dx, dy, dz] = opts.shift;
	const label = `fadeOut(${shape.name})`;
	let preShift: Vec3 = [0, 0, 0];
	return {
		kind: 'group',
		label,
		lagRatio: 0,
		runTime: opts.runTime,
		rateFunc: opts.rateFunc,
		delay: opts.delay,
		window: opts.window,
		animations: [
			{
				kind: 'tween',
				label: `fadeOut.glide(${shape.name})`,
				target: shape,
				props: onceAtStart(label, () => {
					preShift = [shape.shiftX, shape.shiftY, shape.shiftZ];
					return {
						presence: [shape.presence, 0],
						shiftX: [preShift[0], preShift[0] + dx],
						shiftY: [preShift[1], preShift[1] + dy],
						shiftZ: [preShift[2], preShift[2] + dz]
					};
				}),
				window: [0, 0.95],
				rateFunc: opts.rateFunc
			},
			{
				kind: 'tween',
				label: `fadeOut.resetShift(${shape.name})`,
				target: shape,
				skipPrepare: true,
				props: () => ({
					shiftX: [preShift[0] + dx, 0],
					shiftY: [preShift[1] + dy, 0],
					shiftZ: [preShift[2] + dz, 0]
				}),
				window: [0.97, 1.0],
				rateFunc: linear
			}
		]
	};
}

// ---- Morphing, Replacement & Spatial Motion ----

export type MorphOptions = MotionTiming & MorphStepOptions;

function morphToTargetTween(
	label: string,
	src: Curve | Surface,
	dst: Curve | Surface,
	opts: MorphOptions,
	onStart?: () => void
): TweenSpec {
	return {
		kind: 'tween',
		label,
		target: src,
		props: onceAtStart(label, () => {
			onStart?.();
			const fromIdx = (src as MorphableShape<any>).pushMorphToShape(
				dst as MorphableShape<any>,
				opts
			);
			return { morphCursor: [fromIdx, fromIdx + 1] };
		}),
		window: [0, 0.92],
		rateFunc: opts.rateFunc
	};
}

/** Morphs a `Curve` into a new `PathInput` generator, or a `Surface` into a new `U x V` grid. */
export function morph(curve: Curve, nextForm: () => PathInput, opts?: MorphOptions): AnimSpec;
export function morph(surface: Surface, nextGrid: () => Vec3[][], opts?: MorphOptions): AnimSpec;
export function morph(
	target: Curve | Surface,
	nextFn: (() => PathInput) | (() => Vec3[][]),
	opts: MorphOptions = {}
): AnimSpec {
	const label = `morph(${target.name})`;
	return {
		kind: 'tween',
		label,
		target,
		props: onceAtStart(label, () => {
			const fromIdx = (target as MorphableShape<any>).pushMorphForm(nextFn, opts);
			return { morphCursor: [fromIdx, fromIdx + 1] };
		}),
		...opts
	};
}

/**
 * Replaces `fromShape` with `toShape` in a single step:
 *  - If both are `Curve`s (or both are `Surface`s), snapshots `toShape` at step start time,
 *    geometrically morphs `fromShape` into `toShape`, swaps `presence`, and resets `fromShape`'s
 *    pre-step `morphCursor` while off-stage so round-trips (`A -> B -> A`) never recurse or drift.
 *  - Otherwise performs a synchronized cross-dissolve on `presence`.
 */
export function replace(fromShape: Shape, toShape: Shape, opts: MorphOptions = {}): AnimSpec {
	if (isSameMorphablePair(fromShape, toShape)) {
		let preCursor = 0;
		const dst = toShape as Curve | Surface;
		return {
			kind: 'group',
			label: `replace(${fromShape.name}->${toShape.name})`,
			lagRatio: 0,
			runTime: opts.runTime ?? 0.9,
			window: opts.window,
			delay: opts.delay,
			animations: [
				{
					kind: 'tween',
					label: `replace.holdDst(${toShape.name})`,
					target: toShape,
					props: { presence: [0, 0] },
					window: [0, 0.92],
					rateFunc: linear
				},
				morphToTargetTween(
					`replace(${fromShape.name}->${toShape.name})`,
					fromShape,
					dst,
					opts,
					() => {
						preCursor = fromShape.morphCursor;
					}
				),
				{
					kind: 'tween',
					label: `replace.hide(${fromShape.name})`,
					target: fromShape,
					props: { presence: 0 },
					window: [0.92, 0.96],
					rateFunc: linear
				},
				{
					kind: 'tween',
					label: `replace.show(${toShape.name})`,
					target: toShape,
					props: { presence: [0, 1] },
					window: [0.92, 0.96],
					rateFunc: linear
				},
				{
					kind: 'tween',
					label: `replace.reset(${fromShape.name})`,
					target: fromShape,
					props: () => ({ morphCursor: preCursor }),
					window: [0.96, 1.0],
					rateFunc: linear
				}
			]
		};
	}

	return {
		...parallel(fadeOut(fromShape), fadeIn(toShape)),
		...opts
	};
}

/** Rotates `shape` by `angleRad` around `axis`, scoped to this step's `about` pivot (or `localPivot`). */
export function rotate(
	shape: Shape,
	angleRad: number,
	opts: MotionTiming & { axis?: Vec3; about?: Vec3 } = {}
): AnimSpec {
	const { axis = OUT, about, ...timing } = opts;
	if (lenVec(axis) < 1e-9) {
		throw new Error('Rotation axis must be a non-zero 3D vector.');
	}
	return progressStep(`rotate(${shape.name})`, timing, (progress) => {
		let localAbout: Vec3 | undefined;
		if (about !== undefined) {
			shape.excursion?.clearRot();
			localAbout = subVec(shape.unwarpInParent(about), shape.position);
		} else {
			localAbout = shape.excursion?.consumeRotStepAbout(axis, angleRad);
		}
		shape.rotSteps.push({ axis, angleRad, progress, about: localAbout });
	});
}

const MOTION_TIMING_KEY_MAP = {
	runTime: true,
	rateFunc: true,
	delay: true,
	window: true
} satisfies Record<keyof MotionTiming, true>;

/**
 * Grows `shape` outward from `origin` (`Shape`, `Vec3`, or `() => Vec3`), or grows in place around
 * its resting center when `origin` is omitted (`growFrom(shape, opts?)`).
 */
export function growFrom(shape: Shape, opts?: MotionTiming): AnimSpec;
export function growFrom(
	shape: Shape,
	origin: Shape | Vec3 | (() => Vec3) | undefined,
	opts?: MotionTiming
): AnimSpec;
export function growFrom(
	shape: Shape,
	originOrOpts?: Shape | Vec3 | (() => Vec3) | MotionTiming,
	maybeOpts: MotionTiming = {}
): AnimSpec {
	const isPlainObj =
		typeof originOrOpts === 'object' &&
		originOrOpts !== null &&
		!Array.isArray(originOrOpts) &&
		!(originOrOpts instanceof Shape);
	if (isPlainObj) {
		for (const key of Object.keys(originOrOpts)) {
			if (!Object.prototype.hasOwnProperty.call(MOTION_TIMING_KEY_MAP, key)) {
				throw new Error(
					`growFrom(${shape.name}): expected an origin (Shape, [x, y, z] Vec3, or () => Vec3) or MotionTiming options, got unknown key "${key}".`
				);
			}
		}
	}
	const origin = isPlainObj ? undefined : (originOrOpts as Shape | Vec3 | (() => Vec3) | undefined);
	const opts = isPlainObj ? (originOrOpts as MotionTiming) : maybeOpts;

	return shape.buildScaledAnim(`growFrom(${shape.name})`, opts, {
		resolveStep: (_progress, localStartMs, durMs) => {
			const fromScale = shape.scale;
			const toScale =
				Number.isFinite(fromScale) && Math.abs(fromScale) > 1e-6
					? fromScale
					: shape.resolveRestScale(fromScale);
			return {
				fromScale,
				toScale,
				onOffset: (offsetProgress) => {
					shape.entranceWindows.push({
						startMs: localStartMs,
						endMs: localStartMs + durMs,
						targetScale: toScale,
						offsetProgress
					});
				}
			};
		},
		shapeProps: (stepOffsetProgress) => {
			const explicitSrc = origin !== undefined ? resolvePoint(origin) : undefined;
			const prevScale = shape.scale;
			const prevShift: Vec3 = [shape.shiftX, shape.shiftY, shape.shiftZ];
			const targetScale =
				Number.isFinite(prevScale) && Math.abs(prevScale) > 1e-6
					? prevScale
					: shape.resolveRestScale(prevScale);
			shape.shiftX = 0;
			shape.shiftY = 0;
			shape.shiftZ = 0;
			let src: Vec3;
			let cAtPinch: Vec3;
			try {
				if (explicitSrc !== undefined) {
					src = explicitSrc;
				} else {
					const prevOff = stepOffsetProgress?.baseValue ?? 0;
					shape.scale = targetScale;
					if (stepOffsetProgress) stepOffsetProgress.baseValue = 1;
					try {
						src = shape.center();
					} finally {
						if (stepOffsetProgress) stepOffsetProgress.baseValue = prevOff;
					}
				}
				shape.scale = 0.02;
				cAtPinch = shape.center();
			} finally {
				shape.scale = prevScale;
				shape.shiftX = prevShift[0];
				shape.shiftY = prevShift[1];
				shape.shiftZ = prevShift[2];
			}
			const localDelta = shape.localPosDelta(cAtPinch, src);
			return {
				presence: [0, 1],
				scale: [0.02, targetScale],
				shiftX: [localDelta[0], 0],
				shiftY: [localDelta[1], 0],
				shiftZ: [localDelta[2], 0]
			};
		}
	});
}

/**
 * Moves `shape` smoothly along `pathCurve` (`0 -> 1`), strictly scoped to its `[startMs, endMs]`
 * window so `shape` stays free before the step begins and releases at the canonical `pointAt(1)`
 * once the step finishes (use `Point({ at })` when permanent live-path binding is wanted).
 */
export function moveAlong(shape: Shape, pathCurve: Curve, opts: MotionTiming = {}): AnimSpec {
	return {
		kind: 'group',
		label: `moveAlong(${shape.name})`,
		lagRatio: 0,
		compileOrder: 1,
		runTime: opts.runTime,
		rateFunc: opts.rateFunc,
		window: opts.window,
		delay: opts.delay,
		animations: [
			{
				kind: 'tween',
				label: `moveAlong.anchor(${shape.name})`,
				target: shape,
				props: () => {
					const savedCursor = pathCurve.morphCursor;
					const endCursor = Math.max(savedCursor, pathCurve.forms.length - 1);
					let endPt: Vec3;
					pathCurve.morphCursor = endCursor;
					try {
						endPt = pathCurve.pointAt(1);
					} finally {
						pathCurve.morphCursor = savedCursor;
					}
					const localDelta = shape.localPosDelta(shape.center(), endPt);
					return {
						x: [shape.x, shape.x + localDelta[0]],
						y: [shape.y, shape.y + localDelta[1]],
						z: [shape.z, shape.z + localDelta[2]]
					};
				}
			},
			progressStep(`moveAlong(${shape.name})`, {}, (progress, localStartMs, durMs) => {
				const endMs = localStartMs + durMs;
				shape.addUpdater((self, sceneTimeSec) => {
					const ms = sceneTimeSec * 1000;
					if (ms < localStartMs - 1e-3 || ms >= endMs - 1e-3) return;
					self.moveTo(pathCurve.pointAt(progress.value));
				});
			})
		]
	};
}

/** Transitions a `Surface` or `Solid` between shaded (`0`) and technical wireframe (`1`). */
export function setWireframe(
	shape: Surface | Solid,
	wireframe: number,
	opts: MotionTiming = {}
): AnimSpec {
	return {
		kind: 'tween',
		label: `setWireframe(${shape.name})`,
		target: shape,
		props: { wireframe },
		...opts
	};
}

function recolorDeferred(
	shape: Shape,
	getTargetAtStart: () => ColorTarget,
	opts: MotionTiming & { returnToStart?: boolean } = {}
): AnimSpec {
	return progressStep(`recolor(${shape.name})`, opts, (progress) => {
		shape.colorSteps.push({ target: getTargetAtStart(), progress });
	});
}

function recolorSingle(
	shape: Shape,
	target: ColorTarget,
	opts: MotionTiming & { returnToStart?: boolean } = {}
): AnimSpec {
	return recolorDeferred(shape, () => target, opts);
}

/**
 * Smoothly blends `shape` (or every descendant in a `Group`) to semantic `toRole`
 * via scrub-safe RGB interpolation resolved dynamically against the active `Palette`.
 */
export function recolor(
	shape: Shape,
	toRole: ColorRole,
	opts: MotionTiming & { returnToStart?: boolean } = {}
): AnimSpec {
	const { returnToStart, ...timing } = opts;
	if (shape instanceof Group) {
		const leaves = shape.family().filter((s) => !(s instanceof Group));
		return {
			...parallel(...leaves.map((leaf) => recolorSingle(leaf, toRole, { returnToStart }))),
			...timing
		};
	}
	return recolorSingle(shape, toRole, opts);
}

function restoreNodeDeferred(
	shape: Shape,
	getSnap: () => SavedShapeState,
	timing: MotionTiming = {}
): AnimSpec {
	let resolvedSnap: SavedShapeState | null = null;
	let restorePivPrePos: Vec3 = [0, 0, 0];

	const ensureSnap = (): SavedShapeState => {
		if (!resolvedSnap) resolvedSnap = getSnap();
		return resolvedSnap;
	};

	return {
		kind: 'group',
		label: `restoreNode(${shape.name})`,
		lagRatio: 0,
		...timing,
		animations: [
			progressStep(`restore.transform(${shape.name})`, {}, (progress) => {
				const snap = ensureSnap();
				const preRotCount = shape.rotSteps.length;
				const curScaleOff = shape.currentScaleOffset();
				const offDelta = subVec(snap.scaleOffsetAtSave, curScaleOff);
				if (lenVec(offDelta) > 1e-7) {
					shape.scaleOffsets.push({
						delta: offDelta,
						progress
					});
				}
				const hasExplicitRotAbout = shape.rotSteps
					.slice(0, preRotCount)
					.some((s) => s.about !== undefined);
				restorePivPrePos = shape.applyPrePosForRestore(
					snap.pivotAtSave,
					snap.scaleOffsetAtSave,
					preRotCount
				);
				pushRotationTo(
					shape,
					snap.quat,
					progress,
					hasExplicitRotAbout ? restorePivPrePos : undefined
				);
				const targetPos = subVec(snap.pivInParentAtSave, restorePivPrePos);
				shape.excursion?.restoreFromSnapshot(snap, targetPos);
			}),
			{
				kind: 'tween',
				label: `restore.props(${shape.name})`,
				target: shape,
				props: () => {
					const snap = ensureSnap();
					const targetPos = subVec(snap.pivInParentAtSave, restorePivPrePos);
					return {
						x: targetPos[0],
						y: targetPos[1],
						z: targetPos[2],
						shiftX: snap.shiftX,
						shiftY: snap.shiftY,
						shiftZ: snap.shiftZ,
						scale: snap.scale,
						opacity: snap.opacity,
						presence: snap.presence,
						...snap.extraProps
					};
				}
			},
			recolorDeferred(shape, () => ensureSnap().colorRecipe)
		]
	};
}

function restoreNode(shape: Shape, explicitSnap?: SavedShapeState): AnimSpec {
	const snap = explicitSnap ?? shape.savedState;
	if (!snap) {
		throw new Error(
			`Cannot restore(${shape.name}): call ${shape.name}.saveState() before scheduling restore().`
		);
	}
	const animations: AnimSpec[] = [restoreNodeDeferred(shape, () => snap)];
	for (const [child, childSnap] of snap.childrenStates) {
		animations.push(restoreNode(child, childSnap));
	}
	return parallel(...animations);
}

/**
 * Smoothly animates `shape` (and any `Group` children) back to the snapshot captured
 * by `shape.saveState()` (or an explicit `{ state }` snapshot), including 3D orientation,
 * orbital pivot position, scale, opacity, semantic color, and morph/curve parameters.
 */
export function restore(
	shape: Shape,
	opts: MotionTiming & { state?: SavedShapeState } = {}
): AnimSpec {
	const { state, ...timing } = opts;
	return {
		...restoreNode(shape, state),
		...timing
	};
}

/**
 * Keyed part-by-part transform between two `Group`s (`TransformMatchingParts` equivalent):
 *  - Zero construction-time state mutation: pivots and target snapshots are captured at step start.
 *  - Parts sharing `shape.key` (or mapped via `opts.keyMap`) smoothly morph/glide/rotate and recolor
 *    into their counterparts in `toGroup`, hand off cleanly, and reset off-stage so round-trips
 *    (`A -> B -> A`) never recurse or drift.
 *  - Unmatched parts in `fromGroup` fade out while unmatched parts in `toGroup` fade in.
 */
export function transformMatching(
	fromGroup: Group,
	toGroup: Group,
	opts: MotionTiming &
		MorphTierOptions & { arcAngle?: number; keyMap?: Record<string, string> } = {}
): AnimSpec {
	const { arcAngle, keyMap, tiers, samplesByTier, ...timing } = opts;
	const fromLeaves = fromGroup.family().filter((s) => !(s instanceof Group));
	const toLeaves = toGroup.family().filter((s) => !(s instanceof Group));
	const toSubgroups = toGroup.family().filter((s): s is Group => s instanceof Group);

	const dstByKey = new Map<string, Shape[]>();
	for (const dst of toLeaves) {
		if (!dst.key) continue;
		const list = dstByKey.get(dst.key) ?? [];
		list.push(dst);
		dstByKey.set(dst.key, list);
	}

	const matchedPairs: [Shape, Shape][] = [];
	const matchedDstSet = new Set<Shape>();
	const unmatchedSrc: Shape[] = [];

	for (const src of fromLeaves) {
		const lookupKey = src.key ? (keyMap?.[src.key] ?? src.key) : undefined;
		const candidates = lookupKey ? dstByKey.get(lookupKey) : undefined;
		const dst = candidates?.shift();
		if (dst) {
			matchedPairs.push([src, dst]);
			matchedDstSet.add(dst);
		} else {
			unmatchedSrc.push(src);
		}
	}

	const unmatchedDst = toLeaves.filter((d) => !matchedDstSet.has(d));
	const animations: AnimSpec[] = [];

	// Activate `toGroup` (and nested groups) right at start while children are held at `presence: 0`,
	// preserving `toGroup`'s initial `presence` on backward `reset()` seeks.
	for (const grp of toSubgroups) {
		animations.push({
			kind: 'tween',
			label: `transformMatching.activate(${grp.name})`,
			target: grp,
			props: () => ({ presence: [grp.presence, 1] }),
			window: [0, 0.02],
			rateFunc: linear
		});
	}

	for (const [src, dst] of matchedPairs) {
		let preSrcSnap: SavedShapeState | null = null;
		let dstColorSnap: ColorTarget = 'ink';
		let snapCaptured = false;

		const captureStartStates = () => {
			if (snapCaptured) return;
			preSrcSnap = src.captureState();
			dstColorSnap = dst.captureState().colorRecipe;
			snapCaptured = true;
		};

		// Hold `dst` hidden until the end-of-step handoff
		animations.push({
			kind: 'tween',
			label: `transformMatching.holdDst(${dst.name})`,
			target: dst,
			props: onceAtStart(`transformMatching(${fromGroup.name}->${toGroup.name})`, () => {
				captureStartStates();
				return { presence: [0, 0] };
			}),
			window: [0, 0.92],
			rateFunc: linear
		});

		if (isSameMorphablePair(src, dst)) {
			const dstMorph = dst as Curve | Surface;
			animations.push(
				morphToTargetTween(
					`transformMatching.morph(${src.name})`,
					src,
					dstMorph,
					{
						arcAngle,
						tiers,
						samplesByTier,
						defaultMobileStrategy: 'crossfade',
						rateFunc: opts.rateFunc
					},
					captureStartStates
				),
				{
					kind: 'tween',
					label: `transformMatching.style(${src.name})`,
					target: src,
					props: () =>
						(src as MorphableShape<any>).morphStylePropsTo(dstMorph as MorphableShape<any>),
					window: [0, 0.92],
					rateFunc: opts.rateFunc
				}
			);
		} else {
			animations.push(
				{
					kind: 'tween',
					label: `transformMatching.glideBase(${src.name})`,
					target: src,
					props: () => {
						captureStartStates();
						return {
							x: [preSrcSnap!.x, preSrcSnap!.x],
							y: [preSrcSnap!.y, preSrcSnap!.y],
							z: [preSrcSnap!.z, preSrcSnap!.z],
							scale: [preSrcSnap!.scale, preSrcSnap!.scale]
						};
					},
					window: [0, 0.02],
					rateFunc: linear
				},
				progressStep(
					`transformMatching.rot(${src.name})`,
					{ window: [0, 0.92], rateFunc: opts.rateFunc },
					(rotProgress) => {
						captureStartStates();
						const parentQuat = src.parent ? src.parent.worldTimelineQuat : undefined;
						const desiredLocalQuat = parentQuat
							? mulQuat(conjQuat(parentQuat), dst.worldTimelineQuat)
							: dst.worldTimelineQuat;
						pushRotationTo(src, desiredLocalQuat, rotProgress);
					}
				),
				progressStep(
					`transformMatching.glide(${src.name})`,
					{ window: [0, 0.92], rateFunc: opts.rateFunc },
					(glideProgress, localStartMs, durMs) => {
						captureStartStates();
						const startCenter = src.center();
						const startWorldScale = src.worldScale;
						// Keep riding `dst` at `u = 1` up to the `[0.98, 1.0]` off-stage restore so zero gap opens
						const handoffEndMs = localStartMs + Math.round(durMs * (0.98 / 0.92));
						const dstOwner = dst.screenFacingOwner;
						if (dstOwner) {
							src.glideAnchorSteps.push({
								startMs: localStartMs,
								endMs: handoffEndMs,
								resolve: (base: Vec3): Vec3 =>
									lerpVec(
										base,
										dst.activeScreenAnchor() ?? dstOwner.worldPosition,
										glideProgress.value
									)
							});
						}
						src.addUpdater((self, sceneTimeSec) => {
							const ms = sceneTimeSec * 1000;
							if (ms < localStartMs - 1e-3 || ms >= handoffEndMs - 1e-3) return;
							const u = glideProgress.value;
							self.moveTo(lerpVec(startCenter, dst.center(), u));
							const parentScale = self.parent ? self.parent.worldScale : 1;
							self.scale = lerp(startWorldScale, dst.worldScale, u) / (parentScale || 1);
						});
					}
				),
				{
					kind: 'tween',
					label: `transformMatching.glideOpacity(${src.name})`,
					target: src,
					props: () => ({ opacity: dst.opacity }),
					window: [0, 0.92],
					rateFunc: opts.rateFunc
				}
			);
		}

		animations.push(
			recolorDeferred(
				src,
				() => {
					captureStartStates();
					return dstColorSnap;
				},
				{
					window: [0, 0.92],
					rateFunc: opts.rateFunc
				}
			),
			{
				kind: 'tween',
				label: `transformMatching.hideSrc(${src.name})`,
				target: src,
				props: { presence: 0 },
				window: [0.92, 0.96],
				rateFunc: linear
			},
			{
				kind: 'tween',
				label: `transformMatching.showDst(${dst.name})`,
				target: dst,
				props: { presence: [0, 1] },
				window: [0.92, 0.96],
				rateFunc: linear
			},
			// Once `fromGroup` retires at `0.98`, silently restore `src` to its pre-step snapshot
			// so round-trips (`G1 -> G2` followed by `G2 -> G1`) find `G1` in its original form!
			restoreNodeDeferred(src, () => preSrcSnap!, {
				window: [0.98, 1.0],
				rateFunc: linear
			})
		);
	}

	for (const src of unmatchedSrc) {
		let prePresence = 1;
		animations.push(
			{
				kind: 'tween',
				label: `transformMatching.fadeUnmatchedSrc(${src.name})`,
				target: src,
				props: onceAtStart(`transformMatching.fadeUnmatchedSrc(${src.name})`, () => {
					prePresence = src.presence;
					return { presence: 0 };
				}),
				window: [0, 0.6],
				rateFunc: smooth
			},
			{
				kind: 'tween',
				label: `transformMatching.resetUnmatchedSrc(${src.name})`,
				target: src,
				props: () => ({ presence: [0, prePresence] }),
				window: [0.98, 1.0],
				rateFunc: linear
			}
		);
	}

	for (const dst of unmatchedDst) {
		animations.push(
			{
				kind: 'tween',
				label: `transformMatching.waitDst(${dst.name})`,
				target: dst,
				props: { presence: [0, 0] },
				window: [0, 0.4],
				rateFunc: linear
			},
			fadeIn(dst, { window: [0.4, 1.0] })
		);
	}

	animations.push({
		kind: 'tween',
		label: `transformMatching.retire(${fromGroup.name})`,
		target: fromGroup,
		props: () => ({ presence: [fromGroup.presence, 0] }),
		window: [0.96, 0.98],
		rateFunc: linear
	});

	return {
		kind: 'group',
		label: `transformMatching(${fromGroup.name}->${toGroup.name})`,
		lagRatio: 0,
		animations,
		...timing
	};
}

// ---- Emphasis & Composition ----

/** Brief scale pulse drawing the viewer's eye (`0 -> 1 -> 0` return wave). */
export function pulse(shape: Shape, scaleFactor = 1.28, opts: MotionTiming = {}): AnimSpec {
	const readBaseAndPeak = (): { fromScale: number; toScale: number } => {
		const fromScale = Number.isFinite(shape.scale) ? shape.scale : 1;
		return { fromScale, toScale: fromScale * scaleFactor };
	};
	return shape.buildScaledAnim(
		`pulse(${shape.name})`,
		{
			runTime: opts.runTime ?? 0.7,
			rateFunc: opts.rateFunc,
			delay: opts.delay,
			window: opts.window
		},
		{
			returnToStart: true,
			resolveStep: () => readBaseAndPeak(),
			shapeProps: () => {
				const { fromScale, toScale } = readBaseAndPeak();
				return { scale: [fromScale, toScale] };
			}
		}
	);
}

/** Travels a bright luminous pulse along a `Curve` from `0` to `1`. */
export function flash(curve: Curve, opts: MotionTiming = {}): AnimSpec {
	return {
		kind: 'tween',
		label: `flash(${curve.name})`,
		target: curve,
		props: { flashProgress: [0, 1] },
		runTime: opts.runTime ?? 0.9,
		rateFunc: opts.rateFunc,
		defaultRateFunc: linear,
		delay: opts.delay,
		window: opts.window
	};
}

/**
 * Highlights `shape` with a synchronized scale bump and temporary semantic color flash,
 * always returning cleanly to its original size and color.
 */
export function indicate(
	shape: Shape,
	toRole: ColorRole = 'accent',
	scaleFactor = 1.2,
	opts: MotionTiming = {}
): AnimSpec {
	const dur = opts.runTime ?? 0.75;
	return {
		...parallel(
			pulse(shape, scaleFactor, { runTime: dur, rateFunc: opts.rateFunc }),
			recolor(shape, toRole, { runTime: dur, rateFunc: opts.rateFunc, returnToStart: true })
		),
		runTime: dur,
		rateFunc: opts.rateFunc,
		delay: opts.delay,
		window: opts.window
	};
}

/**
 * Playful damped rotational oscillation + gentle scale bump
 * that settles cleanly back to zero offset at `t = 1`.
 */
export function wiggle(
	shape: Shape,
	opts: MotionTiming & {
		angleRad?: number;
		nWiggles?: number;
		scaleFactor?: number;
		axis?: Vec3;
	} = {}
): AnimSpec {
	const dur = opts.runTime ?? 0.85;
	const angleRad = opts.angleRad ?? 0.2;
	const nWiggles = opts.nWiggles ?? 4;
	const scaleFactor = opts.scaleFactor ?? 1.12;
	const axis = opts.axis ?? OUT;
	if (lenVec(axis) < 1e-9) {
		throw new Error('Rotation axis must be a non-zero 3D vector.');
	}

	const wiggleWave = (u: number): number =>
		Math.sin(nWiggles * Math.PI * 2 * u) * Math.sin(Math.PI * u);

	return {
		...parallel(
			progressStep(
				`wiggle(${shape.name})`,
				{
					runTime: dur,
					rateFunc: opts.rateFunc,
					defaultRateFunc: linear,
					waveFn: wiggleWave,
					min: -2,
					max: 2
				},
				(progress) => {
					shape.rotSteps.push({
						axis,
						angleRad,
						progress,
						about: shape.excursion?.consumeRotStepAbout(axis, angleRad, true)
					});
				}
			),
			pulse(shape, scaleFactor, { runTime: dur, rateFunc: opts.rateFunc })
		),
		runTime: dur,
		rateFunc: opts.rateFunc,
		delay: opts.delay,
		window: opts.window
	};
}

export function parallel(...animations: AnimSpec[]): AnimSpec {
	return {
		kind: 'group',
		label: 'parallel',
		lagRatio: 0,
		animations
	};
}

export function sequence(...animations: AnimSpec[]): AnimSpec {
	return {
		kind: 'group',
		label: 'sequence',
		lagRatio: 1,
		animations
	};
}

/**
 * Staggers an animation across a `Group`'s children, an array of `Shape`s,
 * or an explicit array of `AnimSpec`s.
 */
export function stagger<T extends Shape>(
	items: Group | readonly T[],
	build: (item: T, index: number) => AnimSpec,
	lagRatio?: number,
	opts?: MotionTiming
): AnimSpec;
export function stagger(animations: AnimSpec[], lagRatio?: number, opts?: MotionTiming): AnimSpec;
export function stagger(
	first: Group | readonly Shape[] | AnimSpec[],
	second?: ((item: any, index: number) => AnimSpec) | number,
	third?: number | MotionTiming,
	fourth?: MotionTiming
): AnimSpec {
	if (typeof second === 'function') {
		const list = first instanceof Group ? first.children : (first as readonly Shape[]);
		const lag = typeof third === 'number' ? third : 0.18;
		return {
			kind: 'group',
			label: `stagger(${lag})`,
			lagRatio: lag,
			animations: list.map((item, idx) => second(item, idx)),
			...fourth
		};
	}

	const lag = typeof second === 'number' ? second : 0.18;
	const timing = typeof third === 'object' ? third : undefined;
	return {
		kind: 'group',
		label: `stagger(${lag})`,
		lagRatio: lag,
		animations: first as AnimSpec[],
		...timing
	};
}
