/**
 * `scroll-phases.ts`: Pure, deterministic mapping between `(scrollY, viewportW, viewportH)`
 * and the per-beat NYT scrollytelling phases:
 *
 *   `[ Beat Card ] ──► [ Scroll-Driven Animation ] ──► [ Tinker Phase* ] ──► [ Next Beat Card ]`
 *
 * Core invariants (unit-tested directly without mocking `window`):
 *  1. Beat 0 starts with its centered hook card at `scrollY = 0` (`cardCenterY = 0`), then scrolls
 *     up and off the top across `[0, cardEndY]`. Subsequent beats `i > 0` rise from below across
 *     `[cardStartY, cardCenterY]` (`>= 240px`) and exit off the top across `[cardCenterY, cardEndY]`.
 *  2. `timelineMs` stays frozen at `beat.startMs` throughout `[cardStartY, cardEndY]` until the
 *     Beat card has completely cleared the stage (`cardEndY`).
 *  3. Animation spans `[animStartY, animEndY]` (`>= 240px`), scaled by authored duration & `weight`.
 *  4. Beats with Tinker controls get a frozen `[tinkerStartY, tinkerEndY]` span at `beat.endMs`
 *     with `stageDim = 0` (undimmed stage). Beats without Tinker have `tinkerSpanPx = 0`.
 *  5. Overlapping `150px` unwind (zero extra scroll span, zero layout shift):
 *     - Scrolling down out of Beat `i`'s Tinker fades `tinkerWeight: 1 -> 0` over the first `150px`
 *       of Beat `i + 1`'s card arrival (`[next.cardStartY, next.cardStartY + 150]`).
 *     - Scrolling up out of Beat `i`'s Tinker fades `tinkerWeight: 1 -> 0` over the last `150px`
 *       of Beat `i`'s animation (`[animEndY - 150, animEndY]`).
 *  6. Viewport-independent logical phase coordinates (`PhaseCursor`) allow resizing across `920px`
 *     to preserve the exact `(beatIndex, phase, progress)` without skipping beats or losing Tinker.
 */
import { clamp, lerp, smooth } from '$lib/engine';
import { SHELL_LAYOUT, UI_DEFAULTS, type MobileCardZone, type TinkerPlace } from './deck-context.ts';

export const UNWIND_OVERLAP_PX = 150;
export const TINKER_PLAY_DWELL_SEC = 1.5;

export type PhaseKind = 'card' | 'anim' | 'tinker';

export type ScrollBeatInput = {
	id: string;
	index: number;
	weight: number;
	startMs: number;
	settledMs: number;
	endMs: number;
	hasTinker: boolean;
	/** Optional per-beat toggle (`true` by default; `false` skips the Beat card stop for this beat). */
	hasCard?: boolean;
	/** Optional per-beat maximum stage veil dim (`0..1`, defaults to `MAX_CARD_DIM = 0.64`). */
	stageDim?: number;
};

export type BeatPhaseRow = {
	id: string;
	index: number;
	hasCard: boolean;
	hasTinker: boolean;
	maxCardDim: number;
	startMs: number;
	settledMs: number;
	endMs: number;
	cardStartY: number;
	/** Scroll position where the Beat card sits dead-center (`Play` stop, `#hash` & tick target). */
	cardCenterY: number;
	/** Scroll position where the Beat card has cleared the top of the stage and Animation begins. */
	cardEndY: number;
	animStartY: number;
	animEndY: number;
	tinkerStartY: number;
	tinkerEndY: number;
	beatEndY: number;
};

export type ScrollPhaseTable = {
	viewportW: number;
	viewportH: number;
	isMobile: boolean;
	rows: BeatPhaseRow[];
	totalScrollPx: number;
	/** Ordered scrollY landmarks stepped through by `ArrowRight` / `ArrowLeft` and reduced-motion `Play`. */
	phaseStopsY: number[];
};

export type PhaseCursor = {
	beatIndex: number;
	phase: PhaseKind;
	/** Normalized progress `[0..1]` within `(beatIndex, phase)` (for `'card'`, `0` = `cardStartY`, `0.5` = `cardCenterY` on `i > 0`). */
	subProgress: number;
};

