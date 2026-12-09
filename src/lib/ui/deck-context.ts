import { getContext, hasContext, setContext } from 'svelte';
import type { SafeInsets, Scene } from '$lib/engine';
import { validateTinkerTargets, type Story, type TinkerControl } from '$lib/story';
import type { EvaluatedScrollState } from './scroll-phases.ts';

/** Default Web UI cap per beat so the Tinker box never scrolls internally (overridable per beat). */
export const MAX_TINKER_CONTROLS = 4;

/** Single authoritative source of Web UI Beat & Tinker card defaults across `$lib/ui`. */
export const UI_DEFAULTS = {
	cardPlace: 'center' as BeatZone,
	cardMobilePlace: 'bottom' as MobileCardZone,
	cardEnabled: true,
	tinkerPlace: 'bottom-right' as TinkerPlace,
	tinkerMobilePlace: 'bottom' as MobileCardZone,
	tinkerEntryFade: true,
	tinkerMaxControls: MAX_TINKER_CONTROLS,
	attachOffset: [0, 0] as [number, number],
	attachAlign: 'center' as 'center' | 'left' | 'right',
	calloutOffset: [64, -52] as [number, number]
} as const;

export type BeatZone =
	| 'left'
	| 'right'
	| 'top'
	| 'bottom'
	| 'center'
	| 'top-left'
	| 'top-right'
	| 'bottom-left'
	| 'bottom-right';

export type TinkerPlace = BeatZone;
export type MobileCardZone = 'bottom' | 'center' | 'top';

export type DeckLayoutMode = 'auto' | 'desktop' | 'mobile';

export type BeatCardUIConfig = {
	place?: BeatZone;
	mobilePlace?: MobileCardZone;
	stageDim?: number;
	enabled?: boolean;
};

export type TinkerCardUIConfig = {
	place?: TinkerPlace;
	mobilePlace?: MobileCardZone;
	entryFade?: boolean;
	maxControls?: number;
};

export type BeatUIConfig = {
	card?: BeatCardUIConfig;
	tinker?: TinkerCardUIConfig;
};

export type AttachUIConfig = {
	offset?: [number, number];
	align?: 'center' | 'left' | 'right';
};

export type CalloutUIConfig = {
	offset?: [number, number];
};

export type StoryUIConfig = {
	beats?: Record<string, BeatUIConfig>;
	attaches?: Record<string, AttachUIConfig>;
	callouts?: Record<string, CalloutUIConfig>;
};

export type ResolvedBeatUIConfig = {
	card: {
		place: BeatZone;
		mobilePlace: MobileCardZone;
		stageDim?: number;
		enabled: boolean;
	};
	tinker: {
		place: TinkerPlace;
		mobilePlace: MobileCardZone;
		entryFade: boolean;
		maxControls: number;
	};
};

export type ResolvedStoryUIConfig = {
	beats: Record<string, ResolvedBeatUIConfig>;
	attaches: Record<string, { offset: [number, number]; align: 'center' | 'left' | 'right' }>;
	callouts: Record<string, { offset: [number, number] }>;
};

function assertKnownIds(
	kind: 'beat' | 'attach' | 'callout',
	given: Record<string, unknown> | undefined,
	valid: ReadonlySet<string>,
	storyTitle: string
): void {
	for (const id of Object.keys(given ?? {})) {
		if (!valid.has(id)) {
			throw new Error(
				`StoryUIConfig references unknown ${kind} id "${id}" in Story "${storyTitle}". Valid ${kind} ids: [${[...valid].join(', ')}]`
			);
		}
	}
}

export type MathMLCacheState = {
	key: string;
	items: { id: number; mml: string }[];
};

/**
 * Collects non-empty `accessibleMathML()` items across `nodes`, returning the previous `items`
 * array reference unchanged whenever both visible node IDs and their MathML contents match.
 */
export function collectVisibleMathML(
	nodes: readonly { id: number; accessibleMathML?: () => string | null }[],
	prev?: MathMLCacheState
): MathMLCacheState {
	let key = '';
	const items: { id: number; mml: string }[] = [];
	for (const node of nodes) {
		const mml = node.accessibleMathML?.();
		if (mml) {
			key += `${node.id}:${mml}\0`;
			items.push({ id: node.id, mml });
		}
	}
	if (prev && key === prev.key) {
		return prev;
	}
	return { key, items };
}

