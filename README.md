# Tinkertelling

Interactive visual-history stories of mathematics, physics, and engineering that you can scroll, scrub, and tinker with — built on a strict three-layer architecture (**`$lib/engine`** · **`$lib/story`** · **`$lib/ui`**) so every story is authored **once** in pure TypeScript, runs interactively on Desktop and Mobile browsers today, and renders deterministically to video later.

---

## Block-Diagram Design Blueprints

Every `DESIGN.md` in this repository contains **only ASCII block diagrams** for rapid visual orientation:

| Blueprint | Scope |
| :--- | :--- |
| [`DESIGN.md`](./DESIGN.md) | Top-level 3-layer system architecture, compile-to-frame data flow, `RenderTier` dispatch, and repo map |
| [`src/lib/engine/DESIGN.md`](./src/lib/engine/DESIGN.md) | Engine module map, deterministic `Scene.build()` & `seek(ms)` clock, `Param` unwind, `Shape` vs. `GroupExcursion` pivot law, and WebGL pipeline |
| [`src/lib/story/DESIGN.md`](./src/lib/story/DESIGN.md) | Pure-TS `defineStory` validation/binding flow, `tinkertales/<slug>/` layout, and Web + Video dual-viewer contract |
| [`src/lib/ui/DESIGN.md`](./src/lib/ui/DESIGN.md) | `<StoryPlayer>` / `<Deck>` component tree, `[Card → Animation → Tinker]` scroll-phase table, `DeckScrollSync`, Desktop/Mobile layout, and theme pipeline |
| [`src/routes/tinkertales/DESIGN.md`](./src/routes/tinkertales/DESIGN.md) | Per-story directory standard (`DESIGN.md` + `README.md` + `scene` + `story` + `ui-config` + `+page.svelte`) |
| [`src/routes/tinkertales/engine/DESIGN.md`](./src/routes/tinkertales/engine/DESIGN.md) | 9-beat `From a Point to a Polyhedron` visual progression, object lifelines, and card/overlay wiring (paired with [`src/routes/tinkertales/engine/README.md`](./src/routes/tinkertales/engine/README.md)) |

Companion authoring and engineering references:
- [`AGENTS.md`](./AGENTS.md) — Authoring rules, zero-churn review gates, and complete `$lib` public API reference.
- [`CLAUDE.md`](./CLAUDE.md) — Agent instructions, block-diagram communication contract, and world-`(center, span)` review discipline.
- [`docs/daily-logs/`](./docs/daily-logs/README.md) — Chronological date-stamped engineering logs (`YYYY-MM-DD.md`, compiled daily at 11:50 PM).

---

## Quick Start & Commands

```sh
npm install

# Local development server (http://localhost:5200)
npm run dev

# Expose dev server on LAN / Wi-Fi / Tailscale for testing on phones & other machines
npm run dev -- --host --port 5200

# Single-command code cleaning & full quality gate (Prettier + svelte-check + Knip + tests + build)
./scripts/code_quality.sh

# Individual verification gates
npm run format:check   # Prettier code-style check (src, tests, configs)
npm run check          # SvelteKit sync + strict svelte-check + Knip dead-code check
npm test               # 3-layer AST boundary guard + multi-checkpoint seek-determinism suite
npm run build          # Prerendered static production build in build/
```

---

## Architecture & Layer Contracts

`npm test` parses the codebase with the TypeScript AST parser and fails automatically if any file violates these three layer boundaries:

| Layer | Directory | Responsibilities | Strictly Forbidden |
| :--- | :--- | :--- | :--- |
| **1. Engine** | `src/lib/engine/` (`core/` · `shapes/` · `motion/` · `render/`) | Deterministic Anime.js v4 `Timeline` compiler, `Scene.seek(ms)`, `RenderTier` (`'mobile' \| 'desktop' \| 'video'`) default fallbacks & per-tier overrides, `Param` + `applyBeatParams`, `Camera`, `Shape` / `Group` (`GroupExcursion`), `Actor` (`fromSVG`, `joint`, `part`, `anchor`), `Curve` / `Surface` / `Solid`, `Formula` / `LiveNumber`, motion verbs, and framework-free Three.js `mountSceneWebGL`. | `.svelte` files, DOM/viewport globals (`window`, `document`, `innerWidth`), CSS, hex/rgb literals, fonts (`@fontsource`, `--font-*`), `920px` breakpoints, `isMobile` layout branches, or UI card zones. |
| **2. Story** | `src/lib/story/` + `src/routes/tinkertales/<slug>/{scene,story}.svelte.ts` | Tale-specific procedural geometry, custom `Actor` rigs, and bespoke morph choreography (`scene.svelte.ts` + helper `.ts` files), paired with `defineStory({ title, kicker, scene, paperMix, idle, beats, attaches, callouts })` (`story.svelte.ts`), plus per-story `DESIGN.md` (block diagram) & `README.md` (detailed story spec). | `.svelte` markup, CSS, fonts, DOM globals, non-deterministic clocks (`Math.random`, `Date.now`), pixel `offset`s, `stageDim`, or screen card placement zones. |
| **3. Web UI** | `src/lib/ui/` (`components/` · `core/` · `theme/`) + `ui-config.ts` | IBM Plex typography (`src/lib/ui/theme/typography.css`), Coral & Carbon theme resolution (`theme/palette.ts`), per-beat Beat & Tinker card placement (`StoryUIConfig` in `core/deck-context.ts`), `[Card → Animation → Tinker]` scroll-phase evaluation (`core/scroll-phases.ts`), `DeckScrollSync` (`core/deck-sync.svelte.ts`), Desktop (`>= 920px`) vs. Mobile (`< 920px`) responsive layout, and `<StoryPlayer>` (`components/`). | Direct Three.js / Anime.js scene math or story-specific prose. |

---

## Core Engine Invariants (`$lib/engine`)

### 1. Deterministic Timeline & `Scene.seek(ms)`
- Beats are authored with unique string IDs (`scene.beat('torus', { label, weight, params, cues })`).
- During `scene.build()` (executed **once** per `Scene` instance; errors are latched and rethrown), the compiler seeks the in-progress timeline to each step's `localStartMs` before evaluating dynamic `props()`, promoting numeric targets to explicit `[fromAtStart, to]` pairs and ordering concurrent specs by `compileOrder` (`0` transforms/morphs → `1` `moveAlong` → `2` `frameCamera`).
- Seeking forward, backward, or jumping directly to any millisecond produces identical stage coordinates (`forward === backward === direct`), verified across every beat boundary (`±1ms`) in `tests/verify-engine.mjs`.
- Active beat index is `-1` before Beat `0`'s `startMs`, half-open `[startMs, endMs)` on beats `0 .. N-2`, and closed `[startMs, durationMs]` on the final beat, with `settledMs` marking where the beat's animations finish.
- `scene.tickIdle(wallSec)` drives a separate ambient channel (`beatIdleSec`, `shape.setIdleRotation`) only while playback is settled; `seek(ms)` resets `beatIdleSec = 0` and replays `onIdle(0, 0)` cleanly whenever idle was active.

### 2. `RenderTier` (`'mobile' | 'desktop' | 'video'`)
- Viewers set `scene.setRenderTier(tier)` dynamically without recompiling the scene (`$lib/ui` selects `'mobile'` below `920px` and `'desktop'` at `>= 920px`; a future offline exporter selects `'video'`).
- When a story uses default transitions, the engine scales compute fidelity automatically:
  - `'mobile'`: `<= 48` curve samples; `transformMatching` defaults to lightweight `'crossfade'` glide.
  - `'desktop'`: `96` curve samples; real-time contour `'morph'`.
  - `'video'`: `>= 128` curve samples; corner-preserving exact `'morph'`.
