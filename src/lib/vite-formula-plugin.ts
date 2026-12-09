/**
 * Vite build + dev (`enforce: 'pre'`) LaTeX compiler plugin for `Formula`.
 *
 * - Compiles static `new Formula(...)` LaTeX literals synchronously via `mathjax-full`
 *   in Node during `vite dev`, `vite build`, and `vite.ssrLoadModule` (`npm test`),
 *   so dev and production share one identical code path and 0 B of MathJax ships to clients.
 * - Reads the raw source slice of the argument (`String.raw\`...\`` or `'...'` / `"..."`),
 *   rejecting single-backslash escapes in quoted strings (`'\frac'`, `'\theta'`, `'\beta'`),
 *   control characters, `${...}` interpolations, dynamic non-literal arguments, import aliases,
 *   and invalid LaTeX commands via Rollup/Vite `this.error({ message, id, loc })`.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parse as parseSvelte } from 'svelte/compiler';
import ts from 'typescript';
import type { Plugin, ViteDevServer } from 'vite';
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js';
import { SerializedMmlVisitor } from 'mathjax-full/js/core/MmlTree/SerializedMmlVisitor.js';
import {
	BEZIER_FLATNESS_UNITS,
	STAGE_UNITS_PER_EM,
	parseGlyphPath2D,
	type CompiledFormulaPart,
	type CompiledFormulaPayload,
	type Point2D
} from './engine/glyph-path.ts';

export { STAGE_UNITS_PER_EM, parseGlyphPath2D, type CompiledFormulaPart };
export type CompiledFormulaData = CompiledFormulaPayload;

type LiteAdaptorInstance = ReturnType<typeof liteAdaptor>;
type LiteNode = Parameters<LiteAdaptorInstance['kind']>[0];
type LiteElement = Parameters<LiteAdaptorInstance['getAttribute']>[0];

const FONT_UNIT_SCALE = STAGE_UNITS_PER_EM / 1000;

/** Bump whenever glyph extraction, scaling, or payload shape changes to auto-invalidate disk cache. */
const FORMULA_CACHE_VERSION = 10;
const MATHJAX_VERSION = String(mathjax.version ?? '3');
const COMPILER_CODE_HASH = (() => {
	try {
		const selfPath = fileURLToPath(import.meta.url);
		const parserPath = path.join(path.dirname(selfPath), 'engine/glyph-path.ts');
		const h = crypto.createHash('sha1');
		if (fs.existsSync(selfPath)) h.update(fs.readFileSync(selfPath));
		if (fs.existsSync(parserPath)) h.update(fs.readFileSync(parserPath));
		return h.digest('hex').slice(0, 12);
	} catch {
		return 'dev';
	}
})();
const CACHE_KEY_PREFIX = `v${FORMULA_CACHE_VERSION}|mjx=${MATHJAX_VERSION}|code=${COMPILER_CODE_HASH}|em=${STAGE_UNITS_PER_EM}|flat=${BEZIER_FLATNESS_UNITS}|`;

/** 2D affine matrix `[a, b, c, d, e, f]`: `x' = a*x + c*y + e`, `y' = b*x + d*y + f`. */
type Mat2D = [number, number, number, number, number, number];

const IDENTITY_MAT: Mat2D = [1, 0, 0, 1, 0, 0];

function mulMat(m1: Mat2D, m2: Mat2D): Mat2D {
	return [
		m1[0] * m2[0] + m1[2] * m2[1],
		m1[1] * m2[0] + m1[3] * m2[1],
		m1[0] * m2[2] + m1[2] * m2[3],
		m1[1] * m2[2] + m1[3] * m2[3],
		m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
		m1[1] * m2[4] + m1[3] * m2[5] + m1[5]
	];
}

