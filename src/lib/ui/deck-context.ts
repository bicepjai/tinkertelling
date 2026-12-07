import { getContext, hasContext, setContext } from 'svelte';
import type { SafeInsets, Scene } from '$lib/engine';
import { validateTinkerTargets, type TinkerControl } from '$lib/story';
import type { EvaluatedScrollState } from './scroll-phases.ts';

/** Default Web UI cap per beat so the Tinker box never scrolls internally (overridable per beat). */
export const MAX_TINKER_CONTROLS = 4;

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
	if (!controls) return;
	if (controls.length > maxControls) {
		throw new Error(
			`Beat "${beatId}" defines ${controls.length} tinker controls; max is ${maxControls} so the Tinker card never scrolls.`
		);
	}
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
