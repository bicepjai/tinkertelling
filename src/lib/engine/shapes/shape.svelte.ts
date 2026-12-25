/**
 * Base `Shape`, `Group`, 3D bounds/placement methods, named attach points,
 * read-time parent hierarchy composition, quaternion 3D rotation, and renderer contracts.
 *
 * Note on separation:
 *  - Shapes own their Three.js geometry in `createWebGL(world)` and/or pure 2D SVG `<path>`
 *    strokes in `projectPaths(camera)`.
 *  - Zero DOM/HTML measurement, zero hex color strings, and zero CSS layout constants live here.
 */
import type * as THREE from 'three';
import { SignalCell } from '../core/compile-batch.svelte.ts';
import {
	DOWN,
	IDENTITY_QUAT,
	ORIGIN,
	OUT,
	RIGHT,
	addVec,
	boundsFromPoints,
	boxEdge,
	clamp,
	conjQuat,
	crossVec,
	dotVec,
	lenVec,
	mergeBounds,
	mixRgb,
	mulQuat,
	normVec,
	quatFromAxisAngle,
	rotateByQuat,
	rotatePoint3D,
	scaleVec,
	subVec,
	type Bounds3D,
	type ClipPlane,
	type ColorRole,
	type Palette,
	type Quat,
	type Rgb,
	type Vec3
} from '../core/math.ts';
import { perspectiveScale, type Camera } from '../core/camera.svelte.ts';
import { Param } from '../core/param.svelte.ts';
import type { RateFunc } from '../motion/rate-functions.ts';
import { onceAtStart, type AnimSpec, type MotionTiming } from '../core/timeline.ts';

/** Viewer-controlled fidelity tier (`'mobile'` compact viewport, `'desktop'` full viewport, `'video'` offline export). */
export type RenderTier = 'mobile' | 'desktop' | 'video';

/** Per-tier morph execution mode (`'morph'` interpolates contours; `'crossfade'` glides + fades cached static shapes). */
export type MorphTierStrategy = 'morph' | 'crossfade';

/** Optional author creative overrides for how a morph or `transformMatching` behaves per `RenderTier`. */
export type MorphTierOptions = {
	tiers?: Partial<Record<RenderTier, MorphTierStrategy>>;
	samplesByTier?: Partial<Record<RenderTier, number>>;
};

let nextId = 1;

export type WebGLFrameContext = {
	world: THREE.Scene;
	camera: Camera;
	width: number;
	height: number;
	palette: Palette;
	resolveRole: (role: ColorRole) => Rgb;
	resolveClipPlanes: (shape: Shape) => THREE.Plane[];
};

/**
 * Draw-time billboard + constant-screen-size projection around `anchor`
 * (`1 / (cam.zoom * k)` cancels perspective depth `k` and `cam.zoom`, while `cam.unrotate`
 * faces the camera flat without touching `Shape` timeline state).
 */
export function projectScreenFacing(pt: Vec3, anchor: Vec3, cam: Camera): Vec3 {
	const [, , rz] = cam.rotate([anchor[0] - cam.x, anchor[1] - cam.y, anchor[2] - cam.z]);
	const k = perspectiveScale(rz, cam.eyeDistance);
	const inv = 1 / ((cam.zoom || 1) * k);
	const unrot = cam.unrotate([
		(pt[0] - anchor[0]) * inv,
		(pt[1] - anchor[1]) * inv,
		(pt[2] - anchor[2]) * inv
	]);
	return [anchor[0] + unrot[0], anchor[1] + unrot[1], anchor[2] + unrot[2]];
}

/**
 * Batch screen-facing projection that hoists camera `$state` reads and trig once per shape
 * and writes directly into a WebGL `Float32Array` position buffer with zero per-vertex allocations.
 */
export function writeScreenFacingVerts(
	pts: readonly Vec3[],
	anchor: Vec3,
	cam: Camera,
	outBuf: Float32Array
): number {
	const maxVerts = Math.min(pts.length, Math.floor(outBuf.length / 3));
	if (maxVerts === 0) return 0;

	const ax = anchor[0];
	const ay = anchor[1];
	const az = anchor[2];
	const cy = Math.cos(cam.yaw);
	const sy = Math.sin(cam.yaw);
	const cp = Math.cos(cam.pitch);
	const sp = Math.sin(cam.pitch);

	const dxCam = ax - cam.x;
	const dyCam = ay - cam.y;
	const dzCam = az - cam.z;
	const rz0 = -dxCam * sy + dzCam * cy;
	const rz = dyCam * sp + rz0 * cp;

	const k = perspectiveScale(rz, cam.eyeDistance);
	const inv = 1 / ((cam.zoom || 1) * k);

	// Hoist `unrotate([ux, uy, uz])` basis columns multiplied by `inv`:
	// ry = uy * cp + uz * sp; rz' = -uy * sp + uz * cp; out = [ux * cy - rz' * sy, ry, ux * sy + rz' * cy]
	const m00 = cy * inv;
	const m01 = sp * sy * inv;
	const m02 = -cp * sy * inv;
	const m11 = cp * inv;
	const m12 = sp * inv;
	const m20 = sy * inv;
	const m21 = -sp * cy * inv;
	const m22 = cp * cy * inv;

	for (let i = 0; i < maxVerts; i++) {
		const p = pts[i];
		const ux = p[0] - ax;
		const uy = p[1] - ay;
		const uz = p[2] - az;
		const o = i * 3;
		outBuf[o] = ax + ux * m00 + uy * m01 + uz * m02;
		outBuf[o + 1] = ay + uy * m11 + uz * m12;
		outBuf[o + 2] = az + ux * m20 + uy * m21 + uz * m22;
	}
	return maxVerts;
}

/** Projects a safe-stage point `[sx, sy, sz]` (`[-frameWidth/2..+frameWidth/2]`) onto the camera's focal plane. */
export function projectStageSpace(pt: Vec3, cam: Camera): Vec3 {
	const inv = 1 / (cam.zoom || 1);
	const unrot = cam.unrotate([pt[0] * inv, pt[1] * inv, pt[2] * inv]);
	return [cam.x + unrot[0], cam.y + unrot[1], cam.z + unrot[2]];
}

/** Batch safe-stage HUD projection (`stageSpace: true`) directly into a WebGL `Float32Array`. */
export function writeStageSpaceVerts(
	pts: readonly Vec3[],
	cam: Camera,
	outBuf: Float32Array
): number {
	const maxVerts = Math.min(pts.length, Math.floor(outBuf.length / 3));
	if (maxVerts === 0) return 0;

	const cx = cam.x;
	const cyCam = cam.y;
	const cz = cam.z;
	const cy = Math.cos(cam.yaw);
	const sy = Math.sin(cam.yaw);
	const cp = Math.cos(cam.pitch);
	const sp = Math.sin(cam.pitch);
	const inv = 1 / (cam.zoom || 1);

	const m00 = cy * inv;
	const m01 = sp * sy * inv;
	const m02 = -cp * sy * inv;
	const m11 = cp * inv;
	const m12 = sp * inv;
	const m20 = sy * inv;
	const m21 = -sp * cy * inv;
	const m22 = cp * cy * inv;

	for (let i = 0; i < maxVerts; i++) {
		const p = pts[i];
		const ux = p[0];
		const uy = p[1];
		const uz = p[2];
		const o = i * 3;
		outBuf[o] = cx + ux * m00 + uy * m01 + uz * m02;
		outBuf[o + 1] = cyCam + uy * m11 + uz * m12;
		outBuf[o + 2] = cz + ux * m20 + uy * m21 + uz * m22;
	}
	return maxVerts;
}

export type WebGLSyncHandle = {
	sync(ctx: WebGLFrameContext): void;
	dispose(): void;
};

/** Pure SVG `<path>` primitive — the single vector overlay output of the engine. */
export type OverlayPath = {
	id: string;
	d: string;
	role: ColorRole;
	strokeWidth: number;
	fillRole?: ColorRole;
	fillOpacity?: number;
	opacity: number;
	dashed?: boolean;
	fixedStroke?: boolean;
};

export type ShapeStyle = {
	name?: string;
	/** Optional logical part identifier used by `transformMatching(fromGroup, toGroup)`. */
	key?: string;
	role?: ColorRole | (() => ColorRole);
	/** Material translucency (`0..1`). Multiplied by `presence` for final visibility. */
	opacity?: number;
	/** Lifecycle existence (`0` = not yet on stage / replaced out; `1` = active on stage). */
	presence?: number;
	scale?: number;
	position?: Vec3;
	zIndex?: number;
	fade?: () => number;
	clipPlane?: ClipPlane | (() => ClipPlane | null);
	warp?: (p: Vec3) => Vec3;
	/** Optional explicit local pivot point (defaults to the shape's local geometric center). */
	pivot?: Vec3;
	/** When `true`, faces the camera at constant screen size and renders on top at draw time. */
	screenFacing?: boolean;
	/** Places `[x, y, 0]` in safe-stage frame coordinates (immune to camera pan, orbit, and zoom). */
	stageSpace?: boolean;
};

export type RotationStep = {
	axis: Vec3;
	angleRad: number;
	progress: Param;
	/** Optional step-scoped pivot point (defaults to the shape's `localPivot`). */
	about?: Vec3;
};