export type EvaluatedScrollState = {
	beatIndex: number;
	beatId: string;
	phase: PhaseKind;
	timelineMs: number;
	/** Pure CSS `.stage-veil` opacity (`0..0.64` default, or `0..customStageDim`) — never mutates `Shape` opacity. */
	stageDim: number;
	/** Vertical Beat card offset in `vh` (`0` = centered, negative = scrolling off top, positive = rising from bottom), or `null` when off-screen. */
	cardOffsetVh: number | null;
	cardOpacity: number;
	/** Beat index whose Tinker layer currently applies (`1` inside Tinker, `(0..1)` inside `150px` unwind after visiting Tinker, `null` otherwise). */
	tinkerBeatIndex: number | null;
	/** Weight `[0..1]` of the Tinker `Param` layer (`1` in Tinker, `(0..1)` in `150px` unwind, `0` outside). */
	tinkerWeight: number;
	/** Visual card opacity `[0..1]` including optional `72px` smooth entry fade (`tinkerWeight` outside entry). */
	tinkerCardOpacity: number;
	/** Vertical scroll-linked offset in `vh` so Tinker scrolls up through the pane like Beat cards. */
	tinkerOffsetVh: number;
	/** Normalized `[0..1]` scroll progress across the whole lesson. */
	scrollProgress: number;
	cursor: PhaseCursor;
};

const MAX_CARD_DIM = 0.64;

export function buildScrollPhaseTable(
	beats: readonly ScrollBeatInput[],
	viewportW: number,
	viewportH: number
): ScrollPhaseTable {
	const w = Math.max(320, viewportW || 1280);
	const h = Math.max(360, viewportH || 720);
	const isMobile = w < SHELL_LAYOUT.mobileBreakPx;

	if (beats.length === 0) {
		return {
			viewportW: w,
			viewportH: h,
			isMobile,
			rows: [],
			totalScrollPx: 1,
			phaseStopsY: [0]
		};
	}

	const enterSpanPx = Math.max(
		UNWIND_OVERLAP_PX + 90,
		Math.round(clamp(h * (isMobile ? 0.42 : 0.46), 240, 440))
	);
	const exitSpanPx = Math.max(260, Math.round(clamp(h * (isMobile ? 0.62 : 0.68), 280, 600)));
	const pxPerSec = isMobile ? 300 : 410;
	const tinkerSpanBasePx = Math.max(
		280,
		Math.round(clamp(h * (isMobile ? 0.56 : 0.62), 300, 560))
	);

	const rows: BeatPhaseRow[] = [];
	const phaseStopsY: number[] = [];
	let cursorY = 0;

	for (let i = 0; i < beats.length; i++) {
		const b = beats[i];
		const hasCard = b.hasCard !== false;
		const cardStartY = cursorY;
		const cardCenterY = !hasCard ? cardStartY : i === 0 ? cardStartY : cardStartY + enterSpanPx;
		const cardEndY = !hasCard ? cardStartY : cardCenterY + exitSpanPx;

		const durSec = Math.max(0.2, (b.endMs - b.startMs) / 1000);
		const weight = Math.max(0.25, b.weight ?? 1);
		const animSpanPx = Math.max(
			UNWIND_OVERLAP_PX + 90,
			Math.round(durSec * pxPerSec * weight)
		);
		const animStartY = cardEndY;
		const animEndY = animStartY + animSpanPx;

		const tinkerStartY = animEndY;
		const tinkerEndY = b.hasTinker ? tinkerStartY + tinkerSpanBasePx : tinkerStartY;
		const beatEndY = tinkerEndY;

		rows.push({
			id: b.id,
			index: i,
			hasCard,
			hasTinker: b.hasTinker,
			maxCardDim: clamp(b.stageDim ?? MAX_CARD_DIM, 0, 1),
			startMs: b.startMs,
			settledMs: b.settledMs,
			endMs: b.endMs,
			cardStartY,
			cardCenterY,
			cardEndY,
			animStartY,
			animEndY,
			tinkerStartY,
			tinkerEndY,
			beatEndY
		});

		if (hasCard) {
			phaseStopsY.push(cardCenterY);
		} else if (i === 0) {
			phaseStopsY.push(animStartY);
		}
		if (b.hasTinker) {
			phaseStopsY.push(tinkerStartY);
		} else if (i === beats.length - 1) {
			phaseStopsY.push(animEndY);
		}

		cursorY = beatEndY;
	}

	const totalScrollPx = Math.max(1, cursorY);
	return {
		viewportW: w,
		viewportH: h,
		isMobile,
		rows,
		totalScrollPx,
		phaseStopsY
	};
}

