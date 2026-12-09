/**
 * `Surface` (with multi-stage `forms[]` grid morphing, `warp`, and `clipPlane`)
 * and `Solid` (polyhedral meshes with `explode`, `wireframe`, and `clipPlane`).
 *
 * Zero hex color strings — all colors come from semantic `ColorRole`s via `Palette`.
 */
import * as THREE from 'three';
import { SignalCell } from './compile-batch.svelte.ts';
import {
	DOWN,
	OUT,
	addVec,
	boundsFromPoints,
	clamp,
	crossVec,
	dotVec,
	lenVec,
	lerp,
	lerpVec,
	lerpVecArc,
	mixRgb,
	normVec,
	rotatePoint3D,
	scaleVec,
	subVec,
	type Bounds3D,
	type Vec3
} from './math.ts';
import {
	Shape,
	arePointCloudsCongruent,
	crossfadeOpacityMultiplier,
	resolveMorphStrategy,
	type MorphStepOptions,
	type MorphTierStrategy,
	type MorphableShape,
	type RenderTier,
	type ShapeStyle,
	type WebGLFrameContext,
	type WebGLSyncHandle
} from './shape.svelte.ts';
import {
	PLATONIC_SOLIDS,
	faceCentroid,
	faceNormal,
	uniqueEdges,
	type PlatonicName,
	type PolyhedronMesh
} from './shapes.svelte.ts';

export type SurfaceStyle = ShapeStyle & {
	/** `0` = lit shaded surface, `1` = technical wireframe line drawing (or reactive getter). */
	wireframe?: number | (() => number);
	showGridLines?: boolean;
	matte?: boolean;
};

/** Resamples a `U x V` surface grid onto target `(targetRows, targetCols)` via bilinear interpolation. */
function resampleGrid(grid: Vec3[][], targetRows: number, targetCols: number): Vec3[][] {
	const srcRows = grid.length;
	const srcCols = grid[0]?.length ?? 0;
	if (srcRows === 0 || srcCols === 0) return [];
	if (srcRows === targetRows && srcCols === targetCols) return grid;

	return Array.from({ length: targetRows }, (_, r) => {
		const v = targetRows > 1 ? (r / (targetRows - 1)) * (srcRows - 1) : 0;
		const r0 = Math.min(srcRows - 1, Math.floor(v));
		const r1 = Math.min(srcRows - 1, r0 + 1);
		const fv = v - r0;
		return Array.from({ length: targetCols }, (_, c) => {
			const u = targetCols > 1 ? (c / (targetCols - 1)) * (srcCols - 1) : 0;
			const c0 = Math.min(srcCols - 1, Math.floor(u));
			const c1 = Math.min(srcCols - 1, c0 + 1);
			const fu = u - c0;
			const top = lerpVec(grid[r0][c0], grid[r0][c1], fu);
			const bot = lerpVec(grid[r1][c0], grid[r1][c1], fu);
			return lerpVec(top, bot, fv);
		});
	});
}

type SurfaceFormCacheEntry = {
	rawRef: Vec3[][];
	center: Vec3;
	span: number;
	pts: Vec3[];
	hash: number;
};

export class Surface extends Shape implements MorphableShape<Vec3[][]> {
	override readonly kind = 'surface';
	readonly #wireframe = new SignalCell(0);
	readonly #morphCursor = new SignalCell(0);
	get wireframe(): number {
		return this.#wireframe.value;
	}
	set wireframe(v: number) {
		this.#wireframe.value = v;
	}
	get morphCursor(): number {
		return this.#morphCursor.value;
	}
	set morphCursor(v: number) {
		this.#morphCursor.value = v;
	}
	wireframeFn?: () => number;
	showGridLines: boolean;
	matte: boolean;

	readonly forms: (() => Vec3[][])[] = [];
	readonly morphMeta: {
		arcAngle: number;
		arcAxis: Vec3;
		defaultMobileStrategy?: MorphTierStrategy;
		tiers?: Partial<Record<RenderTier, MorphTierStrategy>>;
		samplesByTier?: Partial<Record<RenderTier, number>>;
	}[] = [];
	readonly formScreenAnchors: ((() => Vec3) | undefined)[] = [undefined];
	#formCaches: (SurfaceFormCacheEntry | undefined)[] = [];
	#passEntries: Map<number, SurfaceFormCacheEntry> | null = null;
	#congCache: { step: number; hashA: number; hashB: number; congruent: boolean } | null = null;
	#computingRaw = false;

	override onParentChanged(): void {
		this.#formCaches = [];
		this.#passEntries = null;
		this.#congCache = null;
	}

	constructor(gridFn: () => Vec3[][], style: SurfaceStyle = {}) {
		super({ role: 'secondary', ...style });
		this.forms.push(gridFn);
		if (typeof style.wireframe === 'function') {
			this.wireframeFn = style.wireframe;
		} else if (style.wireframe !== undefined) {
			this.wireframe = style.wireframe;
		}
		this.showGridLines = style.showGridLines ?? true;
		this.matte = style.matte ?? false;
	}

	get effectiveWireframe(): number {
		return this.wireframeFn ? this.wireframeFn() : this.wireframe;
	}

