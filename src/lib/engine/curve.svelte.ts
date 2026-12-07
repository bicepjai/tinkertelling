/**
 * `Curve`: Multi-piece 3D/2D vectorized curve with cached arc-length resampling,
 * cached closed-loop winding/phase alignment, concave ear-clipping WebGL fill,
 * optional curved morph trajectories (`arcAngle`), point-wise `warp`, and GPU clipping.
 */
import * as THREE from 'three';
import { Line2 } from 'three/addons/lines/Line2.js';
import { SignalCell } from './compile-batch.svelte.ts';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import {
	DEFAULT_SAMPLES,
	OUT,
	boundsFromPoints,
	clamp,
	crossVec,
	distVec,
	dotVec,
	lerpVec,
	lerpVecArc,
	matchPathSetsWithClosed,
	normVec,
	normalizePathSet,
	pointAlongPieces,
	resamplePiece,
	slicePolylineByArc,
	subVec,
	type Bounds3D,
	type PathInput,
	type PathPiece,
	type PathSet,
	type Vec3
} from './math.ts';
import {
	Shape,
	type MorphStepOptions,
	type MorphableShape,
	type ShapeStyle,
	type WebGLFrameContext,
	type WebGLSyncHandle
} from './shape.svelte.ts';

export type CurveStyle = ShapeStyle & {
	strokeWidth?: number | (() => number);
	fillOpacity?: number;
	dashed?: boolean | (() => boolean);
	drawEnd?: number;
	closed?: boolean;
	samples?: number;
	/** Preserves exact input vertices at rest (ideal for pre-subdivided typographic glyphs). */
	exact?: boolean;
	/**
	 * Marks the generator's returned array reference as deeply immutable so the cache can
	 * skip per-frame coordinate hashing when the same reference is returned.
	 */
	immutable?: boolean;
};

export type MorphStepMeta = {
	arcAngle: number;
	arcAxis: Vec3;
};

const HASH_F32_BUF = new ArrayBuffer(4);
const HASH_F32_VIEW = new DataView(HASH_F32_BUF);

/** Non-linear 32-bit Murmur3-style hash over IEEE-754 float bits so high/sign bits fold into all 32 bits and opposing shifts never cancel. */
function hashPathSet(set: PathSet): number {
	let h = (0x811c9dc5 ^ set.length) >>> 0;
	const mix = (bits: number) => {
		let k = Math.imul(bits, 0xcc9e2d51);
		k = (k << 15) | (k >>> 17);
		k = Math.imul(k, 0x1b873593);
		h ^= k;
		h = (h << 13) | (h >>> 19);
		h = (Math.imul(h, 5) + 0xe6546b64) >>> 0;
	};
	const mixFloat = (val: number) => {
		const clean = Math.abs(val) < 1e-12 ? 0 : val;
		HASH_F32_VIEW.setFloat32(0, clean, true);
		mix(HASH_F32_VIEW.getUint32(0, true));
	};
	for (let p = 0; p < set.length; p++) {
		const piece = set[p];
		const pts = piece.points;
		mix(piece.closed ? 0x9e3779b9 : 0x517cc1b7);
		mix(pts.length);
		for (let i = 0; i < pts.length; i++) {
			const v = pts[i];
			mixFloat(v[0]);
			mixFloat(v[1]);
			mixFloat(v[2]);
		}
	}
	return h;
}

function pointInPolygon2D(pt: THREE.Vector2, poly: readonly THREE.Vector2[]): boolean {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const xi = poly[i].x;
		const yi = poly[i].y;
		const xj = poly[j].x;
		const yj = poly[j].y;
		const intersect =
			yi > pt.y !== yj > pt.y && pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi || 1e-12) + xi;
		if (intersect) inside = !inside;
	}
	return inside;
}