export function assertMaxTinkerControls(
	beatId: string,
	controlCount: number,
	maxControls = MAX_TINKER_CONTROLS,
	storyTitle?: string
): void {
	if (!Number.isInteger(maxControls) || maxControls < 1) {
		const ctx = storyTitle ? ` in Story "${storyTitle}"` : '';
		throw new Error(
			`Invalid maxControls (${maxControls}) on beat "${beatId}"${ctx}; expected an integer >= 1.`
		);
	}
	if (controlCount > maxControls) {
		throw new Error(
			`Beat "${beatId}" defines ${controlCount} tinker controls; max is ${maxControls} so the Tinker card never scrolls.`
		);
	}
}

/**
 * Validates `StoryUIConfig` against `story` (catching misspelled beat, attach, or callout `id`s
 * and out-of-range `stageDim` / `maxControls`) and resolves all UI defaults in one place.
 */
export function resolveStoryUI(story: Story, ui: StoryUIConfig = {}): ResolvedStoryUIConfig {
	const validBeatIds = new Set(story.beats.map((b) => b.id));
	const validAttachIds = new Set(
		(story.attaches ?? []).map((a) => a.id).filter((id): id is string => Boolean(id))
	);
	const validCalloutIds = new Set(
		(story.callouts ?? []).map((c) => c.id).filter((id): id is string => Boolean(id))
	);

	assertKnownIds('beat', ui.beats, validBeatIds, story.title);
	assertKnownIds('attach', ui.attaches, validAttachIds, story.title);
	assertKnownIds('callout', ui.callouts, validCalloutIds, story.title);

	const beats: Record<string, ResolvedBeatUIConfig> = {};
	for (const b of story.beats) {
		const raw = ui.beats?.[b.id];
		const stageDim = raw?.card?.stageDim;
		if (stageDim !== undefined && (!Number.isFinite(stageDim) || stageDim < 0 || stageDim > 1)) {
			throw new Error(
				`Invalid stageDim (${stageDim}) on beat "${b.id}" in Story "${story.title}"; expected a finite number in [0, 1].`
			);
		}
		const maxControls = raw?.tinker?.maxControls ?? UI_DEFAULTS.tinkerMaxControls;
		assertMaxTinkerControls(b.id, b.tinker?.length ?? 0, maxControls, story.title);
		beats[b.id] = {
			card: {
				place: raw?.card?.place ?? UI_DEFAULTS.cardPlace,
				mobilePlace: raw?.card?.mobilePlace ?? UI_DEFAULTS.cardMobilePlace,
				stageDim,
				enabled: raw?.card?.enabled ?? UI_DEFAULTS.cardEnabled
			},
			tinker: {
				place: raw?.tinker?.place ?? UI_DEFAULTS.tinkerPlace,
				mobilePlace: raw?.tinker?.mobilePlace ?? UI_DEFAULTS.tinkerMobilePlace,
				entryFade: raw?.tinker?.entryFade ?? UI_DEFAULTS.tinkerEntryFade,
				maxControls
			}
		};
	}

	const attaches: ResolvedStoryUIConfig['attaches'] = {};
	for (const id of validAttachIds) {
		const raw = ui.attaches?.[id];
		attaches[id] = {
			offset: raw?.offset ?? UI_DEFAULTS.attachOffset,
			align: raw?.align ?? UI_DEFAULTS.attachAlign
		};
	}

	const callouts: ResolvedStoryUIConfig['callouts'] = {};
	for (const id of validCalloutIds) {
		const raw = ui.callouts?.[id];
		callouts[id] = {
			offset: raw?.offset ?? UI_DEFAULTS.calloutOffset
		};
	}

	return { beats, attaches, callouts };
}

export type BeatLayoutMeta = {
	zone?: BeatZone;
	mobileZone?: MobileCardZone;
	cardEnabled?: boolean;
	stageDim?: number;
	prompt?: string;
	tinker?: readonly TinkerControl[];
	tinkerPlace?: TinkerPlace;
	tinkerMobilePlace?: MobileCardZone;
	tinkerEntryFade?: boolean;
};

