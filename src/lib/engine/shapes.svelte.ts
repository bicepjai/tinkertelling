/**
 * Reusable parametric curve/surface generators and ready-made `Shape` classes:
 * `Point`, `Line`, `BendingArc`, `Circle`, `RegularPolygon`, `Polygon`, `Rectangle`,
 * `Arrow`, `Brace`, `Trail` (scrub-safe), `Axes` (`CoordinateFrame`), and `SpaceGrid`.
 *
 * Zero hex literals — all colors come from semantic `ColorRole`s.
 */
import * as THREE from 'three';
import type { Camera } from './camera.svelte.ts';
import { SignalCell } from './compile-batch.svelte.ts';
import { Curve, type CurveStyle } from './curve.svelte.ts';
import {
	DEFAULT_SAMPLES,
	DOWN,
	ORIGIN,
	OUT,
	TAU,
	addVec,
	boundsFromPoints,
	clamp,
	crossVec,
	dotVec,
	lenVec,
	lerp,
	lerpVec,
	mixRgb,
	newellNormal,
	normVec,
	resamplePiece,
	rotatePoint3D,
	scaleVec,
	subVec,
	type Bounds3D,
	type ColorRole,
	type CoordinateFrame,
	type PathPiece,
	type PathSet,
	type Rgb,
	type Vec3
} from './math.ts';
import {
	Group,
	Shape,
	resolvePoint,
	type OverlayPath,
	type ShapeStyle,
	type WebGLFrameContext,
	type WebGLSyncHandle
} from './shape.svelte.ts';

const U_CENTERED = Array.from(
	{ length: DEFAULT_SAMPLES },
	(_, i) => i / (DEFAULT_SAMPLES - 1) - 0.5
);
const U_UNIT = Array.from({ length: DEFAULT_SAMPLES }, (_, i) => i / (DEFAULT_SAMPLES - 1));

// ---- Pure Curve Generators ----

export function linePoints(a: Vec3, b: Vec3): Vec3[] {
	return U_UNIT.map((t) => lerpVec(a, b, t));
}

export function bendingArcPoints(a: Vec3, b: Vec3, bend: number): Vec3[] {
	const d = subVec(b, a);
	const length = lenVec(d);
	if (length < 1e-6) return U_CENTERED.map(() => [...a] as Vec3);

	const tangent: Vec3 = [d[0] / length, d[1] / length, d[2] / length];
	const upHint: Vec3 = Math.abs(tangent[1]) > 0.95 ? [0, 0, 1] : [0, 1, 0];
	const proj = dotVec(upHint, tangent);
	const rawNormal: Vec3 = [
		upHint[0] - proj * tangent[0],
		upHint[1] - proj * tangent[1],
		upHint[2] - proj * tangent[2]
	];
	const nLen = lenVec(rawNormal) || 1;
	const normal: Vec3 = [rawNormal[0] / nLen, rawNormal[1] / nLen, rawNormal[2] / nLen];
	const mid = lerpVec(a, b, 0.5);
	const angle = TAU * bend;

	return U_CENTERED.map((u) => {
		const phi = u * angle;
		const run = Math.abs(angle) < 1e-4 ? u * length : (length / angle) * Math.sin(phi);
		// Continuous centroid offset: `0` at `bend = 0` (zero jump) -> `length / TAU` at `bend = 1`
		const r = Math.abs(angle) < 1e-4 ? 0 : length / angle;
		const rise =
			Math.abs(angle) < 1e-4 ? 0 : r * (1 - Math.cos(phi)) - (length / TAU) * bend * bend;
		return [
			mid[0] + run * tangent[0] + rise * normal[0],
			mid[1] + run * tangent[1] + rise * normal[1],
			mid[2] + run * tangent[2] + rise * normal[2]
		];
	});
}

export function circlePoints(
	radius: number,
	center: Vec3 = [0, 0, 0],
	turn = 0,
	rawSamples = DEFAULT_SAMPLES
): PathPiece {
	const samples = Math.max(2, Math.round(rawSamples));
	const pts: Vec3[] = Array.from({ length: samples }, (_, i) => {
		const u = i / (samples - 1) - 0.5;
		const theta = u * TAU;
		const out = radius * Math.sin(theta);
		return [
			center[0] + out * Math.cos(turn),
			center[1] - radius * Math.cos(theta),
			center[2] + out * Math.sin(turn)
		];
	});
	pts[pts.length - 1] = [...pts[0]] as Vec3;
	return { points: pts, closed: true };
}

export function regularPolygonPoints(
	sides: number,
	radius: number,
	center: Vec3 = [0, 0, 0],
	samples = DEFAULT_SAMPLES
): PathPiece {
	const n = Math.max(3, Math.round(sides));
	// Offset by `0.5 / n` so every regular n-gon rests on a flat horizontal bottom edge
	// (e.g. `n = 4` is an upright square aligned with `rectanglePoints`, avoiding 45° morph kinks).
	const corners: Vec3[] = Array.from({ length: n }, (_, k) => {
		const angle = ((k + 0.5 - n / 2) / n) * TAU;
		return [center[0] + radius * Math.sin(angle), center[1] - radius * Math.cos(angle), center[2]];
	});
	return { points: resamplePiece({ points: corners, closed: true }, samples), closed: true };
}

export function polygonPoints(corners: Vec3[], closed = true): PathPiece {
	return { points: resamplePiece({ points: corners, closed }), closed };
}

export function rectanglePoints(width = 2, height = 1.2, center: Vec3 = [0, 0, 0]): PathPiece {
	const hw = width * 0.5;
	const hh = height * 0.5;
	const [cx, cy, cz] = center;
	return polygonPoints(
		[
			[cx - hw, cy - hh, cz],
			[cx + hw, cy - hh, cz],
			[cx + hw, cy + hh, cz],
			[cx - hw, cy + hh, cz]
		],
		true
	);
}

export function bezierPoints(
	p0: Vec3,
	control: Vec3,
	p1: Vec3,
	rawSamples = DEFAULT_SAMPLES
): Vec3[] {
	const samples = Math.max(2, Math.round(rawSamples));
	return Array.from({ length: samples }, (_, i) => {
		const t = i / (samples - 1);
		const k0 = (1 - t) * (1 - t);
		const k1 = 2 * t * (1 - t);
		const k2 = t * t;
		return [
			k0 * p0[0] + k1 * control[0] + k2 * p1[0],
			k0 * p0[1] + k1 * control[1] + k2 * p1[1],
			k0 * p0[2] + k1 * control[2] + k2 * p1[2]
		];
	});
}

/**
 * Pure zero-DOM SVG 1.1 path parser (`M, L, H, V, C, S, Q, T, A, Z` absolute & relative)
 * converting an SVG `d` attribute into centered, stage-scaled `PathPiece[]`
 * (ready for `new Curve(() => svgPathPoints(d))` with `draw`, `morph`, and `fillOpacity`).
 * Throws a descriptive error on unsupported commands or truncated coordinate lists.
 */