- When a story needs a hero geometric transformation, the artist authors custom morph math and optional `{ tiers, samplesByTier }` overrides in the tale's `scene.svelte.ts`.

### 3. Pivot & Rest-Scale (`s0`) Law (`Shape` vs. `Group`)
- Every `Shape` and `Group` latches its build-time resting scale `s0` (`1` unless pre-scaled at setup via `scaleBy` / `fitTo` / `{ scale: s0 }`, falling back to `1` when initialized collapsed at `{ scale: 0 }`). Calling `growFrom(shape)` when `|scale| <= 1e-6` restores `s0` on both leaf `Shape`s and `Group`s.
- Unless an explicit `shape.setPivot(pt)` or step-scoped `rotate(shape, angle, { about })` is provided:
  - **Single `Shape` (`Curve`, `Surface`, `Point`, `Solid`):** Both `scale` and `rotate` follow the shape's **live geometric center** across any sequence of `morph`, `scaleTo`, and `rotate` (before, during, or after a morph).
  - **`Group` / `Actor` / `Formula` (`GroupExcursion`):** Both `scale` and `rotate` capture one constant `Vec3` pivot when the `Group` leaves its rest state (`scale != s0` or net timeline `rotSteps != I`) and hold that exact `Vec3` until returning to `s0` / starting orientation (including `scaleTo(0) → growFrom(group)`), where `(s0 − s1) + (s1 − s0) = 0` cancels excursion offsets to `0` with zero drift and releases the pivot.
    - Per-frame evaluation is `O(1)` per child (`O(N)` across large 77-glyph `Formula`s), and stationary siblings never slide when another sibling moves or morphs inside a scaled or rotated `Group`.
    - Note: on a pre-scaled `g.scale = s0 != 1` group, `scaleTo(1)` is a `1 / s0` zoom around the children's live visible center (not the `s0` rest pose).
    - Return-wave emphasis verbs (`pulse`, `wiggle`, `indicate`) use `returnToStart = true` to oscillate around the step-start center without altering active excursion pivots.
    - Explicit orbital `rotate(group, angle, { about })` swings around `{ about }` and clears any prior default rotation excursion so subsequent default rotations pivot in place at the new post-orbital center.

### 4. Build-Time MathJax Typesetting (`Formula` & `LiveNumber`)
- `src/lib/vite-formula-plugin.ts` compiles static ``Formula(String.raw`...`)`` literals at Vite transform time (with disk caching and dev HMR) using MathJax's Computer Modern SVG contours (`1 em = 0.38` stage units) plus hidden accessible MathML.
- Unmarked glyphs receive deterministic `(symbol, occurrence)` keys (`x#1`, `2#1`); explicit `\class{key}{...}` tags bind stable named parts (`formula.part('key')`) without renumbering automatic sibling keys.
- `LiveNumber` renders jitter-free signed tabular digits (`0.50 em` equal digit cells, pinned decimal point) reactive to any `Param` or pure callback.

### 5. `Camera` & `frameCamera`
- `Camera` fits stage geometry into `(width, height, safeInsets)` via `pixelsPerUnit`.
- `frameCamera(targets)` frames `targets`' resting bounds at the start of the `frameCamera` tween (ignoring transient `growFrom` / `fadeIn` entrance pinches and shifts across `targets`, descendants, and `Group` ancestors). Pass an explicit destination `Bounds3D` box when moving a target and framing its destination in the same `play()` call.

---

## Story & Web UI Contracts (`$lib/story` · `$lib/ui`)