	#resolveStepStrategy(k: number): MorphTierStrategy {
		return resolveMorphStrategy(this.morphMeta[k], this.effectiveRenderTier);
	}

	#gridCenterAndSpan(grid: Vec3[][]): { center: Vec3; span: number; pts: Vec3[] } {
		const pts = this.#sampleGridSymmetric(grid, 8);
		if (pts.length === 0) return { center: [0, 0, 0], span: 0, pts };
		const box = boundsFromPoints(pts);
		return {
			center: box.center,
			span: Math.max(box.width, box.height, box.depth),
			pts
		};
	}

	#hashSampledPts(pts: readonly Vec3[]): number {
		const f32 = new Float32Array(3);
		const u32 = new Uint32Array(f32.buffer);
		let h = (0x811c9dc5 ^ pts.length) >>> 0;
		for (let i = 0; i < pts.length; i++) {
			const p = pts[i];
			f32[0] = p[0];
			f32[1] = p[1];
			f32[2] = p[2];
			h = Math.imul(h ^ u32[0], 0x01000193) >>> 0;
			h = Math.imul(h ^ u32[1], 0x01000193) >>> 0;
			h = Math.imul(h ^ u32[2], 0x01000193) >>> 0;
		}
		return h >>> 0;
	}

	#withEvalPass<T>(fn: () => T): T {
		if (this.#passEntries) return fn();
		this.#passEntries = new Map();
		try {
			return fn();
		} finally {
			this.#passEntries = null;
		}
	}

	#ensureFormEntry(k: number): SurfaceFormCacheEntry {
		const inPass = this.#passEntries?.get(k);
		if (inPass) return inPass;
		const grid = this.forms[k]();
		const existing = this.#formCaches[k];
		if (existing && existing.rawRef === grid) {
			this.#passEntries?.set(k, existing);
			return existing;
		}
		const { center, span, pts } = this.#gridCenterAndSpan(grid);
		const hash = this.#hashSampledPts(pts);
		if (
			existing &&
			existing.hash === hash &&
			existing.rawRef.length === grid.length &&
			(existing.rawRef[0]?.length ?? 0) === (grid[0]?.length ?? 0)
		) {
			const updated = { ...existing, rawRef: grid };
			this.#formCaches[k] = updated;
			this.#passEntries?.set(k, updated);
			return updated;
		}
		const entry = { rawRef: grid, center, span, pts, hash };
		this.#formCaches[k] = entry;
		this.#passEntries?.set(k, entry);
		return entry;
	}

	#isStepCongruent(k: number): boolean {
		if (!this.forms[k] || !this.forms[k + 1]) return false;
		const eA = this.#ensureFormEntry(k);
		const eB = this.#ensureFormEntry(k + 1);
		if (eA.rawRef.length !== eB.rawRef.length || eA.rawRef.length === 0) return false;
		if ((eA.rawRef[0]?.length ?? 0) !== (eB.rawRef[0]?.length ?? 0)) return false;
		if (eA.pts.length !== eB.pts.length || eA.pts.length === 0) return false;
		if (
			this.#congCache &&
			this.#congCache.step === k &&
			this.#congCache.hashA === eA.hash &&
			this.#congCache.hashB === eB.hash
		) {
			return this.#congCache.congruent;
		}
		const congruent = arePointCloudsCongruent(eA.pts, eA.center, eA.span, eB.pts, eB.center, eB.span);
		this.#congCache = { step: k, hashA: eA.hash, hashB: eB.hash, congruent };
		return congruent;
	}

	override get effectiveOpacity(): number {
		const base = super.effectiveOpacity;
		const last = this.forms.length - 1;
		if (last <= 0) return base;
		const c = clamp(this.morphCursor, 0, last);
		const k = Math.min(last, Math.floor(c));
		const frac = c - k;
		if (frac < 1e-5 || k >= last) return base;
		if (this.#resolveStepStrategy(k) !== 'crossfade') return base;
		if (this.#isStepCongruent(k)) return base;
		return base * crossfadeOpacityMultiplier(frac);
	}

	#rawGridLocal(explicitCursor?: number): Vec3[][] {
		this.#computingRaw = true;
		try {
			const last = this.forms.length - 1;
			const c = clamp(explicitCursor ?? this.morphCursor, 0, last);
			const k = Math.min(last, Math.floor(c));
			const frac = c - k;

			if (frac < 1e-5 || k >= last) {
				return this.#ensureFormEntry(k).rawRef;
			}
			const eA = this.#ensureFormEntry(k);
			const eB = this.#ensureFormEntry(k + 1);
			const gA = eA.rawRef;
			const gB = eB.rawRef;
			const meta = this.morphMeta[k] ?? { arcAngle: 0, arcAxis: OUT };
			if (this.#resolveStepStrategy(k) === 'crossfade') {
				const glideCenter = lerpVecArc(eA.center, eB.center, frac, meta.arcAngle, meta.arcAxis);
				const curSpan = lerp(eA.span, eB.span, frac);
				const useA = frac < 0.5;
				const activeGrid = useA ? gA : gB;
				const activeInfo = useA ? eA : eB;
				const s = activeInfo.span > 1e-6 ? curSpan / activeInfo.span : 1;
				const [cx, cy, cz] = activeInfo.center;
				const tx = glideCenter[0] - cx * s;
				const ty = glideCenter[1] - cy * s;
				const tz = glideCenter[2] - cz * s;
				return activeGrid.map((row) =>
					row.map((p): Vec3 => [p[0] * s + tx, p[1] * s + ty, p[2] * s + tz])
				);
			}
			const tierOverride = meta.samplesByTier?.[this.effectiveRenderTier];
			const rows =
				tierOverride !== undefined ? Math.max(2, Math.round(tierOverride)) : Math.max(gA.length, gB.length);
			const cols =
				tierOverride !== undefined
					? Math.max(2, Math.round(tierOverride))
					: Math.max(gA[0]?.length ?? 0, gB[0]?.length ?? 0);
			const rA = resampleGrid(gA, rows, cols);
			const rB = resampleGrid(gB, rows, cols);
			return rA.map((row, j) =>
				row.map((a, i) => lerpVecArc(a, rB[j]?.[i] ?? a, frac, meta.arcAngle, meta.arcAxis))
			);
		} finally {
			this.#computingRaw = false;
		}
	}

	#sampleGridSymmetric(grid: Vec3[][], divisions: number): Vec3[] {
		const rows = grid.length;
		const cols = grid[0]?.length ?? 0;
		if (rows === 0 || cols === 0) return [];
		const rSteps = Math.min(rows - 1, divisions);
		const cSteps = Math.min(cols - 1, divisions);
		const pts: Vec3[] = [];
		for (let rs = 0; rs <= Math.max(1, rSteps); rs++) {
			const r = rSteps === 0 ? 0 : Math.round((rs * (rows - 1)) / rSteps);
			const row = grid[r];
			for (let cs = 0; cs <= Math.max(1, cSteps); cs++) {
				const c = cSteps === 0 ? 0 : Math.round((cs * (cols - 1)) / cSteps);
				pts.push(row[c]);
			}
			if (rSteps === 0) break;
		}
		return pts;
	}

	#gridPivotFromRaw(grid: Vec3[][]): Vec3 {
		const pts = this.#sampleGridSymmetric(grid, 8);
		return pts.length > 0 ? boundsFromPoints(pts).center : [0, 0, 0];
	}

	#liveRawCenter(): Vec3 {
		if (this.#computingRaw) {
			return this.#gridPivotFromRaw(this.forms[0]());
		}
		return this.#gridPivotFromRaw(this.#rawGridLocal());
	}

	protected override rawLocalPivot(): Vec3 {
		return this.#liveRawCenter();
	}

	/**
	 * Evaluates `U x V` grid at an explicit `cursor` in live world coordinates
	 * (preserving live `Param` reactivity & live transforms without walking later bridge forms).
	 */
	gridAtCursor(cursor: number): Vec3[][] {
		const raw = this.#rawGridLocal(cursor);
		const piv = this.pivotSpec ?? this.#gridPivotFromRaw(raw);
		const q = this.localQuat;
		return raw.map((row) => {
			const ownPts = row.map((p) => this.transformLocalOnly(p, piv, q));
			return this.parent ? this.parent.transformBatch(ownPts) : ownPts;
		});
	}

	/** Current interpolated & world-transformed `U x V` grid (computes pivot & quat once per grid). */
	currentGrid(): Vec3[][] {
		return this.gridAtCursor(this.morphCursor);
	}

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

	#inverseWorldGrid(worldGrid: readonly (readonly Vec3[])[]): Vec3[][] {
		const rows = worldGrid.length;
		const cols = worldGrid[0]?.length ?? 0;
		if (rows === 0 || cols === 0) return [];
		const flatLocal = this.inverseWorldPoints(worldGrid.flat(), (inParentFlat) => {
			const inParentGrid: Vec3[][] = [];
			for (let r = 0; r < rows; r++) {
				inParentGrid.push(inParentFlat.slice(r * cols, (r + 1) * cols));
			}
			return this.#gridPivotFromRaw(inParentGrid);
		});
		const out: Vec3[][] = [];
		for (let r = 0; r < rows; r++) {
			out.push(flatLocal.slice(r * cols, (r + 1) * cols));
		}
		return out;
	}

	pushMorphForm(nextFn: () => Vec3[][], opts: MorphStepOptions = {}): number {
		if (Math.abs(this.morphCursor - (this.forms.length - 1)) > 1e-4) {
			const prevLast = this.forms.length - 1;
			const bridgeCursor = clamp(this.morphCursor, 0, prevLast);
			const bK = Math.min(prevLast, Math.floor(bridgeCursor));
			const bFrac = bridgeCursor - bK;
			const fnA = this.formScreenAnchors[bK];
			const fnB = this.formScreenAnchors[Math.min(prevLast, bK + 1)];
			const bridgeAnchor = opts.targetScreenAnchor
				? fnA || fnB
					? () => {
							const base = this.screenFacingOwner?.worldPosition ?? [0, 0, 0];
							const a = fnA ? fnA() : base;
							const b = fnB ? fnB() : base;
							return bFrac <= 1e-5 ? a : lerpVec(a, b, bFrac);
						}
					: undefined
				: this.formScreenAnchors[prevLast];
			this.morphMeta[prevLast] = { arcAngle: 0, arcAxis: OUT };
			this.forms.push(() =>
				this.withoutChainWarp(() => this.#inverseWorldGrid(this.gridAtCursor(bridgeCursor)))
			);
			this.formScreenAnchors.push(bridgeAnchor);
		}
		const fromIdx = this.forms.length - 1;
		this.morphMeta[fromIdx] = {
			arcAngle: opts.arcAngle ?? 0,
			arcAxis: opts.arcAxis ?? OUT,
			defaultMobileStrategy: opts.defaultMobileStrategy,
			tiers: opts.tiers,
			samplesByTier: opts.samplesByTier
		};
		this.forms.push(nextFn);
		this.formScreenAnchors.push(opts.targetScreenAnchor ?? this.formScreenAnchors[fromIdx]);
		return fromIdx;
	}

	pushMorphToShape(dst: Surface, opts: MorphStepOptions = {}): number {
		const targetCursor = dst.morphCursor;
		const dstOwner = dst.screenFacingOwner;
		return this.pushMorphForm(
			() =>
				this.withoutSharedWarp(dst, true, () =>
					this.#inverseWorldGrid(dst.gridAtCursor(targetCursor))
				),
			{
				...opts,
				targetScreenAnchor:
					opts.targetScreenAnchor ??
					(dstOwner ? () => dst.activeScreenAnchor() ?? dstOwner.worldPosition : undefined)
			}
		);
	}

	morphStylePropsTo(dst: Surface): Record<string, number> {
		return {
			wireframe: dst.effectiveWireframe,
			opacity: dst.opacity
		};
	}

	protected override localBounds(): Bounds3D | null {
		const pts = this.#sampleGridSymmetric(this.currentGrid(), 12);
		return pts.length > 0 ? boundsFromPoints(pts) : boundsFromPoints([this.worldPosition]);
	}

	override createWebGL(world: THREE.Scene): WebGLSyncHandle {
		let mesh: THREE.Mesh | null = null;
		let wire: THREE.LineSegments | null = null;
		let rows = 0;
		let cols = 0;
		let normalsReady = false;

		const disposeCurrent = () => {
			if (!mesh || !wire) return;
			world.remove(mesh, wire);
			mesh.geometry.dispose();
			(mesh.material as THREE.Material).dispose();
			wire.geometry.dispose();
			(wire.material as THREE.Material).dispose();
			mesh = wire = null;
		};

		return {
			sync: (ctx: WebGLFrameContext) =>
				this.#withEvalPass(() => {
					const opacity = this.effectiveOpacity;
					if (opacity < 0.01) {
						if (mesh) mesh.visible = false;
						if (wire) wire.visible = false;
						return;
					}

					const grid = this.currentGrid();
					const nextRows = grid.length;
					const nextCols = grid[0]?.length ?? 0;
					if (!nextRows || !nextCols) {
						if (mesh) mesh.visible = false;
						if (wire) wire.visible = false;
						return;
					}

					if (!mesh || !wire || rows !== nextRows || cols !== nextCols) {
						disposeCurrent();
						rows = nextRows;
						cols = nextCols;
						normalsReady = false;
						const geom = new THREE.BufferGeometry();
						const posAttr = new THREE.BufferAttribute(new Float32Array(rows * cols * 3), 3);
						posAttr.setUsage(THREE.DynamicDrawUsage);
						geom.setAttribute('position', posAttr);

						const faces: number[] = [];
						const edges: number[] = [];
						const step = 4;
						for (let j = 0; j < rows; j++) {
							for (let i = 0; i < cols; i++) {
								const at = j * cols + i;
								if (j < rows - 1 && i < cols - 1) {
									faces.push(at, at + 1, at + cols, at + 1, at + cols + 1, at + cols);
								}
								if (i < cols - 1 && (j % step === 0 || j === rows - 1)) edges.push(at, at + 1);
								if (j < rows - 1 && i % step === 0) edges.push(at, at + cols);
							}
						}
						geom.setIndex(faces);
						mesh = new THREE.Mesh(
							geom,
							new THREE.MeshStandardMaterial({
								side: THREE.DoubleSide,
								flatShading: this.matte,
								polygonOffset: true,
								polygonOffsetFactor: 1,
								polygonOffsetUnits: 1
							})
						);
						const wireGeom = new THREE.BufferGeometry();
						wireGeom.setAttribute('position', geom.attributes.position);
						wireGeom.setIndex(edges);
						wire = new THREE.LineSegments(
							wireGeom,
							new THREE.LineBasicMaterial({ transparent: true })
						);
						mesh.frustumCulled = false;
						wire.frustumCulled = false;
						world.add(mesh, wire);
					}

					mesh.visible = true;
					wire.visible = this.showGridLines;

					const attr = mesh.geometry.attributes.position as THREE.BufferAttribute;
					const arr = attr.array as Float32Array;
					let surfDirty = false;
					for (let j = 0; j < rows; j++) {
						for (let i = 0; i < cols; i++) {
							const p = grid[j][i];
							const base = (j * cols + i) * 3;
							const fx = Math.fround(p[0]);
							const fy = Math.fround(p[1]);
							const fz = Math.fround(p[2]);
							if (arr[base] !== fx || arr[base + 1] !== fy || arr[base + 2] !== fz) {
								arr[base] = fx;
								arr[base + 1] = fy;
								arr[base + 2] = fz;
								surfDirty = true;
							}
						}
					}
					if (surfDirty || !normalsReady) {
						attr.needsUpdate = true;
						if (!this.matte) mesh.geometry.computeVertexNormals();
						normalsReady = true;
					}

					const wf = this.effectiveWireframe;
					const bodyRgb = this.resolveColor(ctx.resolveRole);
					const paperRgb = ctx.resolveRole('paper');
					const inkRgb = ctx.resolveRole('ink');
					const clipPlanes = ctx.resolveClipPlanes(this);

					const mat = mesh.material as THREE.MeshStandardMaterial;
					if (mat.flatShading !== this.matte) {
						mat.flatShading = this.matte;
						if (!this.matte) mesh.geometry.computeVertexNormals();
						mat.needsUpdate = true;
					}
					mat.color.setRGB(...mixRgb(bodyRgb, [0, 0, 0], wf), THREE.SRGBColorSpace);
					mat.emissive.setRGB(...mixRgb([0, 0, 0], paperRgb, wf), THREE.SRGBColorSpace);
					mat.roughness = this.matte ? 0.95 : 0.4 + 0.6 * wf;
					mat.metalness = this.matte ? 0 : 0.18 * (1 - wf);
					const nextSurfTransparent = opacity < 0.99;
					if (mat.transparent !== nextSurfTransparent) {
						mat.transparent = nextSurfTransparent;
						mat.needsUpdate = true;
					}
					mat.depthWrite = opacity >= 0.8;
					mat.opacity = opacity;
					mat.clippingPlanes = clipPlanes;

					const wmat = wire.material as THREE.LineBasicMaterial;
					wmat.color.setRGB(...inkRgb, THREE.SRGBColorSpace);
					wmat.opacity = opacity * (0.2 + 0.78 * wf);
					wmat.clippingPlanes = clipPlanes;
				}),
			dispose: disposeCurrent
		};
	}
}

