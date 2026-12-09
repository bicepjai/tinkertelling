/**
 * Shared adaptive Bezier & SVG `<path d="...">` contour parser used by both
 * `vite-formula-plugin.ts` (build-time MathJax glyph outlines) and `formula.svelte.ts`
 * (runtime `LiveNumber` tabular Computer Modern outlines).
 */
export type Point2D = [number, number];

/** Fixed typographic scale across ALL `Formula`s & `LiveNumber`s: `1 em (1000 font units) = 0.38 stage units`. */
export const STAGE_UNITS_PER_EM = 0.38;

/** Adaptive de Casteljau flatness threshold in font units (`1.0 / 1000 em` -> `< 0.2 px` even at 4x zoom). */
export const BEZIER_FLATNESS_UNITS = 1.0;

export type CompiledFormulaPart = {
	readonly key: string;
	/** Compact flat `[x0, y0, x1, y1, ...]` stage coordinates per closed contour. */
	readonly contours: readonly (readonly number[])[];
};

export interface CompiledFormulaPayload {
	readonly __tkFormula: 1;
	readonly source: string;
	readonly mml: string;
	readonly baselineY: number;
	readonly parts: readonly CompiledFormulaPart[];
}

function subdivideQuad(
	p0: Point2D,
	p1: Point2D,
	p2: Point2D,
	out: Point2D[],
	depth = 0
): void {
	const mx = 0.25 * p0[0] + 0.5 * p1[0] + 0.25 * p2[0];
	const my = 0.25 * p0[1] + 0.5 * p1[1] + 0.25 * p2[1];
	const chordX = 0.5 * (p0[0] + p2[0]);
	const chordY = 0.5 * (p0[1] + p2[1]);
	if (depth >= 8 || Math.hypot(mx - chordX, my - chordY) <= BEZIER_FLATNESS_UNITS) {
		out.push(p2);
		return;
	}
	const q0: Point2D = [0.5 * (p0[0] + p1[0]), 0.5 * (p0[1] + p1[1])];
	const q1: Point2D = [0.5 * (p1[0] + p2[0]), 0.5 * (p1[1] + p2[1])];
	const mid: Point2D = [0.5 * (q0[0] + q1[0]), 0.5 * (q0[1] + q1[1])];
	subdivideQuad(p0, q0, mid, out, depth + 1);
	subdivideQuad(mid, q1, p2, out, depth + 1);
}

function subdivideCubic(
	p0: Point2D,
	p1: Point2D,
	p2: Point2D,
	p3: Point2D,
	out: Point2D[],
	depth = 0
): void {
	const dev1 = Math.hypot(
		p1[0] - (2 * p0[0] + p3[0]) / 3,
		p1[1] - (2 * p0[1] + p3[1]) / 3
	);
	const dev2 = Math.hypot(
		p2[0] - (p0[0] + 2 * p3[0]) / 3,
		p2[1] - (p0[1] + 2 * p3[1]) / 3
	);
	if (depth >= 8 || 0.75 * Math.max(dev1, dev2) <= BEZIER_FLATNESS_UNITS) {
		out.push(p3);
		return;
	}
	const p01: Point2D = [0.5 * (p0[0] + p1[0]), 0.5 * (p0[1] + p1[1])];
	const p12: Point2D = [0.5 * (p1[0] + p2[0]), 0.5 * (p1[1] + p2[1])];
	const p23: Point2D = [0.5 * (p2[0] + p3[0]), 0.5 * (p2[1] + p3[1])];
	const p012: Point2D = [0.5 * (p01[0] + p12[0]), 0.5 * (p01[1] + p12[1])];
	const p123: Point2D = [0.5 * (p12[0] + p23[0]), 0.5 * (p12[1] + p23[1])];
	const mid: Point2D = [0.5 * (p012[0] + p123[0]), 0.5 * (p012[1] + p123[1])];
	subdivideCubic(p0, p01, p012, mid, out, depth + 1);
	subdivideCubic(mid, p123, p23, p3, out, depth + 1);
}

