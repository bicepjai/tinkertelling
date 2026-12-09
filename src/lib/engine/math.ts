/**
 * Pure spatial math, 3D bounding boxes, coordinate-frame contract, semantic color roles,
 * and multi-piece path resampling & alignment.
 *
 * Zero DOM, zero CSS, zero hex color literals, and zero pixel guesses.
 */
export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];
export type Rgb = [number, number, number];

export const ORIGIN: Vec3 = [0, 0, 0];
export const IDENTITY_QUAT: Quat = [0, 0, 0, 1];
export const UP: Vec3 = [0, 1, 0];
export const DOWN: Vec3 = [0, -1, 0];
export const RIGHT: Vec3 = [1, 0, 0];
export const LEFT: Vec3 = [-1, 0, 0];
export const OUT: Vec3 = [0, 0, 1];
export const IN: Vec3 = [0, 0, -1];

export const PI = Math.PI;
export const TAU = Math.PI * 2;
export const DEGREES = Math.PI / 180;
export const DEFAULT_SAMPLES = 96;

/** Built-in semantic color roles resolved by the UI shell's CSS theme into a `Palette`. */
export type CoreColorRole =
	| 'ink'
	| 'paper'
	| 'muted'
	| 'accent'
	| 'secondary'
	| 'tertiary'
	| 'positive'
	| 'danger';

/**
 * Semantic color role: one of the 8 `CoreColorRole`s (with full IDE autocomplete)
 * or any lesson-defined role name registered via `new Scene({ roles: { ... } })`.
 */
export type ColorRole = CoreColorRole | (string & {});

/** Theme-aware normalized `[0..1]` RGB definition for a lesson-defined `ColorRole`. */
export type CustomRoleSpec = {
	dark: Rgb;
	paper?: Rgb;
};

/** Built-in normalized `[0..1]` RGB role presets (zero CSS/hex literals). */
export const ROLE_PRESETS = {
	violet: { dark: [0.76, 0.52, 0.99] as Rgb, paper: [0.49, 0.13, 0.81] as Rgb },
	cyan: { dark: [0.22, 0.85, 0.94] as Rgb, paper: [0.02, 0.5, 0.62] as Rgb },
	rose: { dark: [0.99, 0.45, 0.66] as Rgb, paper: [0.75, 0.12, 0.38] as Rgb }
} as const satisfies Record<string, CustomRoleSpec>;

export type Palette = Record<CoreColorRole, Rgb> & Record<string, Rgb>;

/** Half-space clipping plane (`dot(normal, p) + constant >= 0` remains visible). */
export type ClipPlane = {
	normal: Vec3;
	constant: number;
};

/** Reversible conversion between domain/graph coordinates and 3D stage coordinates. */
export interface CoordinateFrame {
	toStage(coords: Vec3 | [number, number]): Vec3;
	fromStage(stagePoint: Vec3): Vec3;
}

// ---- Vector & scalar math ----

export const addVec = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const subVec = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scaleVec = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dotVec = (a: Vec3, b: Vec3): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const crossVec = (a: Vec3, b: Vec3): Vec3 => [
	a[1] * b[2] - a[2] * b[1],
	a[2] * b[0] - a[0] * b[2],
	a[0] * b[1] - a[1] * b[0]
];
export const lenVec = (a: Vec3): number => Math.hypot(a[0], a[1], a[2]);
export const distVec = (a: Vec3, b: Vec3): number =>
	Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const normVec = (a: Vec3): Vec3 => {
	const l = lenVec(a) || 1;
	return [a[0] / l, a[1] / l, a[2] / l];
};
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp = (v: number, min: number, max: number): number =>
	Math.max(min, Math.min(max, v));