type HingeLink = {
	parent: number;
	pivot: Vec3;
	axis: Vec3;
	angle: number;
};

type FoldingTree = {
	rootIdx: number;
	rootCenter: Vec3;
	rootTiltAxis: Vec3;
	rootTiltAngle: number;
	links: (HingeLink | null)[];
};

const foldingTreeCache = new WeakMap<PolyhedronMesh, FoldingTree>();

/**
 * Builds a breadth-first edge-hinged spanning tree over any convex `PolyhedronMesh`
 * so `fold: 0 -> 1` unfolds all faces into a single coplanar origami net at `fold = 0`
 * and folds cleanly along every shared dihedral edge into the 3D solid at `fold = 1`.
 */
function getFoldingTree(mesh: PolyhedronMesh): FoldingTree {
	const cached = foldingTreeCache.get(mesh);
	if (cached) return cached;

	const faceCount = mesh.faces.length;
	const normals = mesh.faces.map((f) => faceNormal(mesh.vertices, f));

	// Pick the bottom-most face (outward normal closest to `DOWN`) as the stationary root
	let rootIdx = 0;
	let bestDot = -Infinity;
	for (let i = 0; i < faceCount; i++) {
		const d = dotVec(normals[i], DOWN);
		if (d > bestDot) {
			bestDot = d;
			rootIdx = i;
		}
	}

	// Map undirected edge keys `a-b` to incident face indices
	const edgeMap = new Map<string, { face: number; u: number; v: number }[]>();
	for (let f = 0; f < faceCount; f++) {
		const face = mesh.faces[f];
		for (let i = 0; i < face.length; i++) {
			const u = face[i];
			const v = face[(i + 1) % face.length];
			const key = u < v ? `${u}-${v}` : `${v}-${u}`;
			let list = edgeMap.get(key);
			if (!list) {
				list = [];
				edgeMap.set(key, list);
			}
			list.push({ face: f, u, v });
		}
	}

	// Build face adjacency list with shared edge endpoints
	const adj: { neighbor: number; u: number; v: number }[][] = Array.from(
		{ length: faceCount },
		() => []
	);
	for (const incidents of edgeMap.values()) {
		if (incidents.length !== 2) continue;
		const [a, b] = incidents;
		adj[a.face].push({ neighbor: b.face, u: a.u, v: a.v });
		adj[b.face].push({ neighbor: a.face, u: b.u, v: b.v });
	}

	// BFS spanning tree from `rootIdx` with verified outward hinge axes
	const links: (HingeLink | null)[] = new Array(faceCount).fill(null);
	const visited = new Set<number>([rootIdx]);
	const queue: number[] = [rootIdx];

	while (queue.length > 0) {
		const parent = queue.shift()!;
		const nParent = normals[parent];
		for (const { neighbor, u, v } of adj[parent]) {
			if (visited.has(neighbor)) continue;
			visited.add(neighbor);
			queue.push(neighbor);

			const pA = mesh.vertices[u];
			const pB = mesh.vertices[v];
			const nChild = normals[neighbor];
			const angle = Math.acos(clamp(dotVec(nParent, nChild), -1, 1));
			let axis = normVec(subVec(pB, pA));
			// Pick hinge sign that rotates `nChild` onto `nParent` (unfolding outward, never inward)
			const rotatedNormal = rotatePoint3D(nChild, axis, angle);
			if (dotVec(rotatedNormal, nParent) < 0.99) {
				axis = [-axis[0], -axis[1], -axis[2]];
			}
			links[neighbor] = { parent, pivot: pA, axis, angle };
		}
	}

	// Compute tilt needed so the root face sits horizontally flat at `fold = 0`
	const rootN = normals[rootIdx];
	const rootCenter = faceCentroid(mesh.vertices, mesh.faces[rootIdx]);
	const rootTiltAngle = Math.acos(clamp(dotVec(rootN, DOWN), -1, 1));
	const rawTiltAxis = crossVec(rootN, DOWN);
	const rootTiltAxis: Vec3 = lenVec(rawTiltAxis) > 1e-5 ? normVec(rawTiltAxis) : [1, 0, 0];

	const tree: FoldingTree = { rootIdx, rootCenter, rootTiltAxis, rootTiltAngle, links };
	foldingTreeCache.set(mesh, tree);
	return tree;
}