/**
 * Constant-Vec3 unrotated body-space pivot offset `u * delta` pushed on `Group`s
 * whose children move or morph away from `localPivot`.
 * Because `delta` is a fixed `Vec3` captured at step compile time (reusing the active
 * excursion pivot until scale returns to rest scale `s0`), per-frame evaluation is strictly `O(1)`
 * with zero child sliding and zero residual drift when returning to `scale = s0`.
 */
export type ScalePivotOffset = {
	delta: Vec3;
	progress: Param;
};

export type EntranceScaleWindow = {
	startMs: number;
	endMs: number;
	targetScale: number;
	offsetProgress?: Param;
};

export type ColorTarget = ColorRole | ((resolveRole: (role: ColorRole) => Rgb) => Rgb);

export type ColorStep = {
	target: ColorTarget;
	progress: Param;
};

const SUBCLASS_NUMERIC_PROPS = [
	'strokeWidth',
	'fillOpacity',
	'drawStart',
	'drawEnd',
	'morphCursor',
	'wireframe',
	'explode',
	'fold',
	'radius'
] as const;

export type SavedShapeState = {
	x: number;
	y: number;
	z: number;
	shiftX: number;
	shiftY: number;
	shiftZ: number;
	scale: number;
	scaleOffsetAtSave: Vec3;
	scaleExcursionPivotAtSave: Vec3 | null;
	rotExcursionInParentAtSave: Vec3 | null;
	opacity: number;
	presence: number;
	pivotAtSave: Vec3;
	pivInParentAtSave: Vec3;
	quat: Quat;
	colorRecipe: (resolveRole: (role: ColorRole) => Rgb) => Rgb;
	extraProps: Record<string, number>;
	childrenStates: Map<Shape, SavedShapeState>;
};

export type UpdaterFn<T extends Shape = Shape> = (
	shape: T,
	sceneTimeSec: number,
	beatIdleSec: number
) => void;

export type MorphStepOptions = MorphTierOptions & {
	arcAngle?: number;
	arcAxis?: Vec3;
	targetScreenAnchor?: () => Vec3;
	immutable?: boolean;
	/** Default `'mobile'` strategy when `tiers.mobile` is unset (`'morph'` for `morph()`, `'crossfade'` for `transformMatching()`). */
	defaultMobileStrategy?: MorphTierStrategy;
};

export function resolveMorphStrategy(
	meta: (MorphTierOptions & { defaultMobileStrategy?: MorphTierStrategy }) | undefined,
	tier: RenderTier
): MorphTierStrategy {
	return (
		meta?.tiers?.[tier] ?? (tier === 'mobile' ? (meta?.defaultMobileStrategy ?? 'morph') : 'morph')
	);
}

export function crossfadeOpacityMultiplier(frac: number): number {
	return Math.abs(1 - 2 * frac);
}

/** Checks whether two centered point clouds with known bounding spans are translation + uniform-scale congruent. */
export function arePointCloudsCongruent(
	ptsA: readonly Vec3[],
	centerA: Vec3,
	spanA: number,
	ptsB: readonly Vec3[],
	centerB: Vec3,
	spanB: number
): boolean {
	if (ptsA.length !== ptsB.length) return false;
	const aDegenerate = spanA <= 1e-6;
	const bDegenerate = spanB <= 1e-6;
	if (aDegenerate !== bDegenerate) return false;
	if (aDegenerate && bDegenerate) return true;
	const scaleAB = spanB / spanA;
	if (scaleAB <= 1e-4) return false;
	const tolSq = (1e-3 * Math.max(1, spanB)) ** 2;
	const [ax0, ay0, az0] = centerA;
	const [bx0, by0, bz0] = centerB;
	for (let i = 0; i < ptsA.length; i++) {
		const va = ptsA[i];
		const vb = ptsB[i];
		const dx = vb[0] - bx0 - (va[0] - ax0) * scaleAB;
		const dy = vb[1] - by0 - (va[1] - ay0) * scaleAB;
		const dz = vb[2] - bz0 - (va[2] - az0) * scaleAB;
		if (dx * dx + dy * dy + dz * dz > tolSq) return false;
	}
	return true;
}

export interface MorphableShape<TForm = unknown> extends Shape {
	morphCursor: number;
	pushMorphForm(nextFn: () => TForm, opts?: MorphStepOptions): number;
	pushMorphToShape(dst: this, opts?: MorphStepOptions): number;
	morphStylePropsTo(dst: this): Record<string, number>;
}

/**
 * Numerically inverts a local 3D diffeomorphism `warpFn(x) = target` via damped 3x3 Newton-Raphson.
 * Converges to machine precision in 1 step on linear warps (`x -> 2x`) and `< 1e-10` on cubic/nonlinear warps.
 */
export function invertWarp3D(warpFn: (p: Vec3) => Vec3, target: Vec3): Vec3 {
	let x: Vec3 = [target[0], target[1], target[2]];
	const h = 1e-5;
	let bestX: Vec3 = [x[0], x[1], x[2]];
	let bestErrSq = Infinity;
	for (let iter = 0; iter < 16; iter++) {
		const fx = warpFn(x);
		const r: Vec3 = [fx[0] - target[0], fx[1] - target[1], fx[2] - target[2]];
		const errSq = r[0] * r[0] + r[1] * r[1] + r[2] * r[2];
		if (errSq < bestErrSq) {
			bestErrSq = errSq;
			bestX = [x[0], x[1], x[2]];
		}
		if (errSq < 1e-22) break;

		const dx = warpFn([x[0] + h, x[1], x[2]]);
		const dy = warpFn([x[0], x[1] + h, x[2]]);
		const dz = warpFn([x[0], x[1], x[2] + h]);
		const j0: Vec3 = [(dx[0] - fx[0]) / h, (dx[1] - fx[1]) / h, (dx[2] - fx[2]) / h];
		const j1: Vec3 = [(dy[0] - fx[0]) / h, (dy[1] - fx[1]) / h, (dy[2] - fx[2]) / h];
		const j2: Vec3 = [(dz[0] - fx[0]) / h, (dz[1] - fx[1]) / h, (dz[2] - fx[2]) / h];

		let det = dotVec(j0, crossVec(j1, j2));
		if (Math.abs(det) < 1e-12) {
			j0[0] += 1e-4;
			j1[1] += 1e-4;
			j2[2] += 1e-4;
			det = dotVec(j0, crossVec(j1, j2));
			if (Math.abs(det) < 1e-12) break;
		}
		const step0 = dotVec(r, crossVec(j1, j2)) / det;
		const step1 = dotVec(j0, crossVec(r, j2)) / det;
		const step2 = dotVec(j0, crossVec(j1, r)) / det;

		let alpha = 1;
		let nextX: Vec3 = [x[0] - step0, x[1] - step1, x[2] - step2];
		let improved = false;
		for (let ls = 0; ls < 4; ls++) {
			const fn = warpFn(nextX);
			const nr0 = fn[0] - target[0];
			const nr1 = fn[1] - target[1];
			const nr2 = fn[2] - target[2];
			const nextErrSq = nr0 * nr0 + nr1 * nr1 + nr2 * nr2;
			if (nextErrSq < errSq) {
				improved = true;
				if (nextErrSq < bestErrSq) {
					bestErrSq = nextErrSq;
					bestX = [nextX[0], nextX[1], nextX[2]];
				}
				break;
			}
			alpha *= 0.5;
			nextX = [x[0] - alpha * step0, x[1] - alpha * step1, x[2] - alpha * step2];
		}
		if (!improved) break;
		x = nextX;
	}
	return bestX;
}

export class Shape {
	readonly id = nextId++;
	readonly kind: string = 'shape';
	name: string;
	readonly key?: string;

	readonly #x = new SignalCell(0);
	readonly #y = new SignalCell(0);
	readonly #z = new SignalCell(0);
	readonly #shiftX = new SignalCell(0);
	readonly #shiftY = new SignalCell(0);
	readonly #shiftZ = new SignalCell(0);

	get x(): number {
		return this.#x.value;
	}
	set x(v: number) {
		this.#x.value = v;
	}
	get y(): number {
		return this.#y.value;
	}
	set y(v: number) {
		this.#y.value = v;
	}
	get z(): number {
		return this.#z.value;
	}
	set z(v: number) {
		this.#z.value = v;
	}
	/** Transient offset used by `fadeIn(..., { shift })` and `growFrom(...)`. */
	get shiftX(): number {
		return this.#shiftX.value;
	}
	set shiftX(v: number) {
		this.#shiftX.value = v;
	}
	get shiftY(): number {
		return this.#shiftY.value;
	}
	set shiftY(v: number) {
		this.#shiftY.value = v;
	}
	get shiftZ(): number {
		return this.#shiftZ.value;
	}
	set shiftZ(v: number) {
		this.#shiftZ.value = v;
	}

	/** Optional direct axis-angle rotation + ordered per-step timeline `rotSteps` & `scaleOffsets`. */
	rotAxis: Vec3 = OUT;
	readonly #rotAngle = new SignalCell(0);
	get rotAngle(): number {
		return this.#rotAngle.value;
	}
	set rotAngle(v: number) {
		this.#rotAngle.value = v;
	}
	readonly rotSteps: RotationStep[] = [];
	readonly scaleOffsets: ScalePivotOffset[] = [];
	readonly entranceWindows: EntranceScaleWindow[] = [];
	readonly colorSteps: ColorStep[] = [];
	savedState: SavedShapeState | null = null;
	#restScale: number | null = null;