export function parseRawSvgPath(
	d: string,
	options: { flipY?: boolean; curveSamples?: number } = {}
): PathPiece[] {
	const ySign = options.flipY === false ? 1 : -1;
	const segSamples = Math.max(4, options.curveSamples ?? 16);

	const rawPieces: { pts: Vec3[]; closed: boolean }[] = [];
	let currPts: Vec3[] = [];
	let cx = 0;
	let cy = 0;
	let startX = 0;
	let startY = 0;
	let lastCubicCtrl: [number, number] | null = null;
	let lastQuadCtrl: [number, number] | null = null;
	let cmd = '';
	let pos = 0;
	const len = d.length;

	const skipSep = () => {
		while (pos < len && /[\s,]/.test(d[pos])) pos++;
	};

	const hasMoreArgs = (): boolean => {
		skipSep();
		return pos < len && !/[a-zA-Z]/.test(d[pos]);
	};

	const readNumber = (): number => {
		skipSep();
		const m = d.slice(pos).match(/^[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/);
		if (!m) {
			throw new Error(
				`Invalid or missing numeric argument for SVG command "${cmd}" near "${d.slice(pos, pos + 16)}".`
			);
		}
		pos += m[0].length;
		return Number(m[0]);
	};

	// SVG arc flags (`large-arc-flag`, `sweep-flag`) are single `'0'`/`'1'` bits that may have no space after them
	const readArcFlag = (): number => {
		skipSep();
		const ch = d[pos];
		if (ch !== '0' && ch !== '1') {
			throw new Error(
				`Invalid SVG arc flag "${ch ?? 'EOF'}" in command "${cmd}" near "${d.slice(pos, pos + 16)}".`
			);
		}
		pos += 1;
		return ch === '1' ? 1 : 0;
	};

	const flushOpen = (closed: boolean) => {
		if (currPts.length >= 2) {
			rawPieces.push({ pts: currPts, closed });
		}
		currPts = [];
	};

	const sampleEllipticalArc = (
		x1: number,
		y1: number,
		rawRx: number,
		rawRy: number,
		xAxisRotDeg: number,
		largeArc: number,
		sweep: number,
		x2: number,
		y2: number
	) => {
		if (Math.hypot(x2 - x1, y2 - y1) < 1e-9) return;
		let rx = Math.abs(rawRx);
		let ry = Math.abs(rawRy);
		if (rx < 1e-9 || ry < 1e-9) {
			currPts.push([x2, y2 * ySign, 0]);
			return;
		}
		const phi = (xAxisRotDeg * Math.PI) / 180;
		const cosPhi = Math.cos(phi);
		const sinPhi = Math.sin(phi);

		const dx2 = (x1 - x2) * 0.5;
		const dy2 = (y1 - y2) * 0.5;
		const x1p = cosPhi * dx2 + sinPhi * dy2;
		const y1p = -sinPhi * dx2 + cosPhi * dy2;

		const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
		if (lambda > 1) {
			const root = Math.sqrt(lambda);
			rx *= root;
			ry *= root;
		}

		const rx2 = rx * rx;
		const ry2 = ry * ry;
		const x1p2 = x1p * x1p;
		const y1p2 = y1p * y1p;
		const denom = rx2 * y1p2 + ry2 * x1p2;
		const rad = Math.max(0, (rx2 * ry2 - denom) / (denom || 1e-12));
		const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(rad);
		const cxp = coef * ((rx * y1p) / ry);
		const cyp = coef * (-(ry * x1p) / rx);

		const centerX = cosPhi * cxp - sinPhi * cyp + (x1 + x2) * 0.5;
		const centerY = sinPhi * cxp + cosPhi * cyp + (y1 + y2) * 0.5;

		const vecAngle = (ux: number, uy: number, vx: number, vy: number): number => {
			const dot = ux * vx + uy * vy;
			const lenProd = Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1;
			const ang = Math.acos(clamp(dot / lenProd, -1, 1));
			return ux * vy - uy * vx < 0 ? -ang : ang;
		};

		const ux = (x1p - cxp) / rx;
		const uy = (y1p - cyp) / ry;
		const vx = (-x1p - cxp) / rx;
		const vy = (-y1p - cyp) / ry;

		const theta1 = vecAngle(1, 0, ux, uy);
		let dTheta = vecAngle(ux, uy, vx, vy);
		if (!sweep && dTheta > 0) dTheta -= TAU;
		if (sweep && dTheta < 0) dTheta += TAU;

		const steps = Math.max(6, Math.ceil((Math.abs(dTheta) / (Math.PI * 0.5)) * segSamples));
		for (let s = 1; s <= steps; s++) {
			const ang = theta1 + (dTheta * s) / steps;
			const ex = rx * Math.cos(ang);
			const ey = ry * Math.sin(ang);
			const px = cosPhi * ex - sinPhi * ey + centerX;
			const py = sinPhi * ex + cosPhi * ey + centerY;
			currPts.push([px, py * ySign, 0]);
		}
	};

	while (pos < len) {
		skipSep();
		if (pos >= len) break;
		if (/[a-zA-Z]/.test(d[pos])) {
			cmd = d[pos++];
		} else if (!cmd) {
			throw new Error(`SVG path must begin with a command letter near "${d.slice(pos, pos + 16)}".`);
		}

		const initUpper = cmd.toUpperCase();
		if (!/^[MLHVCSQTAZ]$/.test(initUpper)) {
			throw new Error(`Unsupported SVG path command "${cmd}" in svgPathPoints().`);
		}

		if (initUpper === 'Z') {
			if (currPts.length >= 2) {
				currPts.push([startX, startY * ySign, 0]);
				flushOpen(true);
			}
			cx = startX;
			cy = startY;
			lastCubicCtrl = null;
			lastQuadCtrl = null;
			cmd = '';
			continue;
		}

		do {
			const rel = cmd === cmd.toLowerCase();
			const upper = cmd.toUpperCase();
			if (upper !== 'M' && currPts.length === 0) {
				currPts = [[cx, cy * ySign, 0]];
			}
			if (upper === 'M') {
				flushOpen(false);
				const nx = readNumber() + (rel ? cx : 0);
				const ny = readNumber() + (rel ? cy : 0);
				cx = startX = nx;
				cy = startY = ny;
				currPts = [[cx, cy * ySign, 0]];
				lastCubicCtrl = null;
				lastQuadCtrl = null;
				cmd = rel ? 'l' : 'L';
			} else if (upper === 'L') {
				cx = readNumber() + (rel ? cx : 0);
				cy = readNumber() + (rel ? cy : 0);
				currPts.push([cx, cy * ySign, 0]);
				lastCubicCtrl = null;
				lastQuadCtrl = null;
			} else if (upper === 'H') {
				cx = readNumber() + (rel ? cx : 0);
				currPts.push([cx, cy * ySign, 0]);
				lastCubicCtrl = null;
				lastQuadCtrl = null;
			} else if (upper === 'V') {
				cy = readNumber() + (rel ? cy : 0);
				currPts.push([cx, cy * ySign, 0]);
				lastCubicCtrl = null;
				lastQuadCtrl = null;
			} else if (upper === 'Q') {
				const qx = readNumber() + (rel ? cx : 0);
				const qy = readNumber() + (rel ? cy : 0);
				const ex = readNumber() + (rel ? cx : 0);
				const ey = readNumber() + (rel ? cy : 0);
				for (let s = 1; s <= segSamples; s++) {
					const t = s / segSamples;
					const mt = 1 - t;
					currPts.push([
						mt * mt * cx + 2 * mt * t * qx + t * t * ex,
						(mt * mt * cy + 2 * mt * t * qy + t * t * ey) * ySign,
						0
					]);
				}
				lastQuadCtrl = [qx, qy];
				lastCubicCtrl = null;
				cx = ex;
				cy = ey;
			} else if (upper === 'T') {
				const qx: number = lastQuadCtrl ? 2 * cx - lastQuadCtrl[0] : cx;
				const qy: number = lastQuadCtrl ? 2 * cy - lastQuadCtrl[1] : cy;
				const ex = readNumber() + (rel ? cx : 0);
				const ey = readNumber() + (rel ? cy : 0);
				for (let s = 1; s <= segSamples; s++) {
					const t = s / segSamples;
					const mt = 1 - t;
					currPts.push([
						mt * mt * cx + 2 * mt * t * qx + t * t * ex,
						(mt * mt * cy + 2 * mt * t * qy + t * t * ey) * ySign,
						0
					]);
				}
				lastQuadCtrl = [qx, qy];
				lastCubicCtrl = null;
				cx = ex;
				cy = ey;
			} else if (upper === 'C') {
				const c1x = readNumber() + (rel ? cx : 0);
				const c1y = readNumber() + (rel ? cy : 0);
				const c2x = readNumber() + (rel ? cx : 0);
				const c2y = readNumber() + (rel ? cy : 0);
				const ex = readNumber() + (rel ? cx : 0);
				const ey = readNumber() + (rel ? cy : 0);
				for (let s = 1; s <= segSamples; s++) {
					const t = s / segSamples;
					const mt = 1 - t;
					currPts.push([
						mt * mt * mt * cx + 3 * mt * mt * t * c1x + 3 * mt * t * t * c2x + t * t * t * ex,
						(mt * mt * mt * cy + 3 * mt * mt * t * c1y + 3 * mt * t * t * c2y + t * t * t * ey) *
							ySign,
						0
					]);
				}
				lastCubicCtrl = [c2x, c2y];
				lastQuadCtrl = null;
				cx = ex;
				cy = ey;
			} else if (upper === 'S') {
				const c1x: number = lastCubicCtrl ? 2 * cx - lastCubicCtrl[0] : cx;
				const c1y: number = lastCubicCtrl ? 2 * cy - lastCubicCtrl[1] : cy;
				const c2x = readNumber() + (rel ? cx : 0);
				const c2y = readNumber() + (rel ? cy : 0);
				const ex = readNumber() + (rel ? cx : 0);
				const ey = readNumber() + (rel ? cy : 0);
				for (let s = 1; s <= segSamples; s++) {
					const t = s / segSamples;
					const mt = 1 - t;
					currPts.push([
						mt * mt * mt * cx + 3 * mt * mt * t * c1x + 3 * mt * t * t * c2x + t * t * t * ex,
						(mt * mt * mt * cy + 3 * mt * mt * t * c1y + 3 * mt * t * t * c2y + t * t * t * ey) *
							ySign,
						0
					]);
				}
				lastCubicCtrl = [c2x, c2y];
				lastQuadCtrl = null;
				cx = ex;
				cy = ey;
			} else if (upper === 'A') {
				const rx = readNumber();
				const ry = readNumber();
				const xRot = readNumber();
				const largeArc = readArcFlag();
				const sweep = readArcFlag();
				const ex = readNumber() + (rel ? cx : 0);
				const ey = readNumber() + (rel ? cy : 0);
				sampleEllipticalArc(cx, cy, rx, ry, xRot, largeArc, sweep, ex, ey);
				lastCubicCtrl = null;
				lastQuadCtrl = null;
				cx = ex;
				cy = ey;
			}
		} while (hasMoreArgs());
	}
	flushOpen(false);
	return rawPieces.map(({ pts, closed }) => ({ points: pts, closed }));
}

export function svgPathPoints(
	d: string,
	options: { size?: number; center?: Vec3; flipY?: boolean; curveSamples?: number } = {}
): PathPiece[] {
	const size = options.size ?? 1.8;
	const targetCenter = options.center ?? ORIGIN;
	const rawPieces = parseRawSvgPath(d, options);
	const allPts = rawPieces.flatMap((p) => p.points);
	if (allPts.length === 0) return [];
	const box = boundsFromPoints(allPts);
	const maxSpan = Math.max(box.max[0] - box.min[0], box.max[1] - box.min[1], 1e-6);
	const k = size / maxSpan;

	return rawPieces.map(({ points, closed }) => ({
		closed,
		points: points.map((p): Vec3 => [
			targetCenter[0] + (p[0] - box.center[0]) * k,
			targetCenter[1] + (p[1] - box.center[1]) * k,
			targetCenter[2] + (p[2] - box.center[2]) * k
		])
	}));
}

// ---- Pure Surface & Solid Mesh Generators ----

export function sweptTubeGrid(
	outline: PathPiece | Vec3[],
	length: number,
	curl: number,
	rawRows = 48
): Vec3[][] {
	const rows = Math.max(2, Math.round(rawRows));
	const profile = Array.isArray(outline) ? outline : outline.points;
	const angle = TAU * curl;
	const straight = Math.abs(angle) < 1e-4;
	const majorR = straight ? 0 : length / angle;
	const shiftX = straight ? 0 : majorR * (1 - Math.sin(angle / 2) / (angle / 2));

	return Array.from({ length: rows }, (_, j) => {
		const v = j / (rows - 1) - 0.5;
		const phi = v * angle;
		const cos = Math.cos(phi);
		const sin = Math.sin(phi);
		const cx = (straight ? 0 : majorR * (1 - cos)) - shiftX;
		const cz = straight ? v * length : majorR * sin;
		return profile.map((p): Vec3 => [cx + p[0] * cos, p[1], cz - p[0] * sin]);
	});
}

export function planeGrid(width = 3.2, depth = 3.2, rawRows = 32, rawCols = 32): Vec3[][] {
	const rows = Math.max(2, Math.round(rawRows));
	const cols = Math.max(2, Math.round(rawCols));
	return Array.from({ length: rows }, (_, r) => {
		const v = (r / (rows - 1) - 0.5) * depth;
		return Array.from({ length: cols }, (_, c): Vec3 => [(c / (cols - 1) - 0.5) * width, 0, v]);
	});
}

export function sphereGrid(radius = 1.4, rawRows = 36, rawCols = 48): Vec3[][] {
	const rows = Math.max(2, Math.round(rawRows));
	const cols = Math.max(2, Math.round(rawCols));
	return Array.from({ length: rows }, (_, r) => {
		const phi = (r / (rows - 1)) * Math.PI;
		const sinPhi = Math.sin(phi);
		const y = radius * Math.cos(phi);
		return Array.from({ length: cols }, (_, c): Vec3 => {
			const theta = (c / (cols - 1)) * TAU;
			return [radius * sinPhi * Math.cos(theta), y, radius * sinPhi * Math.sin(theta)];
		});
	});
}

export function saddleGrid(span = 1.6, scale = 0.42, rawRows = 32, rawCols = 32): Vec3[][] {
	const rows = Math.max(2, Math.round(rawRows));
	const cols = Math.max(2, Math.round(rawCols));
	return Array.from({ length: rows }, (_, r) => {
		const z = (r / (rows - 1) - 0.5) * 2 * span;
		return Array.from({ length: cols }, (_, c): Vec3 => {
			const x = (c / (cols - 1) - 0.5) * 2 * span;
			return [x, scale * (x * x - z * z), z];
		});
	});
}

export type PolyhedronMesh = {
	vertices: Vec3[];
	faces: number[][];
};

export function faceCentroid(vertices: Vec3[], face: number[]): Vec3 {
	const sum: Vec3 = [0, 0, 0];
	for (const idx of face) {
		sum[0] += vertices[idx][0];
		sum[1] += vertices[idx][1];
		sum[2] += vertices[idx][2];
	}
	return scaleVec(sum, 1 / face.length);
}

export function faceNormal(vertices: Vec3[], face: number[]): Vec3 {
	const ring = face.map((idx) => vertices[idx]);
	const n = newellNormal(ring);
	const l = lenVec(n) || 1;
	return [n[0] / l, n[1] / l, n[2] / l];
}

function normalizePolyhedron(mesh: PolyhedronMesh, radius = 1.65): PolyhedronMesh {
	const maxLen = Math.max(...mesh.vertices.map(lenVec)) || 1;
	const vertices = mesh.vertices.map((v) => scaleVec(v, radius / maxLen));
	const faces = mesh.faces.map((face) =>
		dotVec(faceNormal(vertices, face), faceCentroid(vertices, face)) < 0
			? [...face].reverse()
			: face
	);
	return { vertices, faces };
}

const dualPolyhedronCache = new WeakMap<PolyhedronMesh, PolyhedronMesh>();

export function dualPolyhedron(mesh: PolyhedronMesh): PolyhedronMesh {
	const cached = dualPolyhedronCache.get(mesh);
	if (cached) return cached;
	const vertices = mesh.faces.map((f) => faceCentroid(mesh.vertices, f));
	const faces = mesh.vertices.map((_, corner) => {
		const incident = mesh.faces
			.map((face, idx) => ({ idx, at: face.indexOf(corner), face }))
			.filter((x) => x.at >= 0)
			.map(({ idx, at, face }) => ({
				idx,
				prev: face[(at + face.length - 1) % face.length],
				next: face[(at + 1) % face.length]
			}));
		const ring = [incident[0]];
		while (ring.length < incident.length) {
			const next = incident.find((x) => x.prev === ring[ring.length - 1].next);
			if (!next) break;
			ring.push(next);
		}
		return ring.map((x) => x.idx);
	});
	const dual: PolyhedronMesh = { vertices, faces };
	dualPolyhedronCache.set(mesh, dual);
	return dual;
}

const PHI_GOLDEN = (1 + Math.sqrt(5)) / 2;

const RAW_ICOSAHEDRON: PolyhedronMesh = {
	vertices: [
		[-1, PHI_GOLDEN, 0],
		[1, PHI_GOLDEN, 0],
		[-1, -PHI_GOLDEN, 0],
		[1, -PHI_GOLDEN, 0],
		[0, -1, PHI_GOLDEN],
		[0, 1, PHI_GOLDEN],
		[0, -1, -PHI_GOLDEN],
		[0, 1, -PHI_GOLDEN],
		[PHI_GOLDEN, 0, -1],
		[PHI_GOLDEN, 0, 1],
		[-PHI_GOLDEN, 0, -1],
		[-PHI_GOLDEN, 0, 1]
	],
	faces: [
		[0, 11, 5],
		[0, 5, 1],
		[0, 1, 7],
		[0, 7, 10],
		[0, 10, 11],
		[1, 5, 9],
		[5, 11, 4],
		[11, 10, 2],
		[10, 7, 6],
		[7, 1, 8],
		[3, 9, 4],
		[3, 4, 2],
		[3, 2, 6],
		[3, 6, 8],
		[3, 8, 9],
		[4, 9, 5],
		[2, 4, 11],
		[6, 2, 10],
		[8, 6, 7],
		[9, 8, 1]
	]
};

export const PLATONIC_SOLIDS = {
	Tetrahedron: normalizePolyhedron({
		vertices: [
			[1, 1, 1],
			[1, -1, -1],
			[-1, 1, -1],
			[-1, -1, 1]
		],
		faces: [
			[0, 1, 2],
			[0, 1, 3],
			[0, 2, 3],
			[1, 2, 3]
		]
	}),
	Cube: normalizePolyhedron({
		vertices: [
			[-1, -1, -1],
			[1, -1, -1],
			[-1, 1, -1],
			[1, 1, -1],
			[-1, -1, 1],
			[1, -1, 1],
			[-1, 1, 1],
			[1, 1, 1]
		],
		faces: [
			[0, 1, 3, 2],
			[4, 5, 7, 6],
			[0, 1, 5, 4],
			[2, 3, 7, 6],
			[0, 2, 6, 4],
			[1, 3, 7, 5]
		]
	}),
	Octahedron: normalizePolyhedron({
		vertices: [
			[1, 0, 0],
			[-1, 0, 0],
			[0, 1, 0],
			[0, -1, 0],
			[0, 0, 1],
			[0, 0, -1]
		],
		faces: [
			[0, 2, 4],
			[0, 4, 3],
			[0, 3, 5],
			[0, 5, 2],
			[1, 2, 4],
			[1, 4, 3],
			[1, 3, 5],
			[1, 5, 2]
		]
	}),
	Dodecahedron: normalizePolyhedron(dualPolyhedron(RAW_ICOSAHEDRON)),
	Icosahedron: normalizePolyhedron(RAW_ICOSAHEDRON)
} as const;

export type PlatonicName = keyof typeof PLATONIC_SOLIDS;

export function uniqueEdges(faces: number[][]): [number, number][] {
	const seen = new Set<string>();
	const out: [number, number][] = [];
	for (const face of faces) {
		for (let i = 0; i < face.length; i++) {
			const a = face[i];
			const b = face[(i + 1) % face.length];
			const key = a < b ? `${a}-${b}` : `${b}-${a}`;
			if (!seen.has(key)) {
				seen.add(key);
				out.push(a < b ? [a, b] : [b, a]);
			}
		}
	}
	return out;
}

// ---- Ready-Made `Shape` Classes ----

function circleSvgPath(cx: number, cy: number, r: number): string {
	const rx = r.toFixed(2);
	return `M ${(cx - r).toFixed(2)},${cy.toFixed(2)} a ${rx},${rx} 0 1,0 ${(2 * r).toFixed(2)},0 a ${rx},${rx} 0 1,0 ${(-2 * r).toFixed(2)},0`;
}

export type PointOptions = ShapeStyle & {
	radius?: number;
	sphere3D?: boolean;
	ring?: boolean | (() => boolean);
	at?: () => Vec3;
};

/**
 * Crisp 2D-projected point (emitted as `<path>` circles) or optional lit 3D sphere.
 */
export class Point extends Shape {
	override readonly kind = 'point';
	readonly #radius = new SignalCell(7.5);
	get radius(): number {
		return this.#radius.value;
	}
	set radius(v: number) {
		this.#radius.value = v;
	}
	sphere3D: boolean;
	ringSpec: boolean | (() => boolean);
	atFn?: () => Vec3;

	constructor(point: Vec3 = [0, 0, 0], options: PointOptions = {}) {
		super({
			role: 'accent',
			...options,
			position: options.at ? (options.position ?? ORIGIN) : point
		});
		if (options.radius !== undefined) this.radius = options.radius;
		this.sphere3D = options.sphere3D ?? false;
		this.ringSpec = options.ring ?? false;
		this.atFn = options.at;

		if (this.sphere3D) {
			this.createWebGL = (world: THREE.Scene) => this.#mountSphere3D(world);
		}
	}

	protected override rawLocalPivot(): Vec3 {
		if (!this.atFn) return ORIGIN;
		return resolveForParent(this, this.atFn);
	}

	get worldPoint(): Vec3 {
		if (!this.atFn) return this.transformPoint(ORIGIN);
		return this.transformPoint(resolveForParent(this, this.atFn));
	}

	protected override localBounds(): Bounds3D | null {
		const p = this.worldPoint;
		const r = 0.08 * this.worldScale;
		return boundsFromPoints([
			[p[0] - r, p[1] - r, p[2] - r],
			[p[0] + r, p[1] + r, p[2] + r]
		]);
	}

	get showRing(): boolean {
		return typeof this.ringSpec === 'function' ? this.ringSpec() : this.ringSpec;
	}

	override projectPaths(cam: Camera): OverlayPath[] {
		if (this.sphere3D) return [];
		const op = this.effectiveOpacity;
		if (op < 0.01) return [];
		const p = cam.project(this.projectOverlayPoint(this.worldPoint, cam));
		const r = this.radius * this.worldScale;
		if (r < 0.4) return [];

		const out: OverlayPath[] = [];
		if (this.showRing) {
			out.push({
				id: `${this.id}-ring`,
				d: circleSvgPath(p.x, p.y, r + 6.5),
				role: this.resolvedRole,
				strokeWidth: 1.7,
				opacity: op * 0.55
			});
		}
		out.push({
			id: `${this.id}-disc`,
			d: circleSvgPath(p.x, p.y, r),
			role: 'paper',
			fixedStroke: true,
			strokeWidth: 2.2,
			fillRole: this.resolvedRole,
			fillOpacity: 1,
			opacity: op
		});
		return out;
	}

	#mountSphere3D(world: THREE.Scene): WebGLSyncHandle {
		const sphereGeo = new THREE.SphereGeometry(1, 24, 24);
		const sphere = new THREE.Mesh(
			sphereGeo,
			new THREE.MeshStandardMaterial({ roughness: 0.28, metalness: 0.1, transparent: true })
		);
		sphere.renderOrder = 25;
		world.add(sphere);

		return {
			sync: (ctx: WebGLFrameContext) => {
				const opacity = this.effectiveOpacity;
				sphere.visible = opacity > 0.01;
				if (!sphere.visible) return;
				const [px, py, pz] = this.projectOverlayPoint(this.worldPoint, ctx.camera);
				const rgb = this.resolveColor(ctx.resolveRole);
				const sfOrder = this.overlayRenderOrder();
				sphere.renderOrder = sfOrder !== null ? sfOrder + 2 : 25;
				sphere.position.set(px, py, pz);
				sphere.scale.setScalar((this.radius / 62) * this.worldScale);
				const smat = sphere.material as THREE.MeshStandardMaterial;
				smat.depthTest = sfOrder === null;
				smat.color.setRGB(...rgb, THREE.SRGBColorSpace);
				smat.emissive.setRGB(...(rgb.map((c) => c * 0.35) as Rgb), THREE.SRGBColorSpace);
				smat.opacity = opacity;
				smat.clippingPlanes = ctx.resolveClipPlanes(this);
			},
			dispose: () => {
				world.remove(sphere);
				sphereGeo.dispose();
				(sphere.material as THREE.Material).dispose();
			}
		};
	}
}