function applyMat(m: Mat2D, [x, y]: Point2D): Point2D {
	return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function parseSvgTransform(attr: string | undefined): Mat2D {
	if (!attr) return IDENTITY_MAT;
	let cur: Mat2D = IDENTITY_MAT;
	const re = /(matrix|translate|scale|rotate)\s*\(([^)]*)\)/g;
	let match: RegExpExecArray | null;
	while ((match = re.exec(attr)) !== null) {
		const kind = match[1];
		const nums = (match[2].match(/[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi) ?? []).map(Number);
		let next: Mat2D = IDENTITY_MAT;
		if (kind === 'translate') {
			next = [1, 0, 0, 1, nums[0] ?? 0, nums[1] ?? 0];
		} else if (kind === 'scale') {
			const sx = nums[0] ?? 1;
			const sy = nums[1] ?? sx;
			next = [sx, 0, 0, sy, 0, 0];
		} else if (kind === 'rotate') {
			const rad = ((nums[0] ?? 0) * Math.PI) / 180;
			const c = Math.cos(rad);
			const s = Math.sin(rad);
			const cx = nums[1] ?? 0;
			const cy = nums[2] ?? 0;
			next = [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
		} else if (kind === 'matrix' && nums.length >= 6) {
			next = [nums[0], nums[1], nums[2], nums[3], nums[4], nums[5]];
		}
		cur = mulMat(cur, next);
	}
	return cur;
}

/** Sutherland–Hodgman 2D rectangle clip for nested `<svg viewBox>` stretchy delimiters. */
function clipPolygonToBox(
	poly: readonly Point2D[],
	minX: number,
	minY: number,
	maxX: number,
	maxY: number
): Point2D[] {
	let pts = poly.slice();
	if (
		pts.length > 2 &&
		Math.hypot(pts[0][0] - pts[pts.length - 1][0], pts[0][1] - pts[pts.length - 1][1]) < 1e-5
	) {
		pts.pop();
	}
	const clipEdge = (
		input: Point2D[],
		inside: (p: Point2D) => boolean,
		intersect: (a: Point2D, b: Point2D) => Point2D
	): Point2D[] => {
		const out: Point2D[] = [];
		for (let i = 0; i < input.length; i++) {
			const cur = input[i];
			const prev = input[(i + input.length - 1) % input.length];
			const curIn = inside(cur);
			const prevIn = inside(prev);
			if (curIn) {
				if (!prevIn) out.push(intersect(prev, cur));
				out.push(cur);
			} else if (prevIn) {
				out.push(intersect(prev, cur));
			}
		}
		return out;
	};

	pts = clipEdge(
		pts,
		(p) => p[0] >= minX,
		(a, b) => [minX, a[1] + ((b[1] - a[1]) * (minX - a[0])) / (b[0] - a[0] || 1e-12)]
	);
	pts = clipEdge(
		pts,
		(p) => p[0] <= maxX,
		(a, b) => [maxX, a[1] + ((b[1] - a[1]) * (maxX - a[0])) / (b[0] - a[0] || 1e-12)]
	);
	pts = clipEdge(
		pts,
		(p) => p[1] >= minY,
		(a, b) => [a[0] + ((b[0] - a[0]) * (minY - a[1])) / (b[1] - a[1] || 1e-12), minY]
	);
	pts = clipEdge(
		pts,
		(p) => p[1] <= maxY,
		(a, b) => [a[0] + ((b[0] - a[0]) * (maxY - a[1])) / (b[1] - a[1] || 1e-12), maxY]
	);

	if (pts.length >= 3) {
		pts.push([pts[0][0], pts[0][1]]);
		return pts;
	}
	return [];
}

// ---- Shared Read-Only MathJax Backend (fresh TeX state per formula) ----

let mjxShared: {
	adaptor: ReturnType<typeof liteAdaptor>;
	packages: string[];
	svg: SVG<LiteElement, string, LiteNode>;
	visitor: SerializedMmlVisitor;
} | null = null;

function createIsolatedMathJax() {
	if (!mjxShared) {
		const adaptor = liteAdaptor();
		RegisterHTMLHandler(adaptor);
		const packages = AllPackages.filter((p) => p !== 'noundefined');
		const svg = new SVG<LiteElement, string, LiteNode>({ fontCache: 'local' });
		const visitor = new SerializedMmlVisitor();
		mjxShared = { adaptor, packages, svg, visitor };
	}
	const { adaptor, packages, svg, visitor } = mjxShared;
	const tex = new TeX<LiteElement, string, LiteNode>({
		packages,
		formatError(_jax: unknown, err: Error) {
			throw err instanceof Error
				? err
				: new Error(String((err as { message?: string })?.message ?? err));
		}
	});
	const doc = mathjax.document('', { InputJax: tex, OutputJax: svg });
	return { adaptor, tex, doc, visitor };
}

function normalizeSymbolFromDataC(dataC: string | undefined): string {
	if (!dataC) return 'sym';
	const cps = dataC
		.trim()
		.split(/\s+/)
		.map((h) => Number.parseInt(h, 16))
		.filter((n) => Number.isFinite(n) && n > 0);
	if (cps.length === 0) return 'sym';
	const raw = String.fromCodePoint(...cps).normalize('NFKC');
	if (/[\u239B-\u239D]/.test(raw)) return '(';
	if (/[\u239E-\u23A0]/.test(raw)) return ')';
	if (/[\u23A1-\u23A3]/.test(raw)) return '[';
	if (/[\u23A4-\u23A6]/.test(raw)) return ']';
	if (/[\u23A7-\u23AA]/.test(raw)) return '{';
	if (/[\u23AB-\u23AE]/.test(raw)) return '}';
	return raw;
}

type ExtractedGlyph = {
	symbol: string;
	explicitKey: string | null;
	explicitScopeId: number | null;
	contours: Point2D[][];
	minX: number;
};

export function compileLatexFormula(rawLatex: string): CompiledFormulaData {
	if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(rawLatex)) {
		throw new Error(
			'Formula contains an ASCII control character (likely an unescaped backslash like "\\f", "\\t", "\\b", "\\r"). Use String.raw`...`.'
		);
	}
	const { adaptor, tex, doc, visitor } = createIsolatedMathJax();

	const mathItem = new doc.options.MathItem(rawLatex, tex, true);
	mathItem.setMetrics(16, 8, 80 * 16, 100000, 1);
	mathItem.compile(doc);
	const mml = visitor.visitTree(mathItem.root);
	if (mml.includes('<merror')) {
		const errMatch = mml.match(/data-mjx-error="([^"]+)"/) ?? mml.match(/<mtext>([^<]+)<\/mtext>/);
		throw new Error(errMatch?.[1] ?? 'Invalid LaTeX syntax');
	}

	mathItem.typeset(doc);
	const container = mathItem.typesetRoot as LiteElement;
	const svgEl = (
		adaptor.kind(container) === 'svg'
			? container
			: adaptor.childNodes(container).find((n): n is LiteElement => adaptor.kind(n) === 'svg')
	) as LiteElement | undefined;

	if (!svgEl) {
		return { __tkFormula: 1, source: rawLatex, mml, baselineY: 0, parts: [] };
	}

	const vbAttr = adaptor.getAttribute(svgEl, 'viewBox') ?? '0 0 0 0';
	const [vbX, vbY, vbW, vbH] = vbAttr.split(/\s+/).map(Number);
	const centerX = (vbX || 0) + (vbW || 0) * 0.5;
	const centerY = -((vbY || 0) + (vbH || 0) * 0.5);

	// 1. Collect `<defs><path id="..." d="..."/></defs>`
	const defsMap = new Map<string, Point2D[][]>();
	const collectDefs = (node: LiteNode) => {
		const kind = adaptor.kind(node);
		if (!kind || kind === '#text' || kind === '#comment') return;
		const el = node as LiteElement;
		if (kind === 'path') {
			const id = adaptor.getAttribute(el, 'id');
			const d = adaptor.getAttribute(el, 'd');
			if (id && d) {
				defsMap.set(id, parseGlyphPath2D(d));
			}
		}
		for (const child of adaptor.childNodes(el)) {
			collectDefs(child);
		}
	};
	for (const child of adaptor.childNodes(svgEl)) {
		if (adaptor.kind(child) === 'defs') collectDefs(child);
	}

	// 2. Walk `<g data-mml-node="math">` inside outer `scale(1, -1)` (native `+Y`-up font space!)
	let nextScopeId = 1;
	const rawGlyphs: ExtractedGlyph[] = [];

	const extractContoursInNode = (
		el: LiteElement,
		mat: Mat2D,
		mmlStack: string[],
		explicitKey: string | null,
		explicitScopeId: number | null,
		intoList: ExtractedGlyph[]
	) => {
		const tag = adaptor.kind(el);
		if (!tag || tag === '#text' || tag === '#comment' || tag === 'defs') return;

		let nextMat = mulMat(mat, parseSvgTransform(adaptor.getAttribute(el, 'transform')));
		let curKey = explicitKey;
		let curScope = explicitScopeId;

		const clsAttr = adaptor.getAttribute(el, 'class');
		if (clsAttr) {
			const rawTokens = String(clsAttr).trim().split(/\s+/).filter(Boolean);
			if (rawTokens.some((tok) => tok === 'MathJax_ref' || tok.startsWith('MathJax_ref'))) {
				throw new Error(
					'LaTeX cross-references (\\ref / \\eqref) are not supported in isolated Formula expressions.'
				);
			}
			const userTokens = rawTokens.filter(
				(tok: string) =>
					!tok.startsWith('MJX-') &&
					!tok.startsWith('mjx-') &&
					!tok.startsWith('MathJax')
			);
			if (userTokens.length > 1) {
				throw new Error(
					`Formula \\class{...} key must be a single identifier without spaces (got "${userTokens.join(' ')}").`
				);
			}
			if (userTokens.length === 1) {
				if (userTokens[0].includes('#')) {
					throw new Error(
						`Formula \\class{...} key "${userTokens[0]}" must not contain "#" (reserved for automatic symbol#occurrence keys).`
					);
				}
				curKey = userTokens[0];
				curScope = nextScopeId++;
			}
		}

		const mmlNode = adaptor.getAttribute(el, 'data-mml-node');
		const nextMml = mmlNode ? [...mmlStack, mmlNode] : mmlStack;

		if (tag === 'use') {
			const href =
				adaptor.getAttribute(el, 'xlink:href') ?? adaptor.getAttribute(el, 'href') ?? '';
			const id = href.startsWith('#') ? href.slice(1) : href;
			const ux = Number(adaptor.getAttribute(el, 'x') ?? 0);
			const uy = Number(adaptor.getAttribute(el, 'y') ?? 0);
			const useMat = ux !== 0 || uy !== 0 ? mulMat(nextMat, [1, 0, 0, 1, ux, uy]) : nextMat;
			const baseContours = defsMap.get(id);
			if (baseContours && baseContours.length > 0) {
				const transformed = baseContours.map((c) => c.map((pt) => applyMat(useMat, pt)));
				const minX = Math.min(...transformed.flat().map((p) => p[0]));
				intoList.push({
					symbol: normalizeSymbolFromDataC(adaptor.getAttribute(el, 'data-c')),
					explicitKey: curKey,
					explicitScopeId: curScope,
					contours: transformed,
					minX
				});
			}
			return;
		}

		if (tag === 'rect') {
			if (adaptor.hasAttribute(el, 'data-bgcolor')) {
				throw new Error(
					'LaTeX background fills (e.g. \\colorbox / \\fcolorbox) are not supported in Formula — ' +
						'use \\class{key}{...} with partRoles or recolor() for theme-aware highlighting.'
				);
			}
			const rx = Number(adaptor.getAttribute(el, 'x') ?? 0);
			const ry = Number(adaptor.getAttribute(el, 'y') ?? 0);
			const rw = Number(adaptor.getAttribute(el, 'width') ?? 0);
			const rh = Number(adaptor.getAttribute(el, 'height') ?? 0);
			const fillAttr = adaptor.getAttribute(el, 'fill');
			const strokeAttr = adaptor.getAttribute(el, 'stroke');
			const swAttr = adaptor.getAttribute(el, 'stroke-width');
			if (rw > 0 && rh > 0) {
				if (fillAttr === 'none') {
					const sw = swAttr !== undefined ? Number(swAttr) : strokeAttr === 'none' ? 0 : 40;
					if (sw > 0 && strokeAttr !== 'none') {
						const h = Math.min(sw * 0.5, rw * 0.45, rh * 0.45);
						const outerPts: Point2D[] = [
							[rx - h, ry - h],
							[rx + rw + h, ry - h],
							[rx + rw + h, ry + rh + h],
							[rx - h, ry + rh + h],
							[rx - h, ry - h]
						];
						const innerPts: Point2D[] = [
							[rx + h, ry + h],
							[rx + h, ry + rh - h],
							[rx + rw - h, ry + rh - h],
							[rx + rw - h, ry + h],
							[rx + h, ry + h]
						];
						const outer = outerPts.map((pt) => applyMat(nextMat, pt));
						const inner = innerPts.map((pt) => applyMat(nextMat, pt));
						const minX = Math.min(...outer.map((p) => p[0]));
						intoList.push({
							symbol: 'box',
							explicitKey: curKey,
							explicitScopeId: curScope,
							contours: [outer, inner],
							minX
						});
					}
					return;
				}

				const rectPts: Point2D[] = [
					[rx, ry],
					[rx + rw, ry],
					[rx + rw, ry + rh],
					[rx, ry + rh],
					[rx, ry]
				];
				const corners: Point2D[] = rectPts.map((pt) => applyMat(nextMat, pt));
				const minX = Math.min(...corners.map((p) => p[0]));
				const parentMml = nextMml[nextMml.length - 1] ?? '';
				const sym =
					parentMml === 'mfrac'
						? 'fracbar'
						: parentMml === 'msqrt' || parentMml === 'mroot'
							? 'vinculum'
							: 'rule';
				intoList.push({
					symbol: sym,
					explicitKey: curKey,
					explicitScopeId: curScope,
					contours: [corners],
					minX
				});
			}
			return;
		}

		if (tag === 'line') {
			const x1 = Number(adaptor.getAttribute(el, 'x1') ?? 0);
			const y1 = Number(adaptor.getAttribute(el, 'y1') ?? 0);
			const x2 = Number(adaptor.getAttribute(el, 'x2') ?? 0);
			const y2 = Number(adaptor.getAttribute(el, 'y2') ?? 0);
			const strokeAttr = adaptor.getAttribute(el, 'stroke');
			const swAttr = adaptor.getAttribute(el, 'stroke-width');
			const sw = swAttr !== undefined ? Number(swAttr) : strokeAttr === 'none' ? 0 : 60;
			const dx = x2 - x1;
			const dy = y2 - y1;
			const len = Math.hypot(dx, dy);
			if (len > 1e-4 && sw > 0 && strokeAttr !== 'none') {
				const nx = (-dy / len) * (sw * 0.5);
				const ny = (dx / len) * (sw * 0.5);
				const quadPts: Point2D[] = [
					[x1 + nx, y1 + ny],
					[x2 + nx, y2 + ny],
					[x2 - nx, y2 - ny],
					[x1 - nx, y1 - ny],
					[x1 + nx, y1 + ny]
				];
				const quad = quadPts.map((pt) => applyMat(nextMat, pt));
				const minX = Math.min(...quad.map((p) => p[0]));
				intoList.push({
					symbol: 'line',
					explicitKey: curKey,
					explicitScopeId: curScope,
					contours: [quad],
					minX
				});
			}
			return;
		}

		if (tag === 'text') {
			const rawTxt = adaptor.textContent(el).trim();
			if (rawTxt.length > 0) {
				throw new Error(
					`Unsupported unvectorized <text> glyph "${rawTxt}" in Formula(...) — use TeX math commands/accents (e.g. \\'e instead of é) so Computer Modern vector outlines are generated.`
				);
			}
			return;
		}

		if (tag === 'svg') {
			// Nested `<svg viewBox>` used by MathJax to clip & position stretchy matrix/brace extenders
			const sx = Number(adaptor.getAttribute(el, 'x') ?? 0);
			const sy = Number(adaptor.getAttribute(el, 'y') ?? 0);
			const sw = Number(adaptor.getAttribute(el, 'width') ?? 0);
			const sh = Number(adaptor.getAttribute(el, 'height') ?? 0);
			const subVb = (adaptor.getAttribute(el, 'viewBox') ?? `0 0 ${sw} ${sh}`)
				.split(/\s+/)
				.map(Number);
			const [vx, vy, vw, vh] = subVb;
			if (sw > 0 && sh > 0 && vw > 0 && vh > 0) {
				const subItems: ExtractedGlyph[] = [];
				for (const child of adaptor.childNodes(el)) {
					if (adaptor.kind(child)) {
						extractContoursInNode(
							child as LiteElement,
							IDENTITY_MAT,
							nextMml,
							curKey,
							curScope,
							subItems
						);
					}
				}
				const scaleX = sw / vw;
				const scaleY = sh / vh;
				for (const item of subItems) {
					const clippedContours: Point2D[][] = [];
					for (const c of item.contours) {
						const clipped = clipPolygonToBox(c, vx, vy, vx + vw, vy + vh);
						if (clipped.length >= 4) {
							clippedContours.push(
								clipped.map(([px, py]) =>
									applyMat(nextMat, [sx + (px - vx) * scaleX, sy + (py - vy) * scaleY])
								)
							);
						}
					}
					if (clippedContours.length > 0) {
						const minX = Math.min(...clippedContours.flat().map((p) => p[0]));
						intoList.push({
							...item,
							contours: clippedContours,
							minX
						});
					}
				}
			}
			return;
		}

		// Merge multi-piece stretchy operators (`<g data-mml-node="mo">` with multiple `<use>`/`<svg>` parts)
		if (mmlNode === 'mo') {
			const moItems: ExtractedGlyph[] = [];
			for (const child of adaptor.childNodes(el)) {
				if (adaptor.kind(child)) {
					extractContoursInNode(child as LiteElement, nextMat, nextMml, curKey, curScope, moItems);
				}
			}
			if (moItems.length > 1 && moItems.every((it) => it.explicitScopeId === curScope)) {
				intoList.push({
					symbol: moItems[0].symbol,
					explicitKey: curKey,
					explicitScopeId: curScope,
					contours: moItems.flatMap((it) => it.contours),
					minX: Math.min(...moItems.map((it) => it.minX))
				});
				return;
			}
			intoList.push(...moItems);
			return;
		}

		for (const child of adaptor.childNodes(el)) {
			if (adaptor.kind(child)) {
				extractContoursInNode(child as LiteElement, nextMat, nextMml, curKey, curScope, intoList);
			}
		}
	};

	// Start inside `<g transform="scale(1,-1)">` so coordinates stay in native `+Y`-up font space
	for (const topChild of adaptor.childNodes(svgEl)) {
		if (adaptor.kind(topChild) === 'g') {
			for (const mathChild of adaptor.childNodes(topChild as LiteElement)) {
				if (adaptor.kind(mathChild)) {
					extractContoursInNode(
						mathChild as LiteElement,
						IDENTITY_MAT,
						[],
						null,
						null,
						rawGlyphs
					);
				}
			}
		}
	}

	// 3. Count raw symbol occurrences in true left-to-right `minX` order (including glyphs inside
	//    `\class{...}` so tagging a middle term never shifts downstream `x#n` indices), merge glyphs
	//    sharing an explicit `\class{key}{...}` scope, and assign deterministic keys.
	const symOccurrenceByGlyph = new Map<ExtractedGlyph, number>();
	const rawSymCounts = new Map<string, number>();
	for (const g of [...rawGlyphs].sort((a, b) => a.minX - b.minX)) {
		const next = (rawSymCounts.get(g.symbol) ?? 0) + 1;
		rawSymCounts.set(g.symbol, next);
		symOccurrenceByGlyph.set(g, next);
	}

	type MergedItem = {
		explicitKey: string | null;
		symbol: string;
		autoIndex: number;
		contours: Point2D[][];
		minX: number;
	};
	const mergedByScope = new Map<number, MergedItem>();
	const unmerged: MergedItem[] = [];

	for (const g of rawGlyphs) {
		const occ = symOccurrenceByGlyph.get(g) ?? 1;
		if (g.explicitKey !== null && g.explicitScopeId !== null) {
			const existing = mergedByScope.get(g.explicitScopeId);
			if (existing) {
				existing.contours.push(...g.contours);
				existing.minX = Math.min(existing.minX, g.minX);
			} else {
				mergedByScope.set(g.explicitScopeId, {
					explicitKey: g.explicitKey,
					symbol: g.symbol,
					autoIndex: occ,
					contours: [...g.contours],
					minX: g.minX
				});
			}
		} else {
			unmerged.push({
				explicitKey: null,
				symbol: g.symbol,
				autoIndex: occ,
				contours: g.contours,
				minX: g.minX
			});
		}
	}

	const allItems = [...mergedByScope.values(), ...unmerged].sort((a, b) => a.minX - b.minX);
	const explicitCounts = new Map<string, number>();
	const usedKeys = new Set<string>();
	for (const item of allItems) {
		if (item.explicitKey === null) {
			usedKeys.add(`${item.symbol}#${item.autoIndex}`);
		}
	}
	const parts: CompiledFormulaPart[] = allItems.map((item) => {
		const isExplicit = item.explicitKey !== null;
		const base = isExplicit ? item.explicitKey! : item.symbol;
		let count: number;
		let key: string;
		if (isExplicit) {
			count = (explicitCounts.get(base) ?? 0) + 1;
			explicitCounts.set(base, count);
			key = count === 1 ? base : `${base}#${count}`;
			while (usedKeys.has(key)) {
				count++;
				key = `${base}#${count}`;
			}
			explicitCounts.set(base, count);
			usedKeys.add(key);
		} else {
			count = item.autoIndex;
			key = `${base}#${count}`;
		}

		const contours = item.contours.map((contour) => {
			const flat: number[] = [];
			for (const [px, py] of contour) {
				flat.push(
					Number(((px - centerX) * FONT_UNIT_SCALE).toFixed(4)),
					Number(((py - centerY) * FONT_UNIT_SCALE).toFixed(4))
				);
			}
			return flat;
		});

		return { key, contours };
	});

	if (parts.length === 0 && rawLatex.trim().length > 0) {
		throw new Error(
			`Formula("${rawLatex}") produced zero vector glyph contours (unsupported command such as \\tag{} or invisible-only expression).`
		);
	}

	return {
		__tkFormula: 1,
		source: rawLatex,
		mml,
		baselineY: Number((-centerY * FONT_UNIT_SCALE).toFixed(5)),
		parts
	};
}