function extractUniqueLoop(pts: readonly Vec3[]): { unique3D: Vec3[]; normal: Vec3; center: Vec3 } | null {
	let count = pts.length;
	if (count >= 3 && distVec(pts[0], pts[count - 1]) < 1e-5) {
		count--;
	}
	if (count < 3) return null;

	const unique3D: Vec3[] = [];
	for (let i = 0; i < count; i++) {
		const p = pts[i];
		if (unique3D.length > 0 && distVec(p, unique3D[unique3D.length - 1]) < 1e-5) continue;
		unique3D.push(p);
	}
	if (unique3D.length > 2 && distVec(unique3D[0], unique3D[unique3D.length - 1]) < 1e-5) {
		unique3D.pop();
	}
	if (unique3D.length < 3) return null;

	let nx = 0,
		ny = 0,
		nz = 0,
		cx = 0,
		cy = 0,
		cz = 0;
	const n = unique3D.length;
	for (let i = 0; i < n; i++) {
		const a = unique3D[i];
		const b = unique3D[(i + 1) % n];
		nx += (a[1] - b[1]) * (a[2] + b[2]);
		ny += (a[2] - b[2]) * (a[0] + b[0]);
		nz += (a[0] - b[0]) * (a[1] + b[1]);
		cx += a[0];
		cy += a[1];
		cz += a[2];
	}
	const nLen = Math.hypot(nx, ny, nz);
	if (nLen < 1e-8) return null;
	return {
		unique3D,
		normal: [nx / nLen, ny / nLen, nz / nLen],
		center: [cx / n, cy / n, cz / n]
	};
}

/**
 * Projects 3D planar curve pieces onto their tangent planes and ear-clips interiors
 * using the SVG even-odd containment rule so rings, washers, and hollow glyphs (`"O"`, `"8"`)
 * punch out enclosed inner holes cleanly.
 */