/**
 * Resolves a point target into `self`'s parent local space:
 *  - Static `Vec3` arrays are already in local/parent space (e.g. `Axes` child arrows).
 *  - `Shape` and `() => Vec3` targets return world coordinates, so we invert `self.parent`
 *    to avoid double-applying the `Group` transform.
 */
function resolveForParent(self: Shape, target: Shape | Vec3 | (() => Vec3)): Vec3 {
	if (Array.isArray(target)) return target;
	const targetShape = typeof target === 'object' ? target : null;
	return self.withoutSharedWarp(targetShape, false, () => {
		const worldPt = resolvePoint(target);
		return self.parent ? self.parent.inverseTransformPoint(worldPt) : worldPt;
	});
}

export class Line extends Curve {
	constructor(
		start: Shape | Vec3 | (() => Vec3),
		end: Shape | Vec3 | (() => Vec3),
		style: CurveStyle = {}
	) {
		super(() => linePoints(resolveForParent(this, start), resolveForParent(this, end)), {
			name: 'Line',
			...style
		});
	}
}

export class BendingArc extends Curve {
	constructor(
		start: Shape | Vec3 | (() => Vec3),
		end: Shape | Vec3 | (() => Vec3),
		bend: () => number,
		style: CurveStyle = {}
	) {
		super(
			() => bendingArcPoints(resolveForParent(this, start), resolveForParent(this, end), bend()),
			{ name: 'BendingArc', ...style }
		);
	}
}