	/** Separate ambient wall-clock rotation channel (never mutates timeline state). */
	idleRotAxis: Vec3 = OUT;
	readonly #idleRotAngle = new SignalCell(0);
	get idleRotAngle(): number {
		return this.#idleRotAngle.value;
	}
	set idleRotAngle(v: number) {
		this.#idleRotAngle.value = v;
	}

	/** Lifecycle visibility (`0` before `draw`/`fadeIn` or after `replace`; `1` when active). */
	readonly #presence = new SignalCell(1);
	get presence(): number {
		return this.#presence.value;
	}
	set presence(v: number) {
		this.#presence.value = v;
	}
	/** Material alpha (`0..1`), preserved across `fadeIn` / `draw` / `replace`. */
	readonly #opacity = new SignalCell(1);
	get opacity(): number {
		return this.#opacity.value;
	}
	set opacity(v: number) {
		this.#opacity.value = v;
	}
	readonly #scale = new SignalCell(1);
	get scale(): number {
		return this.#scale.value;
	}
	set scale(v: number) {
		this.#scale.value = v;
	}

	/**
	 * Evaluates `fn` while restoring resting `targetScale` across active `growFrom` windows and
	 * restoring pre-step `shift` across `shapes` (including their `Group` ancestors and descendants).
	 */
	static withRestingTransforms<T>(
		shapes: readonly Shape[],
		atMs: number,
		preStepShifts: ReadonlyMap<Shape, Vec3> | null,
		fn: () => T
	): T {
		const expanded = new Set<Shape>();
		for (const root of shapes) {
			for (const d of root.family()) expanded.add(d);
			let anc = root.parent;
			while (anc) {
				expanded.add(anc);
				anc = anc.parent;
			}
		}
		const saved = [...expanded].map((s) => ({
			s,
			scale: s.scale,
			sx: s.shiftX,
			sy: s.shiftY,
			sz: s.shiftZ,
			winProgress: s.entranceWindows.map(
				(w) => [w.offsetProgress, w.offsetProgress?.baseValue ?? 0] as const
			)
		}));
		for (const item of saved) {
			for (const win of item.s.entranceWindows) {
				if (atMs >= win.startMs - 1e-3 && atMs <= win.endMs + 1e-3) {
					item.s.scale = win.targetScale;
					if (win.offsetProgress) win.offsetProgress.baseValue = 1;
				}
			}
			const pre = preStepShifts?.get(item.s);
			if (pre) {
				item.s.shiftX = pre[0];
				item.s.shiftY = pre[1];
				item.s.shiftZ = pre[2];
			}
		}
		try {
			return fn();
		} finally {
			for (const item of saved) {
				item.s.scale = item.scale;
				item.s.shiftX = item.sx;
				item.s.shiftY = item.sy;
				item.s.shiftZ = item.sz;
				for (const [prog, prevBase] of item.winProgress) {
					if (prog) prog.baseValue = prevBase;
				}
			}
		}
	}
	readonly #role = new SignalCell<ColorRole>('ink');
	get role(): ColorRole {
		return this.#role.value;
	}
	set role(v: ColorRole) {
		this.#role.value = v;
	}
	readonly #zIndex = new SignalCell(0);
	get zIndex(): number {
		return this.#zIndex.value;
	}
	set zIndex(v: number) {
		this.#zIndex.value = v;
	}

	roleFn?: () => ColorRole;
	fadeFactor?: () => number;
	clipPlaneSpec?: ClipPlane | (() => ClipPlane | null);
	warpFn?: (p: Vec3) => Vec3;
	pivotSpec?: Vec3;
	screenFacing = false;
	stageSpace = false;

	parent: Shape | null = null;
	sceneRef: { readonly renderTier: RenderTier; readonly currentTimeMs: number } | null = null;
	readonly children: Shape[] = [];
	/** Compile-time excursion pivot tracker (non-null only on `Group`). */
	readonly excursion: GroupExcursion | null = null;

	get owningScene(): { readonly renderTier: RenderTier; readonly currentTimeMs: number } | null {
		let cur: Shape | null = this;
		while (cur) {
			if (cur.sceneRef) return cur.sceneRef;
			cur = cur.parent;
		}
		return null;
	}

	/** Active viewer `RenderTier` inherited from the owning `Scene` (`'desktop'` when standalone). */
	get effectiveRenderTier(): RenderTier {
		return this.owningScene?.renderTier ?? 'desktop';
	}

	/** Hook notified whenever `this.parent` changes so derived geometry caches can invalidate cleanly. */
	onParentChanged(): void {}
	readonly updaters: UpdaterFn<any>[] = [];
	readonly #attachPoints = new Map<string, (self: any) => Vec3>();

	/** Optional self-owned Three.js renderer hook. */
	createWebGL?(world: THREE.Scene): WebGLSyncHandle;

	/** Optional self-owned 2D SVG `<path>` projection hook. */
	projectPaths?(camera: Camera): OverlayPath[];

	/** Optional hidden screen-reader MathML hook (used by `Formula` and `LiveNumber`). */
	accessibleMathML?(): string | null;

	/** Optional human-readable accessible description announced in the stage live region. */
	accessibleLabel?(): string | null;

	constructor(style: ShapeStyle = {}) {
		this.name = style.name ?? this.constructor.name;
		this.key = style.key;
		this.applyStyle(style);
	}

	protected applyStyle(style: ShapeStyle): void {
		if (style.name !== undefined) this.name = style.name;
		if (style.position) {
			[this.x, this.y, this.z] = style.position;
		}
		if (style.opacity !== undefined) this.opacity = style.opacity;
		if (style.presence !== undefined) this.presence = style.presence;
		if (style.scale !== undefined) this.scale = style.scale;
		if (typeof style.role === 'function') {
			this.roleFn = style.role;
		} else if (style.role !== undefined) {
			this.role = style.role;
		}
		if (style.zIndex !== undefined) this.zIndex = style.zIndex;
		if (style.fade !== undefined) this.fadeFactor = style.fade;
		if (style.clipPlane !== undefined) this.clipPlaneSpec = style.clipPlane;
		if (style.warp !== undefined) this.warpFn = style.warp;
		if (style.pivot !== undefined) this.pivotSpec = style.pivot;
		if (style.screenFacing !== undefined) this.screenFacing = style.screenFacing;
		if (style.stageSpace !== undefined) this.stageSpace = style.stageSpace;
	}

	/** Outermost `screenFacing` ancestor (or `this` if `this.screenFacing === true`). */
	get screenFacingOwner(): Shape | null {
		let cur: Shape | null = this;
		let found: Shape | null = null;
		while (cur) {
			if (cur.screenFacing) found = cur;
			cur = cur.parent;
		}
		return found;
	}

	/** `true` when this shape or an ancestor opts into safe-stage HUD coordinates (`stageSpace: true`). */
	get isStageSpace(): boolean {
		let cur: Shape | null = this;
		while (cur) {
			if (cur.stageSpace) return true;
			cur = cur.parent;
		}
		return false;
	}

	/** Sets the semantic `ColorRole` (or reactive role getter) at setup time. */
	setRole(role: ColorRole | (() => ColorRole)): this {
		if (typeof role === 'function') {
			this.roleFn = role;
		} else {
			this.roleFn = undefined;
			this.role = role;
		}
		return this;
	}

	/** Toggles draw-time camera-facing constant-size billboarding (also works on `Group`s). */
	setScreenFacing(enabled: boolean): this {
		this.screenFacing = enabled;
		return this;
	}

	/** Toggles safe-stage 2D HUD coordinates immune to camera orbit/zoom. */
	setStageSpace(enabled: boolean): this {
		this.stageSpace = enabled;
		return this;
	}

	get position(): Vec3 {
		return [this.x + this.shiftX, this.y + this.shiftY, this.z + this.shiftZ];
	}

	get worldPosition(): Vec3 {
		return this.parent ? this.parent.transformPoint(this.position) : this.position;
	}

	get worldScale(): number {
		return this.scale * (this.parent ? this.parent.worldScale : 1);
	}

	get resolvedRole(): ColorRole {
		return this.roleFn ? this.roleFn() : this.role;
	}

	/**
	 * Resolves this shape's semantic color through all scrub-safe `colorSteps` blends
	 * (staying 100% reactive to theme `Palette` changes like `paperMix`).
	 */
	resolveColor(resolveRole: (role: ColorRole) => Rgb): Rgb {
		let rgb = resolveRole(this.resolvedRole);
		for (const step of this.colorSteps) {
			const p = clamp(step.progress.value, 0, 1);
			if (p > 0) {
				const dst =
					typeof step.target === 'function' ? step.target(resolveRole) : resolveRole(step.target);
				rgb = mixRgb(rgb, dst, p);
			}
		}
		return rgb;
	}

	get effectiveOpacity(): number {
		const own = this.presence * this.opacity * (this.fadeFactor ? this.fadeFactor() : 1);
		return this.parent ? own * this.parent.effectiveOpacity : own;
	}

	/** Collects active `clipPlane`s from this shape and all `Group` ancestors so planes combine on GPU. */
	get activeClipPlanes(): ClipPlane[] {
		const out: ClipPlane[] = [];
		let cur: Shape | null = this;
		while (cur) {
			if (cur.clipPlaneSpec) {
				const own =
					typeof cur.clipPlaneSpec === 'function' ? cur.clipPlaneSpec() : cur.clipPlaneSpec;
				if (own) out.push(own);
			}
			cur = cur.parent;
		}
		return out;
	}