/**
 * Evaluates the exact deterministic frame & UI state at `(rawScrollY, activeTinkerBeat)`.
 * `activeTinkerBeat` is the beat index whose Tinker phase is currently active/unwinding
 * (set when entering `phase === 'tinker'`, cleared once outside the `150px` unwind zone).
 */
export function evaluateScrollPhase(
	table: ScrollPhaseTable,
	rawScrollY: number,
	activeTinkerBeat: number | null = null
): EvaluatedScrollState {
	if (table.rows.length === 0) {
		return {
			beatIndex: 0,
			beatId: '',
			phase: 'card',
			timelineMs: 0,
			stageDim: 0,
			cardOffsetVh: 0,
			cardOpacity: 1,
			tinkerBeatIndex: null,
			tinkerWeight: 0,
			tinkerCardOpacity: 0,
			tinkerOffsetVh: 0,
			scrollProgress: 0,
			cursor: { beatIndex: 0, phase: 'card', subProgress: 0 }
		};
	}

	const y = clamp(rawScrollY, 0, table.totalScrollPx);
	const scrollProgress = y / table.totalScrollPx;

	let idx = table.rows.length - 1;
	for (let i = 0; i < table.rows.length - 1; i++) {
		if (y < table.rows[i].beatEndY) {
			idx = i;
			break;
		}
	}

	const row = table.rows[idx];
	let phase: PhaseKind = 'anim';
	let timelineMs = row.startMs;
	let stageDim = 0;
	let cardOffsetVh: number | null = null;
	let cardOpacity = 0;
	let tinkerBeatIndex: number | null = null;
	let tinkerWeight = 0;
	let tinkerCardOpacity = 0;
	let tinkerOffsetVh = 0;
	let subProgress = 0;

	if (row.hasCard && y < row.cardEndY) {
		phase = 'card';
		// Frozen at authored `beat.startMs` until the Beat card completely clears `cardEndY`!
		timelineMs = row.startMs;

		if (idx === 0) {
			const exitFrac = clamp((y - row.cardCenterY) / Math.max(1, row.cardEndY - row.cardCenterY), 0, 1);
			subProgress = exitFrac;
			cardOffsetVh = lerp(0, -108, exitFrac);
			cardOpacity = exitFrac < 0.72 ? 1 : 1 - smooth((exitFrac - 0.72) / 0.28);
			stageDim = row.maxCardDim * (1 - smooth(clamp((exitFrac - 0.35) / 0.65, 0, 1)));
		} else {
			if (y <= row.cardCenterY) {
				const enterFrac = clamp(
					(y - row.cardStartY) / Math.max(1, row.cardCenterY - row.cardStartY),
					0,
					1
				);
				subProgress = enterFrac * 0.5;
				cardOffsetVh = lerp(82, 0, smooth(enterFrac));
				cardOpacity = smooth(clamp(enterFrac / 0.45, 0, 1));
				stageDim = row.maxCardDim * smooth(enterFrac);
			} else {
				const exitFrac = clamp(
					(y - row.cardCenterY) / Math.max(1, row.cardEndY - row.cardCenterY),
					0,
					1
				);
				subProgress = 0.5 + exitFrac * 0.5;
				cardOffsetVh = lerp(0, -108, exitFrac);
				cardOpacity = exitFrac < 0.72 ? 1 : 1 - smooth((exitFrac - 0.72) / 0.28);
				stageDim = row.maxCardDim * (1 - smooth(clamp((exitFrac - 0.35) / 0.65, 0, 1)));
			}

			// Downward overlapping `150px` unwind from Beat `idx - 1`'s Tinker phase
			const prevRow = table.rows[idx - 1];
			if (
				prevRow.hasTinker &&
				activeTinkerBeat === prevRow.index &&
				y - row.cardStartY < UNWIND_OVERLAP_PX
			) {
				const fadeOut = clamp((y - row.cardStartY) / UNWIND_OVERLAP_PX, 0, 1);
				tinkerBeatIndex = prevRow.index;
				tinkerWeight = 1 - smooth(fadeOut);
				tinkerCardOpacity = tinkerWeight;
				tinkerOffsetVh = lerp(0, -34, smooth(fadeOut));
			}
		}
	} else if (y < row.animEndY || !row.hasTinker) {
		phase = 'anim';
		const animSpan = Math.max(1, row.animEndY - row.animStartY);
		const animFrac = clamp((y - row.animStartY) / animSpan, 0, 1);
		subProgress = animFrac;
		timelineMs = lerp(row.startMs, row.endMs, animFrac);
		stageDim = 0;

		// Downward overlapping `150px` unwind into a cardless beat (`row.hasCard === false`)
		if (!row.hasCard && idx > 0) {
			const prevRow = table.rows[idx - 1];
			if (
				prevRow.hasTinker &&
				activeTinkerBeat === prevRow.index &&
				y - row.animStartY < UNWIND_OVERLAP_PX
			) {
				const fadeOut = clamp((y - row.animStartY) / UNWIND_OVERLAP_PX, 0, 1);
				tinkerBeatIndex = prevRow.index;
				tinkerWeight = 1 - smooth(fadeOut);
				tinkerCardOpacity = tinkerWeight;
				tinkerOffsetVh = lerp(0, -34, smooth(fadeOut));
			}
		}

		// Upward overlapping `150px` unwind when scrolling back up out of Beat `idx`'s Tinker phase
		if (
			row.hasTinker &&
			activeTinkerBeat === row.index &&
			row.animEndY - y < UNWIND_OVERLAP_PX
		) {
			const distIntoAnim = row.animEndY - y;
			const fadeOut = clamp(distIntoAnim / UNWIND_OVERLAP_PX, 0, 1);
			tinkerBeatIndex = row.index;
			tinkerWeight = 1 - smooth(fadeOut);
			tinkerCardOpacity = tinkerWeight;
			tinkerOffsetVh = lerp(22, 46, smooth(fadeOut));
		}
	} else {
		phase = 'tinker';
		const tinkerSpan = Math.max(1, row.tinkerEndY - row.tinkerStartY);
		subProgress = clamp((y - row.tinkerStartY) / tinkerSpan, 0, 1);
		timelineMs = row.endMs;
		stageDim = 0;
		tinkerBeatIndex = row.index;
		tinkerWeight = 1;
		const enterFrac = clamp((y - row.tinkerStartY) / 72, 0, 1);
		tinkerCardOpacity = smooth(enterFrac);
		tinkerOffsetVh = lerp(22, 0, smooth(enterFrac));
	}

	return {
		beatIndex: idx,
		beatId: row.id,
		phase,
		timelineMs,
		stageDim,
		cardOffsetVh,
		cardOpacity,
		tinkerBeatIndex,
		tinkerWeight,
		tinkerCardOpacity,
		tinkerOffsetVh,
		scrollProgress,
		cursor: { beatIndex: idx, phase, subProgress }
	};
}

