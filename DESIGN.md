# Tinkertelling — Architecture & Design

**Tinkertelling** strictly separates **1. Engine (`$lib/engine`)**, **2. Story (`$lib/story` + `story.svelte.ts`)**, and **3. Viewer / UI (`$lib/ui` Web Player today · Video Renderer later)**.

---

## 1. System Block Diagram

```text
  [Three.js]      [Anime.js]   [MathJax]
       ▲               ▲           ▲
       └───────────────┼───────────┘
                       │
┌──────────────────────┴───────────────────────────────────────────────────┐
│ 1. ENGINE  ($lib/engine)                 [Pure math & animation runtime] │
│                                                                          │
│ • Built-in Shapes (Point, Curve, Polygon, Axes, Surface, Solid, Formula) │
│ • Custom Object kit: Actor (multi-part SVG Curves, Group joints, attach) │
│ • Motions (draw, morph, rotate, ...) + Camera + Param + scene.seek(ms)   │
└──────────────────────────────────────▲───────────────────────────────────┘
                                       │ uses ONLY $lib/engine (0 UI / 0 DOM)
┌──────────────────────────────────────┴───────────────────────────────────┐
│ 2. STORY  ($lib/story + tinkertales/<slug>/) [Pure TS — authored ONCE]   │
│                                                                          │
│ • Objects: custom Actors (human, animal, computer, ...) + math Shapes    │
│ • Choreography: Beat 1 ──► Beat 2 ──► ... ──► Beat N (order & motions)   │
│ • Script & Metadata: beat narrative, on-stage callouts, Tinker Params    │
└──────────────────┬───────────────────────────────────────┬───────────────┘
                   │                                       │
     seen in Web   ▼                         seen as Video ▼  (later)
┌──────────────────────────────────────┐   ┌───────────────────────────────┐
│ 3A. WEB UI  ($lib/ui)                │   │ 3B. VIDEO RENDERER  (future)  │
│     [Interactive browser player]     │   │     [Headless 60fps exporter] │
│                                      │   │                               │
│ • Typography (ui/typography.css)     │   │ • Steps scene.seek(frameMs)   │
│ • Scroll / Scrub / Tinker sliders    │   │ • Auto-plays beats + scripted │
│   [Card ──► Animation ──► Tinker]    │   │   Param sweeps + voiceover    │
│                                      │   │                               │
│  ┌────────────────┬────────────────┐ │   │  ┌─────────────┬────────────┐ │
│  │ DESKTOP        │ MOBILE         │ │   │  │ 16:9        │ 9:16       │ │
│  │ (>= 920px)     │ (< 920px)      │ │   │  │ Landscape   │ Vertical   │ │
│  │ Side/corner    │ Burger nav +   │ │   │  │ (YouTube)   │ (Shorts)   │ │
│  │ cards & dock   │ 1 bottom col   │ │   │  └─────────────┴────────────┘ │
│  └────────────────┴────────────────┘ │   └───────────────────────────────┘
└──────────────────────────────────────┘
```

---

## 2. Core Boundaries

| Layer | Folder | Owns | Does NOT Know About |
| :--- | :--- | :--- | :--- |
| **1. Engine** | `src/lib/engine/` | Anime.js v4 `Timeline` compiler, `Scene.seek(ms)`, `Param` + `applyBeatParams`, `Camera`, `Shape` / `Group`, custom `Actor` (`fromSVG`, `joint`, `part`, `defineAnchor`, `anchor`), `Curve` / `Surface` / `Solid` / `Formula` / `LiveNumber`, motion verbs, and pure Three.js `mountSceneWebGL`. | `.svelte` files, DOM/HTML, CSS, fonts (`@fontsource`, `--font-*`), `isMobile`, card zones, or UI controls. |
| **2. Story** | `src/lib/story/` + `story.svelte.ts` | Pure-TS `defineStory(...)` contract pairing a `Scene` with ordered `beats` (`section`, `title`, `prose`, `code`, `tinker` `Param` controls + per-beat `carryOver`) and semantic `attaches` / `callouts`. | `.svelte` markup, CSS, fonts, `window`/`document`, pixel offsets, screen card zones, or Three.js buffers. |
| **3. Web UI** | `src/lib/ui/` + `ui-config.ts` | Typography (`src/lib/ui/typography.css`: IBM Plex Sans + IBM Plex Mono), CSS `Palette` resolution, per-beat Beat & Tinker card configuration (`StoryUIConfig`: all 9 Desktop zones, Mobile zones, `enabled`, `stageDim`, `entryFade`, `maxControls`), Desktop (`>= 920px`) vs. Mobile (`< 920px`) layout, `<StoryPlayer>`, `<Deck>`, `<Beat>`, `<DockRight>`, `<Scrubber>`, `<StageAttach>`, and `<Callout>`. | Tale-specific math, shapes, or story prose. |