export const lerpVec = (a: Vec3, b: Vec3, t: number): Vec3 => [
	lerp(a[0], b[0], t),
	lerp(a[1], b[1], t),
	lerp(a[2], b[2], t)
];
export const mixRgb = (a: Rgb, b: Rgb, t: number): Rgb => [
	a[0] + (b[0] - a[0]) * t,
	a[1] + (b[1] - a[1]) * t,
	a[2] + (b[2] - a[2]) * t
];

/** Rotates point `p` around `axis` passing through `about` by `angleRad` (Rodrigues' formula). */
export function rotatePoint3D(
	p: Vec3,
	axis: Vec3 = OUT,
	angleRad = 0,
	about: Vec3 = ORIGIN
): Vec3 {
	if (lenVec(axis) < 1e-9) {
		throw new Error('Rotation axis must be a non-zero 3D vector.');
	}
	if (Math.abs(angleRad) < 1e-7) return [p[0], p[1], p[2]];
	const k = normVec(axis);
	const v = subVec(p, about);
	const cos = Math.cos(angleRad);
	const sin = Math.sin(angleRad);
	const kv = crossVec(k, v);
	const kd = dotVec(k, v) * (1 - cos);
	return [
		about[0] + v[0] * cos + kv[0] * sin + k[0] * kd,
		about[1] + v[1] * cos + kv[1] * sin + k[1] * kd,
		about[2] + v[2] * cos + kv[2] * sin + k[2] * kd
	];
}

// ---- 3D Quaternions (`[x, y, z, w]`) ----

export function quatFromAxisAngle(axis: Vec3, angleRad: number): Quat {
	if (lenVec(axis) < 1e-9) {
		throw new Error('Rotation axis must be a non-zero 3D vector.');
	}
	if (Math.abs(angleRad) < 1e-8) return [0, 0, 0, 1];
	const k = normVec(axis);
	const half = angleRad * 0.5;
	const s = Math.sin(half);
	return [k[0] * s, k[1] * s, k[2] * s, Math.cos(half)];
}

/** Extracts the shortest-arc `(axis, angleRad)` (`angleRad ∈ [0, π]`) from a unit quaternion. */
export function quatToAxisAngle(q: Quat): { axis: Vec3; angleRad: number } {
	let [qx, qy, qz, qw] = normQuat(q);
	if (qw < 0) {
		qx = -qx;
		qy = -qy;
		qz = -qz;
		qw = -qw;
	}
	const sinHalf = Math.hypot(qx, qy, qz);
	if (sinHalf < 1e-7) {
		return { axis: OUT, angleRad: 0 };
	}
	const angleRad = 2 * Math.atan2(sinHalf, clamp(qw, -1, 1));
	return {
		axis: [qx / sinHalf, qy / sinHalf, qz / sinHalf],
		angleRad
	};
}

export function normQuat(q: Quat): Quat {
	const len = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
	return [q[0] / len, q[1] / len, q[2] / len, q[3] / len];
}

export function conjQuat(q: Quat): Quat {
	return [-q[0], -q[1], -q[2], q[3]];
}

/** Composes rotation `b` followed by `a` (`a * b`). */
export function mulQuat(a: Quat, b: Quat): Quat {
	return normQuat([
		a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
		a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
		a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
		a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
	]);
}

export function rotateByQuat(p: Vec3, q: Quat): Vec3 {
	const [qx, qy, qz, qw] = normQuat(q);
	const uvx = qy * p[2] - qz * p[1];
	const uvy = qz * p[0] - qx * p[2];
	const uvz = qx * p[1] - qy * p[0];
	const uuvx = qy * uvz - qz * uvy;
	const uuvy = qz * uvx - qx * uvz;
	const uuvz = qx * uvy - qy * uvx;
	return [
		p[0] + 2 * (qw * uvx + uuvx),
		p[1] + 2 * (qw * uvy + uuvy),
		p[2] + 2 * (qw * uvz + uuvz)
	];
}

/**
 * Interpolates from `a` to `b` at `t` (`0..1`) either along a straight segment (`arcAngle = 0`)
 * or along a circular arc subtending `arcAngle` radians in the plane normal to `axis` while
 * advancing linearly along `axis` so `t = 1` always lands at `b` even with 3D axial depth.
 */