	/** Composed timeline-only 3D orientation quaternion (excludes ambient `idleRot`). */
	get timelineQuat(): Quat {
		let q: Quat = IDENTITY_QUAT;
		if (Math.abs(this.rotAngle) > 1e-7) {
			q = mulQuat(quatFromAxisAngle(this.rotAxis, this.rotAngle), q);
		}
		for (const step of this.rotSteps) {
			const ang = step.progress.value * step.angleRad;
			if (Math.abs(ang) > 1e-7) {
				q = mulQuat(quatFromAxisAngle(step.axis, ang), q);
			}
		}
		return q;
	}

	/** World-space timeline orientation quaternion (composing ancestor `Group` rotations). */
	get worldTimelineQuat(): Quat {
		return this.parent
			? mulQuat(this.parent.worldTimelineQuat, this.timelineQuat)
			: this.timelineQuat;
	}

	/** Composed local 3D orientation quaternion (timeline steps + direct `rotAngle` + ambient `idleRot`). */
	get localQuat(): Quat {
		let q = this.timelineQuat;
		if (Math.abs(this.idleRotAngle) > 1e-7) {
			q = mulQuat(quatFromAxisAngle(this.idleRotAxis, this.idleRotAngle), q);
		}
		return q;
	}

	/** World-space 3D orientation quaternion including ancestor `Group` rotations and `idleRot`. */
	get worldQuat(): Quat {
		return this.parent ? mulQuat(this.parent.worldQuat, this.localQuat) : this.localQuat;
	}

	/** Pure ambient rotation setter for `scene.onIdle(...)` — never pollutes timeline state. */
	setIdleRotation(axis: Vec3, angleRad: number): this {
		if (lenVec(axis) < 1e-9) {
			throw new Error('Rotation axis must be a non-zero 3D vector.');
		}
		this.idleRotAxis = axis;
		this.idleRotAngle = angleRad;
		return this;
	}

	/** Sets an explicit local pivot for `scale` and `rotate` (pass `undefined` to restore geometric center). */
	setPivot(pivot: Vec3 | undefined): this {
		this.pivotSpec = pivot;
		this.#restScale = null;
		return this;
	}

	/**
	 * Build-time resting scale `s0` of this shape (`1` unless pre-scaled via `scaleBy` / `fitTo` / `{ scale: s0 }`,
	 * falling back to `1` when initialized collapsed at `{ scale: 0 }`).
	 */
	resolveRestScale(curScale = this.scale): number {
		if (this.#restScale === null) {
			this.#restScale = Number.isFinite(curScale) && Math.abs(curScale) > 1e-6 ? curScale : 1;
		}
		return this.#restScale;
	}

	/** Un-transformed local geometric center used as the default pivot for `scale` and `rotate`. */
	protected rawLocalPivot(): Vec3 {
		return ORIGIN;
	}

	get localPivot(): Vec3 {
		return this.pivotSpec ?? this.rawLocalPivot();
	}