- **Single-Focus NYT Scroll Rhythm:** Each beat progresses through `[ Beat Card (hook) ] → [ Scroll-Driven Animation ] → [ Tinker Phase (<= 4 controls) ]`, with a `150px` scroll-driven unwind (`tinkerWeight: 1 → 0`) smoothly restoring authored `Param` defaults into the next beat.
- **Scroll-Stutter Isolation (`DeckScrollSync`):** Manual scrolling pauses ambient `tickIdle` immediately and suppresses mid-scroll MathML DOM rebuilds; `300ms` after scrolling settles, `onSettle()` resumes `tickIdle`, updates screen-reader MathML (also refreshed on live Tinker edits, programmatic step completion, and at `4 Hz` during idle), and emits polite once-per-visit live-region announcements.
- **Per-Beat UI Configuration (`StoryUIConfig`):** `ui-config.ts` configures Desktop (`left`, `right`, `top`, `bottom`, `center`, and all 4 corners) and Mobile (`bottom`, `center`, `top`) card placement, `stageDim`, `entryFade`, `maxControls`, and pixel `offset`s for `attaches` and `callouts` without polluting `story.svelte.ts`.
- **Consistent Desktop & Mobile Modes (+ Dev-Only Site-Wide Switcher):** In production, the entire site automatically detects Desktop (`>= 920px`) vs. Mobile (`< 920px`) with zero preview chrome. In dev mode (`import.meta.env.DEV`), `src/routes/+layout.svelte` renders a site-wide `[ Desktop | Mobile ]` switcher (`setSiteLayoutModeContext`) so selecting `Mobile` switches **100% of the website** (`/`, `/tinkertales`, `/tinkertales/<slug>`, `/about`, top bar, `<Stage>`, `<Deck>`, cards, and footer) into a self-contained `412px` mobile pane, and selecting `Desktop` forces Desktop layout for testing on any device.

---

## Repository Directory Guide

- `src/lib/engine/` — Pure animation runtime split into `core/` (`math.ts`, `compile-batch.svelte.ts`, `param.svelte.ts`, `timeline.ts`, `scene.svelte.ts`, `camera.svelte.ts`), `shapes/` (`shape.svelte.ts`, `curve.svelte.ts`, `surface.svelte.ts`, `shapes.svelte.ts`, `actor.svelte.ts`, `formula.svelte.ts`, `glyph-path.ts`), `motion/` (`motion.ts`, `rate-functions.ts`), and `render/` (`webgl-renderer.ts`).
- `src/lib/story/` — Pure-TS `defineStory` contract and Tinker target validator.
- `src/lib/ui/` — Web UI player split into `components/` (11 `.svelte` components: `<StoryPlayer>`, `<Deck>`, `<Stage>`, `<Beat>`, `<DockRight>`, `<Scrubber>`, etc.), `core/` (`deck-context.ts`, `deck-sync.svelte.ts`, `scroll-phases.ts`), and `theme/` (`palette.ts`, `typography.css`).
- `src/lib/vite-formula-plugin.ts` — Build-time & dev-HMR MathJax LaTeX-to-contour Vite plugin.
- `src/routes/+page.svelte` — Landing page featuring an interactive Riemann zeta critical-line stage.
- `src/routes/tinkertales/` — Tinkertales catalog page (`+page.svelte`), folder convention blueprint ([`DESIGN.md`](./src/routes/tinkertales/DESIGN.md)), and canonical home for all interactive story animations (`src/routes/tinkertales/<slug>/`), each containing a block-diagram `DESIGN.md`, detailed `README.md`, `scene.svelte.ts`, `story.svelte.ts`, `ui-config.ts`, and `+page.svelte` (starting with [`src/routes/tinkertales/engine/`](./src/routes/tinkertales/engine/README.md)).
- `scripts/code_quality.sh` — Single-command code cleaner and quality pipeline (prunes empty `src/` & `tests/` dirs, formats with Prettier, and runs `format:check`, `svelte-check`, `knip`, `npm test`, and `npm run build`).
- `docs/daily-logs/` — Date-stamped daily engineering logs (`2026-11-30.md` onward) + `README.md` index.
- `tests/` — `verify-engine.mjs` (AST 3-layer boundary enforcement + seek-determinism suite) and `runes-probe.svelte.ts`.