export function lerpVecArc(
	a: Vec3,
	b: Vec3,
	t: number,
	arcAngle = 0,
	axis: Vec3 = OUT
): Vec3 {
	if (Math.abs(arcAngle) < 1e-4) return lerpVec(a, b, t);
	const uAxis = normVec(axis);
	const chord = subVec(b, a);
	const axial = dotVec(chord, uAxis);
	const planarChord = subVec(chord, scaleVec(uAxis, axial));
	const dPlanar = lenVec(planarChord);
	if (dPlanar < 1e-6) return lerpVec(a, b, t);

	const half = arcAngle * 0.5;
	const tanHalf = Math.tan(half);
	if (Math.abs(tanHalf) < 1e-6) return lerpVec(a, b, t);

	const aPlanarEnd = addVec(a, planarChord);
	const mid = lerpVec(a, aPlanarEnd, 0.5);
	const perp = normVec(crossVec(uAxis, planarChord));
	const center = addVec(mid, scaleVec(perp, (dPlanar * 0.5) / tanHalf));
	const onArc = rotatePoint3D(a, uAxis, arcAngle * t, center);
	return addVec(onArc, scaleVec(uAxis, axial * t));
}

// ---- 3D Bounding Boxes ----

export type Bounds3D = {
	min: Vec3;
	max: Vec3;
	center: Vec3;
	size: Vec3;
	width: number;
	height: number;
	depth: number;
};

export function boundsFromPoints(points: readonly Vec3[]): Bounds3D {
	if (points.length === 0) {
		return {
			min: [0, 0, 0],
			max: [0, 0, 0],
			center: [0, 0, 0],
			size: [0, 0, 0],
			width: 0,
			height: 0,
			depth: 0
		};
	}
	let minX = Infinity,
		minY = Infinity,
		minZ = Infinity;
	let maxX = -Infinity,
		maxY = -Infinity,
		maxZ = -Infinity;
	for (const [x, y, z] of points) {
		if (x < minX) minX = x;
		if (y < minY) minY = y;
		if (z < minZ) minZ = z;
		if (x > maxX) maxX = x;
		if (y > maxY) maxY = y;
		if (z > maxZ) maxZ = z;
	}
	const width = maxX - minX;
	const height = maxY - minY;
	const depth = maxZ - minZ;
	return {
		min: [minX, minY, minZ],
		max: [maxX, maxY, maxZ],
		center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
		size: [width, height, depth],
		width,
		height,
		depth
	};
}

export function mergeBounds(boxes: readonly Bounds3D[]): Bounds3D {
	if (boxes.length === 0) return boundsFromPoints([]);
	const pts: Vec3[] = [];
	for (const b of boxes) {
		pts.push(b.min, b.max);
	}
	return boundsFromPoints(pts);
}

/** Returns the edge, face-center, or corner of `box` in `direction` (e.g. `LEFT`, `UP`, `[-1, 1, 0]`). */
export function boxEdge(box: Bounds3D, direction: Vec3): Vec3 {
	const pick = (d: number, lo: number, hi: number, mid: number) =>
		d > 0.15 ? hi : d < -0.15 ? lo : mid;
	return [
		pick(direction[0], box.min[0], box.max[0], box.center[0]),
		pick(direction[1], box.min[1], box.max[1], box.center[1]),
		pick(direction[2], box.min[2], box.max[2], box.center[2])
	];
}

/** All 8 corners of a 3D bounding box (used for perspective camera framing). */
export function boxCorners(box: Bounds3D): Vec3[] {
	const [x0, y0, z0] = box.min;
	const [x1, y1, z1] = box.max;
	return [
		[x0, y0, z0],
		[x1, y0, z0],
		[x0, y1, z0],
		[x1, y1, z0],
		[x0, y0, z1],
		[x1, y0, z1],
		[x0, y1, z1],
		[x1, y1, z1]
	];
}

