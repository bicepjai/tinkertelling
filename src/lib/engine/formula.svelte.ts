/**
 * `Formula` & `LiveNumber`: Typeset Computer Modern mathematical stage shapes.
 *
 * - `Formula`: Built from static LaTeX compiled at build/dev time by `viteFormulaPlugin`
 *   into shared-coordinate Computer Modern glyph `Curve`s (one fixed `em` size = `0.38` stage units
 *   across all formulas, automatic glyph keys + explicit `\class{key}{...}` sub-expressions,
 *   draw-time `screenFacing` constant-size billboarding, and hidden screen-reader MathML).
 * - `LiveNumber`: Reactive signed tabular number driven by a `Param` or `() => number`,
 *   built from pre-baked Computer Modern `0–9 . − +` outlines with equal digit widths (`0.50 em`)
 *   and a pinned decimal point so changing values never jitter.
 */
import * as THREE from 'three';
import {
	boundsFromPoints,
	clamp,
	type Bounds3D,
	type ColorRole,
	type Vec3
} from './math.ts';
import { Curve, triangulateCurvePieces } from './curve.svelte.ts';
import { parseGlyphPath2D } from './glyph-path.ts';
import { Param } from './param.svelte.ts';
import {
	Group,
	Shape,
	type ShapeStyle,
	type WebGLFrameContext,
	type WebGLSyncHandle
} from './shape.svelte.ts';

/** Fixed typographic height of `1 em` (`1000` Computer Modern units) in stage world units. */
export const STAGE_UNITS_PER_EM = 0.38;
const FONT_UNIT_SCALE = STAGE_UNITS_PER_EM / 1000;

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

export type FormulaStyle = ShapeStyle & {
	/** Optional initial per-key `ColorRole` map (`{ num: 'accent', den: 'secondary' }`). */
	partRoles?: Record<string, ColorRole>;
	/** Defaults to `true` (camera-facing, constant screen size, drawn on top of 3D geometry). */
	screenFacing?: boolean;
	/** Optional custom screen-reader announcement (defaults to cleaned LaTeX source). */
	ariaLabel?: string;
};

function stripClassMacros(latex: string): string {
	let out = latex;
	// Unwrap `\class{key}{body}` preserving nested braces inside `body`
	let guard = 0;
	while (out.includes('\\class{') && guard++ < 64) {
		const idx = out.indexOf('\\class{');
		if (idx === -1) break;
		let i = idx + '\\class{'.length;
		let depth = 1;
		while (i < out.length && depth > 0) {
			if (out[i] === '{') depth++;
			else if (out[i] === '}') depth--;
			i++;
		}
		while (i < out.length && /\s/.test(out[i])) i++;
		if (out[i] !== '{') break;
		i++;
		const bodyStart = i;
		depth = 1;
		while (i < out.length && depth > 0) {
			if (out[i] === '{') depth++;
			else if (out[i] === '}') depth--;
			i++;
		}
		if (depth !== 0) break;
		const body = out.slice(bodyStart, i - 1);
		out = out.slice(0, idx) + body + out.slice(i);
	}
	return out.trim();
}

export class Formula extends Group {
	override readonly kind: string = 'formula';
	override readonly key?: string;
	readonly latex: string;
	readonly mml: string;
	readonly baselineY: number;
	readonly parts: readonly Curve[];
	readonly customAriaLabel?: string;