	#hasCustomRotPivot(piv: Vec3): boolean {
		for (const step of this.rotSteps) {
			if (
				step.about !== undefined &&
				Math.hypot(step.about[0] - piv[0], step.about[1] - piv[1], step.about[2] - piv[2]) > 1e-6
			) {
				return true;
			}
		}
		return false;
	}

	/** Sum of active per-step scale-pivot offsets in unrotated body space (`[0, 0, 0]` on all leaf shapes). */
	currentScaleOffset(): Vec3 {
		if (this.scaleOffsets.length === 0) return ORIGIN;
		let ox = 0;
		let oy = 0;
		let oz = 0;
		for (const entry of this.scaleOffsets) {
			const u = entry.progress.value;
			if (Math.abs(u) > 1e-9) {
				ox += entry.delta[0] * u;
				oy += entry.delta[1] * u;
				oz += entry.delta[2] * u;
			}
		}
		return [ox, oy, oz];
	}

	/**
	 * Registers a constant-`Vec3` body-space scale-pivot offset on `Group`s when the active excursion
	 * pivot differs from `localPivot` (instant no-op on leaf shapes where `this.excursion === null`).
	 */
	pushScalePivotOffset(
		fromScale: number,
		toScale: number,
		progress: Param,
		returnToStart = false
	): boolean {
		if (!this.excursion || Math.abs(fromScale - toScale) <= 1e-7) return false;
		const stepPiv = this.excursion.consumeScaleStepPivot(fromScale, toScale, returnToStart);
		const diff = subVec(stepPiv, this.localPivot);
		if (lenVec(diff) <= 1e-6) return false;
		this.scaleOffsets.push({
			delta: scaleVec(diff, fromScale - toScale),
			progress
		});
		return true;
	}

	#applyTransformChain(
		local: Vec3,
		piv: Vec3,
		includeIdle: boolean,
		scaleVal = this.#scale.value,
		scaleOff = this.currentScaleOffset(),
		rotLimit = this.rotSteps.length
	): Vec3 {
		let cur: Vec3 = [
			piv[0] + (local[0] - piv[0]) * scaleVal + scaleOff[0],
			piv[1] + (local[1] - piv[1]) * scaleVal + scaleOff[1],
			piv[2] + (local[2] - piv[2]) * scaleVal + scaleOff[2]
		];
		if (Math.abs(this.rotAngle) > 1e-7) {
			cur = rotatePoint3D(cur, this.rotAxis, this.rotAngle, piv);
		}
		const n = Math.min(rotLimit, this.rotSteps.length);
		for (let i = 0; i < n; i++) {
			const step = this.rotSteps[i];
			const ang = step.progress.value * step.angleRad;
			if (Math.abs(ang) > 1e-7) {
				cur = rotatePoint3D(cur, step.axis, ang, step.about ?? piv);
			}
		}
		if (includeIdle && Math.abs(this.idleRotAngle) > 1e-7) {
			cur = rotatePoint3D(cur, this.idleRotAxis, this.idleRotAngle, piv);
		}
		return cur;
	}

	#invertTransformChain(inPrePos: Vec3, piv: Vec3, scaleOff: Vec3): Vec3 {
		let cur = inPrePos;
		if (Math.abs(this.idleRotAngle) > 1e-7) {
			cur = rotatePoint3D(cur, this.idleRotAxis, -this.idleRotAngle, piv);
		}
		for (let i = this.rotSteps.length - 1; i >= 0; i--) {
			const step = this.rotSteps[i];
			const ang = step.progress.value * step.angleRad;
			if (Math.abs(ang) > 1e-7) {
				cur = rotatePoint3D(cur, step.axis, -ang, step.about ?? piv);
			}
		}
		if (Math.abs(this.rotAngle) > 1e-7) {
			cur = rotatePoint3D(cur, this.rotAxis, -this.rotAngle, piv);
		}
		const s = this.#scale.value;
		const invS = Math.abs(s) > 1e-7 ? 1 / s : 1;
		return [
			piv[0] + (cur[0] - scaleOff[0] - piv[0]) * invS,
			piv[1] + (cur[1] - scaleOff[1] - piv[1]) * invS,
			piv[2] + (cur[2] - scaleOff[2] - piv[2]) * invS
		];
	}

	/** Evaluates `fn` with `warpFn` temporarily bypassed along `this` and its ancestor chain. */
	withoutChainWarp<T>(fn: () => T): T {
		const saved: [Shape, ((p: Vec3) => Vec3) | undefined][] = [];
		let cur: Shape | null = this;
		while (cur) {
			if (cur.warpFn) {
				saved.push([cur, cur.warpFn]);
				cur.warpFn = undefined;
			}
			cur = cur.parent;
		}
		if (saved.length === 0) return fn();
		try {
			return fn();
		} finally {
			for (const [node, wf] of saved) {
				node.warpFn = wf;
			}
		}
	}

	/**
	 * Evaluates `fn` with `warpFn` bypassed ONLY on `Shape`/`Group` nodes shared by BOTH
	 * `(includeSelf ? this : this.parent)` and `other` (preventing double-warp on shared warped
	 * `Group`s while still inverting non-shared warps across hierarchy boundaries).
	 */
	withoutSharedWarp<T>(other: Shape | null, includeSelf: boolean, fn: () => T): T {
		if (!other) return fn();
		const otherChain = new Set<Shape>();
		let c: Shape | null = other;
		while (c) {
			otherChain.add(c);
			c = c.parent;
		}
		const saved: [Shape, ((p: Vec3) => Vec3) | undefined][] = [];
		let cur: Shape | null = includeSelf ? this : this.parent;
		while (cur) {
			if (cur.warpFn && otherChain.has(cur)) {
				saved.push([cur, cur.warpFn]);
				cur.warpFn = undefined;
			}
			cur = cur.parent;
		}
		if (saved.length === 0) return fn();
		try {
			return fn();
		} finally {
			for (const [node, wf] of saved) {
				node.warpFn = wf;
			}
		}
	}

	/** Maps a world point into this shape's pre-`warpFn` parent frame (inverting `parent` + own `warpFn`). */
	unwarpInParent(worldPt: Vec3): Vec3 {
		const inParent = this.parent ? this.parent.inverseTransformPoint(worldPt) : worldPt;
		return this.warpFn ? invertWarp3D(this.warpFn, inParent) : inParent;
	}

	/** Converts a world-space point displacement `fromWorld -> toWorld` into a delta on `this.x/y/z`. */
	localPosDelta(fromWorld: Vec3, toWorld: Vec3): Vec3 {
		return subVec(this.unwarpInParent(toWorld), this.unwarpInParent(fromWorld));
	}

	/** Evaluates `pivAtSave + scaleOffAtSave` through the first `rotLimit` rotation steps around `pivAtSave`. */
	applyPrePosForRestore(
		pivAtSave: Vec3,
		scaleOffAtSave: Vec3,
		rotLimit = this.rotSteps.length
	): Vec3 {
		return this.#applyTransformChain(pivAtSave, pivAtSave, false, 1, scaleOffAtSave, rotLimit);
	}

	/** Applies local scale, `scaleOffsets`, and timeline `rotSteps` around `localPivot` BEFORE adding `this.position`. */
	transformLocalPrePos(local: Vec3): Vec3 {
		return this.#applyTransformChain(local, this.localPivot, false);
	}

	/**
	 * Captures a complete scrub-safe snapshot of this shape (and any `Group` descendants)
	 * without mutating `this.savedState` (used by internal round-trip transitions).
	 */
	captureState(): SavedShapeState {
		this.resolveRestScale();
		const piv = [...this.localPivot] as Vec3;
		const prePos = this.transformLocalPrePos(piv);
		const pos = this.position;
		const pivInParentAtSave: Vec3 = [prePos[0] + pos[0], prePos[1] + pos[1], prePos[2] + pos[2]];

		const snapBaseRole = this.resolvedRole;
		const snapColorSteps = this.colorSteps.map((s) => ({
			target: s.target,
			weight: clamp(s.progress.value, 0, 1)
		}));
		const colorRecipe = (resolveRole: (role: ColorRole) => Rgb): Rgb => {
			let rgb = resolveRole(snapBaseRole);
			for (const s of snapColorSteps) {
				if (s.weight > 0) {
					const dst =
						typeof s.target === 'function' ? s.target(resolveRole) : resolveRole(s.target);
					rgb = mixRgb(rgb, dst, s.weight);
				}
			}
			return rgb;
		};

		const extraProps: Record<string, number> = {};
		const selfAny = this as Record<string, any>;
		for (const prop of SUBCLASS_NUMERIC_PROPS) {
			if (typeof selfAny[prop] === 'number') {
				extraProps[prop] = selfAny[prop];
			}
		}

		const childrenStates = new Map<Shape, SavedShapeState>();
		for (const child of this.children) {
			childrenStates.set(child, child.captureState());
		}

		const excursionSnap = this.excursion?.snapshot();

		return {
			x: this.x,
			y: this.y,
			z: this.z,
			shiftX: this.shiftX,
			shiftY: this.shiftY,
			shiftZ: this.shiftZ,
			scale: this.scale,
			scaleOffsetAtSave: this.currentScaleOffset(),
			scaleExcursionPivotAtSave: excursionSnap?.scaleExcursionPivotAtSave ?? null,
			rotExcursionInParentAtSave: excursionSnap?.rotExcursionInParentAtSave ?? null,
			opacity: this.opacity,
			presence: this.presence,
			pivotAtSave: piv,
			pivInParentAtSave,
			quat: this.timelineQuat,
			colorRecipe,
			extraProps,
			childrenStates
		};
	}

	/**
	 * Captures and persists a complete scrub-safe snapshot on `this.savedState`
	 * so a later beat can animate smoothly back to it via `restore(shape)`.
	 */
	saveState(): SavedShapeState {
		const snapshot = this.captureState();
		const persistRec = (node: Shape, snap: SavedShapeState) => {
			node.savedState = snap;
			for (const [child, childSnap] of snap.childrenStates) {
				persistRec(child, childSnap);
			}
		};
		persistRec(this, snapshot);
		return snapshot;
	}

	/** Applies only this shape's own local transform (without ancestor `parent` transforms). */
	transformLocalOnly(local: Vec3, precomputedPivot?: Vec3, precomputedQuat?: Quat): Vec3 {
		const piv = precomputedPivot ?? this.localPivot;
		const scaleOff = this.currentScaleOffset();
		const hasScaleOff =
			Math.abs(scaleOff[0]) > 1e-7 || Math.abs(scaleOff[1]) > 1e-7 || Math.abs(scaleOff[2]) > 1e-7;
		let px: number;
		let py: number;
		let pz: number;

		if (this.#hasCustomRotPivot(piv)) {
			[px, py, pz] = this.#applyTransformChain(local, piv, true, this.#scale.value, scaleOff);
		} else {
			const s = this.#scale.value;
			px = piv[0] + (local[0] - piv[0]) * s + (hasScaleOff ? scaleOff[0] : 0);
			py = piv[1] + (local[1] - piv[1]) * s + (hasScaleOff ? scaleOff[1] : 0);
			pz = piv[2] + (local[2] - piv[2]) * s + (hasScaleOff ? scaleOff[2] : 0);
			const q = precomputedQuat ?? this.localQuat;
			const isIdentity = Math.abs(q[0]) < 1e-7 && Math.abs(q[1]) < 1e-7 && Math.abs(q[2]) < 1e-7;
			if (!isIdentity) {
				const rotated = rotateByQuat([px - piv[0], py - piv[1], pz - piv[2]], q);
				px = rotated[0] + piv[0];
				py = rotated[1] + piv[1];
				pz = rotated[2] + piv[2];
			}
		}

		const pos = this.position;
		const moved: Vec3 = [px + pos[0], py + pos[1], pz + pos[2]];
		return this.warpFn ? this.warpFn(moved) : moved;
	}

	/** Transforms a local point through this shape (pivoted around `localPivot`) and all ancestor `Group`s. */
	transformPoint(local: Vec3): Vec3 {
		const own = this.transformLocalOnly(local);
		return this.parent ? this.parent.transformPoint(own) : own;
	}

	/** Transforms a batch of local points, hoisting all `$state` reads once per shape. */
	transformBatch(points: readonly Vec3[], precomputedPivot?: Vec3): Vec3[] {
		const n = points.length;
		if (n === 0) return [];
		const s = this.#scale.value;
		const [posX, posY, posZ] = this.position;
		const wf = this.warpFn;
		const piv = precomputedPivot ?? this.localPivot;
		const scaleOff = this.currentScaleOffset();
		const hasScaleOff =
			Math.abs(scaleOff[0]) > 1e-7 || Math.abs(scaleOff[1]) > 1e-7 || Math.abs(scaleOff[2]) > 1e-7;
		const customRot = this.#hasCustomRotPivot(piv);
		const q = customRot ? IDENTITY_QUAT : this.localQuat;
		const isIdentityRot =
			!customRot && Math.abs(q[0]) < 1e-7 && Math.abs(q[1]) < 1e-7 && Math.abs(q[2]) < 1e-7;

		// Fast path: identity local transform (common for static children inside a Group/Formula!)
		if (
			isIdentityRot &&
			!hasScaleOff &&
			Math.abs(s - 1) < 1e-7 &&
			Math.abs(posX) < 1e-7 &&
			Math.abs(posY) < 1e-7 &&
			Math.abs(posZ) < 1e-7 &&
			!wf
		) {
			if (this.parent) return this.parent.transformBatch(points);
			return points.map((p): Vec3 => [p[0], p[1], p[2]]);
		}

		const ownPts = new Array<Vec3>(n);

		if (isIdentityRot && !wf) {
			const px0 = piv[0];
			const py0 = piv[1];
			const pz0 = piv[2];
			const tx = posX + scaleOff[0];
			const ty = posY + scaleOff[1];
			const tz = posZ + scaleOff[2];
			for (let i = 0; i < n; i++) {
				const p = points[i];
				ownPts[i] = [
					px0 + (p[0] - px0) * s + tx,
					py0 + (p[1] - py0) * s + ty,
					pz0 + (p[2] - pz0) * s + tz
				];
			}
		} else {
			for (let i = 0; i < n; i++) {
				ownPts[i] = this.transformLocalOnly(points[i], piv, q);
			}
		}
		return this.parent ? this.parent.transformBatch(ownPts) : ownPts;
	}

	/**
	 * Shared non-recursive world-to-local mapper for morph target & bridge shapes (`Curve` and `Surface`):
	 * computes the target point cloud's pre-position center once without reading `this.localPivot`
	 * so `pushMorphToShape` and post-`restore()` bridges never recurse on live center pivots.
	 */
	inverseWorldPoints(
		worldPts: readonly Vec3[],
		centerFromInParent?: (pts: Vec3[]) => Vec3
	): Vec3[] {
		if (worldPts.length === 0) return [];
		if (this.pivotSpec) {
			return worldPts.map((p) => this.inverseTransformPoint(p, this.pivotSpec));
		}
		const inParentPts = worldPts.map((p) => this.unwarpInParent(p));
		const inParentCenter = centerFromInParent
			? centerFromInParent(inParentPts)
			: boundsFromPoints(inParentPts).center;
		const localCenter = subVec(inParentCenter, this.position);
		return worldPts.map((p) => this.inverseTransformPoint(p, localCenter));
	}
	/** Inverts world-to-local transform (including `warpFn`, `Axes.fromStage`, and child placement). */
	inverseTransformPoint(worldPt: Vec3, explicitLocalPivot?: Vec3): Vec3 {
		let inParent = this.parent ? this.parent.inverseTransformPoint(worldPt) : worldPt;
		if (this.warpFn) {
			inParent = invertWarp3D(this.warpFn, inParent);
		}
		const piv = explicitLocalPivot ?? this.localPivot;
		const cur = subVec(inParent, this.position);
		const scaleOff = this.currentScaleOffset();
		const hasScaleOff =
			Math.abs(scaleOff[0]) > 1e-7 || Math.abs(scaleOff[1]) > 1e-7 || Math.abs(scaleOff[2]) > 1e-7;

		if (this.#hasCustomRotPivot(piv) || hasScaleOff) {
			return this.#invertTransformChain(cur, piv, scaleOff);
		}

		const unrot = rotateByQuat(subVec(cur, piv), conjQuat(this.localQuat));
		const invS = Math.abs(this.#scale.value) > 1e-7 ? 1 / this.#scale.value : 1;
		return addVec(scaleVec(unrot, invS), piv);
	}

	/** Converts a world-space displacement vector into this shape's local coordinate space. */
	worldDeltaToLocal(worldDelta: Vec3): Vec3 {
		const inParent = this.parent ? this.parent.worldDeltaToLocal(worldDelta) : worldDelta;
		const unrot = rotateByQuat(inParent, conjQuat(this.localQuat));
		const invS = Math.abs(this.scale) > 1e-7 ? 1 / this.scale : 1;
		return scaleVec(unrot, invS);
	}

	// ---- 3D Bounds & Named Attach Points ----

	/** Override in geometric subclasses to supply ungrouped world bounds. */
	protected localBounds(): Bounds3D | null {
		return boundsFromPoints([this.worldPosition]);
	}

	/** Full 3D world bounding box of this shape and any child shapes. */
	bounds(): Bounds3D {
		const boxes: Bounds3D[] = [];
		const own = this.localBounds();
		if (own && (this.children.length === 0 || own.width > 0 || own.height > 0 || own.depth > 0)) {
			boxes.push(own);
		}
		for (const child of this.children) {
			boxes.push(child.bounds());
		}
		return boxes.length > 0 ? mergeBounds(boxes) : boundsFromPoints([this.worldPosition]);
	}

	center(): Vec3 {
		return this.bounds().center;
	}

	/** Returns the outer point on this shape's bounding box in `direction` (edges or corners). */
	edge(direction: Vec3): Vec3 {
		return boxEdge(this.bounds(), direction);
	}

	/** Registers a named 3D attach point for pinning HTML labels/callouts. */
	attach(name: string, resolver: (self: this) => Vec3): this {
		this.#attachPoints.set(name, resolver);
		return this;
	}

	/** Returns `true` if `name` is a registered or built-in attach point on this shape. */
	hasAttach(name = 'center'): boolean {
		if (this.#attachPoints.has(name)) return true;
		switch (name) {
			case 'center':
			case 'top':
			case 'bottom':
			case 'left':
			case 'right':
			case 'top-left':
			case 'top-right':
			case 'bottom-left':
			case 'bottom-right':
				return true;
			default:
				return false;
		}
	}

	/** Resolves a named attach point (`'center'`, `'top'`, `'bottom'`, `'left'`, `'right'`, corners, or custom). */
	resolveAttach(name = 'center'): Vec3 {
		const custom = this.#attachPoints.get(name);
		if (custom) return custom(this);
		switch (name) {
			case 'center':
				return this.center();
			case 'top':
				return this.edge([0, 1, 0]);
			case 'bottom':
				return this.edge([0, -1, 0]);
			case 'left':
				return this.edge([-1, 0, 0]);
			case 'right':
				return this.edge([1, 0, 0]);
			case 'top-left':
				return this.edge([-1, 1, 0]);
			case 'top-right':
				return this.edge([1, 1, 0]);
			case 'bottom-left':
				return this.edge([-1, -1, 0]);
			case 'bottom-right':
				return this.edge([1, -1, 0]);
			default:
				throw new Error(`Unknown attach point "${name}" on ${this.name}.`);
		}
	}

	/** Declarative time-windowed screen-facing anchor steps pushed by `transformMatching` non-curve glides. */
	readonly glideAnchorSteps: {
		startMs: number;
		endMs: number;
		resolve: (base: Vec3) => Vec3;
	}[] = [];

	/** Active draw-time screen-facing anchor (overridden by `Curve`, `Surface` & `Group` to track morph target anchors). */
	activeScreenAnchor(): Vec3 | null {
		const owner = this.screenFacingOwner;
		if (!owner) return null;
		const base = owner.worldPosition;
		if (this.glideAnchorSteps.length > 0) {
			const ms = this.owningScene?.currentTimeMs;
			if (ms !== undefined) {
				for (let i = this.glideAnchorSteps.length - 1; i >= 0; i--) {
					const step = this.glideAnchorSteps[i];
					if (ms >= step.startMs - 1e-3 && ms < step.endMs - 1e-3) {
						return step.resolve(base);
					}
				}
			}
		}
		return base;
	}

	/** Base WebGL `renderOrder` when rendered as a `stageSpace` or `screenFacing` overlay, else `null`. */
	overlayRenderOrder(): number | null {
		const stageHud = this.isStageSpace;
		const sfOwner = stageHud ? null : this.screenFacingOwner;
		if (!stageHud && !sfOwner) return null;
		return 1000 + (sfOwner?.zIndex ?? this.zIndex) * 2;
	}

	/** Projects a single world point through active `stageSpace` or `screenFacing` overlay mode. */
	projectOverlayPoint(pt: Vec3, camera: Camera): Vec3 {
		if (this.isStageSpace) return projectStageSpace(pt, camera);
		const anchor = this.activeScreenAnchor();
		return anchor ? projectScreenFacing(pt, anchor, camera) : pt;
	}

	/** Writes world vertices into a WebGL `Float32Array`, applying `stageSpace` or `screenFacing` when active. */
	writeOverlayVerts(worldVerts: readonly Vec3[], camera: Camera, outBuf: Float32Array): number {
		if (this.isStageSpace) {
			return writeStageSpaceVerts(worldVerts, camera, outBuf);
		}
		const anchor = this.activeScreenAnchor();
		if (anchor) {
			return writeScreenFacingVerts(worldVerts, anchor, camera, outBuf);
		}
		const maxVerts = Math.min(worldVerts.length, Math.floor(outBuf.length / 3));
		for (let i = 0; i < maxVerts; i++) {
			const p = worldVerts[i];
			const o = i * 3;
			outBuf[o] = p[0];
			outBuf[o + 1] = p[1];
			outBuf[o + 2] = p[2];
		}
		return maxVerts;
	}

	/**
	 * Resolves a named attach point in rendered world coordinates, applying draw-time
	 * `stageSpace` or `screenFacing` projection when active so overlays stay glued
	 * to the visible bounds at any camera zoom or 3D orbit angle.
	 */
	resolveRenderedAttach(name: string, camera: Camera): Vec3 {
		return this.projectOverlayPoint(this.resolveAttach(name), camera);
	}

	// ---- Spatial Placement & Sizing ----

	moveTo(point: Vec3): this {
		return this.shift(this.localPosDelta(this.center(), point));
	}

	/** Invalidates cached pivot state on `Group` ancestors when children are imperatively placed. */
	invalidatePivot(): void {}

	/** Freezes cached pivot state at scene build time so runtime updaters/`moveAlong` cannot drift it. */
	freezePivot(): void {}

	shift(delta: Vec3): this {
		this.x += delta[0];
		this.y += delta[1];
		this.z += delta[2];
		this.parent?.invalidatePivot();
		return this;
	}

	scaleBy(factor: number): this {
		const c = this.center();
		this.scale *= factor;
		this.#restScale = null;
		this.parent?.invalidatePivot();
		return this.moveTo(c);
	}

	setOpacity(opacity: number): this {
		this.opacity = opacity;
		return this;
	}

	setPresence(presence: number): this {
		this.presence = presence;
		return this;
	}

	setClipPlane(plane: ClipPlane | (() => ClipPlane | null) | undefined): this {
		this.clipPlaneSpec = plane;
		return this;
	}

	/** Applies a point-wise deformation rule `p => p'` to this shape (inherited by descendants via `transformPoint`). */
	warp(fn: (p: Vec3) => Vec3): this {
		const prev = this.warpFn;
		this.warpFn = prev ? (p) => fn(prev(p)) : fn;
		return this;
	}

	/** Places this shape adjacent to `target` along `direction` separated by `buff` world units. */
	nextTo(target: Shape | Vec3, direction: Vec3 = DOWN, buff = 0.35): this {
		const dir = normVec(direction);
		const targetAnchor = Array.isArray(target) ? target : target.edge(dir);
		const ownOpposite = this.edge(scaleVec(dir, -1));
		const desiredOwnEdge = addVec(targetAnchor, scaleVec(dir, buff));
		return this.shift(this.localPosDelta(ownOpposite, desiredOwnEdge));
	}

	/** Aligns this shape's edge/corner in `direction` with `target`'s edge/corner. */
	alignTo(target: Shape | Bounds3D, direction: Vec3): this {
		const targetBox = 'min' in target ? target : target.bounds();
		const a = boxEdge(this.bounds(), direction);
		const b = boxEdge(targetBox, direction);
		const worldDelta: Vec3 = [
			Math.abs(direction[0]) > 0.15 ? b[0] - a[0] : 0,
			Math.abs(direction[1]) > 0.15 ? b[1] - a[1] : 0,
			Math.abs(direction[2]) > 0.15 ? b[2] - a[2] : 0
		];
		const c = this.center();
		return this.shift(this.localPosDelta(c, addVec(c, worldDelta)));
	}

	/** Uniformly scales this shape so its bounding box fits inside `width` / `height` / `depth`. */
	fitTo(spec: { width?: number; height?: number; depth?: number }): this {
		const b = this.bounds();
		const ratios: number[] = [];
		if (spec.width !== undefined && b.width > 1e-6) ratios.push(spec.width / b.width);
		if (spec.height !== undefined && b.height > 1e-6) ratios.push(spec.height / b.height);
		if (spec.depth !== undefined && b.depth > 1e-6) ratios.push(spec.depth / b.depth);
		if (ratios.length > 0) {
			this.scaleBy(Math.min(...ratios));
		}
		return this;
	}

	/** Sizes and centers this shape to wrap around `target` with `pad` margin on each side. */
	wrapAround(target: Shape, pad = 0.28): this {
		const tb = target.bounds();
		this.fitTo({
			width: tb.width > 1e-5 ? tb.width + pad * 2 : undefined,
			height: tb.height > 1e-5 ? tb.height + pad * 2 : undefined
		});
		return this.moveTo(tb.center);
	}

	// ---- Hierarchy & Updaters ----

	add(...items: Shape[]): this {
		for (const item of items) {
			if (item === this) continue;
			if (item.parent && item.parent !== this) {
				const oldParent = item.parent;
				const idx = oldParent.children.indexOf(item);
				if (idx >= 0) oldParent.children.splice(idx, 1);
				oldParent.invalidatePivot();
			}
			const changedParent = item.parent !== this;
			item.parent = this;
			if (!this.children.includes(item)) {
				this.children.push(item);
			}
			if (changedParent) {
				item.onParentChanged();
			}
		}
		return this;
	}

	addUpdater(fn: UpdaterFn<this>): this {
		this.updaters.push(fn);
		return this;
	}

	runUpdaters(sceneTimeSec: number, beatIdleSec: number): void {
		for (const fn of this.updaters) fn(this, sceneTimeSec, beatIdleSec);
		for (const sub of this.children) sub.runUpdaters(sceneTimeSec, beatIdleSec);
	}

	/** Flattens this shape and all descendants in draw order. */
	family(): Shape[] {
		const out: Shape[] = [this];
		for (const sub of this.children) out.push(...sub.family());
		return out;
	}

	/**
	 * Shared two-tween builder for all scale-changing motions (`scaleTo`, `animate.set`, `growFrom`, `pulse`):
	 * pairs a constant-`Vec3` body-space `scaleOffsets` excursion tween on `Group`s with the target `Shape`
	 * property tween while keeping `this.scale` a direct scalar `SignalCell`.
	 */
	buildScaledAnim(
		label: string,
		timing: MotionTiming,
		config: {
			returnToStart?: boolean;
			skipShapePrepare?: boolean;
			resolveStep: (
				progress: Param,
				localStartMs: number,
				durMs: number
			) => {
				fromScale: number;
				toScale: number;
				onOffset?: (offsetProgress: Param | undefined) => void;
			} | null;
			shapeProps: (offsetProgress: Param | undefined) => Record<string, any>;
		}
	): AnimSpec {
		const progress = new Param(0, { label: `${label}.offset`, min: 0, max: 1 });
		let offsetProgress: Param | undefined;
		return {
			kind: 'group',
			label,
			lagRatio: 0,
			...timing,
			animations: [
				{
					kind: 'tween',
					label: `${label}.offset`,
					target: progress,
					returnToStart: config.returnToStart,
					props: onceAtStart(label, (localStartMs, durMs) => {
						const step = config.resolveStep(progress, localStartMs, durMs);
						if (!step) {
							offsetProgress = undefined;
							return {};
						}
						this.resolveRestScale(step.fromScale);
						const hasOffset = this.pushScalePivotOffset(
							step.fromScale,
							step.toScale,
							progress,
							Boolean(config.returnToStart)
						);
						offsetProgress = hasOffset ? progress : undefined;
						step.onOffset?.(offsetProgress);
						return hasOffset ? { baseValue: [0, 1] } : {};
					})
				},
				{
					kind: 'tween',
					label,
					target: this,
					skipPrepare: config.skipShapePrepare ?? true,
					returnToStart: config.returnToStart,
					props: () => config.shapeProps(offsetProgress)
				}
			]
		};
	}

	// ---- Fluent `.animate` Builder ----

	get animate() {
		return {
			moveTo: (to: Vec3, opts: MotionTiming = {}): AnimSpec => ({
				kind: 'tween',
				label: `moveTo(${this.name})`,
				target: this,
				props: () => {
					const localDelta = this.localPosDelta(this.center(), to);
					return {
						x: this.x + localDelta[0],
						y: this.y + localDelta[1],
						z: this.z + localDelta[2]
					};
				},
				...opts
			}),
			shift: (delta: Vec3, opts: MotionTiming = {}): AnimSpec => ({
				kind: 'tween',
				label: `shift(${this.name})`,
				target: this,
				props: () => {
					const c = this.center();
					const localDelta = this.localPosDelta(c, addVec(c, delta));
					return {
						x: this.x + localDelta[0],
						y: this.y + localDelta[1],
						z: this.z + localDelta[2]
					};
				},
				...opts
			}),
			scaleTo: (scale: number, opts: MotionTiming = {}): AnimSpec =>
				this.buildScaledAnim(`scaleTo(${this.name})`, opts, {
					resolveStep: () => ({ fromScale: this.scale, toScale: scale }),
					shapeProps: () => ({ scale: [this.scale, scale] })
				}),
			setOpacity: (opacity: number, opts: MotionTiming = {}): AnimSpec => ({
				kind: 'tween',
				label: `setOpacity(${this.name})`,
				target: this,
				props: { opacity },
				...opts
			}),
			set: (
				props: Record<string, number | [number, number]> | (() => Record<string, any>),
				opts: MotionTiming & { rateFunc?: RateFunc } = {}
			): AnimSpec => {
				let resolvedSnapshot: Record<string, any> | null = null;
				const resolveOnce = () => {
					if (resolvedSnapshot) return resolvedSnapshot;
					const resolved = typeof props === 'function' ? props() : props;
					for (const key of Object.keys(resolved)) {
						if (!(key in this)) {
							throw new Error(`Unknown property "${key}" in animate.set() on ${this.name}.`);
						}
					}
					resolvedSnapshot = { ...resolved };
					return resolvedSnapshot;
				};
				return this.buildScaledAnim(`set(${this.name})`, opts, {
					skipShapePrepare: false,
					resolveStep: () => {
						const resolved = resolveOnce();
						if (!('scale' in resolved)) return null;
						const rawScale = resolved.scale;
						const fromScale = Array.isArray(rawScale) ? Number(rawScale[0]) : this.scale;
						const toScale = Array.isArray(rawScale) ? Number(rawScale[1]) : Number(rawScale);
						return Number.isFinite(fromScale) && Number.isFinite(toScale)
							? { fromScale, toScale }
							: null;
					},
					shapeProps: () => resolveOnce()
				});
			}
		};
	}
}

/**
 * Compile-time `Group` excursion pivot tracker (`src/lib/engine/DESIGN.md §4` · `README.md §3`).
 *
 * Captures the children's live center once when a `Group` leaves its resting scale `s0` (`1` unless
 * pre-scaled via `scaleBy` / `fitTo`) or its starting orientation (`rotSteps` net quaternion === identity),
 * holds that fixed `Vec3` across chained steps, and releases it on the step returning to `s0` / starting orientation.
 * Single-compile invariant: `Scene.build()` compiles once per `Scene` (`RenderTier` switches at seek time without recompiling).
 */
class GroupExcursion {
	readonly #group: Group;
	#scalePivot: Vec3 | null = null;
	#rotAbout: Vec3 | null = null;

	constructor(group: Group) {
		this.#group = group;
	}

	/** Clears both active excursions when `group.setPivot(...)` updates the explicit pivot. */
	resetAll(): void {
		this.#scalePivot = null;
		this.#rotAbout = null;
	}

	/** Clears any active rotation excursion when an explicit `{ about }` pivot overrides it. */
	clearRot(): void {
		this.#rotAbout = null;
	}

	/** Stateful compile-time consumer (called once per scale step): resolves & updates `#scalePivot`. */
	consumeScaleStepPivot(fromScale: number, toScale: number, returnToStart = false): Vec3 {
		const g = this.#group;
		if (g.pivotSpec !== undefined) return g.pivotSpec;
		const baseScale = g.resolveRestScale(fromScale);
		if (returnToStart) return [...g.rawStepPivot()];
		const atBaseStart = Math.abs(fromScale - baseScale) <= 1e-6;
		const atBaseEnd = Math.abs(toScale - baseScale) <= 1e-6;
		if (atBaseStart || this.#scalePivot === null) {
			this.#scalePivot = Math.abs(fromScale) <= 1e-6 ? [...g.localPivot] : [...g.rawStepPivot()];
		}
		const chosen = this.#scalePivot;
		if (atBaseEnd) {
			this.#scalePivot = null;
		}
		return chosen;
	}

	/**
	 * Stateful compile-time consumer (called once per rotation step): resolves & updates `#rotAbout`,
	 * releasing when net timeline `rotSteps` return to identity (back to `group`'s base `rotAngle`).
	 */
	consumeRotStepAbout(axis: Vec3, angleRad: number, returnToStart = false): Vec3 {
		const g = this.#group;
		const freshAbout = () => g.transformLocalPrePos(g.rawStepPivot());
		if (g.pivotSpec !== undefined || returnToStart) return freshAbout();
		const curStepsQ = this.#stepsQuatFromTotal(g.timelineQuat);
		const atBaseStart = GroupExcursion.#isIdentityQuat(curStepsQ);
		if (atBaseStart || this.#rotAbout === null) {
			this.#rotAbout = [...freshAbout()];
		}
		const chosen = this.#rotAbout;
		const nextStepsQ = mulQuat(quatFromAxisAngle(axis, angleRad), curStepsQ);
		if (GroupExcursion.#isIdentityQuat(nextStepsQ)) {
			this.#rotAbout = null;
		}
		return chosen;
	}

	/** Captures active excursion pivots for `captureState()` / `saveState()`. */
	snapshot(): {
		scaleExcursionPivotAtSave: Vec3 | null;
		rotExcursionInParentAtSave: Vec3 | null;
	} {
		this.#group.resolveRestScale();
		const pos = this.#group.position;
		return {
			scaleExcursionPivotAtSave: this.#scalePivot ? ([...this.#scalePivot] as Vec3) : null,
			rotExcursionInParentAtSave: this.#rotAbout ? addVec(this.#rotAbout, pos) : null
		};
	}

	/** Restores active excursion pivots after a `restore()` step compiles. */
	restoreFromSnapshot(snap: SavedShapeState, targetPos: Vec3): void {
		const baseScale = this.#group.resolveRestScale(snap.scale);
		this.#scalePivot =
			Math.abs(snap.scale - baseScale) <= 1e-6
				? null
				: snap.scaleExcursionPivotAtSave
					? ([...snap.scaleExcursionPivotAtSave] as Vec3)
					: null;
		const savedStepsQ = this.#stepsQuatFromTotal(snap.quat);
		this.#rotAbout = GroupExcursion.#isIdentityQuat(savedStepsQ)
			? null
			: snap.rotExcursionInParentAtSave
				? subVec(snap.rotExcursionInParentAtSave, targetPos)
				: null;
	}

	#stepsQuatFromTotal(totalQuat: Quat): Quat {
		const g = this.#group;
		if (Math.abs(g.rotAngle) <= 1e-7) return totalQuat;
		const baseQ = quatFromAxisAngle(g.rotAxis, g.rotAngle);
		return mulQuat(totalQuat, conjQuat(baseQ));
	}

	static #isIdentityQuat(q: Quat): boolean {
		return Math.hypot(q[0], q[1], q[2]) <= 1e-5;
	}
}