---

## 3. Core Engine Interfaces (`src/lib/engine/`)

1. **`Scene` & Anime.js v4 `Timeline` (`scene.svelte.ts`, `timeline.ts`)**
   - Beats are keyed by unique string `id` (`scene.beat('torus', { label, weight, params, cues })`).
   - During `build()`, the compiler seeks the in-progress timeline to `localStartMs` before resolving dynamic `props()` and promotes scalar numeric targets to explicit `[fromAtStart, to]` tuples — ensuring `forward === backward === direct` seek determinism.
   - Active beat interval is `[startMs, endMs)` for `0 .. N-2` and closed `[startMs, durationMs]` on the final beat, with `settledMs` marking where each beat's animations finish.
   - `scene.tickIdle(wallSec)` provides a separate ambient wall-clock channel while paused; `seek(ms)` resets `beatIdleSec` to `0` and replays `onIdle(0, 0)` whenever idle was active.
2. **`Param` (`param.svelte.ts`)**
   - Stage state is a pure function of `(timeMs, params)`.
   - `scene.applyBeatParams(beatIndex, weight)` blends or resets beat-scoped overrides cleanly across shared continuous and discrete `Param`s.
3. **`Shape`, `Group` & `Actor` (`shape.svelte.ts`, `actor.svelte.ts`)**
   - Separates lifecycle `presence` (`0..1`) from material `opacity` (`0..1`), composing parent transforms, `worldScale`, `warp` (with damped Newton-Raphson `invertWarp3D` for placement), and `activeClipPlanes` at read time.
   - Each `rotate()`, `pulse()`, `scaleTo()`, and `wiggle()` step resolves its pivot dynamically at step start (`stepStartAbout()` / `reanchorStepPivot()`), keeping stationary `Group` siblings non-sliding.
   - `Actor` extends `Group` with named `parts`, articulated `joint(name, localPivot, ...children)` hinges, `defineAnchor` / `anchor(name)`, and `Actor.fromSVG(name, svgParts)` for custom characters, animals, computers, and instruments.
   - Colors use semantic `ColorRole`s (`'ink' | 'paper' | 'muted' | 'accent' | 'secondary' | 'tertiary' | 'positive' | 'danger'` plus custom `ROLE_PRESETS` / `Scene.roles`) — zero CSS/hex literals in `engine/`.
4. **Morphable Geometry & Math Typesetting (`curve.svelte.ts`, `surface.svelte.ts`, `shapes.svelte.ts`, `formula.svelte.ts`)**
   - **`Curve`:** Multi-piece `PathSet` (`1 → N` / `N → 1`) with per-form caches, concave ear-clipped fills, and power-of-two `InstancedInterleavedBuffer` capacity.
   - **`Surface` & `Solid`:** Morphable `U × V` grids, all 5 `PLATONIC_SOLIDS` + `dualPolyhedron`, origami `fold` (`-1..0..1`), face `explode`, wireframe crossfade, and GPU `clipPlane` slicing.
   - **`Formula` & `LiveNumber`:** Build-time MathJax Computer Modern glyph contours compiled into engine `Curve`s (`1 em = 0.38` stage units, `stageSpace` / `screenFacing`, accessible MathML) and jitter-free tabular `LiveNumber`s.
5. **`Camera` & `mountSceneWebGL` (`camera.svelte.ts`, `webgl-renderer.ts`)**
   - Device-blind perspective camera fitting `(width, height, safeInsets)` via `pixelsPerUnit` and `frameCamera(targets)`, paired with framework-agnostic Three.js `mountSceneWebGL`.

---

## 4. Review & Change Discipline

1. **Design-First Assessment:** Never apply review bullets blindly at face value. Evaluate every item against the 3-layer architecture (`$lib/engine` · `$lib/story` · `$lib/ui`), deterministic `seek(ms)` invariants, and explicit user decisions.
2. **Protect Layer Purity:** Reject or relocate any suggestion that leaks Web UI concerns (fonts, CSS, `isMobile`, card corners, slider layout) into `$lib/engine` or `$lib/story`.
3. **Call-Site Audit on Semantic Changes:** Whenever an engine primitive's transform/coordinate behavior is adjusted, audit every call-site across `src/` and lock the expected stage coordinates down in `tests/verify-engine.mjs`.

---

## 5. Verification Commands (`npm test` enforces all 3 layer boundaries)

```sh
npm test         # 3-layer boundary check, font isolation in $lib/ui, Actor + 42-checkpoint seek determinism
npm run check    # SvelteKit + TypeScript strict check
npm run build    # Production static build
npm run dev      # Local dev server on http://localhost:5200
```