	constructor(latex: string | CompiledFormulaPayload, style: FormulaStyle = {}) {
		if (typeof latex === 'string' || !latex || latex.__tkFormula !== 1) {
			const raw = typeof latex === 'string' ? latex : String(latex);
			throw new Error(
				`[Tinkertelling] Formula("${raw}") was not precompiled by the Vite formula plugin. ` +
					'Pass a static LaTeX string literal directly to new Formula(String.raw`...`) ' +
					'(do not alias Formula or build the string dynamically; use LiveNumber for changing values).'
			);
		}
		if (/[\x00-\x08\x0B\x0C\x0E-\x1F]/.test(latex.source)) {
			throw new Error(
				'[Tinkertelling] Formula contains an ASCII control character. Use new Formula(String.raw`...`).'
			);
		}

		super();
		this.key = style.key;
		this.applyStyle({
			...style,
			name: style.name ?? 'Formula',
			screenFacing: style.screenFacing ?? true
		});

		this.latex = latex.source;
		this.mml = latex.mml;
		this.baselineY = latex.baselineY;
		this.customAriaLabel = style.ariaLabel;

		const glyphs: Curve[] = latex.parts.map((part) => {
			const explicitPartRole = style.partRoles?.[part.key];
			const pieceCopy = part.contours.map((flat) => {
				const pts: Vec3[] = [];
				for (let i = 0; i + 1 < flat.length; i += 2) {
					pts.push([flat[i], flat[i + 1], 0]);
				}
				return { closed: true as const, points: pts };
			});
			return new Curve(() => pieceCopy, {
				name: `Glyph(${part.key})`,
				key: part.key,
				role: explicitPartRole ?? (() => this.resolvedRole),
				closed: true,
				exact: true,
				immutable: true,
				strokeWidth: 0,
				fillOpacity: 1,
				drawEnd: 1
			});
		});

		this.parts = glyphs;
		if (glyphs.length > 0) {
			this.add(...glyphs);
		}
	}

	/** Returns the first child glyph/sub-expression `Curve` matching `key` (or throws with available keys). */
	part(key: string): Curve {
		const found = this.parts.find((p) => p.key === key);
		if (!found) {
			const available = this.parts.map((p) => p.key).join(', ');
			throw new Error(
				`[Tinkertelling] Formula("${this.latex}") has no part with key "${key}". Available keys: [${available}]`
			);
		}
		return found;
	}

	/** Assigns semantic `ColorRole`s to multiple keyed parts at setup time. */
	colorParts(map: Record<string, ColorRole>): this {
		for (const [k, r] of Object.entries(map)) {
			this.part(k).setRole(r);
		}
		return this;
	}

	override accessibleMathML(): string | null {
		return this.effectiveOpacity > 0.02 ? this.mml : null;
	}

	override accessibleLabel(): string | null {
		if (this.effectiveOpacity <= 0.02) return null;
		const text = this.customAriaLabel ?? stripClassMacros(this.latex);
		return text.length > 0 ? `Formula: ${text}` : null;
	}
}

// ---- Pre-Baked Computer Modern Tabular Glyphs for `LiveNumber` ----