/**
 * Evaluates face `faceIdx`'s vertices at `foldAmt` (`-1` = pages stacked closed on root face
 * like a closed book, `0` = opened flat into the origami net, `1` = folded into the 3D solid).
 */
export function unfoldFacePoints(
	mesh: PolyhedronMesh,
	faceIdx: number,
	foldAmt: number,
	explodeAmt = 0
): { center: Vec3; points: Vec3[] } {
	const face = mesh.faces[faceIdx];
	const closedNormal = faceNormal(mesh.vertices, face);
	let center = faceCentroid(mesh.vertices, face);
	let points = face.map((vi): Vec3 => [...mesh.vertices[vi]] as Vec3);

	const f = clamp(foldAmt, -1, 1);
	if (f >= 1 - 1e-5) {
		if (Math.abs(explodeAmt) > 1e-6) {
			const push = scaleVec(closedNormal, explodeAmt * 0.85);
			center = addVec(center, push);
			points = points.map((p) => addVec(p, push));
		}
		return { center, points };
	}

	const tree = getFoldingTree(mesh);
	// `f in [0, 1]`: `f = 1` -> `0` (closed 3D solid), `f = 0` -> `+edge.angle` (flat net on `y = 0`)
	// `f in [-1, 0)`: `f = 0` -> `+edge.angle` (flat net), `f = -1` -> `edge.angle - PI` (stacked flat like book pages)
	const angleFor = (edgeAngle: number): number =>
		f >= 0 ? (1 - f) * edgeAngle : edgeAngle + f * Math.PI;
	const tiltFactor = f >= 0 ? 1 - f : 1;

	const applyChain = (pt: Vec3): Vec3 => {
		let p = pt;
		let cur = faceIdx;
		while (cur !== tree.rootIdx) {
			const link = tree.links[cur];
			if (!link) break;
			p = rotatePoint3D(p, link.axis, angleFor(link.angle), link.pivot);
			cur = link.parent;
		}
		if (tree.rootTiltAngle > 1e-5) {
			p = rotatePoint3D(p, tree.rootTiltAxis, tiltFactor * tree.rootTiltAngle, tree.rootCenter);
		}
		// Give stacked book pages (`f < 0`) tiny paper-thickness separation in `+Y` so coplanar faces never Z-fight
		if (f < -1e-4) {
			const stackWeight = -f;
			const pageOffset = (faceIdx === tree.rootIdx ? 0 : faceIdx + 1) * 0.0045 * stackWeight;
			p = [p[0], p[1] + pageOffset, p[2]];
		}
		return p;
	};

	center = applyChain(center);
	points = points.map(applyChain);

	// Apply `explode` AFTER hinge unfolding so faces never shear/tear across unshifted hinge pivots
	if (Math.abs(explodeAmt) > 1e-6) {
		const unfoldedNormal = faceNormal(
			points,
			points.map((_, idx) => idx)
		);
		const rootUnfolded =
			tree.rootTiltAngle > 1e-5
				? rotatePoint3D(tree.rootCenter, tree.rootTiltAxis, tiltFactor * tree.rootTiltAngle, tree.rootCenter)
				: tree.rootCenter;
		const radial = subVec(center, rootUnfolded);
		const radialLen = lenVec(radial);
		const foldWeight = clamp(f, 0, 1);
		const planarDir: Vec3 = radialLen > 1e-6 ? scaleVec(radial, 1 / radialLen) : [0, 0, 0];
		const blended = addVec(
			scaleVec(unfoldedNormal, foldWeight),
			scaleVec(planarDir, 1 - foldWeight)
		);
		const bLen = lenVec(blended);
		const pushDir: Vec3 = bLen > 1e-6 ? scaleVec(blended, 1 / bLen) : [0, 0, 0];
		const push = scaleVec(pushDir, explodeAmt * 0.85);
		center = addVec(center, push);
		points = points.map((p) => addVec(p, push));
	}

	return { center, points };
}