export class Circle extends Curve {
	constructor(
		radius: number | (() => number) = 1,
		style: CurveStyle & { turn?: () => number } = {}
	) {
		const r = typeof radius === 'function' ? radius : () => radius;
		const turn = style.turn ?? (() => 0);
		super(() => circlePoints(r(), [0, 0, 0], turn()), {
			name: 'Circle',
			closed: true,
			...style
		});
	}
}

export class RegularPolygon extends Curve {
	constructor(
		sides: number | (() => number) = 4,
		radius: number | (() => number) = 1,
		style: CurveStyle = {}
	) {
		const n = typeof sides === 'function' ? sides : () => sides;
		const r = typeof radius === 'function' ? radius : () => radius;
		super(() => regularPolygonPoints(n(), r()), {
			name: 'RegularPolygon',
			closed: true,
			...style
		});
	}
}

export class Polygon extends Curve {
	constructor(corners: Vec3[] | (() => Vec3[]), style: CurveStyle = {}) {
		const c = typeof corners === 'function' ? corners : () => corners;
		super(() => polygonPoints(c(), style.closed ?? true), {
			name: 'Polygon',
			closed: style.closed ?? true,
			...style
		});
	}
}

export class Rectangle extends Curve {
	constructor(
		width: number | (() => number) = 2,
		height: number | (() => number) = 1.2,
		style: CurveStyle = {}
	) {
		const w = typeof width === 'function' ? width : () => width;
		const h = typeof height === 'function' ? height : () => height;
		super(() => rectanglePoints(w(), h()), {
			name: 'Rectangle',
			closed: true,
			...style
		});
	}
}