const CM_NUMBER_PATHS: Readonly<Record<string, string>> = {
	'0': 'M96 585Q152 666 249 666Q297 666 345 640T423 548Q460 465 460 320Q460 165 417 83Q397 41 362 16T301 -15T250 -22Q224 -22 198 -16T137 16T82 83Q39 165 39 320Q39 494 96 585ZM321 597Q291 629 250 629Q208 629 178 597Q153 571 145 525T137 333Q137 175 145 125T181 46Q209 16 250 16Q290 16 318 46Q347 76 354 130T362 333Q362 478 354 524T321 597Z',
	'1': 'M213 578L200 573Q186 568 160 563T102 556H83V602H102Q149 604 189 617T245 641T273 663Q275 666 285 666Q294 666 302 660V361L303 61Q310 54 315 52T339 48T401 46H427V0H416Q395 3 257 3Q121 3 100 0H88V46H114Q136 46 152 46T177 47T193 50T201 52T207 57T213 61V578Z',
	'2': 'M109 429Q82 429 66 447T50 491Q50 562 103 614T235 666Q326 666 387 610T449 465Q449 422 429 383T381 315T301 241Q265 210 201 149L142 93L218 92Q375 92 385 97Q392 99 409 186V189H449V186Q448 183 436 95T421 3V0H50V19V31Q50 38 56 46T86 81Q115 113 136 137Q145 147 170 174T204 211T233 244T261 278T284 308T305 340T320 369T333 401T340 431T343 464Q343 527 309 573T212 619Q179 619 154 602T119 569T109 550Q109 549 114 549Q132 549 151 535T170 489Q170 464 154 447T109 429Z',
	'3': 'M127 463Q100 463 85 480T69 524Q69 579 117 622T233 665Q268 665 277 664Q351 652 390 611T430 522Q430 470 396 421T302 350L299 348Q299 347 308 345T337 336T375 315Q457 262 457 175Q457 96 395 37T238 -22Q158 -22 100 21T42 130Q42 158 60 175T105 193Q133 193 151 175T169 130Q169 119 166 110T159 94T148 82T136 74T126 70T118 67L114 66Q165 21 238 21Q293 21 321 74Q338 107 338 175V195Q338 290 274 322Q259 328 213 329L171 330L168 332Q166 335 166 348Q166 366 174 366Q202 366 232 371Q266 376 294 413T322 525V533Q322 590 287 612Q265 626 240 626Q208 626 181 615T143 592T132 580H135Q138 579 143 578T153 573T165 566T175 555T183 540T186 520Q186 498 172 481T127 463Z',
	'4': 'M462 0Q444 3 333 3Q217 3 199 0H190V46H221Q241 46 248 46T265 48T279 53T286 61Q287 63 287 115V165H28V211L179 442Q332 674 334 675Q336 677 355 677H373L379 671V211H471V165H379V114Q379 73 379 66T385 54Q393 47 442 46H471V0H462ZM293 211V545L74 212L183 211H293Z',
	'5': 'M164 157Q164 133 148 117T109 101H102Q148 22 224 22Q294 22 326 82Q345 115 345 210Q345 313 318 349Q292 382 260 382H254Q176 382 136 314Q132 307 129 306T114 304Q97 304 95 310Q93 314 93 485V614Q93 664 98 664Q100 666 102 666Q103 666 123 658T178 642T253 634Q324 634 389 662Q397 666 402 666Q410 666 410 648V635Q328 538 205 538Q174 538 149 544L139 546V374Q158 388 169 396T205 412T256 420Q337 420 393 355T449 201Q449 109 385 44T229 -22Q148 -22 99 32T50 154Q50 178 61 192T84 210T107 214Q132 214 148 197T164 157Z',
	'6': 'M42 313Q42 476 123 571T303 666Q372 666 402 630T432 550Q432 525 418 510T379 495Q356 495 341 509T326 548Q326 592 373 601Q351 623 311 626Q240 626 194 566Q147 500 147 364L148 360Q153 366 156 373Q197 433 263 433H267Q313 433 348 414Q372 400 396 374T435 317Q456 268 456 210V192Q456 169 451 149Q440 90 387 34T253 -22Q225 -22 199 -14T143 16T92 75T56 172T42 313ZM257 397Q227 397 205 380T171 335T154 278T148 216Q148 133 160 97T198 39Q222 21 251 21Q302 21 329 59Q342 77 347 104T352 209Q352 289 347 316T329 361Q302 397 257 397Z',
	'7': 'M55 458Q56 460 72 567L88 674Q88 676 108 676H128V672Q128 662 143 655T195 646T364 644H485V605L417 512Q408 500 387 472T360 435T339 403T319 367T305 330T292 284T284 230T278 162T275 80Q275 66 275 52T274 28V19Q270 2 255 -10T221 -22Q210 -22 200 -19T179 0T168 40Q168 198 265 368Q285 400 349 489L395 552H302Q128 552 119 546Q113 543 108 522T98 479L95 458V455H55V458Z',
	'8': 'M70 417T70 494T124 618T248 666Q319 666 374 624T429 515Q429 485 418 459T392 417T361 389T335 371T324 363L338 354Q352 344 366 334T382 323Q457 264 457 174Q457 95 399 37T249 -22Q159 -22 101 29T43 155Q43 263 172 335L154 348Q133 361 127 368Q70 417 70 494ZM286 386L292 390Q298 394 301 396T311 403T323 413T334 425T345 438T355 454T364 471T369 491T371 513Q371 556 342 586T275 624Q268 625 242 625Q201 625 165 599T128 534Q128 511 141 492T167 463T217 431Q224 426 228 424L286 386ZM250 21Q308 21 350 55T392 137Q392 154 387 169T375 194T353 216T330 234T301 253T274 270Q260 279 244 289T218 306L210 311Q204 311 181 294T133 239T107 157Q107 98 150 60T250 21Z',
	'9': 'M352 287Q304 211 232 211Q154 211 104 270T44 396Q42 412 42 436V444Q42 537 111 606Q171 666 243 666Q245 666 249 666T257 665H261Q273 665 286 663T323 651T370 619T413 560Q456 472 456 334Q456 194 396 97Q361 41 312 10T208 -22Q147 -22 108 7T68 93T121 149Q143 149 158 135T173 96Q173 78 164 65T148 49T135 44L131 43Q131 41 138 37T164 27T206 22H212Q272 22 313 86Q352 142 352 280V287ZM244 248Q292 248 321 297T351 430Q351 508 343 542Q341 552 337 562T323 588T293 615T246 625Q208 625 181 598Q160 576 154 546T147 441Q147 358 152 329T172 282Q197 248 244 248Z',
	'.': 'M78 60Q78 84 95 102T138 120Q162 120 180 104T199 61Q199 36 182 18T139 0T96 17T78 60Z',
	'-': 'M84 237T84 250T98 270H679Q694 262 694 250T679 230H98Q84 237 84 250Z',
	'+': 'M56 237T56 250T70 270H369V420L370 570Q380 583 389 583Q402 583 409 568V270H707Q722 262 722 250T707 230H409V-68Q401 -82 391 -82H389H387Q375 -82 369 -68V230H70Q56 237 56 250Z'
};