// ---- Multi-piece Path Resampling & Morph Alignment ----

export type PathPiece = {
	points: Vec3[];
	closed: boolean;
};

export type PathSet = PathPiece[];
export type PathInput = Vec3[] | PathPiece | PathSet;

function isVec3Array(x: unknown): x is Vec3[] {
	return Array.isArray(x) && (x.length === 0 || Array.isArray(x[0]));
}

export function normalizePathSet(input: PathInput, defaultClosed = false): PathSet {
	if (isVec3Array(input)) {
		if (input.length === 0) return [];
		const closed =
			defaultClosed ||
			(input.length >= 3 && distVec(input[0], input[input.length - 1]) < 1e-4);
		return [{ points: input, closed }];
	}
	if (Array.isArray(input)) {
		return input.filter((p) => p.points.length > 0);
	}
	return input.points.length > 0 ? [input] : [];
}

function cumulativeLengths(points: readonly Vec3[]): number[] {
	const cum = [0];
	for (let i = 1; i < points.length; i++) {
		cum.push(cum[i - 1] + distVec(points[i - 1], points[i]));
	}
	return cum;
}

function sampleAtArcDistance(points: readonly Vec3[], cum: readonly number[], target: number): Vec3 {
	let lo = 0;
	let hi = cum.length - 1;
	while (lo < hi - 1) {
		const mid = (lo + hi) >> 1;
		if (cum[mid] <= target) lo = mid;
		else hi = mid;
	}
	const segLen = cum[hi] - cum[lo];
	const frac = segLen > 1e-8 ? (target - cum[lo]) / segLen : 0;
	return lerpVec(points[lo], points[hi], frac);
}

/** Point at normalized arc-length parameter `t` (`0..1`) along a polyline. */
export function pointAlongPolyline(points: readonly Vec3[], t: number): Vec3 {
	if (points.length === 0) return [0, 0, 0];
	if (points.length === 1) return [...points[0]] as Vec3;
	const cum = cumulativeLengths(points);
	const total = cum[cum.length - 1];
	if (total < 1e-7) return [...points[0]] as Vec3;
	return sampleAtArcDistance(points, cum, clamp(t, 0, 1) * total);
}

/** Slices a polyline monotonically over normalized arc-length `[start01, end01]`. */
export function slicePolylineByArc(
	points: readonly Vec3[],
	start01: number,
	end01: number
): Vec3[] {
	if (points.length < 2) return [];
	const cum = cumulativeLengths(points);
	const total = cum[cum.length - 1];
	if (total < 1e-7) return [];
	const dStart = clamp(start01, 0, 1) * total;
	const dEnd = clamp(end01, 0, 1) * total;
	if (dEnd - dStart <= 1e-7) return [];
	const out: Vec3[] = [sampleAtArcDistance(points, cum, dStart)];
	for (let i = 1; i < points.length - 1; i++) {
		if (cum[i] > dStart + 1e-7 && cum[i] < dEnd - 1e-7) {
			out.push(points[i]);
		}
	}
	out.push(sampleAtArcDistance(points, cum, dEnd));
	return out;
}

/** Point at normalized arc-length parameter `t` (`0..1`) across a multi-piece polyline list. */
export function pointAlongPieces(pieces: readonly (readonly Vec3[])[], t: number): Vec3 {
	const nonEmpty = pieces.filter((p) => p.length > 0);
	if (nonEmpty.length === 0) return [0, 0, 0];
	if (nonEmpty.length === 1) return pointAlongPolyline(nonEmpty[0], t);

	const lengths = nonEmpty.map((pts) => {
		let sum = 0;
		for (let i = 1; i < pts.length; i++) sum += distVec(pts[i - 1], pts[i]);
		return sum;
	});
	const total = lengths.reduce((a, b) => a + b, 0);
	if (total < 1e-7) return [...nonEmpty[0][0]] as Vec3;

	const target = clamp(t, 0, 1) * total;
	let acc = 0;
	for (let i = 0; i < nonEmpty.length; i++) {
		const len = lengths[i];
		if (acc + len >= target || i === nonEmpty.length - 1) {
			const localT = len > 1e-8 ? (target - acc) / len : 0;
			return pointAlongPolyline(nonEmpty[i], localT);
		}
		acc += len;
	}
	return pointAlongPolyline(nonEmpty[nonEmpty.length - 1], 1);
}