export type SolidStyle = ShapeStyle & {
	wireframe?: number | (() => number);
	explode?: number | (() => number);
	/** `-1` = stacked book pages on root face; `0` = flat origami net on `y = 0`; `1` = closed 3D polyhedron. */
	fold?: number | (() => number);
};

export class Solid extends Shape {
	override readonly kind = 'solid';
	meshFn: () => PolyhedronMesh;
	readonly #wireframe = new SignalCell(0);
	readonly #explode = new SignalCell(0);
	readonly #fold = new SignalCell(1);
	get wireframe(): number {
		return this.#wireframe.value;
	}
	set wireframe(v: number) {
		this.#wireframe.value = v;
	}
	get explode(): number {
		return this.#explode.value;
	}
	set explode(v: number) {
		this.#explode.value = v;
	}
	get fold(): number {
		return this.#fold.value;
	}
	set fold(v: number) {
		this.#fold.value = v;
	}
	wireframeFn?: () => number;
	explodeFn?: () => number;
	foldFn?: () => number;

	constructor(
		source: PlatonicName | PolyhedronMesh | (() => PolyhedronMesh) = 'Cube',
		style: SolidStyle = {}
	) {
		super({
			name: typeof source === 'string' ? source : 'Solid',
			role: 'secondary',
			...style
		});
		if (typeof source === 'function') {
			this.meshFn = source;
		} else if (typeof source === 'string') {
			this.meshFn = () => PLATONIC_SOLIDS[source];
		} else {
			this.meshFn = () => source;
		}
		if (typeof style.wireframe === 'function') this.wireframeFn = style.wireframe;
		else if (style.wireframe !== undefined) this.wireframe = style.wireframe;

		if (typeof style.explode === 'function') this.explodeFn = style.explode;
		else if (style.explode !== undefined) this.explode = style.explode;

		if (typeof style.fold === 'function') this.foldFn = style.fold;
		else if (style.fold !== undefined) this.fold = style.fold;
	}