/**
 * Group of shapes with read-time hierarchy composition (transforms, presence/opacity,
 * `warp`, `clipPlane`) and row, column, and grid layout (`arrange`).
 */
export class Group extends Shape {
	override readonly kind: string = 'group';
	override readonly excursion = new GroupExcursion(this);
	#cachedPivot: Vec3 | null = null;
	#bypassOwnTransform = false;
	#pivotFrozen = false;

	constructor(...items: (Shape | ShapeStyle)[]) {
		const last = items[items.length - 1];
		const hasStyle = last !== undefined && !(last instanceof Shape);
		const style: ShapeStyle = hasStyle ? (last as ShapeStyle) : {};
		const shapes = (hasStyle ? items.slice(0, -1) : items) as Shape[];
		super({ name: 'Group', ...style });
		this.add(...shapes);
	}

	protected override localBounds(): Bounds3D | null {
		return null;
	}

	/**
	 * Tracks any active morph target anchor on direct children (e.g. `Formula` during
	 * `transformMatching`) so overlays attached to the whole `Group` / `Formula` glide with its glyphs.
	 */
	override activeScreenAnchor(): Vec3 | null {
		const base = super.activeScreenAnchor();
		if (!base) return null;
		let sx = 0;
		let sy = 0;
		let sz = 0;
		let moved = 0;
		for (const child of this.children) {
			const ca = child.activeScreenAnchor();
			if (
				ca &&
				(Math.abs(ca[0] - base[0]) > 1e-5 ||
					Math.abs(ca[1] - base[1]) > 1e-5 ||
					Math.abs(ca[2] - base[2]) > 1e-5)
			) {
				sx += ca[0];
				sy += ca[1];
				sz += ca[2];
				moved++;
			}
		}
		return moved > 0 ? [sx / moved, sy / moved, sz / moved] : base;
	}