/**
 * 3D/2D `Arrow` rendered as a multi-piece `Curve` (shaft + chevron head wings),
 * with named `'base'`, `'mid'`, and `'tip'` attach points.
 */
export class Arrow extends Curve {
	readonly fromFn: () => Vec3;
	readonly toFn: () => Vec3;

	constructor(
		from: Shape | Vec3 | (() => Vec3),
		to: Shape | Vec3 | (() => Vec3),
		style: CurveStyle & {
			headLength?: number;
			headAngle?: number;
			normal?: Vec3;
			localEndpoints?: () => [Vec3, Vec3];
		} = {}
	) {
		const headLen = style.headLength ?? 0.24;
		const headAng = style.headAngle ?? 0.48;
		const planeNormal = style.normal ?? OUT;
		const localEndpoints = style.localEndpoints;

		super(
			(): PathSet => {
				const [a, b] = localEndpoints
					? localEndpoints()
					: [resolveForParent(this, from), resolveForParent(this, to)];
				const dir = subVec(b, a);
				const len = lenVec(dir);
				if (len < 1e-4) return [];
				const u = scaleVec(dir, 1 / len);
				let perp = crossVec(planeNormal, u);
				if (lenVec(perp) < 1e-4) perp = crossVec([0, 1, 0], u);
				const n = normVec(perp);
				const hl = Math.min(headLen, len * 0.42);
				const back = scaleVec(u, -hl * Math.cos(headAng));
				const spread = scaleVec(n, hl * Math.sin(headAng));
				const wing1 = addVec(addVec(b, back), spread);
				const wing2 = subVec(addVec(b, back), spread);
				return [
					{ points: linePoints(a, b), closed: false },
					{ points: [wing1, b, wing2], closed: false }
				];
			},
			{ name: 'Arrow', role: 'accent', samples: 24, ...style }
		);
		this.fromFn = localEndpoints
			? () => localEndpoints()[0]
			: () => resolveForParent(this, from);
		this.toFn = localEndpoints
			? () => localEndpoints()[1]
			: () => resolveForParent(this, to);
		const resolveStart = () => this.transformPoint(this.fromFn());
		this.attach('start', resolveStart);
		this.attach('base', resolveStart);
		this.attach('tip', () => this.transformPoint(this.toFn()));
		this.attach('mid', () => this.transformPoint(lerpVec(this.fromFn(), this.toFn(), 0.5)));
	}
}

/**
 * Screen-oriented curly `Brace` emitted as a pure `<path>` in `projectPaths(camera)`,
 * with named `'tip'` / `'cusp'` world attach points for HTML labels.
 */
export class Brace extends Shape {
	override readonly kind = 'brace';
	readonly fromFn: () => Vec3;
	readonly toFn: () => Vec3;
	readonly direction: Vec3;
	readonly buffPx: number;

	constructor(
		from: Shape | Vec3 | (() => Vec3),
		to: Shape | Vec3 | (() => Vec3),
		direction: Vec3 = DOWN,
		options: ShapeStyle & { buffPx?: number } = {}
	) {
		super({
			name: 'Brace',
			role: 'ink',
			presence: 0,
			...options
		});
		this.fromFn = () => resolveForParent(this, from);
		this.toFn = () => resolveForParent(this, to);
		this.direction = normVec(direction);
		this.buffPx = options.buffPx ?? 14;
		const resolveTip = (): Vec3 => {
			const a = this.transformPoint(this.fromFn());
			const b = this.transformPoint(this.toFn());
			const midLocal = lerpVec(this.fromFn(), this.toFn(), 0.5);
			const mid = lerpVec(a, b, 0.5);
			const dirWorld = normVec(
				subVec(this.transformPoint(addVec(midLocal, this.direction)), this.transformPoint(midLocal))
			);
			const span = lenVec(subVec(b, a));
			return addVec(mid, scaleVec(dirWorld, Math.max(0.32, span * 0.14)));
		};
		this.attach('tip', resolveTip);
		this.attach('cusp', resolveTip);
	}

	protected override localBounds(): Bounds3D | null {
		return boundsFromPoints([this.transformPoint(this.fromFn()), this.transformPoint(this.toFn())]);
	}

	override projectPaths(cam: Camera): OverlayPath[] {
		const op = this.effectiveOpacity;
		if (op < 0.01) return [];

		const aWorld = this.projectOverlayPoint(this.transformPoint(this.fromFn()), cam);
		const bWorld = this.projectOverlayPoint(this.transformPoint(this.toFn()), cam);
		const pa = cam.project(aWorld);
		const pb = cam.project(bWorld);

		const tx = pb.x - pa.x;
		const ty = pb.y - pa.y;
		const len = Math.hypot(tx, ty);
		if (len < 8) return [];

		const ux = tx / len;
		const uy = ty / len;

		const midLocal = lerpVec(this.fromFn(), this.toFn(), 0.5);
		const midRaw = this.transformPoint(midLocal);
		const midWorld = lerpVec(aWorld, bWorld, 0.5);
		const dirWorld = normVec(
			subVec(this.transformPoint(addVec(midLocal, this.direction)), midRaw)
		);
		const pm = cam.project(midWorld);
		const pd = cam.project(this.projectOverlayPoint(addVec(midRaw, dirWorld), cam));
		const sdx = pd.x - pm.x;
		const sdy = pd.y - pm.y;

		let nx = -uy;
		let ny = ux;
		if (nx * sdx + ny * sdy < 0) {
			nx = uy;
			ny = -ux;
		}

		const p0x = pa.x + nx * this.buffPx;
		const p0y = pa.y + ny * this.buffPx;
		const depth = clamp(len * 0.075, 8, 13) * this.worldScale;
		const r = Math.min(depth * 1.15, len * 0.18);
		const arm = depth * 0.85;
		const tip = depth * 1.75;

		const pt = (s: number, nOff: number): string =>
			`${(p0x + ux * s + nx * nOff).toFixed(1)},${(p0y + uy * s + ny * nOff).toFixed(1)}`;

		const half = len * 0.5;
		const d = [
			`M ${pt(0, 0)}`,
			`Q ${pt(0, arm)} ${pt(r, arm)}`,
			`L ${pt(half - r, arm)}`,
			`Q ${pt(half, arm)} ${pt(half, tip)}`,
			`Q ${pt(half, arm)} ${pt(half + r, arm)}`,
			`L ${pt(len - r, arm)}`,
			`Q ${pt(len, arm)} ${pt(len, 0)}`
		].join(' ');

		return [
			{
				id: `${this.id}-brace`,
				d,
				role: this.resolvedRole,
				strokeWidth: 1.9,
				opacity: op
			}
		];
	}
}

/**
 * Scrub-safe `Trail` behind a time-parameterized trajectory `at(sceneTimeSec)`.
 * Evaluates deterministically over `[max(startSec, sceneTimeSec - windowSec), sceneTimeSec]`
 * so forward, backward, and random-access seeks always produce identical geometry.
 */
export class Trail extends Curve {
	readonly #sceneTimeSec = new SignalCell(0);
	get sceneTimeSec(): number {
		return this.#sceneTimeSec.value;
	}
	set sceneTimeSec(v: number) {
		this.#sceneTimeSec.value = v;
	}