// ---- Source Scanner & Vite Transform Plugin ----

function lineColAt(code: string, index: number): { line: number; column: number } {
	let line = 1;
	let lastNl = -1;
	for (let i = 0; i < index && i < code.length; i++) {
		if (code.charCodeAt(i) === 10) {
			line++;
			lastNl = i;
		}
	}
	return { line, column: index - lastNl - 1 };
}

function countNewlines(s: string): number {
	let n = 0;
	for (let i = 0; i < s.length; i++) {
		if (s.charCodeAt(i) === 10) n++;
	}
	return n;
}

type SourceRegion = { start: number; end: number };

function scriptRegionsForFile(
	code: string,
	id: string,
	reportError: (pos: number, message: string) => never
): SourceRegion[] {
	if (!id.endsWith('.svelte')) {
		return [{ start: 0, end: code.length }];
	}
	try {
		const ast = parseSvelte(code, { modern: true });
		const regions: SourceRegion[] = [];
		for (const block of [ast.module, ast.instance]) {
			if (!block) continue;
			const content = block.content as unknown as { start?: number; end?: number } | undefined;
			if (content && typeof content.start === 'number' && typeof content.end === 'number') {
				regions.push({ start: content.start, end: content.end });
			}
		}
		return regions;
	} catch (err) {
		const pos =
			err && typeof err === 'object' && 'position' in err && Array.isArray((err as { position: unknown }).position)
				? Number((err as { position: number[] }).position[0] ?? 0)
				: err && typeof err === 'object' && 'start' in err && typeof (err as { start?: { character?: number } }).start?.character === 'number'
					? (err as { start: { character: number } }).start.character
					: 0;
		const msg =
			err && typeof err === 'object' && 'message' in err
				? String((err as { message: unknown }).message)
				: String(err);
		reportError(pos, `Svelte parse error while scanning Formula calls: ${msg}`);
	}
}