const DIGIT_ADVANCE = 500;
const DOT_ADVANCE = 278;
const SIGN_ADVANCE = 680;

const cachedDigitTris = new Map<string, Vec3[]>();

function getGlyphTrisFontUnits(ch: string): Vec3[] {
	const hit = cachedDigitTris.get(ch);
	if (hit) return hit;
	const d = CM_NUMBER_PATHS[ch];
	if (!d) return [];
	// Center sign glyphs inside `SIGN_ADVANCE = 680` (`-`/`+` natural center is ~389)
	const xShift = ch === '-' || ch === '+' ? -49 : 0;
	const contours: Vec3[][] = parseGlyphPath2D(d).map((contour) =>
		contour.map(([px, py]): Vec3 => [px + xShift, py - 333, 0])
	);
	const tris = triangulateCurvePieces(contours).flat();
	cachedDigitTris.set(ch, tris);
	return tris;
}

export type LiveNumberStyle = ShapeStyle & {
	/** Fixed decimal places (`2` by default; `0` for integers). */
	decimals?: number;
	/** Shows leading `'+'` when positive (`false` by default). */
	showSign?: boolean;
	/** Minimum integer digit slots reserved in `bounds()` so `.nextTo()` never shifts (`1` by default). */
	minIntegerDigits?: number;
	/** Reserves sign slot in `bounds()` (defaults to `true` when `source` is a `Param` with `min < 0`). */
	reserveSign?: boolean;
	/** Defaults to `true` (camera-facing, constant screen size, drawn on top). */
	screenFacing?: boolean;
};

export class LiveNumber extends Shape {
	override readonly kind = 'liveNumber';
	readonly decimals: number;
	readonly showSign: boolean;
	readonly minIntegerDigits: number;
	readonly reserveSign: boolean;
	/** Stage Y of the Computer Modern `y = 0` baseline (`-0.333 em`). */
	readonly baselineY = -333 * FONT_UNIT_SCALE;

	readonly #readValue: () => number;