export function triangulateCurvePieces(pieces: readonly (readonly Vec3[])[]): [Vec3, Vec3, Vec3][] {
	const loops = pieces
		.map(extractUniqueLoop)
		.filter((item): item is NonNullable<typeof item> => item !== null);
	if (loops.length === 0) return [];

	if (loops.length === 1) {
		const { unique3D, normal } = loops[0];
		const ref: Vec3 = Math.abs(normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
		const uAxis = normVec(crossVec(ref, normal));
		const vAxis = normVec(crossVec(normal, uAxis));
		const contour = unique3D.map((p) => new THREE.Vector2(dotVec(p, uAxis), dotVec(p, vAxis)));
		const faces = THREE.ShapeUtils.triangulateShape(contour, []);
		return faces.map(([i0, i1, i2]) => [unique3D[i0], unique3D[i1], unique3D[i2]]);
	}

	// Partition coplanar loops so 3D non-coplanar multi-piece curves still triangulate independently
	const visited = new Set<number>();
	const out: [Vec3, Vec3, Vec3][] = [];

	for (let root = 0; root < loops.length; root++) {
		if (visited.has(root)) continue;
		const base = loops[root];
		const groupIndices = [root];
		visited.add(root);

		for (let j = root + 1; j < loops.length; j++) {
			if (visited.has(j)) continue;
			const cand = loops[j];
			const parallelAlign = Math.abs(dotVec(base.normal, cand.normal));
			const planeDist = Math.abs(dotVec(subVec(cand.center, base.center), base.normal));
			if (parallelAlign > 0.995 && planeDist < 1e-2) {
				groupIndices.push(j);
				visited.add(j);
			}
		}

		const ref: Vec3 = Math.abs(base.normal[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
		const uAxis = normVec(crossVec(ref, base.normal));
		const vAxis = normVec(crossVec(base.normal, uAxis));

		const projected = groupIndices.map((idx) => {
			const unique3D = loops[idx].unique3D;
			const poly2D = unique3D.map((p) => new THREE.Vector2(dotVec(p, uAxis), dotVec(p, vAxis)));
			const absArea = Math.abs(THREE.ShapeUtils.area(poly2D));
			return { unique3D, poly2D, absArea };
		});

		const containersOf: number[][] = projected.map(() => []);
		for (let j = 0; j < projected.length; j++) {
			const polyJ = projected[j].poly2D;
			const sampleCount = Math.min(8, polyJ.length);
			for (let i = 0; i < projected.length; i++) {
				if (i === j) continue;
				if (projected[i].absArea <= projected[j].absArea + 1e-6) continue;
				let allInside = sampleCount > 0;
				for (let s = 0; s < sampleCount; s++) {
					const pt = polyJ[Math.floor((s * polyJ.length) / sampleCount)];
					if (!pointInPolygon2D(pt, projected[i].poly2D)) {
						allInside = false;
						break;
					}
				}
				if (allInside) {
					containersOf[j].push(i);
				}
			}
		}

		const holesByOuter = new Map<number, number[]>();
		for (let j = 0; j < projected.length; j++) {
			if (containersOf[j].length % 2 === 0) {
				holesByOuter.set(j, []);
			}
		}
		for (let j = 0; j < projected.length; j++) {
			const depth = containersOf[j].length;
			if (depth % 2 === 1) {
				const parentOuter = containersOf[j].find((p) => containersOf[p].length === depth - 1);
				if (parentOuter !== undefined) {
					holesByOuter.get(parentOuter)?.push(j);
				}
			}
		}

		for (const [outerIdx, holeIndices] of holesByOuter) {
			const outer = projected[outerIdx];
			const holes2D = holeIndices.map((h) => projected[h].poly2D);
			const combined3D: Vec3[] = [
				...outer.unique3D,
				...holeIndices.flatMap((h) => projected[h].unique3D)
			];
			const faces = THREE.ShapeUtils.triangulateShape(outer.poly2D, holes2D);
			for (const [i0, i1, i2] of faces) {
				out.push([combined3D[i0], combined3D[i1], combined3D[i2]]);
			}
		}
	}

	return out;
}

export class Curve extends Shape implements MorphableShape<PathInput> {
	override readonly kind: string = 'curve';

	readonly #drawStart = new SignalCell(0);
	readonly #drawEnd = new SignalCell(1);
	readonly #fillOpacity = new SignalCell(0);
	readonly #strokeWidth = new SignalCell(3.5);
	readonly #morphCursor = new SignalCell(0);
	readonly #flashProgress = new SignalCell(-1);

	get drawStart(): number {
		return this.#drawStart.value;
	}
	set drawStart(v: number) {
		this.#drawStart.value = v;
	}
	get drawEnd(): number {
		return this.#drawEnd.value;
	}
	set drawEnd(v: number) {
		this.#drawEnd.value = v;
	}
	get fillOpacity(): number {
		return this.#fillOpacity.value;
	}
	set fillOpacity(v: number) {
		this.#fillOpacity.value = v;
	}
	get strokeWidth(): number {
		return this.#strokeWidth.value;
	}
	set strokeWidth(v: number) {
		this.#strokeWidth.value = v;
	}
	get morphCursor(): number {
		return this.#morphCursor.value;
	}
	set morphCursor(v: number) {
		this.#morphCursor.value = v;
	}
	get flashProgress(): number {
		return this.#flashProgress.value;
	}
	set flashProgress(v: number) {
		this.#flashProgress.value = v;
	}

	strokeWidthFn?: () => number;
	dashedSpec: boolean | (() => boolean);
	readonly defaultClosed: boolean;
	readonly samples: number;
	readonly exactVertices: boolean;

	readonly forms: (() => PathInput)[] = [];
	readonly formImmutable: boolean[] = [];
	readonly formScreenAnchors: ((() => Vec3) | undefined)[] = [];
	readonly morphMeta: MorphStepMeta[] = [];

	#singleCaches: (
		| {
				rawRef: unknown;
				hash: number;
				pieces: Vec3[][];
				closedFlags: boolean[];
				center?: Vec3;
				trisFlat?: Vec3[];
		  }
		| undefined
	)[] = [];
	#pairCache: {
		step: number;
		hashA: number;
		hashB: number;
		aligned: [Vec3[][], Vec3[][], boolean[]];
	} | null = null;
	#computingRaw = false;

	constructor(generator: () => PathInput, style: CurveStyle = {}) {
		super(style);
		this.forms.push(generator);
		this.formImmutable.push(style.immutable ?? false);
		this.formScreenAnchors.push(undefined);
		if (typeof style.strokeWidth === 'function') {
			this.strokeWidthFn = style.strokeWidth;
		} else if (style.strokeWidth !== undefined) {
			this.strokeWidth = style.strokeWidth;
		}
		this.dashedSpec = style.dashed ?? false;
		this.defaultClosed = style.closed ?? false;
		this.samples = style.samples ?? DEFAULT_SAMPLES;
		this.exactVertices = style.exact ?? false;
		if (style.fillOpacity !== undefined) this.fillOpacity = style.fillOpacity;
		if (style.drawEnd !== undefined) this.drawEnd = style.drawEnd;
	}

	get effectiveStrokeWidth(): number {
		const w = this.strokeWidthFn ? this.strokeWidthFn() : this.strokeWidth;
		return w * this.worldScale;
	}

	get isDashed(): boolean {
		return typeof this.dashedSpec === 'function' ? this.dashedSpec() : this.dashedSpec;
	}

	#hasAnyWarp(): boolean {
		let cur: Shape | null = this;
		while (cur) {
			if (cur.warpFn) return true;
			cur = cur.parent;
		}
		return false;
	}

	/** Active draw-time screen-facing anchor resolved directly from per-form `formScreenAnchors`. */
	override activeScreenAnchor(): Vec3 | null {
		const owner = this.screenFacingOwner;
		if (!owner) return null;
		const base = owner.worldPosition;
		const last = this.forms.length - 1;
		const c = clamp(this.morphCursor, 0, last);
		const k = Math.min(last, Math.floor(c));
		const frac = c - k;
		if (frac <= 1e-5 || k >= last) {
			return this.formScreenAnchors[k]?.() ?? base;
		}
		const a = this.formScreenAnchors[k]?.() ?? base;
		const b = this.formScreenAnchors[k + 1]?.() ?? base;
		return lerpVec(a, b, frac);
	}

	pushMorphForm(nextFn: () => PathInput, opts: MorphStepOptions = {}): number {
		// If `morphCursor` was restored to an earlier form, append a live-evaluated bridge at `bridgeCursor`
		// so `morphCursor: [fromIdx, fromIdx + 1]` never sweeps through intermediate historical forms.
		if (Math.abs(this.morphCursor - (this.forms.length - 1)) > 1e-4) {
			if (!this.pivotSpec) this.setPivot([...this.localPivot]);
			const last = this.forms.length - 1;
			const bridgeCursor = clamp(this.morphCursor, 0, last);
			const bK = Math.min(last, Math.floor(bridgeCursor));
			const bFrac = bridgeCursor - bK;
			const fnA = this.formScreenAnchors[bK];
			const fnB = this.formScreenAnchors[Math.min(last, bK + 1)];
			const bridgeAnchor = opts.targetScreenAnchor
				? fnA || fnB
					? () => {
							const base = this.screenFacingOwner?.worldPosition ?? [0, 0, 0];
							const a = fnA ? fnA() : base;
							const b = fnB ? fnB() : base;
							return bFrac <= 1e-5 ? a : lerpVec(a, b, bFrac);
						}
					: undefined
				: this.formScreenAnchors[last];
			this.morphMeta[last] = { arcAngle: 0, arcAxis: OUT };
			this.forms.push(() =>
				this.withoutChainWarp(() =>
					this.piecesWithClosedAtCursor(bridgeCursor).map(({ points, closed }) => ({
						points: points.map((p) => this.inverseTransformPoint(p)),
						closed
					}))
				)
			);
			this.formImmutable.push(false);
			this.formScreenAnchors.push(bridgeAnchor);
		}
		const fromIdx = this.forms.length - 1;
		this.morphMeta[fromIdx] = {
			arcAngle: opts.arcAngle ?? 0,
			arcAxis: opts.arcAxis ?? OUT
		};
		this.forms.push(nextFn);
		this.formImmutable.push(opts.immutable ?? false);
		this.formScreenAnchors.push(opts.targetScreenAnchor ?? this.formScreenAnchors[fromIdx]);
		return fromIdx;
	}

	pushMorphToShape(dst: Curve, opts: MorphStepOptions = {}): number {
		if (!this.pivotSpec) this.setPivot([...this.localPivot]);
		const targetCursor = dst.morphCursor;
		const dstOwner = dst.screenFacingOwner;
		return this.pushMorphForm(
			() =>
				this.withoutSharedWarp(dst, true, () =>
					dst.piecesWithClosedAtCursor(targetCursor).map(({ points, closed }) => ({
						points: points.map((p) => this.inverseTransformPoint(p)),
						closed
					}))
				),
			{
				...opts,
				targetScreenAnchor:
					opts.targetScreenAnchor ??
					(dstOwner ? () => dst.activeScreenAnchor() ?? dstOwner.worldPosition : undefined)
			}
		);
	}

	morphStylePropsTo(dst: Curve): Record<string, number> {
		return {
			strokeWidth: dst.strokeWidth,
			fillOpacity: dst.fillOpacity,
			opacity: dst.opacity
		};
	}

	/** Cached resampled/morphed sub-paths + per-piece `closed` flags in local coordinates. */
	#rawPiecesWithClosed(explicitCursor?: number): { pieces: Vec3[][]; closedFlags: boolean[] } {
		this.#computingRaw = true;
		try {
			const last = this.forms.length - 1;
			const c = clamp(explicitCursor ?? this.morphCursor, 0, last);
			const k = Math.min(last, Math.floor(c));
			const frac = c - k;

			if (frac < 1e-5 || k >= last) {
				const rawInput = this.forms[k]();
				const existing = this.#singleCaches[k];
				if (this.formImmutable[k] && existing && existing.rawRef === rawInput) {
					return {
						pieces: existing.pieces,
						closedFlags: existing.closedFlags
					};
				}
				const set = normalizePathSet(rawInput, this.defaultClosed);
				const h = hashPathSet(set);
				if (existing && existing.hash === h) {
					existing.rawRef = rawInput;
					return {
						pieces: existing.pieces,
						closedFlags: existing.closedFlags
					};
				}
				const rawPieces = this.exactVertices
					? set.map((piece) => piece.points.map((pt): Vec3 => [pt[0], pt[1], pt[2]]))
					: set.map((piece) => resamplePiece(piece, this.samples));
				const closedFlags = set.map((piece) => piece.closed);
				const flat = rawPieces.flat();
				const center: Vec3 = flat.length > 0 ? boundsFromPoints(flat).center : [0, 0, 0];
				this.#singleCaches[k] = {
					rawRef: rawInput,
					hash: h,
					pieces: rawPieces,
					closedFlags,
					center
				};
				return { pieces: rawPieces, closedFlags };
			}

			const setA = normalizePathSet(this.forms[k](), this.defaultClosed);
			const setB = normalizePathSet(this.forms[k + 1](), this.defaultClosed);
			const hA = hashPathSet(setA);
			const hB = hashPathSet(setB);
			let alignedA: Vec3[][];
			let alignedB: Vec3[][];
			let closedFlags: boolean[];
			if (
				this.#pairCache &&
				this.#pairCache.step === k &&
				this.#pairCache.hashA === hA &&
				this.#pairCache.hashB === hB
			) {
				[alignedA, alignedB, closedFlags] = this.#pairCache.aligned;
			} else {
				const aligned = matchPathSetsWithClosed(setA, setB, this.samples);
				this.#pairCache = { step: k, hashA: hA, hashB: hB, aligned };
				[alignedA, alignedB, closedFlags] = aligned;
			}
			const meta = this.morphMeta[k] ?? { arcAngle: 0, arcAxis: OUT };
			const pieces = alignedA.map((ptsA, pIdx) => {
				const ptsB = alignedB[pIdx] ?? ptsA;
				return ptsA.map((a, i) => lerpVecArc(a, ptsB[i] ?? a, frac, meta.arcAngle, meta.arcAxis));
			});
			return { pieces, closedFlags };
		} finally {
			this.#computingRaw = false;
		}
	}

	#rawPiecesLocal(explicitCursor?: number): Vec3[][] {
		return this.#rawPiecesWithClosed(explicitCursor).pieces;
	}

	protected override rawLocalPivot(): Vec3 {
		if (this.#computingRaw) {
			const basePts = normalizePathSet(this.forms[0](), this.defaultClosed).flatMap(
				(p) => p.points
			);
			return basePts.length > 0 ? boundsFromPoints(basePts).center : [0, 0, 0];
		}
		const flat = this.#rawPiecesLocal().flat();
		return flat.length > 0 ? boundsFromPoints(flat).center : [0, 0, 0];
	}

	/**
	 * Evaluates sub-paths + per-piece `closed` flags at `cursor` in live world coordinates.
	 */
	piecesWithClosedAtCursor(cursor: number): PathPiece[] {
		const { pieces: rawPieces, closedFlags } = this.#rawPiecesWithClosed(cursor);
		const flat = rawPieces.flat();
		const piv: Vec3 =
			this.pivotSpec ?? (flat.length > 0 ? boundsFromPoints(flat).center : [0, 0, 0]);
		return rawPieces.map((pts, i) => ({
			points: this.transformBatch(pts, piv),
			closed: closedFlags[i] ?? this.defaultClosed
		}));
	}

	/**
	 * Evaluates sub-paths at an explicit `cursor` in live world coordinates
	 * (preserving live `Param` reactivity & live transforms without walking later bridge forms).
	 */
	piecesAtCursor(cursor: number): Vec3[][] {
		return this.piecesWithClosedAtCursor(cursor).map((p) => p.points);
	}

	/** Evaluates all current morphed sub-paths in transformed world coordinates. */
	fullPieces(): Vec3[][] {
		return this.piecesAtCursor(this.morphCursor);
	}

	/** Single flattened array of points across all sub-paths (convenience for bounds & queries). */
	fullPoints(): Vec3[] {
		return this.fullPieces().flat();
	}

	/** Point at normalized arc-length parameter `t` (`0..1`) across all sub-paths. */
	pointAt(t: number): Vec3 {
		const pieces = this.fullPieces();
		if (pieces.length === 0) return this.worldPosition;
		return pointAlongPieces(pieces, t);
	}

	protected override localBounds(): Bounds3D | null {
		const pts = this.fullPoints();
		return pts.length > 0 ? boundsFromPoints(pts) : boundsFromPoints([this.worldPosition]);
	}

	/** Active `[drawStart, drawEnd]` slice of each sub-path, sliced monotonically by arc length. */
	visiblePieces(): Vec3[][] {
		const pieces = this.fullPieces();
		const a = clamp(this.drawStart, 0, 1);
		const b = clamp(this.drawEnd, 0, 1);
		if (b - a <= 1e-4) return [];
		if (a <= 1e-4 && b >= 0.9999) return pieces.filter((p) => p.length >= 2);

		const out: Vec3[][] = [];
		for (const pts of pieces) {
			const slice = slicePolylineByArc(pts, a, b);
			if (slice.length >= 2) out.push(slice);
		}
		return out;
	}

	override createWebGL(world: THREE.Scene): WebGLSyncHandle {
		let line: Line2 | null = null;
		let flash: THREE.Mesh | null = null;
		let fill: THREE.Mesh | null = null;
		let segArray: Float32Array | null = null;
		let instBuf: THREE.InstancedInterleavedBuffer | null = null;
		let distArray: Float32Array | null = null;
		let distBuf: THREE.InstancedInterleavedBuffer | null = null;
		let fillArray: Float32Array | null = null;
		let fillAttr: THREE.BufferAttribute | null = null;
		let lineMaxSegs = 0;
		let fillMaxTris = 0;

		const disposeLine = () => {
			if (!line) return;
			world.remove(line);
			line.geometry.dispose();
			line.material.dispose();
			line = null;
			segArray = distArray = null;
			instBuf = distBuf = null;
			lineMaxSegs = 0;
		};
		const disposeFill = () => {
			if (!fill) return;
			world.remove(fill);
			fill.geometry.dispose();
			(fill.material as THREE.Material).dispose();
			fill = null;
			fillArray = null;
			fillAttr = null;
			fillMaxTris = 0;
		};
		const disposeFlash = () => {
			if (!flash) return;
			world.remove(flash);
			flash.geometry.dispose();
			(flash.material as THREE.Material).dispose();
			flash = null;
		};
		const disposeCurrent = () => {
			disposeLine();
			disposeFill();
			disposeFlash();
		};

		return {
			sync: (ctx: WebGLFrameContext) => {
				const opacity = this.effectiveOpacity;
				if (opacity < 0.01) {
					if (line) {
						line.visible = false;
						line.geometry.instanceCount = 0;
					}
					if (flash) flash.visible = false;
					if (fill) fill.visible = false;
					return;
				}

				const sw = this.effectiveStrokeWidth;
				const wantsStroke = sw > 0.01;
				const wantsFill = this.fillOpacity > 0.01;
				const wantsFlash = this.flashProgress >= 0 && this.flashProgress <= 1;
				const sfOrderBase = this.overlayRenderOrder();
				const isOverlay = sfOrderBase !== null;

				// Fast path: static/integer-cursor unwarped full fill reuses cached local triangulation!
				const lastForm = this.forms.length - 1;
				const clampedCursor = clamp(this.morphCursor, 0, lastForm);
				const kStep = Math.min(lastForm, Math.floor(clampedCursor));
				const cursorFrac = clampedCursor - kStep;
				const canUseCachedFill =
					wantsFill &&
					(cursorFrac < 1e-5 || kStep >= lastForm) &&
					this.drawStart <= 1e-4 &&
					this.drawEnd >= 0.9999 &&
					!this.#hasAnyWarp();

				let cachedWorldFillPts: Vec3[] | null = null;
				if (canUseCachedFill) {
					const { pieces: rawPieces, closedFlags: rawClosed } =
						this.#rawPiecesWithClosed(clampedCursor);
					const cacheEntry = this.#singleCaches[kStep];
					if (cacheEntry && !cacheEntry.trisFlat) {
						const closedOnly = rawPieces.filter(
							(_, idx) => rawClosed[idx] ?? this.defaultClosed
						);
						cacheEntry.trisFlat = triangulateCurvePieces(closedOnly).flat();
					}
					const localTris = cacheEntry?.trisFlat ?? [];
					if (localTris.length >= 3) {
						const piv: Vec3 = this.pivotSpec ?? cacheEntry?.center ?? [0, 0, 0];
						cachedWorldFillPts = this.transformBatch(localTris, piv);
					} else {
						cachedWorldFillPts = [];
					}
				}

				let pieces: Vec3[][] = [];
				let pieceClosedFlags: boolean[] = [];
				let segCount = 0;
				if (wantsStroke || (wantsFill && !cachedWorldFillPts)) {
					const fullWithClosed = this.piecesWithClosedAtCursor(this.morphCursor);
					const aSlice = clamp(this.drawStart, 0, 1);
					const bSlice = clamp(this.drawEnd, 0, 1);
					const isFullSpan = aSlice <= 1e-4 && bSlice >= 0.9999;
					const rawVisible: Vec3[][] = [];
					if (bSlice - aSlice > 1e-4) {
						for (const item of fullWithClosed) {
							const pts = isFullSpan ? item.points : slicePolylineByArc(item.points, aSlice, bSlice);
							if (pts.length >= 2) {
								rawVisible.push(pts);
								pieceClosedFlags.push(isFullSpan && item.closed);
							}
						}
					}
					pieces = isOverlay
						? rawVisible.map((pts) => pts.map((pt) => this.projectOverlayPoint(pt, ctx.camera)))
						: rawVisible;
					for (const pts of pieces) {
						segCount += Math.max(0, pts.length - 1);
					}
				}

				const rgb = this.resolveColor(ctx.resolveRole);
				const clipPlanes = ctx.resolveClipPlanes(this);

				// 1. Lazily allocate `Line2` ONLY when `wantsStroke` is active (2x capacity growth)
				if (wantsStroke && segCount >= 1) {
					const neededSegs = Math.max(256, segCount);
					if (!line || !segArray || !instBuf || lineMaxSegs < neededSegs) {
						const nextLineCap = 1 << Math.ceil(Math.log2(Math.max(256, lineMaxSegs * 2, neededSegs)));
						disposeLine();
						lineMaxSegs = nextLineCap;
						const geom = new LineGeometry();
						segArray = new Float32Array(lineMaxSegs * 6);
						instBuf = new THREE.InstancedInterleavedBuffer(segArray, 6, 1);
						instBuf.setUsage(THREE.DynamicDrawUsage);
						geom.setAttribute('instanceStart', new THREE.InterleavedBufferAttribute(instBuf, 3, 0));
						geom.setAttribute('instanceEnd', new THREE.InterleavedBufferAttribute(instBuf, 3, 3));

						distArray = new Float32Array(lineMaxSegs * 2);
						distBuf = new THREE.InstancedInterleavedBuffer(distArray, 2, 1);
						distBuf.setUsage(THREE.DynamicDrawUsage);
						geom.setAttribute(
							'instanceDistanceStart',
							new THREE.InterleavedBufferAttribute(distBuf, 1, 0)
						);
						geom.setAttribute(
							'instanceDistanceEnd',
							new THREE.InterleavedBufferAttribute(distBuf, 1, 1)
						);
						geom.instanceCount = 0;

						const mat = new LineMaterial({ transparent: true, depthWrite: false, dashed: false });
						line = new Line2(geom, mat);
						line.frustumCulled = false;
						world.add(line);
					}

					line.visible = true;
					line.renderOrder = sfOrderBase !== null ? sfOrderBase + 1 : 10 + this.zIndex;
					let cursor = 0;
					for (const pts of pieces) {
						for (let i = 0; i < pts.length - 1; i++) {
							const p0 = pts[i];
							const p1 = pts[i + 1];
							const o = cursor * 6;
							segArray[o] = p0[0];
							segArray[o + 1] = p0[1];
							segArray[o + 2] = p0[2];
							segArray[o + 3] = p1[0];
							segArray[o + 4] = p1[1];
							segArray[o + 5] = p1[2];
							cursor++;
						}
					}
					instBuf.needsUpdate = true;
					line.geometry.instanceCount = segCount;

					line.material.color.setRGB(...rgb, THREE.SRGBColorSpace);
					line.material.linewidth = sw;
					line.material.opacity = opacity;
					line.material.depthTest = !isOverlay;
					line.material.dashed = this.isDashed;
					line.material.dashSize = 0.18;
					line.material.gapSize = 0.14;
					line.material.resolution.set(ctx.width, ctx.height);
					line.material.clippingPlanes = clipPlanes;

					if (this.isDashed && distArray && distBuf) {
						let distCursor = 0;
						for (const pts of pieces) {
							let acc = 0;
							for (let i = 0; i < pts.length - 1; i++) {
								const p0 = pts[i];
								const p1 = pts[i + 1];
								const len = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]);
								distArray[distCursor * 2] = acc;
								acc += len;
								distArray[distCursor * 2 + 1] = acc;
								distCursor++;
							}
						}
						distBuf.needsUpdate = true;
					}
				} else if (line) {
					line.visible = false;
					line.geometry.instanceCount = 0;
				}

				// 2. Lazily allocate `fill` ONLY when `wantsFill` is active (2x capacity growth)
				if (wantsFill) {
					const closedFillPieces = cachedWorldFillPts
						? null
						: pieces.filter((_, idx) => pieceClosedFlags[idx]);
					const uncachedTris = cachedWorldFillPts ? null : triangulateCurvePieces(closedFillPieces!);
					const actualTris = cachedWorldFillPts
						? Math.floor(cachedWorldFillPts.length / 3)
						: uncachedTris!.length;
					const neededTris = Math.max(128, actualTris);
					if (!fill || !fillArray || !fillAttr || fillMaxTris < neededTris) {
						const nextFillCap = 1 << Math.ceil(Math.log2(Math.max(128, fillMaxTris * 2, neededTris)));
						disposeFill();
						fillMaxTris = nextFillCap;
						const fillGeom = new THREE.BufferGeometry();
						fillArray = new Float32Array(fillMaxTris * 9);
						fillAttr = new THREE.BufferAttribute(fillArray, 3);
						fillAttr.setUsage(THREE.DynamicDrawUsage);
						fillGeom.setAttribute('position', fillAttr);
						fillGeom.setDrawRange(0, 0);

						fill = new THREE.Mesh(
							fillGeom,
							new THREE.MeshBasicMaterial({
								side: THREE.DoubleSide,
								transparent: true,
								depthWrite: false
							})
						);
						fill.frustumCulled = false;
						world.add(fill);
					}

					let triCursor = 0;
					if (cachedWorldFillPts) {
						const alignedLen = Math.floor(cachedWorldFillPts.length / 3) * 3;
						const slice =
							alignedLen === cachedWorldFillPts.length
								? cachedWorldFillPts
								: cachedWorldFillPts.slice(0, alignedLen);
						const written = this.writeOverlayVerts(slice, ctx.camera, fillArray);
						triCursor = Math.floor(written / 3);
					} else {
						for (const [p0, p1, p2] of uncachedTris!) {
							if ((triCursor + 1) * 9 > fillArray.length) break;
							const o = triCursor * 9;
							fillArray[o] = p0[0];
							fillArray[o + 1] = p0[1];
							fillArray[o + 2] = p0[2];
							fillArray[o + 3] = p1[0];
							fillArray[o + 4] = p1[1];
							fillArray[o + 5] = p1[2];
							fillArray[o + 6] = p2[0];
							fillArray[o + 7] = p2[1];
							fillArray[o + 8] = p2[2];
							triCursor++;
						}
					}
					fill.visible = triCursor > 0;
					fill.renderOrder = sfOrderBase !== null ? sfOrderBase : 5 + this.zIndex;
					fillAttr.needsUpdate = true;
					fill.geometry.setDrawRange(0, triCursor * 3);
					const fmat = fill.material as THREE.MeshBasicMaterial;
					fmat.color.setRGB(...rgb, THREE.SRGBColorSpace);
					fmat.opacity = opacity * this.fillOpacity;
					fmat.depthTest = !isOverlay;
					fmat.clippingPlanes = clipPlanes;
				} else if (fill) {
					fill.visible = false;
				}

				// 3. Lazily allocate `flash` sphere ONLY when `flash()` is actively playing
				if (wantsFlash) {
					if (!flash) {
						flash = new THREE.Mesh(
							new THREE.SphereGeometry(0.042, 16, 16),
							new THREE.MeshBasicMaterial({ transparent: true })
						);
						world.add(flash);
					}
					flash.visible = true;
					flash.renderOrder = sfOrderBase !== null ? sfOrderBase + 2 : 30;
					const fp = this.projectOverlayPoint(this.pointAt(this.flashProgress), ctx.camera);
					flash.position.set(fp[0], fp[1], fp[2]);
					const flashMat = flash.material as THREE.MeshBasicMaterial;
					const accentRgb = ctx.resolveRole('accent');
					flashMat.color.setRGB(...accentRgb, THREE.SRGBColorSpace);
					flashMat.opacity = opacity * Math.sin(this.flashProgress * Math.PI);
					flashMat.depthTest = !isOverlay;
				} else if (flash) {
					flash.visible = false;
				}
			},
			dispose: disposeCurrent
		};
	}
}
