/**
 * `$lib/ui`: Web UI player, per-beat Beat/Tinker card configuration, responsive Desktop/Mobile
 * (`920px`) layout, typography (`src/lib/ui/typography.css`), and theme palettes.
 */
export { default as StoryPlayer } from './StoryPlayer.svelte';
export { default as Deck } from './Deck.svelte';
export { default as Beat } from './Beat.svelte';
export { default as Stage } from './Stage.svelte';
export { default as StageAttach } from './StageAttach.svelte';
export { default as Callout } from './Callout.svelte';
export { default as DockRight } from './DockRight.svelte';
export { default as Scrubber } from './Scrubber.svelte';
export {
	MAX_TINKER_CONTROLS,
	SHELL_LAYOUT,
	UI_DEFAULTS,
	collectVisibleMathML,
	resolveStoryUI,
	safeInsetsForZone,
	validateUITinkerControls,
	type AttachUIConfig,
	type BeatCardUIConfig,
	type BeatUIConfig,
	type BeatZone,
	type CalloutUIConfig,
	type DeckLayoutMode,
	type MathMLCacheState,
	type MobileCardZone,
	type ResolvedBeatUIConfig,
	type ResolvedStoryUIConfig,
	type StoryUIConfig,
	type TinkerCardUIConfig,
	type TinkerPlace
} from './deck-context.ts';
export {
	DEFAULT_ENDPOINTS,
	ROLE_PRESETS,
	customRoleCssVars,
	mixPalettes,
	readThemeEndpoints,
	withSceneRoles,
	type ThemeEndpoints
} from './palette.ts';
export {
	TINKER_PLAY_DWELL_SEC,
	UNWIND_OVERLAP_PX,
	autoScrollSpeedPxPerSec,
	buildScrollPhaseTable,
	evaluateScrollPhase,
	nextPlayStopScrollY,
	resolveScrollStep,
	scrollYForBeatCard,
	scrollYForPhaseCursor,
	scrollYForRowTimelineMs,
	stepPhaseStopScrollY,
	tinkerReservedRectPx,
	type BeatPhaseRow,
	type EvaluatedScrollState,
	type PhaseCursor,
	type PhaseKind,
	type ScrollBeatInput,
	type ScrollPhaseTable
} from './scroll-phases.ts';
