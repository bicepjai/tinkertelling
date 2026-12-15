# `$lib/ui` — Web UI Player Design (`src/lib/ui/`)

> Parent blueprint: [`../../../DESIGN.md`](../../../DESIGN.md) · Detailed specs: [`../../../README.md`](../../../README.md)

## 1. UI Folder Map & Component Hierarchy

```text
  src/lib/ui/
  ├── index.ts                         Public barrel export for $lib/ui
  ├── theme/                           Visual palettes & fonts
  │   ├── typography.css               @fontsource IBM Plex Sans (400/500/600) + IBM Plex Mono
  │   └── palette.ts                   Coral & Carbon dark/paper endpoints + paperMix interpolator
  ├── core/                            Pure UI state, scroll-phase math & context contracts
  │   ├── deck-context.ts              StoryUIConfig, resolveStoryUI, SHELL_LAYOUT, SafeInsets, MathML
  │   ├── deck-sync.svelte.ts          DeckScrollSync (single $state source: idle gate + MathML tick)
  │   └── scroll-phases.ts             ScrollPhaseTable builder, cursor projection & 150px unwind
  └── components/                      Svelte 5 UI components (11 .svelte files)
      └── StoryPlayer.svelte           Resolves Story + StoryUIConfig
            └── Deck.svelte            Scroll track, theme vars, auto-scroll Play, keyboard & resize
                  ├── Stage.svelte           Pinned viewport + stage-veil dim + live-region & MathML
                  │     ├── WebGLLayer.svelte        Three.js canvas sync
                  │     ├── VectorOverlay.svelte     2D crisp SVG paths / braces
                  │     ├── StageAttach.svelte       HTML math/label pinned to Shape attach point
                  │     └── Callout.svelte           Leader-line pointer callout
                  ├── Beat.svelte            Rising narrative hook card + Story popover
                  ├── DockRight.svelte       9-zone Desktop / 3-zone Mobile Tinker card
                  │     └── TinkerPanel.svelte       Slider, toggle & segmented select controls
                  └── Scrubber.svelte        [Story] [▶] [‹ ━━ beat marks ━━ ›] [01/09]
```

## 2. Single-Focus Scroll-Phase Rhythm (`scroll-phases.ts`)

```text
  scrollY (px) along .scroll-track:

  Beat k
  ┌────────────────────┬──────────────────────────┬─────────────────────────┐
  │  1. CARD PHASE     │  2. ANIMATION PHASE      │  3. TINKER PHASE        │
  │                    │                          │  (only if hasTinker)    │
  │  Beat card rises   │  Card exits upward;      │  Timeline holds at      │
  │  through focus &   │  timeline scrubs         │  settledMs; DockRight   │
  │  dims stage;       │  startMs ──► settledMs   │  fades in (<=4 controls)│
  │  timeline holds    │  at full stage clarity   │                         │
  │  startMs           │                          │          ┌──────────────┴──────┐
  └────────────────────┴──────────────────────────┴──────────┤ 150px UNWIND OVERLAP│
                                                             │ tinkerWeight: 1 ──► 0│
                                                             │ smooth return to     │
                                                             │ authored defaults    │
                                                             └──────────────────────┘
                                                              Beat k+1 Card rises ▲
```

## 3. Scroll-Stutter Prevention & Screen-Reader Sync (`DeckScrollSync`)

```text
  Manual window.scroll ──► DeckScrollSync.onManualScrollDelta(dy)
                             ├─ scrollActive = true  ──► PAUSES scene.tickIdle rAF immediately
                             ├─ Stage MathML does NOT rebuild mid-scroll (0 DOM churn)
                             └─ 300ms after scroll stops ──► onSettle():
                                  ├─ scrollActive = false   ──► RESUMES ambient tickIdle rAF
                                  ├─ scrollSettledTick += 1 ──► polite aria-live announcement
                                  └─ mathSyncTick += 1      ──► Stage rebuilds visible MathML

  Live Tinker / Step   ──► onTinker() / onProgrammaticStepDone() ──► mathSyncTick += 1
  Settled Idle Spin    ──► idleQuarterTick (4 Hz)                ──► throttled MathML refresh
```

## 4. Desktop (`>= 920px`) vs. Mobile (`< 920px` & `412px` Preview) Layout

```text
  DESKTOP (>= 920px, RenderTier = 'desktop')          MOBILE (< 920px, RenderTier = 'mobile')
  ┌────────────────────────────────────────┐          ┌──────────────────────┐
  │ [● tinkertelling]  [Home|Tales|...|◐]  │          │ [●]              [☰] │
  │ ┌───────────┐            ┌───────────┐ │          │ ┌──────────────────┐ │
  │ │ top-left  │    top     │ top-right │ │          │ │ mobilePlace: top │ │
  │ └───────────┘            └───────────┘ │          │ └──────────────────┘ │
  │                                        │          │                      │
  │     left        center       right     │          │      Full-Bleed      │
  │              (3D/2D Stage)             │          │        Stage         │
  │                                        │          │                      │
  │ ┌───────────┐            ┌───────────┐ │          │ ┌──────────────────┐ │
  │ │bottom-left│   bottom   │Tinker dflt│ │          │ │Beat / Tinker card│ │
  │ └───────────┘            └───────────┘ │          │ │(bottom default)  │ │
  │        [Story ▶ ‹ ━━━●━━━ › 01/09]     │          │ └──────────────────┘ │
  └────────────────────────────────────────┘          │  [☷ ▶ ‹ ━━●━ › 01/09]│
                                                      └──────────────────────┘
  * Production auto-detects Desktop (>= 920px) vs. Mobile (< 920px) with zero toggle UI.
  * In DEV mode (import.meta.env.DEV), +layout.svelte exposes a site-wide [ Desktop | Mobile ]
    toggle via setSiteLayoutModeContext: selecting Mobile frames the ENTIRE website (all routes,
    Stage, Deck, Beat, DockRight, Scrubber, top bar [●]/[☰], and footer) inside a centered 412px pane.
```

## 5. Theme & `paperMix` Color Pipeline

```text
  app.css (:root Coral / [data-theme='carbon'] Carbon)
     ├─ Dark endpoints  (--bg-dark,  --ink-dark,  --role-*-dark)
     └─ Paper endpoints (--bg-paper, --ink-paper, --role-*-paper >= 5.8:1 contrast)
                │
                ├──► CSS color-mix(in srgb, paper calc(--paper-mix * 100%), dark)  [DOM cards/HUD]
                └──► palette.ts mixPalettes(endpoints, paperMix)                   [WebGL & SVG]
```