	get effectiveWireframe(): number {
		return this.wireframeFn ? this.wireframeFn() : this.wireframe;
	}

	get effectiveExplode(): number {
		return this.explodeFn ? this.explodeFn() : this.explode;
	}

	get effectiveFold(): number {
		return clamp(this.foldFn ? this.foldFn() : this.fold, -1, 1);
	}

	get mesh(): PolyhedronMesh {
		return this.meshFn();
	}

	get vertexCount(): number {
		return this.mesh.vertices.length;
	}

	get faceCount(): number {
		return this.mesh.faces.length;
	}

	get edgeCount(): number {
		return uniqueEdges(this.mesh.faces).length;
	}

	protected override rawLocalPivot(): Vec3 {
		const verts = this.mesh.vertices;
		return verts.length > 0 ? boundsFromPoints(verts).center : [0, 0, 0];
	}

	protected override localBounds(): Bounds3D | null {
		const m = this.mesh;
		if (m.vertices.length === 0) return boundsFromPoints([this.worldPosition]);
		const foldAmt = this.effectiveFold;
		const explodeAmt = this.effectiveExplode;
		if (foldAmt >= 1 - 1e-4 && explodeAmt <= 1e-4) {
			return boundsFromPoints(this.transformBatch(m.vertices));
		}
		const unfoldedLocal: Vec3[] = [];
		for (let fIdx = 0; fIdx < m.faces.length; fIdx++) {
			if (m.faces[fIdx].length < 3) continue;
			unfoldedLocal.push(...unfoldFacePoints(m, fIdx, foldAmt, explodeAmt).points);
		}
		const worldPts = this.transformBatch(unfoldedLocal);
		return worldPts.length > 0 ? boundsFromPoints(worldPts) : boundsFromPoints([this.worldPosition]);
	}