/**
 * Pure state-transition step for `Deck` scroll handling:
 *  - Activates `activeTinkerBeat` upon entering a beat's `'tinker'` phase,
 *  - Preserves it across the `150px` downward/upward unwind window,
 *  - Clears it to `null` once `tinkerWeight` reaches `0` outside the unwind zone,
 *  - Evaluates `evaluateScrollPhase` only once in the steady state.
 */
export function resolveScrollStep(
	table: ScrollPhaseTable,
	scrollY: number,
	prevTinkerBeat: number | null
): { activeTinkerBeat: number | null; state: EvaluatedScrollState } {
	const probe = evaluateScrollPhase(table, scrollY, prevTinkerBeat);
	let nextTinkerBeat = prevTinkerBeat;
	if (probe.phase === 'tinker') {
		nextTinkerBeat = probe.beatIndex;
	} else if (probe.tinkerBeatIndex === null || probe.tinkerWeight <= 0) {
		nextTinkerBeat = null;
	}
	const state =
		nextTinkerBeat === prevTinkerBeat
			? probe
			: evaluateScrollPhase(table, scrollY, nextTinkerBeat);
	return { activeTinkerBeat: nextTinkerBeat, state };
}

/** Maps a timeline timestamp `timelineMs` within `row`'s `[startMs, endMs]` back to `scrollY`. */
export function scrollYForRowTimelineMs(row: BeatPhaseRow, timelineMs: number): number {
	const durMs = Math.max(1, row.endMs - row.startMs);
	const u = clamp((timelineMs - row.startMs) / durMs, 0, 1);
	return lerp(row.animStartY, row.animEndY, u);
}