	override invalidatePivot(): void {
		if (this.#pivotFrozen) return;
		this.#cachedPivot = null;
		this.parent?.invalidatePivot();
	}

	override freezePivot(): void {
		if (this.#cachedPivot === null) this.rawLocalPivot();
		this.#pivotFrozen = true;
	}

	override add(...items: Shape[]): this {
		this.invalidatePivot();
		return super.add(...items);
	}

	override setPivot(pivot: Vec3 | undefined): this {
		this.invalidatePivot();
		this.excursion.resetAll();
		return super.setPivot(pivot);
	}

	override get worldScale(): number {
		return this.#bypassOwnTransform ? 1 : super.worldScale;
	}

	override transformPoint(local: Vec3): Vec3 {
		if (this.#bypassOwnTransform) return local;
		return super.transformPoint(local);
	}

	override transformBatch(points: readonly Vec3[]): Vec3[] {
		if (this.#bypassOwnTransform) return points.map((p) => [...p] as Vec3);
		return super.transformBatch(points);
	}

	override inverseTransformPoint(worldPt: Vec3, explicitLocalPivot?: Vec3): Vec3 {
		if (this.#bypassOwnTransform) return worldPt;
		return super.inverseTransformPoint(worldPt, explicitLocalPivot);
	}

	override worldDeltaToLocal(worldDelta: Vec3): Vec3 {
		if (this.#bypassOwnTransform) return worldDelta;
		return super.worldDeltaToLocal(worldDelta);
	}

	liveRawPivot(): Vec3 {
		if (this.#bypassOwnTransform || this.children.length === 0) return ORIGIN;
		this.#bypassOwnTransform = true;
		try {
			const boxes = this.children.map((c) => c.bounds());
			return mergeBounds(boxes).center;
		} finally {
			this.#bypassOwnTransform = false;
		}
	}

	rawStepPivot(): Vec3 {
		return this.pivotSpec ?? this.liveRawPivot();
	}

	/**
	 * Lazily captures the group's geometric center once (without detaching children)
	 * so derived sibling shapes like `Line(p1, p2)` never recurse and moving one child
	 * inside a rotated/scaled group never shifts stationary siblings.
	 */
	protected override rawLocalPivot(): Vec3 {
		if (this.#cachedPivot !== null) return this.#cachedPivot;
		if (this.#bypassOwnTransform || this.children.length === 0) return ORIGIN;
		const center = this.liveRawPivot();
		this.#cachedPivot = center;
		return center;
	}

	/**
	 * Arranges child shapes in a row (`RIGHT`), column (`DOWN`), or multi-column grid (`cols`),
	 * then centers the group at `options.center ?? ORIGIN`.
	 */
	arrange(
		direction: Vec3 = RIGHT,
		options: { buff?: number; cols?: number; align?: Vec3; center?: Vec3 } = {}
	): this {
		const n = this.children.length;
		if (n === 0) return this;
		this.#pivotFrozen = false;
		this.#cachedPivot = null;
		this.x = 0;
		this.y = 0;
		this.z = 0;
		const buff = options.buff ?? 0.4;
		const targetCenter = options.center ?? ORIGIN;

		this.#bypassOwnTransform = true;
		try {
			if (options.cols && options.cols > 0) {
				const cols = options.cols;
				const rows = Math.ceil(n / cols);
				const boxes = this.children.map((c) => c.bounds());
				const colW = Array.from({ length: cols }, (_, col) =>
					Math.max(0, ...boxes.filter((_, idx) => idx % cols === col).map((b) => b.width))
				);
				const rowH = Array.from({ length: rows }, (_, row) =>
					Math.max(
						0,
						...boxes.filter((_, idx) => Math.floor(idx / cols) === row).map((b) => b.height)
					)
				);

				let yCursor = 0;
				for (let r = 0; r < rows; r++) {
					let xCursor = 0;
					for (let c = 0; c < cols; c++) {
						const idx = r * cols + c;
						if (idx >= n) break;
						this.children[idx].moveTo([xCursor + colW[c] * 0.5, -(yCursor + rowH[r] * 0.5), 0]);
						xCursor += colW[c] + buff;
					}
					yCursor += rowH[r] + buff;
				}
			} else {
				const dir = normVec(direction);
				this.children[0].moveTo(ORIGIN);
				for (let i = 1; i < n; i++) {
					this.children[i].nextTo(this.children[i - 1], dir, buff);
					if (options.align) {
						this.children[i].alignTo(this.children[0], options.align);
					}
				}
			}

			const localCenter = this.center();
			for (const child of this.children) {
				child.shift(scaleVec(localCenter, -1));
			}
		} finally {
			this.#bypassOwnTransform = false;
			this.#cachedPivot = null;
		}

		return this.moveTo(targetCenter);
	}
}

/** Resolves a `Shape`, static `Vec3`, or reactive `() => Vec3` into a 3D world point. */
export function resolvePoint(target: Shape | Vec3 | (() => Vec3), direction?: Vec3): Vec3 {
	if (typeof target === 'function') return target();
	if (Array.isArray(target)) return target;
	if (!target || typeof target.center !== 'function') {
		throw new Error('Expected a Shape, [x, y, z] Vec3, or () => Vec3 target.');
	}
	return direction ? target.edge(direction) : target.center();
}