	override createWebGL(world: THREE.Scene): WebGLSyncHandle {
		let faceMesh: THREE.Mesh | null = null;
		let edgeLines: THREE.LineSegments | null = null;
		let facePosArr: Float32Array | null = null;
		let facePosAttr: THREE.BufferAttribute | null = null;
		let edgePosArr: Float32Array | null = null;
		let edgePosAttr: THREE.BufferAttribute | null = null;
		let cachedMeshRef: PolyhedronMesh | null = null;
		let cachedUniqueEdges: [number, number][] = [];
		let cachedTriCount = 0;
		let cachedSegCount = 0;
		let lastSegDrawCount = -1;

		const disposeCurrent = () => {
			if (faceMesh) {
				world.remove(faceMesh);
				faceMesh.geometry.dispose();
				(faceMesh.material as THREE.Material).dispose();
			}
			if (edgeLines) {
				world.remove(edgeLines);
				edgeLines.geometry.dispose();
				(edgeLines.material as THREE.Material).dispose();
			}
			faceMesh = null;
			edgeLines = null;
			facePosArr = edgePosArr = null;
			facePosAttr = edgePosAttr = null;
			cachedMeshRef = null;
		};

		return {
			sync: (ctx: WebGLFrameContext) => {
				// Always touch reactive getters first so Svelte `$effect` tracks `Param` changes
				const m = this.mesh;
				const explodeAmt = this.effectiveExplode;
				const foldAmt = this.effectiveFold;
				const wf = this.effectiveWireframe;
				const opacity = this.effectiveOpacity;

				if (opacity < 0.01) {
					if (faceMesh) faceMesh.visible = false;
					if (edgeLines) edgeLines.visible = false;
					return;
				}

				if (!faceMesh || !edgeLines || !facePosArr || !edgePosArr || cachedMeshRef !== m) {
					disposeCurrent();
					cachedMeshRef = m;
					cachedUniqueEdges = uniqueEdges(m.faces);
					cachedTriCount = m.faces.reduce((sum, f) => sum + (f.length >= 3 ? f.length : 0), 0);
					cachedSegCount = Math.max(cachedTriCount, cachedUniqueEdges.length);
					lastSegDrawCount = -1;

					const faceGeom = new THREE.BufferGeometry();
					facePosArr = new Float32Array(cachedTriCount * 9);
					facePosAttr = new THREE.BufferAttribute(facePosArr, 3);
					facePosAttr.setUsage(THREE.DynamicDrawUsage);
					faceGeom.setAttribute('position', facePosAttr);

					faceMesh = new THREE.Mesh(
						faceGeom,
						new THREE.MeshStandardMaterial({
							side: THREE.DoubleSide,
							flatShading: true,
							polygonOffset: true,
							polygonOffsetFactor: 1,
							polygonOffsetUnits: 1
						})
					);
					faceMesh.frustumCulled = false;

					const edgeGeom = new THREE.BufferGeometry();
					edgePosArr = new Float32Array(cachedSegCount * 6);
					edgePosAttr = new THREE.BufferAttribute(edgePosArr, 3);
					edgePosAttr.setUsage(THREE.DynamicDrawUsage);
					edgeGeom.setAttribute('position', edgePosAttr);

					edgeLines = new THREE.LineSegments(
						edgeGeom,
						new THREE.LineBasicMaterial({ transparent: true })
					);
					edgeLines.frustumCulled = false;

					world.add(faceMesh, edgeLines);
				}

				faceMesh.visible = true;
				edgeLines.visible = true;

				let triCursor = 0;
				let segCursor = 0;
				let faceDirty = false;
				let edgeDirty = false;
				const writeFaceCoord = (idx: number, val: number) => {
					const fv = Math.fround(val);
					if (facePosArr![idx] !== fv) {
						facePosArr![idx] = fv;
						faceDirty = true;
					}
				};
				const writeEdgeCoord = (idx: number, val: number) => {
					const fv = Math.fround(val);
					if (edgePosArr![idx] !== fv) {
						edgePosArr![idx] = fv;
						edgeDirty = true;
					}
				};

				const closedAndIntact = foldAmt >= 1 - 1e-4 && explodeAmt <= 1e-4;
				if (closedAndIntact) {
					const worldVerts = this.transformBatch(m.vertices);
					for (let fIdx = 0; fIdx < m.faces.length; fIdx++) {
						const face = m.faces[fIdx];
						if (face.length < 3) continue;
						const localCenter = faceCentroid(m.vertices, face);
						const center = this.transformPoint(localCenter);
						for (let i = 0; i < face.length; i++) {
							const p0 = worldVerts[face[i]];
							const p1 = worldVerts[face[(i + 1) % face.length]];
							const to = triCursor * 9;
							writeFaceCoord(to, center[0]);
							writeFaceCoord(to + 1, center[1]);
							writeFaceCoord(to + 2, center[2]);
							writeFaceCoord(to + 3, p0[0]);
							writeFaceCoord(to + 4, p0[1]);
							writeFaceCoord(to + 5, p0[2]);
							writeFaceCoord(to + 6, p1[0]);
							writeFaceCoord(to + 7, p1[1]);
							writeFaceCoord(to + 8, p1[2]);
							triCursor++;
						}
					}
					for (const [u, v] of cachedUniqueEdges) {
						const p0 = worldVerts[u];
						const p1 = worldVerts[v];
						const eo = segCursor * 6;
						writeEdgeCoord(eo, p0[0]);
						writeEdgeCoord(eo + 1, p0[1]);
						writeEdgeCoord(eo + 2, p0[2]);
						writeEdgeCoord(eo + 3, p1[0]);
						writeEdgeCoord(eo + 4, p1[1]);
						writeEdgeCoord(eo + 5, p1[2]);
						segCursor++;
					}
				} else {
					for (let fIdx = 0; fIdx < m.faces.length; fIdx++) {
						if (m.faces[fIdx].length < 3) continue;
						const { center: localCenter, points: localPts } = unfoldFacePoints(
							m,
							fIdx,
							foldAmt,
							explodeAmt
						);
						const center = this.transformPoint(localCenter);
						const pts = this.transformBatch(localPts);

						for (let i = 0; i < pts.length; i++) {
							const p0 = pts[i];
							const p1 = pts[(i + 1) % pts.length];
							const to = triCursor * 9;
							writeFaceCoord(to, center[0]);
							writeFaceCoord(to + 1, center[1]);
							writeFaceCoord(to + 2, center[2]);
							writeFaceCoord(to + 3, p0[0]);
							writeFaceCoord(to + 4, p0[1]);
							writeFaceCoord(to + 5, p0[2]);
							writeFaceCoord(to + 6, p1[0]);
							writeFaceCoord(to + 7, p1[1]);
							writeFaceCoord(to + 8, p1[2]);
							triCursor++;

							const eo = segCursor * 6;
							writeEdgeCoord(eo, p0[0]);
							writeEdgeCoord(eo + 1, p0[1]);
							writeEdgeCoord(eo + 2, p0[2]);
							writeEdgeCoord(eo + 3, p1[0]);
							writeEdgeCoord(eo + 4, p1[1]);
							writeEdgeCoord(eo + 5, p1[2]);
							segCursor++;
						}
					}
				}

				if (faceDirty) {
					facePosAttr!.needsUpdate = true;
				}
				const segVertCount = segCursor * 2;
				if (edgeDirty || lastSegDrawCount !== segVertCount) {
					edgePosAttr!.needsUpdate = true;
					edgeLines.geometry.setDrawRange(0, segVertCount);
					lastSegDrawCount = segVertCount;
				}
				const baseRgb = this.resolveColor(ctx.resolveRole);
				const paperRgb = ctx.resolveRole('paper');
				const inkRgb = ctx.resolveRole('ink');
				const clipPlanes = ctx.resolveClipPlanes(this);

				const faceAlpha = opacity * (1 - 0.92 * wf);
				faceMesh.visible = faceAlpha > 0.01;
				const mat = faceMesh.material as THREE.MeshStandardMaterial;
				mat.color.setRGB(...mixRgb(baseRgb, paperRgb, 0.35 * wf), THREE.SRGBColorSpace);
				mat.emissive.setRGB(...mixRgb([0, 0, 0], baseRgb, 0.18 * wf), THREE.SRGBColorSpace);
				mat.roughness = 0.48 + 0.42 * wf;
				const nextSolidTransparent = faceAlpha < 0.99;
				if (mat.transparent !== nextSolidTransparent) {
					mat.transparent = nextSolidTransparent;
					mat.needsUpdate = true;
				}
				mat.depthWrite = faceAlpha >= 0.8;
				mat.opacity = faceAlpha;
				mat.clippingPlanes = clipPlanes;

				const emat = edgeLines.material as THREE.LineBasicMaterial;
				emat.color.setRGB(...mixRgb(inkRgb, baseRgb, wf), THREE.SRGBColorSpace);
				emat.opacity = opacity * (0.48 + 0.52 * wf);
				emat.clippingPlanes = clipPlanes;
			},
			dispose: disposeCurrent
		};
	}
}