/**
 * Re-projects a viewport-independent `PhaseCursor` back into `scrollY` on a newly resized table
 * (e.g. rotating a tablet across the `920px` breakpoint without skipping beats or resetting Tinker).
 */
export function scrollYForPhaseCursor(table: ScrollPhaseTable, cursor: PhaseCursor): number {
	if (table.rows.length === 0) return 0;
	const row = table.rows[clamp(cursor.beatIndex, 0, table.rows.length - 1)];
	const u = clamp(cursor.subProgress, 0, 1);

	if (cursor.phase === 'card') {
		if (row.index === 0) {
			return lerp(row.cardCenterY, row.cardEndY, u);
		}
		return u <= 0.5
			? lerp(row.cardStartY, row.cardCenterY, u * 2)
			: lerp(row.cardCenterY, row.cardEndY, (u - 0.5) * 2);
	}
	if (cursor.phase === 'tinker' && row.hasTinker) {
		return lerp(row.tinkerStartY, row.tinkerEndY, u);
	}
	return lerp(row.animStartY, row.animEndY, u);
}

/** Returns the exact `cardCenterY` landing scroll offset for `#beat-id` deep links and scrubber ticks. */
export function scrollYForBeatCard(table: ScrollPhaseTable, beatIndex: number): number {
	if (table.rows.length === 0) return 0;
	const row = table.rows[clamp(beatIndex, 0, table.rows.length - 1)];
	return row.cardCenterY;
}

/**
 * Computes the instantaneous scroll speed (`px / sec`) used by automated `Play` and smooth
 * `ArrowRight`/`ArrowLeft` stepping at `scrollY` so:
 *  - Card transitions glide briskly (`~0.55s`)
 *  - Animations advance at exact `1x` authored real-time speed
 *  - Tinker phases dwell for `TINKER_PLAY_DWELL_SEC` (`1.5s`)
 */
export function autoScrollSpeedPxPerSec(table: ScrollPhaseTable, scrollY: number): number {
	if (table.rows.length === 0) return 600;
	const y = clamp(scrollY, 0, table.totalScrollPx);
	let row = table.rows[table.rows.length - 1];
	for (let i = 0; i < table.rows.length - 1; i++) {
		if (y < table.rows[i].beatEndY) {
			row = table.rows[i];
			break;
		}
	}

	if (y < row.cardEndY) {
		const span =
			row.index === 0
				? Math.max(120, row.cardEndY - row.cardCenterY)
				: y < row.cardCenterY
					? Math.max(120, row.cardCenterY - row.cardStartY)
					: Math.max(120, row.cardEndY - row.cardCenterY);
		return span / 0.55;
	}
	if (y < row.animEndY || !row.hasTinker) {
		const animSpan = Math.max(120, row.animEndY - row.animStartY);
		const durSec = Math.max(0.25, (row.endMs - row.startMs) / 1000);
		return animSpan / durSec;
	}
	const tinkerSpan = Math.max(120, row.tinkerEndY - row.tinkerStartY);
	return tinkerSpan / TINKER_PLAY_DWELL_SEC;
}

/**
 * Finds the target `scrollY` where `Play` stops next: the next Beat's `cardCenterY`
 * (or `totalScrollPx` when playing from the final beat).
 */
export function nextPlayStopScrollY(table: ScrollPhaseTable, currentScrollY: number): number {
	if (table.rows.length === 0) return 0;
	const eps = 6;
	for (const row of table.rows) {
		if (row.cardCenterY > currentScrollY + eps) {
			return row.cardCenterY;
		}
	}
	return table.totalScrollPx;
}

/**
 * Finds the next (`+1`) or previous (`-1`) phase stop `scrollY` for `ArrowRight` / `ArrowLeft`
 * (`Beat Card -> Tinker (if present) -> Next Beat Card`).
 */