	constructor(source: Param | (() => number) | number, style: LiveNumberStyle = {}) {
		super(
			style.name
				? { ...style, screenFacing: style.screenFacing ?? true }
				: { ...style, name: 'LiveNumber', screenFacing: style.screenFacing ?? true }
		);
		this.decimals = Math.max(0, Math.round(style.decimals ?? 2));
		this.showSign = style.showSign ?? false;
		this.minIntegerDigits = Math.max(1, Math.round(style.minIntegerDigits ?? 1));
		this.reserveSign =
			style.reserveSign ?? (style.showSign || (source instanceof Param && source.min < 0));

		if (source instanceof Param) {
			this.#readValue = () => source.value;
		} else if (typeof source === 'function') {
			this.#readValue = source;
		} else {
			const v = source;
			this.#readValue = () => v;
		}
	}

	get currentValue(): number {
		const v = this.#readValue();
		return Number.isFinite(v) ? v : 0;
	}

	/** Decomposes `currentValue` into sign, integer digits, and fractional digits cleanly around `-0`. */
	#parts(): { sign: '' | '-' | '+'; intStr: string; fracStr: string } {
		const MAX_MAGNITUDE = 1e15;
		const raw = clamp(this.currentValue, -MAX_MAGNITUDE, MAX_MAGNITUDE);
		const fixed = Math.abs(raw).toFixed(this.decimals);
		const isZero = /^0(?:\.0*)?$/.test(fixed);
		const [intStr, fracStr = ''] = fixed.split('.');
		const sign: '' | '-' | '+' = isZero ? '' : raw < 0 ? '-' : this.showSign ? '+' : '';
		return { sign, intStr, fracStr };
	}

	get formattedText(): string {
		const { sign, intStr, fracStr } = this.#parts();
		const displaySign = sign === '-' ? '−' : sign;
		return this.decimals > 0 ? `${displaySign}${intStr}.${fracStr}` : `${displaySign}${intStr}`;
	}

	/**
	 * Builds all triangle vertices in local stage coordinates with:
	 *  - Equal `0.50 em` (`500`-unit) advance for every digit `0–9`
	 *  - Decimal point pinned at local `x = 0` (`[-139, +139]` font units) so digits never jitter!
	 */
	#localTriangleVertices(): Vec3[] {
		const { sign, intStr, fracStr } = this.#parts();
		const slots: { ch: string; xUnits: number }[] = [];

		if (this.decimals > 0) {
			const halfDot = DOT_ADVANCE * 0.5;
			slots.push({ ch: '.', xUnits: -halfDot });
			for (let i = 0; i < fracStr.length; i++) {
				slots.push({ ch: fracStr[i], xUnits: halfDot + i * DIGIT_ADVANCE });
			}
			const m = intStr.length;
			for (let j = 0; j < m; j++) {
				slots.push({ ch: intStr[j], xUnits: -halfDot - (m - j) * DIGIT_ADVANCE });
			}
			if (sign) {
				slots.push({ ch: sign, xUnits: -halfDot - m * DIGIT_ADVANCE - SIGN_ADVANCE });
			}
		} else {
			const m = intStr.length;
			for (let j = 0; j < m; j++) {
				slots.push({ ch: intStr[j], xUnits: -(m - j) * DIGIT_ADVANCE });
			}
			if (sign) {
				slots.push({ ch: sign, xUnits: -m * DIGIT_ADVANCE - SIGN_ADVANCE });
			}
		}

		const out: Vec3[] = [];
		for (const slot of slots) {
			const tris = getGlyphTrisFontUnits(slot.ch);
			for (const pt of tris) {
				out.push([
					(pt[0] + slot.xUnits) * FONT_UNIT_SCALE,
					pt[1] * FONT_UNIT_SCALE,
					0
				]);
			}
		}
		return out;
	}

	protected override rawLocalPivot(): Vec3 {
		return [0, 0, 0];
	}

	protected override localBounds(): Bounds3D | null {
		const { intStr } = this.#parts();
		const intCount = Math.max(this.minIntegerDigits, intStr.length);
		const signW = this.reserveSign ? SIGN_ADVANCE : 0;
		const leftUnits =
			this.decimals > 0
				? -DOT_ADVANCE * 0.5 - intCount * DIGIT_ADVANCE - signW
				: -intCount * DIGIT_ADVANCE - signW;
		const rightUnits =
			this.decimals > 0 ? DOT_ADVANCE * 0.5 + this.decimals * DIGIT_ADVANCE : 0;
		const corners: Vec3[] = [
			[leftUnits * FONT_UNIT_SCALE, -355 * FONT_UNIT_SCALE, 0],
			[rightUnits * FONT_UNIT_SCALE, 355 * FONT_UNIT_SCALE, 0]
		];
		return boundsFromPoints(this.transformBatch(corners, [0, 0, 0]));
	}

	override accessibleMathML(): string | null {
		if (this.effectiveOpacity <= 0.02) return null;
		return `<math xmlns="http://www.w3.org/1998/Math/MathML"><mn>${this.formattedText}</mn></math>`;
	}

	override accessibleLabel(): string | null {
		if (this.effectiveOpacity <= 0.02) return null;
		return this.name && this.name !== 'LiveNumber'
			? `${this.name}: ${this.formattedText}`
			: this.formattedText;
	}

	override createWebGL(world: THREE.Scene): WebGLSyncHandle {
		let mesh: THREE.Mesh | null = null;
		let posArray: Float32Array | null = null;
		let posAttr: THREE.BufferAttribute | null = null;
		let maxVerts = 0;

		const disposeCurrent = () => {
			if (!mesh) return;
			world.remove(mesh);
			mesh.geometry.dispose();
			(mesh.material as THREE.Material).dispose();
			mesh = null;
			posArray = null;
			posAttr = null;
			maxVerts = 0;
		};

		return {
			sync: (ctx: WebGLFrameContext) => {
				const opacity = this.effectiveOpacity;
				if (opacity < 0.01) {
					if (mesh) mesh.visible = false;
					return;
				}

				const localVerts = this.#localTriangleVertices();
				const vertCount = localVerts.length;
				const needed = Math.max(1536, vertCount);

				if (!mesh || !posArray || !posAttr || maxVerts < needed) {
					disposeCurrent();
					maxVerts = needed;
					const geom = new THREE.BufferGeometry();
					posArray = new Float32Array(maxVerts * 3);
					posAttr = new THREE.BufferAttribute(posArray, 3);
					posAttr.setUsage(THREE.DynamicDrawUsage);
					geom.setAttribute('position', posAttr);
					geom.setDrawRange(0, 0);

					mesh = new THREE.Mesh(
						geom,
						new THREE.MeshBasicMaterial({
							side: THREE.DoubleSide,
							transparent: true,
							depthWrite: false
						})
					);
					mesh.frustumCulled = false;
					world.add(mesh);
				}

				if (vertCount < 3) {
					mesh.visible = false;
					return;
				}

				const worldVerts = this.transformBatch(localVerts, [0, 0, 0]);
				const overlayOrder = this.overlayRenderOrder();
				const isOverlay = overlayOrder !== null;
				const writtenVerts = this.writeOverlayVerts(worldVerts, ctx.camera, posArray);
				posAttr.needsUpdate = true;
				mesh.geometry.setDrawRange(0, writtenVerts);
				mesh.visible = true;
				mesh.renderOrder = overlayOrder ?? 5 + this.zIndex;

				const rgb = this.resolveColor(ctx.resolveRole);
				const mat = mesh.material as THREE.MeshBasicMaterial;
				mat.color.setRGB(...rgb, THREE.SRGBColorSpace);
				mat.opacity = opacity;
				mat.depthTest = !isOverlay;
				mat.clippingPlanes = ctx.resolveClipPlanes(this);
			},
			dispose: disposeCurrent
		};
	}
}
