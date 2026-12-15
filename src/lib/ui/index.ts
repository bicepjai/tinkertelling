/**
 * `$lib/ui`: Web UI player, per-beat Beat/Tinker card configuration, responsive Desktop/Mobile
 * (`920px`) layout, typography (`src/lib/ui/theme/typography.css`), and theme palettes.
 */
export { default as StoryPlayer } from './components/StoryPlayer.svelte';
export { default as Deck } from './components/Deck.svelte';
export { default as Beat } from './components/Beat.svelte';
export { default as Stage } from './components/Stage.svelte';
export { default as StageAttach } from './components/StageAttach.svelte';
export { default as Callout } from './components/Callout.svelte';
export { default as DockRight } from './components/DockRight.svelte';
export { default as Scrubber } from './components/Scrubber.svelte';
export {
	MAX_TINKER_CONTROLS,
	SHELL_LAYOUT,
	UI_DEFAULTS,
	collectVisibleMathML,
	isMobileLayout,
	resolveStoryUI,
	safeInsetsForZone,
	setSiteLayoutModeContext,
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
} from './core/deck-context.ts';
export {
	DEFAULT_ENDPOINTS,
	ROLE_PRESETS,
	customRoleCssVars,
	mixPalettes,
	readThemeEndpoints,
	withSceneRoles,
	type ThemeEndpoints
} from './theme/palette.ts';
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
} from './core/scroll-phases.ts';