function sampleSvgArc2D(
	x1: number,
	y1: number,
	rxIn: number,
	ryIn: number,
	xAxisRotDeg: number,
	largeArc: boolean,
	sweep: boolean,
	x2: number,
	y2: number,
	out: Point2D[]
): void {
	let rx = Math.abs(rxIn);
	let ry = Math.abs(ryIn);
	if (rx < 1e-7 || ry < 1e-7 || (Math.abs(x1 - x2) < 1e-7 && Math.abs(y1 - y2) < 1e-7)) {
		out.push([x2, y2]);
		return;
	}
	const phi = (xAxisRotDeg * Math.PI) / 180;
	const cosPhi = Math.cos(phi);
	const sinPhi = Math.sin(phi);
	const dx2 = (x1 - x2) * 0.5;
	const dy2 = (y1 - y2) * 0.5;
	const x1p = cosPhi * dx2 + sinPhi * dy2;
	const y1p = -sinPhi * dx2 + cosPhi * dy2;

	const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
	if (lam > 1) {
		const s = Math.sqrt(lam);
		rx *= s;
		ry *= s;
	}

	const rx2 = rx * rx;
	const ry2 = ry * ry;
	const x1p2 = x1p * x1p;
	const y1p2 = y1p * y1p;
	const num = Math.max(0, rx2 * ry2 - rx2 * y1p2 - ry2 * x1p2);
	const den = rx2 * y1p2 + ry2 * x1p2 || 1e-12;
	const coef = (largeArc === sweep ? -1 : 1) * Math.sqrt(num / den);
	const cxp = coef * ((rx * y1p) / ry);
	const cyp = coef * (-(ry * x1p) / rx);

	const centerX = cosPhi * cxp - sinPhi * cyp + (x1 + x2) * 0.5;
	const centerY = sinPhi * cxp + cosPhi * cyp + (y1 + y2) * 0.5;

	const vecAngle = (ux: number, uy: number, vx: number, vy: number): number => {
		const dot = ux * vx + uy * vy;
		const len = Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1;
		const ang = Math.acos(Math.min(1, Math.max(-1, dot / len)));
		return ux * vy - uy * vx < 0 ? -ang : ang;
	};

	const ux = (x1p - cxp) / rx;
	const uy = (y1p - cyp) / ry;
	const vx = (-x1p - cxp) / rx;
	const vy = (-y1p - cyp) / ry;

	const theta1 = vecAngle(1, 0, ux, uy);
	let dTheta = vecAngle(ux, uy, vx, vy);
	const tau = Math.PI * 2;
	if (!sweep && dTheta > 0) dTheta -= tau;
	if (sweep && dTheta < 0) dTheta += tau;

	const steps = Math.max(8, Math.ceil((Math.abs(dTheta) / (Math.PI * 0.5)) * 12));
	for (let s = 1; s <= steps; s++) {
		const ang = theta1 + (dTheta * s) / steps;
		const ex = rx * Math.cos(ang);
		const ey = ry * Math.sin(ang);
		out.push([cosPhi * ex - sinPhi * ey + centerX, sinPhi * ex + cosPhi * ey + centerY]);
	}
}