/**
 * Resamples a `PathPiece` to `samples` arc-length-uniform points while snapping
 * nearest samples to sharp corners (`> 25 deg`) so polygons stay razor-sharp.
 */
export function resamplePiece(piece: PathPiece, rawSamples = DEFAULT_SAMPLES): Vec3[] {
	const samples = Math.max(2, Math.round(rawSamples));
	const raw = piece.points;
	if (raw.length === 0) return [];
	if (raw.length === 1) return Array.from({ length: samples }, () => [...raw[0]] as Vec3);

	const ring: Vec3[] = [...raw];
	if (piece.closed && distVec(ring[0], ring[ring.length - 1]) > 1e-5) {
		ring.push([...ring[0]] as Vec3);
	}

	const cum = cumulativeLengths(ring);
	const total = cum[cum.length - 1];
	if (total < 1e-7) return Array.from({ length: samples }, () => [...ring[0]] as Vec3);

	const out: Vec3[] = Array.from({ length: samples }, (_, s) =>
		sampleAtArcDistance(ring, cum, (s / (samples - 1)) * total)
	);

	// Preserve sharp polygon corners (> ~25 deg bend) by snapping their nearest sample index
	const cornerLimit = Math.cos(25 * DEGREES);
	const vertexCount = piece.closed ? ring.length - 1 : ring.length;
	for (let v = 0; v < vertexCount; v++) {
		if (!piece.closed && (v === 0 || v === vertexCount - 1)) continue;
		const prev = ring[(v - 1 + vertexCount) % vertexCount];
		const curr = ring[v];
		const next = ring[(v + 1) % vertexCount];
		const d1 = subVec(curr, prev);
		const d2 = subVec(next, curr);
		const l1 = lenVec(d1);
		const l2 = lenVec(d2);
		if (l1 < 1e-6 || l2 < 1e-6) continue;
		const cosTurn = dotVec(d1, d2) / (l1 * l2);
		if (cosTurn < cornerLimit) {
			const sampleIdx = Math.round((cum[v] / total) * (samples - 1));
			if (sampleIdx > 0 && sampleIdx < samples - 1) {
				out[sampleIdx] = [...curr] as Vec3;
			}
		}
	}

	if (piece.closed) {
		out[samples - 1] = [...out[0]] as Vec3;
	}
	return out;
}

export function newellNormal(pts: readonly Vec3[]): Vec3 {
	let nx = 0,
		ny = 0,
		nz = 0;
	const n = pts.length;
	for (let i = 0; i < n; i++) {
		const p = pts[i];
		const q = pts[(i + 1) % n];
		nx += (p[1] - q[1]) * (p[2] + q[2]);
		ny += (p[2] - q[2]) * (p[0] + q[0]);
		nz += (p[0] - q[0]) * (p[1] + q[1]);
	}
	return [nx, ny, nz];
}

/**
 * Subdivides straight edges of `piece` to reach `targetCount` vertices while preserving every
 * original corner vertex verbatim (zero corner-cutting pop when morphing `exact: true` glyphs).
 */