	constructor(
		at: (sceneTimeSec: number) => Vec3,
		options: CurveStyle & {
			startSec?: number;
			windowSec?: number;
			samples?: number;
		} = {}
	) {
		const startSec = options.startSec ?? 0;
		const windowSec = options.windowSec ?? 3.0;
		const samples = Math.max(2, Math.round(options.samples ?? 64));

		super(
			() => {
				const tNow = this.sceneTimeSec;
				const t0 = Math.max(startSec, tNow - windowSec);
				if (tNow - t0 < 1e-3) return [];
				return Array.from({ length: samples }, (_, i) =>
					at(lerp(t0, tNow, i / (samples - 1)))
				);
			},
			{
				name: 'Trail',
				role: 'tertiary',
				strokeWidth: 2.6,
				samples,
				...options
			}
		);

		this.addUpdater((self, tSec) => {
			self.sceneTimeSec = tSec;
		});
	}
}

/**
 * 2D/3D Coordinate `Axes` implementing `CoordinateFrame` (`toStage` / `fromStage`)
 * plus graph helpers (`plot`, `tangentLine`, `areaUnder`, `dropLine`).
 */
export class Axes extends Group implements CoordinateFrame {
	readonly xRange: [number, number];
	readonly yRange: [number, number];
	readonly xLength: number;
	readonly yLength: number;
	readonly originPos: Vec3;
	readonly xAxis: Arrow;
	readonly yAxis: Arrow;

	constructor(
		options: {
			xRange?: [number, number];
			yRange?: [number, number];
			xLength?: number;
			yLength?: number;
			origin?: Vec3;
			presence?: number;
			opacity?: number;
		} = {}
	) {
		super();
		this.name = 'Axes';
		this.xRange = options.xRange ?? [0, 10];
		this.yRange = options.yRange ?? [0, 5];
		this.xLength = options.xLength ?? 5.2;
		this.yLength = options.yLength ?? 3.2;
		this.originPos = options.origin ?? [-2.6, -1.6, 0];
		if (options.presence !== undefined) this.presence = options.presence;
		if (options.opacity !== undefined) this.opacity = options.opacity;

		const xStart = this.#localStage([this.xRange[0], 0, 0]);
		const xEnd = this.#localStage([this.xRange[1], 0, 0]);
		const yStart = this.#localStage([this.xRange[0], this.yRange[0], 0]);
		const yEnd = this.#localStage([this.xRange[0], this.yRange[1], 0]);

		this.xAxis = new Arrow(xStart, xEnd, {
			role: 'muted',
			strokeWidth: 2,
			headLength: 0.16
		});
		this.yAxis = new Arrow(yStart, yEnd, {
			role: 'muted',
			strokeWidth: 2,
			headLength: 0.16
		});
		this.add(this.xAxis, this.yAxis);
		this.attach('x-end', () => this.xAxis.resolveAttach('tip'));
		this.attach('y-end', () => this.yAxis.resolveAttach('tip'));
		this.attach('origin', () => this.toStage([0, 0, 0]));
	}

	#localStage(coords: Vec3 | [number, number]): Vec3 {
		const [x, y, z = 0] = coords;
		const tx = (x - this.xRange[0]) / (this.xRange[1] - this.xRange[0] || 1);
		const ty = (y - this.yRange[0]) / (this.yRange[1] - this.yRange[0] || 1);
		return [
			this.originPos[0] + tx * this.xLength,
			this.originPos[1] + ty * this.yLength,
			this.originPos[2] + z
		];
	}

	toStage(coords: Vec3 | [number, number]): Vec3 {
		return this.transformPoint(this.#localStage(coords));
	}

	fromStage(stagePoint: Vec3): Vec3 {
		const local = this.inverseTransformPoint(stagePoint);
		const rel = subVec(local, this.originPos);
		const x = this.xRange[0] + (rel[0] / (this.xLength || 1)) * (this.xRange[1] - this.xRange[0]);
		const y = this.yRange[0] + (rel[1] / (this.yLength || 1)) * (this.yRange[1] - this.yRange[0]);
		return [x, y, rel[2]];
	}

	#forCurveParent(curve: Curve | undefined, stagePt: Vec3): Vec3 {
		return curve?.parent ? curve.parent.inverseTransformPoint(stagePt) : stagePt;
	}

	samplePlot(fn: (x: number) => number, xSpan?: [number, number], hostCurve?: Curve): Vec3[] {
		const [x0, x1] = xSpan ?? this.xRange;
		const [yMin, yMax] = this.yRange;
		const yPad = Math.max(0, yMax - yMin) * 0.15;
		return Array.from({ length: DEFAULT_SAMPLES }, (_, i) => {
			const x = lerp(x0, x1, i / (DEFAULT_SAMPLES - 1));
			const y = clamp(fn(x), yMin, yMax + yPad);
			return this.#forCurveParent(hostCurve, this.toStage([x, y, 0]));
		});
	}

	plot(
		fn: (x: number) => number,
		style: CurveStyle & { xSpan?: [number, number] | (() => [number, number]) } = {}
	): Curve {
		const rawSpan = style.xSpan;
		const spanFn: () => [number, number] =
			typeof rawSpan === 'function' ? rawSpan : () => rawSpan ?? this.xRange;
		let curve: Curve | undefined;
		curve = new Curve(() => this.samplePlot(fn, spanFn(), curve), {
			name: 'PlotCurve',
			role: 'accent',
			strokeWidth: 3.6,
			exact: true,
			fade: () => this.effectiveOpacity,
			...style
		});
		return curve;
	}

	/** Live secant/tangent line segment to `fn` at `xGetter()`. */
	tangentLine(
		fn: (x: number) => number,
		xGetter: () => number,
		options: CurveStyle & { dx?: number } = {}
	): Curve {
		const halfDx = options.dx ?? (this.xRange[1] - this.xRange[0]) * 0.14;
		const eps = 1e-4;
		let curve: Curve | undefined;
		curve = new Curve(
			() => {
				const x0 = xGetter();
				const y0 = fn(x0);
				const slope = (fn(x0 + eps) - fn(x0 - eps)) / (2 * eps);
				return linePoints(
					this.#forCurveParent(curve, this.toStage([x0 - halfDx, y0 - slope * halfDx, 0])),
					this.#forCurveParent(curve, this.toStage([x0 + halfDx, y0 + slope * halfDx, 0]))
				);
			},
			{
				name: 'TangentLine',
				role: 'positive',
				strokeWidth: 2.6,
				fade: () => this.effectiveOpacity,
				...options
			}
		);
		return curve;
	}

	/** Filled area polygon between `y = 0` and `fn(x)` over `[x0, x1]`. */
	areaUnder(
		fn: (x: number) => number,
		span: [number, number] | (() => [number, number]),
		style: CurveStyle = {}
	): Curve {
		const spanFn = typeof span === 'function' ? span : () => span;
		let curve: Curve | undefined;
		curve = new Curve(
			() => {
				const [a, b] = spanFn();
				if (Math.abs(b - a) < 1e-4) return [];
				const top = this.samplePlot(fn, [a, b], curve);
				const pStart = this.#forCurveParent(curve, this.toStage([a, 0, 0]));
				const pEnd = this.#forCurveParent(curve, this.toStage([b, 0, 0]));
				return { points: [pStart, ...top, pEnd, pStart], closed: true };
			},
			{
				name: 'AreaUnder',
				role: 'secondary',
				strokeWidth: 1.5,
				fillOpacity: 0.24,
				closed: true,
				exact: true,
				fade: () => this.effectiveOpacity,
				...style
			}
		);
		return curve;
	}

	/** Vertical drop line from `(x, 0)` up to `(x, fn(x))`. */
	dropLine(fn: (x: number) => number, xGetter: () => number, style: CurveStyle = {}): Curve {
		let curve: Curve | undefined;
		curve = new Curve(
			() => {
				const x = xGetter();
				return linePoints(
					this.#forCurveParent(curve, this.toStage([x, 0, 0])),
					this.#forCurveParent(curve, this.toStage([x, fn(x), 0]))
				);
			},
			{
				name: 'DropLine',
				role: 'muted',
				strokeWidth: 1.8,
				dashed: true,
				fade: () => this.effectiveOpacity,
				...style
			}
		);
		return curve;
	}
}

/**
 * 3D reference floor grid and X/Y/Z axes as a standalone `Shape`
 * (extracted out of `WebGLLayer` so the core renderer owns zero built-in scenery).
 */
export class SpaceGrid extends Shape {
	override readonly kind = 'space-grid';
	readonly span: number;