function extractFormulaArgFromAst(
	arg0: ts.Expression,
	sf: ts.SourceFile,
	regionStart: number,
	code: string,
	onError: (pos: number, msg: string) => never
): { argStart: number; argEnd: number; latex: string } {
	const argStart = regionStart + arg0.getStart(sf);
	const argEnd = regionStart + arg0.getEnd();

	if (
		ts.isTaggedTemplateExpression(arg0) &&
		ts.isPropertyAccessExpression(arg0.tag) &&
		ts.isIdentifier(arg0.tag.expression) &&
		arg0.tag.expression.text === 'String' &&
		arg0.tag.name.text === 'raw'
	) {
		if (ts.isNoSubstitutionTemplateLiteral(arg0.template)) {
			return {
				argStart,
				argEnd,
				latex: arg0.template.rawText ?? arg0.template.text
			};
		}
		if (ts.isTemplateExpression(arg0.template)) {
			onError(
				regionStart + arg0.template.head.getEnd() - 2,
				'Formula(String.raw`...`) cannot contain dynamic "${...}" interpolations. Use LiveNumber(...) for changing values.'
			);
		}
	}

	if (ts.isTemplateExpression(arg0)) {
		onError(
			regionStart + arg0.head.getEnd() - 2,
			'Formula(`...`) cannot contain dynamic "${...}" interpolations. Use LiveNumber(...) for changing values.'
		);
	}

	if (ts.isStringLiteral(arg0) || ts.isNoSubstitutionTemplateLiteral(arg0)) {
		const inner = code.slice(argStart + 1, argEnd - 1);
		for (let i = 0; i < inner.length; i++) {
			if (inner[i] === '\\') {
				const next = inner[i + 1] ?? '';
				if (next === '\\' || next === "'" || next === '"' || next === '`') {
					i++;
					continue;
				}
				onError(
					argStart + 1 + i,
					`Unescaped single backslash "\\${next}" in Formula string literal (JS turns "\\f", "\\t", "\\b", "\\n", "\\r" into control chars). Use new Formula(String.raw\`...\`) or double backslashes "\\\\".`
				);
			}
		}
		return { argStart, argEnd, latex: arg0.text };
	}

	onError(
		argStart,
		'Formula(...) requires a static LaTeX string literal (prefer new Formula(String.raw`...`)). Dynamic strings cannot be precompiled; use LiveNumber(...) for changing values.'
	);
}