export function subdividePieceExact(piece: PathPiece, rawTargetCount: number): Vec3[] {
	const targetCount = Math.max(2, Math.round(rawTargetCount));
	const src = piece.points;
	if (src.length === 0) return [];
	if (src.length === 1) {
		return Array.from({ length: targetCount }, () => [...src[0]] as Vec3);
	}
	const ring: Vec3[] = piece.closed && distVec(src[0], src[src.length - 1]) > 1e-6
		? [...src, [...src[0]] as Vec3]
		: [...src];
	if (ring.length >= targetCount) {
		return ring.length === targetCount ? ring.map((p) => [...p] as Vec3) : resamplePiece(piece, targetCount);
	}
	const segCount = ring.length - 1;
	const extra = targetCount - ring.length;
	const segLens = new Array<number>(segCount);
	let totalLen = 0;
	for (let i = 0; i < segCount; i++) {
		const l = distVec(ring[i], ring[i + 1]);
		segLens[i] = l;
		totalLen += l;
	}
	const counts = new Array<number>(segCount).fill(0);
	const remainders: { idx: number; rem: number }[] = [];
	let assigned = 0;
	for (let i = 0; i < segCount; i++) {
		const exact = totalLen > 1e-9 ? (segLens[i] / totalLen) * extra : extra / segCount;
		const fl = Math.floor(exact);
		counts[i] = fl;
		assigned += fl;
		remainders.push({ idx: i, rem: exact - fl });
	}
	remainders.sort((a, b) => b.rem - a.rem);
	for (let r = 0; r < extra - assigned; r++) {
		counts[remainders[r].idx]++;
	}
	const out: Vec3[] = [];
	for (let i = 0; i < segCount; i++) {
		const a = ring[i];
		const b = ring[i + 1];
		const steps = counts[i] + 1;
		out.push([a[0], a[1], a[2]]);
		for (let s = 1; s < steps; s++) {
			out.push(lerpVec(a, b, s / steps));
		}
	}
	const last = ring[ring.length - 1];
	out.push(piece.closed ? ([out[0][0], out[0][1], out[0][2]] as Vec3) : ([last[0], last[1], last[2]] as Vec3));
	return out;
}

/** Matches winding orientation and start-point phase of `toLoop` against `fromLoop`. */
export function alignClosedLoop(fromLoop: Vec3[], toLoop: Vec3[]): Vec3[] {
	const n = fromLoop.length;
	if (n < 4 || toLoop.length !== n) return toLoop;
	const m = n - 1; // unique vertices before closing duplicate

	const nA = newellNormal(fromLoop.slice(0, m));
	const nB = newellNormal(toLoop.slice(0, m));
	let ring = toLoop.slice(0, m);
	if (dotVec(nA, nB) < -1e-6) {
		ring = [ring[0], ...ring.slice(1).reverse()];
	}

	let bestShift = 0;
	let bestCost = Infinity;
	for (let k = 0; k < m; k++) {
		let cost = 0;
		for (let i = 0; i < m; i++) {
			const a = fromLoop[i];
			const b = ring[(i + k) % m];
			const dx = a[0] - b[0];
			const dy = a[1] - b[1];
			const dz = a[2] - b[2];
			cost += dx * dx + dy * dy + dz * dz;
		}
		if (cost < bestCost) {
			bestCost = cost;
			bestShift = k;
		}
	}

	const aligned: Vec3[] = [];
	for (let i = 0; i < m; i++) {
		aligned.push(ring[(i + bestShift) % m]);
	}
	aligned.push([...aligned[0]] as Vec3);
	return aligned;
}

function pieceCentroid(piece: PathPiece): Vec3 {
	if (piece.points.length === 0) return [0, 0, 0];
	let sx = 0,
		sy = 0,
		sz = 0;
	for (const p of piece.points) {
		sx += p[0];
		sy += p[1];
		sz += p[2];
	}
	const n = piece.points.length;
	return [sx / n, sy / n, sz / n];
}