	constructor(options: ShapeStyle & { span?: number } = {}) {
		super({ name: 'SpaceGrid', presence: 0, ...options });
		this.span = options.span ?? 3.8;
		const xzPos = this.span * 0.95;
		const yPos = this.span * 0.72;
		const coneHalf = 0.105 * (this.span / 3.8);
		this.attach('x-tip', () => this.transformPoint([xzPos + coneHalf, 0, 0]));
		this.attach('y-tip', () => this.transformPoint([0, yPos + coneHalf, 0]));
		this.attach('z-tip', () => this.transformPoint([0, 0, xzPos + coneHalf]));
	}

	protected override localBounds(): Bounds3D | null {
		const r = this.span;
		return boundsFromPoints(
			this.transformBatch([
				[-r, -r * 0.7, -r],
				[r, r * 0.75, r]
			])
		);
	}

	override createWebGL(world: THREE.Scene): WebGLSyncHandle {
		const group = new THREE.Group();
		const R = this.span;
		const segs = 28;
		const gridSteps = Math.max(1, Math.round(R * 0.8));

		const gridPos: number[] = [];
		const gridWeights: number[] = [];
		for (let idx = -gridSteps; idx <= gridSteps; idx++) {
			if (idx === 0) continue;
			const k = (idx / gridSteps) * (R * 0.8);
			for (let s = 0; s < segs; s++) {
				const a0 = -R + (2 * R * s) / segs;
				const a1 = -R + (2 * R * (s + 1)) / segs;
				const am = (a0 + a1) * 0.5;
				const wx = Math.max(0, 1 - Math.hypot(am, k) / R);
				gridPos.push(a0, 0, k, a1, 0, k);
				gridWeights.push(wx, wx);
				const wz = Math.max(0, 1 - Math.hypot(k, am) / R);
				gridPos.push(k, 0, a0, k, 0, a1);
				gridWeights.push(wz, wz);
			}
		}

		const gridGeom = new THREE.BufferGeometry();
		gridGeom.setAttribute('position', new THREE.Float32BufferAttribute(gridPos, 3));
		const gridColorAttr = new THREE.BufferAttribute(new Float32Array(gridWeights.length * 3), 3);
		gridGeom.setAttribute('color', gridColorAttr);
		const gridMat = new THREE.LineBasicMaterial({
			vertexColors: true,
			transparent: true,
			depthWrite: false
		});
		const gridLines = new THREE.LineSegments(gridGeom, gridMat);
		gridLines.renderOrder = 1;
		group.add(gridLines);

		const unitScale = R / 3.8;
		const xzNeg = R * 0.92;
		const xzPos = R * 0.95;
		const yNeg = R * 0.68;
		const yPos = R * 0.72;
		const tickHalf = 0.08 * unitScale;

		const axesSpec = [
			{
				dir: [1, 0, 0] as Vec3,
				tickDir: [0, tickHalf, 0] as Vec3,
				role: 'danger' as const,
				negLen: xzNeg,
				posLen: xzPos,
				rot: [0, 0, -Math.PI / 2] as [number, number, number]
			},
			{
				dir: [0, 1, 0] as Vec3,
				tickDir: [tickHalf, 0, 0] as Vec3,
				role: 'positive' as const,
				negLen: yNeg,
				posLen: yPos,
				rot: [0, 0, 0] as [number, number, number]
			},
			{
				dir: [0, 0, 1] as Vec3,
				tickDir: [0, tickHalf, 0] as Vec3,
				role: 'secondary' as const,
				negLen: xzNeg,
				posLen: xzPos,
				rot: [Math.PI / 2, 0, 0] as [number, number, number]
			}
		];

		const coneGeo = new THREE.ConeGeometry(0.068 * unitScale, 0.21 * unitScale, 16);
		const axisObjs = axesSpec.map((ax) => {
			const pts: number[] = [];
			const alphaW: number[] = [];
			const span = ax.negLen + ax.posLen;
			for (let s = 0; s < 32; s++) {
				const t0 = -ax.negLen + (span * s) / 32;
				const t1 = -ax.negLen + (span * (s + 1)) / 32;
				const w = t0 < 0 ? 0.34 : 0.92;
				pts.push(
					ax.dir[0] * t0,
					ax.dir[1] * t0,
					ax.dir[2] * t0,
					ax.dir[0] * t1,
					ax.dir[1] * t1,
					ax.dir[2] * t1
				);
				alphaW.push(w, w);
			}
			const lGeom = new THREE.BufferGeometry();
			lGeom.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
			const cAttr = new THREE.BufferAttribute(new Float32Array(alphaW.length * 3), 3);
			lGeom.setAttribute('color', cAttr);
			const lMat = new THREE.LineBasicMaterial({
				vertexColors: true,
				transparent: true,
				depthWrite: false
			});
			const line = new THREE.LineSegments(lGeom, lMat);
			line.renderOrder = 2;

			const tickPts: number[] = [];
			for (let k = -3; k <= 3; k++) {
				if (k === 0) continue;
				if (k < -ax.negLen + 0.2 || k > ax.posLen - 0.35) continue;
				const bx = ax.dir[0] * k;
				const by = ax.dir[1] * k;
				const bz = ax.dir[2] * k;
				tickPts.push(
					bx - ax.tickDir[0],
					by - ax.tickDir[1],
					bz - ax.tickDir[2],
					bx + ax.tickDir[0],
					by + ax.tickDir[1],
					bz + ax.tickDir[2]
				);
			}
			const tGeom = new THREE.BufferGeometry();
			tGeom.setAttribute('position', new THREE.Float32BufferAttribute(tickPts, 3));
			const tMat = new THREE.LineBasicMaterial({ transparent: true, depthWrite: false });
			const ticks = new THREE.LineSegments(tGeom, tMat);
			ticks.renderOrder = 2;

			const cMat = new THREE.MeshBasicMaterial({ transparent: true });
			const cone = new THREE.Mesh(coneGeo, cMat);
			cone.position.set(
				ax.dir[0] * ax.posLen,
				ax.dir[1] * ax.posLen,
				ax.dir[2] * ax.posLen
			);
			cone.rotation.set(...ax.rot);
			cone.renderOrder = 3;

			group.add(line, ticks, cone);
			return { ax, alphaW, lGeom, cAttr, lMat, tGeom, tMat, cMat };
		});

		const originGeo = new THREE.SphereGeometry(0.055, 16, 16);
		const originMat = new THREE.MeshBasicMaterial({ transparent: true });
		const originDot = new THREE.Mesh(originGeo, originMat);
		originDot.renderOrder = 4;
		group.add(originDot);

		world.add(group);

		return {
			sync: (ctx: WebGLFrameContext) => {
				const alpha = this.effectiveOpacity;
				group.visible = alpha > 0.01;
				if (!group.visible) return;

				const [px, py, pz] = this.transformPoint(ORIGIN);
				const q = this.worldQuat;
				group.position.set(px, py, pz);
				group.scale.setScalar(this.worldScale);
				group.quaternion.set(q[0], q[1], q[2], q[3]);

				const bgNow = ctx.resolveRole('paper');
				const inkNow = ctx.resolveRole('ink');
				const clipPlanes = ctx.resolveClipPlanes(this);
				const gCol = mixRgb(bgNow, inkNow, 0.2);
				const gArr = gridColorAttr.array as Float32Array;
				for (let i = 0; i < gridWeights.length; i++) {
					const c = mixRgb(bgNow, gCol, gridWeights[i]);
					gArr[i * 3] = c[0];
					gArr[i * 3 + 1] = c[1];
					gArr[i * 3 + 2] = c[2];
				}
				gridColorAttr.needsUpdate = true;
				gridMat.opacity = alpha * 0.65;
				gridMat.clippingPlanes = clipPlanes;

				for (const item of axisObjs) {
					const rgb = ctx.resolveRole(item.ax.role);
					const arr = item.cAttr.array as Float32Array;
					for (let i = 0; i < item.alphaW.length; i++) {
						const c = mixRgb(bgNow, rgb, item.alphaW[i]);
						arr[i * 3] = c[0];
						arr[i * 3 + 1] = c[1];
						arr[i * 3 + 2] = c[2];
					}
					item.cAttr.needsUpdate = true;
					item.lMat.opacity = alpha;
					item.lMat.clippingPlanes = clipPlanes;
					item.tMat.color.setRGB(...rgb, THREE.SRGBColorSpace);
					item.tMat.opacity = alpha * 0.55;
					item.tMat.clippingPlanes = clipPlanes;
					item.cMat.color.setRGB(...rgb, THREE.SRGBColorSpace);
					item.cMat.opacity = alpha * 0.92;
					item.cMat.clippingPlanes = clipPlanes;
				}

				originMat.color.setRGB(...inkNow, THREE.SRGBColorSpace);
				originMat.opacity = alpha * 0.9;
				originMat.clippingPlanes = clipPlanes;
			},
			dispose: () => {
				world.remove(group);
				gridGeom.dispose();
				gridMat.dispose();
				coneGeo.dispose();
				originGeo.dispose();
				originMat.dispose();
				for (const item of axisObjs) {
					item.lGeom.dispose();
					item.lMat.dispose();
					item.tGeom.dispose();
					item.tMat.dispose();
					item.cMat.dispose();
				}
			}
		};
	}
}