export function stepPhaseStopScrollY(
	table: ScrollPhaseTable,
	currentScrollY: number,
	dir: 1 | -1
): number {
	const stops = table.phaseStopsY;
	if (stops.length === 0) return 0;
	const eps = 8;
	if (dir === 1) {
		for (const s of stops) {
			if (s > currentScrollY + eps) return s;
		}
		return table.totalScrollPx;
	}
	for (let i = stops.length - 1; i >= 0; i--) {
		if (stops[i] < currentScrollY - eps) return stops[i];
	}
	return 0;
}

/**
 * Returns the pixel bounding box `{ left, top, right, bottom }` reserved by the Tinker card
 * at `(viewportW, viewportH, place, controlCount, hasPrompt, hasWideSelect, mobilePlace)` —
 * used by `npm test` to enforce non-overlap with targets at Desktop (`1280x720`) and Mobile (`390x844`).
 */
export function tinkerReservedRectPx(
	viewportW: number,
	viewportH: number,
	place: TinkerPlace = UI_DEFAULTS.tinkerPlace,
	controlCount = 2,
	hasPrompt = true,
	hasWideSelect = false,
	mobilePlace: MobileCardZone = UI_DEFAULTS.tinkerMobilePlace
): { left: number; top: number; right: number; bottom: number } {
	const clampedControls = Math.max(1, Math.min(8, controlCount));
	const promptPx = hasPrompt ? 28 : 0;

	if (viewportW < SHELL_LAYOUT.mobileBreakPx) {
		const bottomClear = 66;
		const topClear = 58;
		const stripH = 22 + promptPx + clampedControls * 34;
		if (mobilePlace === 'top') {
			return {
				left: 10,
				top: topClear,
				right: viewportW - 10,
				bottom: topClear + stripH
			};
		}
		if (mobilePlace === 'center') {
			const midTop = Math.round((viewportH - stripH) * 0.5);
			return {
				left: 10,
				top: midTop,
				right: viewportW - 10,
				bottom: midTop + stripH
			};
		}
		return {
			left: 10,
			top: viewportH - bottomClear - stripH,
			right: viewportW - 10,
			bottom: viewportH - bottomClear
		};
	}

	const pad = Math.round(Math.max(14, Math.min(24, viewportW * 0.015)));
	const bottomClear = 66;
	const topClear = 66;

	if (place === 'bottom' || place === 'top') {
		const rows = hasWideSelect
			? 1 + Math.ceil(Math.max(0, clampedControls - 1) / 2)
			: Math.ceil(clampedControls / 2);
		const stripW = clampedControls === 1 ? Math.min(464, viewportW - 32) : Math.min(696, viewportW - 32);
		const stripH = 18 + promptPx + rows * 32;
		const left = Math.round((viewportW - stripW) * 0.5);
		const top = place === 'top' ? topClear : viewportH - bottomClear - stripH;
		return {
			left,
			top,
			right: left + stripW,
			bottom: top + stripH
		};
	}

	const cardW = Math.min(376, viewportW - pad * 2);
	const cardH = 22 + promptPx + clampedControls * 34;
	const midTop = Math.round((viewportH - cardH) * 0.5);

	switch (place) {
		case 'left':
			return { left: pad, top: midTop, right: pad + cardW, bottom: midTop + cardH };
		case 'right':
			return {
				left: viewportW - pad - cardW,
				top: midTop,
				right: viewportW - pad,
				bottom: midTop + cardH
			};
		case 'center': {
			const left = Math.round((viewportW - cardW) * 0.5);
			return { left, top: midTop, right: left + cardW, bottom: midTop + cardH };
		}
		case 'bottom-left':
			return {
				left: pad,
				top: viewportH - bottomClear - cardH,
				right: pad + cardW,
				bottom: viewportH - bottomClear
			};
		case 'top-right':
			return {
				left: viewportW - pad - cardW,
				top: topClear,
				right: viewportW - pad,
				bottom: topClear + cardH
			};
		case 'top-left':
			return {
				left: pad,
				top: topClear,
				right: pad + cardW,
				bottom: topClear + cardH
			};
		case 'bottom-right':
		default:
			return {
				left: viewportW - pad - cardW,
				top: viewportH - bottomClear - cardH,
				right: viewportW - pad,
				bottom: viewportH - bottomClear
			};
	}
}