export function matchPathSetsWithClosed(
	fromInput: PathInput,
	toInput: PathInput,
	samples = DEFAULT_SAMPLES,
	preserveCorners = false
): [Vec3[][], Vec3[][], boolean[]] {
	const fromSet = normalizePathSet(fromInput);
	const toSet = normalizePathSet(toInput);
	const sampleOne = (piece: PathPiece, n: number) =>
		preserveCorners ? subdividePieceExact(piece, n) : resamplePiece(piece, n);
	if (fromSet.length === 0 && toSet.length === 0) return [[], [], []];
	if (fromSet.length === 0) {
		const b = toSet.map((p) => sampleOne(p, Math.max(samples, p.points.length + 1)));
		const a = b.map((pts) => {
			const c = boundsFromPoints(pts).center;
			return pts.map(() => [...c] as Vec3);
		});
		return [a, b, toSet.map((p) => p.closed)];
	}
	if (toSet.length === 0) {
		const a = fromSet.map((p) => sampleOne(p, Math.max(samples, p.points.length + 1)));
		const b = a.map((pts) => {
			const c = boundsFromPoints(pts).center;
			return pts.map(() => [...c] as Vec3);
		});
		return [a, b, fromSet.map((p) => p.closed)];
	}

	const fromCenters = fromSet.map(pieceCentroid);
	const toCenters = toSet.map(pieceCentroid);
	const count = Math.max(fromSet.length, toSet.length);

	const outA: Vec3[][] = [];
	const outB: Vec3[][] = [];
	const outClosed: boolean[] = [];

	for (let k = 0; k < count; k++) {
		let idxA = k;
		let idxB = k;
		if (k >= fromSet.length) {
			// Splitting: pair extra target piece with nearest source piece
			let best = 0;
			let bestD = Infinity;
			for (let i = 0; i < fromSet.length; i++) {
				const d = distVec(fromCenters[i], toCenters[k]);
				if (d < bestD) {
					bestD = d;
					best = i;
				}
			}
			idxA = best;
		} else if (k >= toSet.length) {
			// Merging: pair extra source piece with nearest target piece
			let best = 0;
			let bestD = Infinity;
			for (let j = 0; j < toSet.length; j++) {
				const d = distVec(fromCenters[k], toCenters[j]);
				if (d < bestD) {
					bestD = d;
					best = j;
				}
			}
			idxB = best;
		}

		const pieceA = fromSet[idxA];
		const pieceB = toSet[idxB];
		const pairCount = preserveCorners
			? Math.max(samples, pieceA.points.length + 1, pieceB.points.length + 1)
			: samples;
		const ptsA = sampleOne(pieceA, pairCount);
		let ptsB = sampleOne(pieceB, pairCount);

		if (pieceA.closed && pieceB.closed) {
			ptsB = alignClosedLoop(ptsA, ptsB);
		} else if (!pieceA.closed && !pieceB.closed && ptsA.length >= 2 && ptsB.length >= 2) {
			// Prevent open curves from flipping end-over-end if authored in opposite directions
			const direct =
				distVec(ptsA[0], ptsB[0]) + distVec(ptsA[ptsA.length - 1], ptsB[ptsB.length - 1]);
			const flipped =
				distVec(ptsA[0], ptsB[ptsB.length - 1]) + distVec(ptsA[ptsA.length - 1], ptsB[0]);
			if (flipped + 1e-4 < direct) {
				ptsB = [...ptsB].reverse();
			}
		}

		outA.push(ptsA);
		outB.push(ptsB);
		outClosed.push(pieceA.closed && pieceB.closed);
	}

	return [outA, outB, outClosed];
}

/**
 * Pairs and aligns two multi-piece `PathSet`s (supporting `1 -> N` splitting and
 * `N -> 1` merging via nearest-centroid pairing, plus winding & phase alignment).
 */
export function matchPathSets(
	fromInput: PathInput,
	toInput: PathInput,
	samples = DEFAULT_SAMPLES
): [Vec3[][], Vec3[][]] {
	const [a, b] = matchPathSetsWithClosed(fromInput, toInput, samples);
	return [a, b];
}