/**
 * Reactive angle marker (`AngleArc`) between two rays `(vertex -> rayA)` and `(vertex -> rayB)`:
 *  - Supports smooth circular arcs (`elbow: false`, default) and perpendicular right-angle elbows (`elbow: true`).
 *  - Exposes `attach('mid')` along the angle bisector for `<StageAttach of={angle} at="mid">θ</StageAttach>`.
 */
export class AngleArc extends Curve {
	constructor(
		vertex: Shape | Vec3 | (() => Vec3),
		rayA: Shape | Vec3 | (() => Vec3),
		rayB: Shape | Vec3 | (() => Vec3),
		options: CurveStyle & { radius?: number; elbow?: boolean } = {}
	) {
		const r = options.radius ?? 0.42;
		const elbow = options.elbow ?? false;

		const computeLocalRays = (): { v: Vec3; u1: Vec3; u2: Vec3; angle: number } => {
			const v = resolveForParent(this, vertex);
			const a = resolveForParent(this, rayA);
			const b = resolveForParent(this, rayB);
			const u1 = normVec(subVec(a, v));
			const u2 = normVec(subVec(b, v));
			const d = clamp(dotVec(u1, u2), -1, 1);
			return { v, u1, u2, angle: Math.acos(d) };
		};

		super(
			() => {
				const { v, u1, u2, angle } = computeLocalRays();
				if (angle < 1e-4) return [addVec(v, scaleVec(u1, r)), addVec(v, scaleVec(u2, r))];
				if (elbow) {
					return polygonPoints(
						[
							addVec(v, scaleVec(u1, r)),
							addVec(v, scaleVec(addVec(u1, u2), r)),
							addVec(v, scaleVec(u2, r))
						],
						false
					);
				}
				const n = normVec(crossVec(u1, u2));
				const axis = lenVec(n) > 1e-5 ? n : OUT;
				const steps = 32;
				return Array.from({ length: steps }, (_, i) => {
					const t = i / (steps - 1);
					const dir = rotatePoint3D(u1, axis, angle * t, ORIGIN);
					return addVec(v, scaleVec(dir, r));
				});
			},
			{
				name: 'AngleArc',
				role: 'accent',
				strokeWidth: 2.4,
				...options
			}
		);

		this.attach('mid', () => {
			const { v, u1, u2 } = computeLocalRays();
			const bisector = normVec(addVec(u1, u2));
			const localMid = addVec(v, scaleVec(bisector, r * 1.45));
			return this.transformPoint(localMid);
		});
	}
}

/**
 * 1D `NumberLine` implementing `CoordinateFrame` (`toStage` / `fromStage` / `pointAtValue`)
 * with tick marks at `step` intervals and optional end arrowheads.
 */
export class NumberLine extends Group implements CoordinateFrame {
	readonly range: [number, number];
	readonly length: number;
	readonly originPos: Vec3;
	readonly axis: Arrow | Line;
	readonly ticks: number[] = [];

	constructor(
		options: {
			range?: [number, number];
			length?: number;
			step?: number;
			tickSize?: number;
			origin?: Vec3;
			arrows?: boolean;
			role?: ColorRole;
			presence?: number;
			opacity?: number;
		} = {}
	) {
		super();
		this.name = 'NumberLine';
		this.range = options.range ?? [-4, 4];
		this.length = options.length ?? 6.0;
		this.originPos = options.origin ?? [0, 0, 0];
		const role = options.role ?? 'muted';
		const tickSize = options.tickSize ?? 0.14;
		const step = Math.max(1e-3, options.step ?? 1);
		if (options.presence !== undefined) this.presence = options.presence;
		if (options.opacity !== undefined) this.opacity = options.opacity;

		const left = this.#localAt(this.range[0]);
		const right = this.#localAt(this.range[1]);
		this.axis =
			options.arrows !== false
				? new Arrow(left, right, { role, strokeWidth: 2.2, headLength: 0.16 })
				: new Line(left, right, { role, strokeWidth: 2.2 });
		this.add(this.axis);

		const firstTick = Math.ceil(this.range[0] / step - 1e-6) * step;
		for (let val = firstTick; val <= this.range[1] + 1e-6; val += step) {
			const cleanVal = Math.abs(val) < 1e-9 ? 0 : Number(val.toFixed(6));
			this.ticks.push(cleanVal);
			const p = this.#localAt(cleanVal);
			const half = cleanVal === 0 ? tickSize * 0.85 : tickSize * 0.5;
			this.add(
				new Line([p[0], p[1] - half, p[2]], [p[0], p[1] + half, p[2]], {
					role,
					strokeWidth: cleanVal === 0 ? 2.2 : 1.6
				})
			);
		}
	}

	#localAt(val: number, y = 0, z = 0): Vec3 {
		const span = this.range[1] - this.range[0] || 1;
		const u = (val - this.range[0]) / span - 0.5;
		return [this.originPos[0] + u * this.length, this.originPos[1] + y, this.originPos[2] + z];
	}

	pointAtValue(val: number): Vec3 {
		return this.transformPoint(this.#localAt(val));
	}

	toStage(coords: Vec3 | [number, number]): Vec3 {
		const [x, y = 0, z = 0] = coords;
		return this.transformPoint(this.#localAt(x, y, z));
	}

	fromStage(stagePoint: Vec3): Vec3 {
		const local = this.inverseTransformPoint(stagePoint);
		const rel = subVec(local, this.originPos);
		const span = this.range[1] - this.range[0];
		const val = this.range[0] + (rel[0] / (this.length || 1) + 0.5) * span;
		return [val, rel[1], rel[2]];
	}
}

/**
 * 2D or 3D `VectorField` sampling `fieldFn(p)` on a regular lattice and rendering
 * smooth length-clamped `Arrow`s that react live to `Param` changes.
 */
export class VectorField extends Group {
	constructor(
		fieldFn: (point: Vec3) => Vec3,
		options: {
			xRange?: [number, number];
			yRange?: [number, number];
			zRange?: [number, number];
			step?: number;
			scale?: number;
			maxLength?: number;
			role?: ColorRole;
			presence?: number;
			opacity?: number;
		} = {}
	) {
		super();
		this.name = 'VectorField';
		const xRange = options.xRange ?? [-2.5, 2.5];
		const yRange = options.yRange ?? [-1.8, 1.8];
		const zRange = options.zRange ?? [0, 0];
		const step = Math.max(0.25, options.step ?? 1.0);
		const vecScale = options.scale ?? 0.35;
		const maxLen = options.maxLength ?? step * 0.72;
		const role = options.role ?? 'secondary';
		if (options.presence !== undefined) this.presence = options.presence;
		if (options.opacity !== undefined) this.opacity = options.opacity;

		this.setPivot([
			(xRange[0] + xRange[1]) * 0.5,
			(yRange[0] + yRange[1]) * 0.5,
			(zRange[0] + zRange[1]) * 0.5
		]);

		const sampleAxis = ([a, b]: [number, number]): number[] => {
			if (Math.abs(b - a) < 1e-6) return [a];
			const out: number[] = [];
			for (let v = a; v <= b + 1e-6; v += step) out.push(Number(v.toFixed(6)));
			return out;
		};

		for (const x of sampleAxis(xRange)) {
			for (const y of sampleAxis(yRange)) {
				for (const z of sampleAxis(zRange)) {
					const base: Vec3 = [x, y, z];
					const computeLocalEndpoints = (): [Vec3, Vec3] => {
						const raw = fieldFn(base);
						const rawLen = lenVec(raw);
						if (rawLen < 1e-5) return [base, base];
						const clampedLen = maxLen * Math.tanh((rawLen * vecScale) / maxLen);
						const half = scaleVec(normVec(raw), clampedLen * 0.5);
						return [subVec(base, half), addVec(base, half)];
					};
					this.add(
						new Arrow(base, base, {
							localEndpoints: computeLocalEndpoints,
							role,
							strokeWidth: 2.0,
							headLength: 0.12
						})
					);
				}
			}
		}
	}
}