/** Parses an SVG `<path d="...">` string into adaptive closed/open 2D contours (`M,L,H,V,C,S,Q,T,A,Z`). */
export function parseGlyphPath2D(d: string): Point2D[][] {
	const contours: Point2D[][] = [];
	let cur: Point2D[] = [];
	let x = 0;
	let y = 0;
	let startX = 0;
	let startY = 0;
	let prevCmd = '';
	let prevCtrlX = 0;
	let prevCtrlY = 0;
	let cmd = '';
	let pos = 0;
	const len = d.length;

	const skipSep = () => {
		while (pos < len && /[\s,]/.test(d[pos])) pos++;
	};
	const isNum = (): boolean => {
		skipSep();
		return pos < len && !/[a-zA-Z]/.test(d[pos]);
	};
	const nextNum = (): number => {
		skipSep();
		const m = d.slice(pos).match(/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/);
		if (!m) {
			pos++;
			return 0;
		}
		pos += m[0].length;
		return Number(m[0]);
	};
	const nextArcFlag = (): boolean => {
		skipSep();
		const ch = d[pos];
		if (ch === '0' || ch === '1') {
			pos += 1;
			return ch === '1';
		}
		return nextNum() !== 0;
	};
	const ensureSubpath = () => {
		if (cur.length === 0) {
			startX = x;
			startY = y;
			cur.push([x, y]);
		}
	};
	const flush = (closeLoop: boolean) => {
		const minPts = closeLoop ? 3 : 2;
		if (cur.length >= minPts) {
			const first = cur[0];
			const last = cur[cur.length - 1];
			if (closeLoop && Math.hypot(first[0] - last[0], first[1] - last[1]) > 1e-4) {
				cur.push([first[0], first[1]]);
			}
			contours.push(cur);
		}
		cur = [];
	};

	while (pos < len) {
		skipSep();
		if (pos >= len) break;
		if (/[a-zA-Z]/.test(d[pos])) {
			cmd = d[pos++];
		}
		switch (cmd) {
			case 'M':
			case 'm': {
				flush(false);
				const nx = nextNum();
				const ny = nextNum();
				x = cmd === 'm' ? x + nx : nx;
				y = cmd === 'm' ? y + ny : ny;
				startX = x;
				startY = y;
				cur.push([x, y]);
				prevCmd = cmd;
				cmd = cmd === 'm' ? 'l' : 'L';
				break;
			}
			case 'L':
			case 'l': {
				while (isNum()) {
					ensureSubpath();
					const nx = nextNum();
					const ny = nextNum();
					x = cmd === 'l' ? x + nx : nx;
					y = cmd === 'l' ? y + ny : ny;
					cur.push([x, y]);
					prevCmd = cmd;
				}
				break;
			}
			case 'H':
			case 'h': {
				while (isNum()) {
					ensureSubpath();
					const nx = nextNum();
					x = cmd === 'h' ? x + nx : nx;
					cur.push([x, y]);
					prevCmd = cmd;
				}
				break;
			}
			case 'V':
			case 'v': {
				while (isNum()) {
					ensureSubpath();
					const ny = nextNum();
					y = cmd === 'v' ? y + ny : ny;
					cur.push([x, y]);
					prevCmd = cmd;
				}
				break;
			}
			case 'Q':
			case 'q': {
				while (isNum()) {
					ensureSubpath();
					const x1 = cmd === 'q' ? x + nextNum() : nextNum();
					const y1 = cmd === 'q' ? y + nextNum() : nextNum();
					const x2 = cmd === 'q' ? x + nextNum() : nextNum();
					const y2 = cmd === 'q' ? y + nextNum() : nextNum();
					subdivideQuad([x, y], [x1, y1], [x2, y2], cur);
					prevCtrlX = x1;
					prevCtrlY = y1;
					x = x2;
					y = y2;
					prevCmd = cmd;
				}
				break;
			}
			case 'T':
			case 't': {
				while (isNum()) {
					ensureSubpath();
					const hasPrevQ = prevCmd === 'Q' || prevCmd === 'q' || prevCmd === 'T' || prevCmd === 't';
					const x1 = hasPrevQ ? 2 * x - prevCtrlX : x;
					const y1 = hasPrevQ ? 2 * y - prevCtrlY : y;
					const x2 = cmd === 't' ? x + nextNum() : nextNum();
					const y2 = cmd === 't' ? y + nextNum() : nextNum();
					subdivideQuad([x, y], [x1, y1], [x2, y2], cur);
					prevCtrlX = x1;
					prevCtrlY = y1;
					x = x2;
					y = y2;
					prevCmd = cmd;
				}
				break;
			}
			case 'C':
			case 'c': {
				while (isNum()) {
					ensureSubpath();
					const x1 = cmd === 'c' ? x + nextNum() : nextNum();
					const y1 = cmd === 'c' ? y + nextNum() : nextNum();
					const x2 = cmd === 'c' ? x + nextNum() : nextNum();
					const y2 = cmd === 'c' ? y + nextNum() : nextNum();
					const x3 = cmd === 'c' ? x + nextNum() : nextNum();
					const y3 = cmd === 'c' ? y + nextNum() : nextNum();
					subdivideCubic([x, y], [x1, y1], [x2, y2], [x3, y3], cur);
					prevCtrlX = x2;
					prevCtrlY = y2;
					x = x3;
					y = y3;
					prevCmd = cmd;
				}
				break;
			}
			case 'S':
			case 's': {
				while (isNum()) {
					ensureSubpath();
					const hasPrevC = prevCmd === 'C' || prevCmd === 'c' || prevCmd === 'S' || prevCmd === 's';
					const x1 = hasPrevC ? 2 * x - prevCtrlX : x;
					const y1 = hasPrevC ? 2 * y - prevCtrlY : y;
					const x2 = cmd === 's' ? x + nextNum() : nextNum();
					const y2 = cmd === 's' ? y + nextNum() : nextNum();
					const x3 = cmd === 's' ? x + nextNum() : nextNum();
					const y3 = cmd === 's' ? y + nextNum() : nextNum();
					subdivideCubic([x, y], [x1, y1], [x2, y2], [x3, y3], cur);
					prevCtrlX = x2;
					prevCtrlY = y2;
					x = x3;
					y = y3;
					prevCmd = cmd;
				}
				break;
			}
			case 'A':
			case 'a': {
				while (isNum()) {
					ensureSubpath();
					const rx = nextNum();
					const ry = nextNum();
					const rot = nextNum();
					const largeArc = nextArcFlag();
					const sweep = nextArcFlag();
					const nx = cmd === 'a' ? x + nextNum() : nextNum();
					const ny = cmd === 'a' ? y + nextNum() : nextNum();
					sampleSvgArc2D(x, y, rx, ry, rot, largeArc, sweep, nx, ny, cur);
					x = nx;
					y = ny;
					prevCmd = cmd;
				}
				break;
			}
			case 'Z':
			case 'z': {
				x = startX;
				y = startY;
				flush(true);
				prevCmd = cmd;
				cmd = '';
				break;
			}
			default: {
				pos++;
				break;
			}
		}
	}
	flush(false);
	return contours;
}