export function validateUITinkerControls(
	beatId: string,
	controls?: readonly TinkerControl[],
	maxControls = MAX_TINKER_CONTROLS
): void {
	assertMaxTinkerControls(beatId, controls?.length ?? 0, maxControls);
	if (!controls) return;
	validateTinkerTargets(beatId, controls);
}

export type DeckContextValue = {
	getScene: () => Scene;
	getIsMobile?: () => boolean;
	getPhaseState?: () => EvaluatedScrollState;
	getStoryPopoverOpen?: () => boolean;
	closeStoryPopover?: () => void;
	registerBeatLayout: (id: string, meta: BeatLayoutMeta | null) => void;
	registerCalloutLabel?: (id: string, label: string | null) => void;
	getVisibleCalloutLabels?: () => string[];
	getActiveTinkerInfo?: (beatIndex: number) => { count: number; prompt?: string };
	getScrollSettledTick?: () => number;
	getMathSyncTick?: () => number;
};

/** Authoritative Web UI layout constants matching `--shell-pad` & `--rail-width` in `app.css`. */
export const SHELL_LAYOUT = {
	minPadPx: 14,
	maxPadPx: 24,
	minRailPx: 264,
	maxRailPx: 352,
	railVw: 0.23,
	navTopPx: 64,
	mobileBreakPx: 920
} as const;

export function shellPadForWidth(width: number): number {
	return Math.round(Math.max(SHELL_LAYOUT.minPadPx, Math.min(SHELL_LAYOUT.maxPadPx, width * 0.015)));
}

export function railWidthForWidth(width: number): number {
	return Math.round(
		Math.max(SHELL_LAYOUT.minRailPx, Math.min(SHELL_LAYOUT.maxRailPx, width * SHELL_LAYOUT.railVw))
	);
}

const DECK_KEY = Symbol('tinkertelling-deck');

export function setDeckContext(value: DeckContextValue): void {
	setContext(DECK_KEY, value);
}

export function hasDeckContext(): boolean {
	return hasContext(DECK_KEY);
}

export function getDeckContext(): DeckContextValue {
	return getContext<DeckContextValue>(DECK_KEY);
}

export function createDeckScrollSync(initial?: { mathSyncTick?: number }) {
	let scrollActive = false;
	let scrollSettledTick = 0;
	let mathSyncTick = initial?.mathSyncTick ?? 1;
	return {
		get scrollActive() {
			return scrollActive;
		},
		get scrollSettledTick() {
			return scrollSettledTick;
		},
		get mathSyncTick() {
			return mathSyncTick;
		},
		onManualScrollDelta(deltaPx: number): boolean {
			if (Math.abs(deltaPx) > 0.05) {
				scrollActive = true;
			}
			return scrollActive;
		},
		onSettle(): { scrollActive: boolean; scrollSettledTick: number; mathSyncTick: number } {
			scrollActive = false;
			scrollSettledTick += 1;
			mathSyncTick += 1;
			return { scrollActive, scrollSettledTick, mathSyncTick };
		},
		onTinker(): number {
			mathSyncTick += 1;
			return mathSyncTick;
		},
		onProgrammaticStepDone(): number {
			mathSyncTick += 1;
			return mathSyncTick;
		}
	};
}

export function shouldRunDeckIdle(state: {
	idle: boolean;
	playing: boolean;
	autoScrollActive: boolean;
	scrollActive: boolean;
	hasIdleHandlers: boolean;
	reducedMotion: boolean;
}): boolean {
	return (
		state.idle &&
		!state.playing &&
		!state.autoScrollActive &&
		!state.scrollActive &&
		state.hasIdleHandlers &&
		!state.reducedMotion
	);
}

/**
 * Symmetric full-bleed stage insets for Desktop (`>= 920px`) vs. Mobile (`< 920px`).
 */
export function safeInsetsForZone(_zone: BeatZone, width: number, _height: number): SafeInsets {
	if (width < SHELL_LAYOUT.mobileBreakPx) {
		return { top: 44, right: 12, bottom: 62, left: 12 };
	}
	const padPx = shellPadForWidth(width);
	return {
		top: SHELL_LAYOUT.navTopPx,
		right: padPx + 8,
		bottom: 68,
		left: padPx + 8
	};
}