export function transformFormulaSource(
	code: string,
	id: string,
	cache: Map<string, string>,
	reportError: (pos: number, message: string) => never,
	hooks?: {
		onCompileStart?: (file: string) => void;
		onCompileDone?: (file: string, count: number, ms: number) => void;
	}
): string | null {
	if (id.startsWith('\0')) return null;
	const qIdx = id.indexOf('?');
	const cleanId = qIdx === -1 ? id : id.slice(0, qIdx);
	const query = qIdx === -1 ? '' : id.slice(qIdx);
	// Skip Vite/Svelte virtual sub-requests (`?svelte&type=style`, `?svelte&type=script`, `?raw`, `?url`, `?inline`)
	if (
		query &&
		/(?:[?&])(?:svelte|type=(?:style|template|script)|raw|url|inline)(?:&|=|$)/.test(query)
	) {
		return null;
	}
	const normCleanId = cleanId.replace(/\\/g, '/');
	if (
		normCleanId.includes('node_modules') ||
		normCleanId.endsWith('/lib/engine/formula.svelte.ts') ||
		normCleanId.endsWith('/lib/engine/glyph-path.ts') ||
		normCleanId.endsWith('/lib/vite-formula-plugin.ts')
	) {
		return null;
	}
	if (!/\.(?:[cm]?[tj]sx?|svelte)$/.test(cleanId)) return null;
	if (!/\bFormula\b/.test(code)) return null;

	const regions = scriptRegionsForFile(code, cleanId, reportError);
	const edits: { start: number; end: number; replacement: string }[] = [];
	let compiledCount = 0;
	let compileStartTime = 0;

	for (const region of regions) {
		const slice = code.slice(region.start, region.end);
		const sf = ts.createSourceFile(cleanId, slice, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);

		const visit = (node: ts.Node): void => {
			// Reject `import { Formula as Alias }` so aliased calls cannot bypass build-time typesetting
			if (
				ts.isImportDeclaration(node) &&
				node.importClause?.namedBindings &&
				ts.isNamedImports(node.importClause.namedBindings)
			) {
				for (const spec of node.importClause.namedBindings.elements) {
					if (spec.propertyName?.text === 'Formula' && spec.name.text !== 'Formula') {
						reportError(
							region.start + spec.getStart(sf),
							`Do not alias "Formula as ${spec.name.text}" — new Formula(...) is compiled at build time by Vite.`
						);
					}
				}
			}

			// Match `new Formula(...)` or namespace `new lib.Formula(...)`
			if (
				ts.isNewExpression(node) &&
				((ts.isIdentifier(node.expression) && node.expression.text === 'Formula') ||
					(ts.isPropertyAccessExpression(node.expression) &&
						node.expression.name.text === 'Formula'))
			) {
				const args = node.arguments;
				if (!args || args.length === 0) {
					reportError(
						region.start + node.getStart(sf),
						'Formula(...) requires a static LaTeX string literal (prefer new Formula(String.raw`...`)).'
					);
				}
				const arg0 = args[0];
				// Already precompiled `{ __tkFormula: 1, ... }` or `JSON.parse('{"__tkFormula":1,...}')` — skip idempotently
				if (
					ts.isObjectLiteralExpression(arg0) ||
					(ts.isCallExpression(arg0) &&
						ts.isPropertyAccessExpression(arg0.expression) &&
						ts.isIdentifier(arg0.expression.expression) &&
						arg0.expression.expression.text === 'JSON' &&
						arg0.expression.name.text === 'parse')
				) {
					ts.forEachChild(node, visit);
					return;
				}
				const { argStart, argEnd, latex } = extractFormulaArgFromAst(
					arg0,
					sf,
					region.start,
					code,
					reportError
				);

				const cacheKey = CACHE_KEY_PREFIX + latex;
				let compiledJson = cache.get(cacheKey);
				if (!compiledJson) {
					if (compiledCount === 0) {
						compileStartTime = performance.now();
						hooks?.onCompileStart?.(path.basename(cleanId));
					}
					try {
						const compiled = compileLatexFormula(latex);
						compiledJson = JSON.stringify(compiled);
						cache.set(cacheKey, compiledJson);
						compiledCount++;
					} catch (err) {
						const msg =
							err && typeof err === 'object' && 'message' in err
								? String((err as { message: unknown }).message)
								: String(err);
						reportError(argStart, `LaTeX error in Formula: ${msg}`);
					}
				}

				const escapedSingle = compiledJson!
					.replace(/\\/g, '\\\\')
					.replace(/'/g, "\\'")
					.replace(/\r/g, '\\r')
					.replace(/\n/g, '\\n')
					.replace(/\u2028/g, '\\u2028')
					.replace(/\u2029/g, '\\u2029');
				const parseExpr = `/* @__PURE__ */ JSON.parse('${escapedSingle}')`;
				const origSpan = code.slice(argStart, argEnd);
				const nlDiff = countNewlines(origSpan);
				const padded = nlDiff > 0 ? parseExpr + '\n'.repeat(nlDiff) : parseExpr;
				edits.push({ start: argStart, end: argEnd, replacement: padded });
			}

			ts.forEachChild(node, visit);
		};

		visit(sf);
	}

	if (compiledCount > 0) {
		hooks?.onCompileDone?.(
			path.basename(cleanId),
			compiledCount,
			Math.round(performance.now() - compileStartTime)
		);
	}

	if (edits.length === 0) return null;

	edits.sort((a, b) => a.start - b.start);
	let out = '';
	let cursor = 0;
	for (const edit of edits) {
		out += code.slice(cursor, edit.start) + edit.replacement;
		cursor = edit.end;
	}
	out += code.slice(cursor);
	return out;
}

const CACHE_FILE = path.join(
	process.cwd(),
	`node_modules/.vite/tk-formula-cache-v${FORMULA_CACHE_VERSION}.json`
);

type DiskCachePayload = {
	version: number;
	mjxVersion: string;
	codeHash: string;
	em: number;
	flatness: number;
	entries: Record<string, string>;
};

function pruneStaleDiskCaches(): void {
	try {
		const dir = path.dirname(CACHE_FILE);
		if (!fs.existsSync(dir)) return;
		const keep = path.basename(CACHE_FILE);
		for (const entry of fs.readdirSync(dir)) {
			if (
				entry !== keep &&
				entry.startsWith('tk-formula-cache-v') &&
				entry.endsWith('.json')
			) {
				fs.unlinkSync(path.join(dir, entry));
			}
		}
	} catch {
		// Ignore read-only environments
	}
}

function loadDiskCache(cache: Map<string, string>): void {
	pruneStaleDiskCaches();
	try {
		if (!fs.existsSync(CACHE_FILE)) return;
		const parsed = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf8')) as Partial<DiskCachePayload>;
		if (
			parsed.version !== FORMULA_CACHE_VERSION ||
			parsed.mjxVersion !== MATHJAX_VERSION ||
			parsed.codeHash !== COMPILER_CODE_HASH ||
			parsed.em !== STAGE_UNITS_PER_EM ||
			parsed.flatness !== BEZIER_FLATNESS_UNITS ||
			!parsed.entries ||
			typeof parsed.entries !== 'object'
		) {
			return;
		}
		for (const [k, v] of Object.entries(parsed.entries)) {
			if (typeof v === 'string' && k.startsWith(CACHE_KEY_PREFIX)) {
				cache.set(k, v);
			}
		}
	} catch {
		// Ignore stale/corrupt dev cache
	}
}

function saveDiskCache(cache: Map<string, string>): void {
	try {
		fs.mkdirSync(path.dirname(CACHE_FILE), { recursive: true });
		const payload: DiskCachePayload = {
			version: FORMULA_CACHE_VERSION,
			mjxVersion: MATHJAX_VERSION,
			codeHash: COMPILER_CODE_HASH,
			em: STAGE_UNITS_PER_EM,
			flatness: BEZIER_FLATNESS_UNITS,
			entries: Object.fromEntries(cache)
		};
		fs.writeFileSync(CACHE_FILE, JSON.stringify(payload));
	} catch {
		// Ignore read-only environments
	}
}

export function viteFormulaPlugin(): Plugin {
	const cache = new Map<string, string>();
	loadDiskCache(cache);
	let devServer: ViteDevServer | null = null;
	let saveTimer: ReturnType<typeof setTimeout> | undefined;

	const scheduleCacheSave = () => {
		if (saveTimer !== undefined) clearTimeout(saveTimer);
		saveTimer = setTimeout(() => {
			saveTimer = undefined;
			saveDiskCache(cache);
		}, 250);
	};

	const flushPendingSave = () => {
		if (saveTimer !== undefined) {
			clearTimeout(saveTimer);
			saveTimer = undefined;
			saveDiskCache(cache);
		}
	};

	return {
		name: 'tinkertelling-formula-compiler',
		enforce: 'pre',
		configureServer(server) {
			devServer = server;
		},
		buildEnd: flushPendingSave,
		closeBundle: flushPendingSave,
		transform(code, id) {
			const filePath = id.split('?')[0];
			return transformFormulaSource(
				code,
				id,
				cache,
				(pos, message) => {
					const loc = lineColAt(code, pos);
					devServer?.ws.send({
						type: 'custom',
						event: 'tk:formula-compile',
						data: { state: 'error', file: path.basename(filePath) }
					});
					this.error({
						message,
						id: filePath,
						loc: { file: filePath, line: loc.line, column: loc.column }
					});
				},
				{
					onCompileStart: (file) => {
						devServer?.ws.send({
							type: 'custom',
							event: 'tk:formula-compile',
							data: { state: 'compiling', file }
						});
					},
					onCompileDone: (file, count, ms) => {
						scheduleCacheSave();
						devServer?.ws.send({
							type: 'custom',
							event: 'tk:formula-compile',
							data: { state: 'ready', file, count, ms }
						});
					}
				}
			);
		}
	};
}
