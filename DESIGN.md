# Tinkertelling — Architecture & Design

**Tinkertelling** strictly separates **1. Engine (`$lib/engine`)**, **2. Story (`$lib/story` + `tinkertales/<slug>/`)**, and **3. Viewer / UI (`$lib/ui` Web Player today · Video Renderer later)**.

---

## 1. System Block Diagram

```text
                        [Three.js]      [Anime.js]      [MathJax]
                             ▲               ▲              ▲
                             └───────────────┼──────────────┘
                                             │
┌────────────────────────────────────────────┴─────────────────────────────────┐
│ 1. ENGINE  ($lib/engine)                 [Pure math & animation runtime]     │
│                                                                              │
│ • Built-in Shapes (Point, Curve, Polygon, Axes, Surface, Solid, Formula)     │
│ • Custom Object kit: Actor (multi-part SVG Curves, Group joints, attach)     │
│ • RenderTier ('mobile' | 'desktop' | 'video') ◄── set by active Viewer       │
│     - Owns default fallback transitions when no custom morph is authored     │
│     - Executes artist-authored custom morphs & per-tier overrides            │
│ • Motions (draw, morph, rotate, ...) + Camera + Param + scene.seek(ms)       │
└────────────────────────────────────────────▲─────────────────────────────────┘
                                             │ uses ONLY $lib/engine (0 UI / 0 DOM)
┌────────────────────────────────────────────┴─────────────────────────────────┐
│ 2. STORY  ($lib/story + tinkertales/<slug>/)       [Pure TS — authored ONCE] │
│                                                                              │
│ • scene.svelte.ts (+ tale geometry helpers):                                 │
│     - Custom complex story geometry, Actors, procedural forms & morphs       │
│     - Default transition? ──► Omit custom morph; Engine tier fallback runs   │
│     - Hero morph?         ──► Artist authors morph geometry & optional       │
│                               per-tier tuning ({ tiers, samplesByTier }      │
│                               or tier-aware scene choreography)              │
│ • story.svelte.ts: Beat narrative hooks, Tinker Params, attaches, callouts   │
│                                                                              │
│ * Note: src/routes/engine/ is an interactive API reference example story,    │
│   not the limit of custom geometry or story choreography.                    │
└───────────────────┬──────────────────────────────────────────┬───────────────┘
                    │ tier = 'mobile' | 'desktop'              │ tier = 'video'
      seen in Web   ▼                            seen as Video ▼  (later)
┌────────────────────────────────────────┐   ┌─────────────────────────────────┐
│ 3A. WEB UI  ($lib/ui + ui-config.ts)   │   │ 3B. VIDEO RENDERER  (future)    │
│     [Interactive browser player]       │   │     [Headless 60fps exporter]   │
│                                        │   │                                 │
│ • Typography (ui/typography.css)       │   │ • Sets tier = 'video'           │
│ • Scroll / Scrub / Tinker sliders      │   │ • Steps scene.seek(frameMs)     │
│   [Card ──► Animation ──► Tinker]      │   │ • Auto-plays beats + scripted   │
│                                        │   │   Param sweeps + voiceover      │
│  ┌──────────────────┬────────────────┐ │   │  ┌─────────────┬──────────────┐ │
│  │ DESKTOP          │ MOBILE         │ │   │  │ 16:9        │ 9:16         │ │
│  │ (>= 920px)       │ (< 920px)      │ │   │  │ Landscape   │ Vertical     │ │
│  │ Side/corner      │ Burger nav +   │ │   │  │ (YouTube)   │ (Shorts)     │ │
│  │ cards & dock     │ 1 bottom col   │ │   │  └─────────────┴──────────────┘ │
│  └──────────────────┴────────────────┘ │   └─────────────────────────────────┘
└────────────────────────────────────────┘
```

---

## 2. Core Boundaries & `RenderTier` Contract (Approved Product Decision)

```text
                  RenderTier = 'mobile' | 'desktop' | 'video'
                  ───────────────────────────────────────────
                  Set by the Viewer (Web UI or Video Exporter).
                  Decouples stories from DOM/pixels while scaling compute budget:

                        ┌─► 'mobile'  (tight real-time phone budget)
                        │     • Engine default : lightweight glide / crossfade (<= 48 pts)
                        │     • Artist option  : bespoke lightweight morph
                        │
  Viewer sets ──────────┼─► 'desktop' (60fps browser GPU budget)
  scene.setRenderTier() │     • Engine default : real-time contour morph (96 pts)
                        │     • Artist option  : richer custom morph
                        │
                        └─► 'video'   (offline render — zero frame-time limit)
                              • Engine default : high-density exact morph (>= 128 pts)
                              • Artist option  : full cinematic custom morph
```

| Layer | Folder | Owns | Does NOT Know About |
| :--- | :--- | :--- | :--- |
| **1. Engine** | `src/lib/engine/` | Anime.js v4 `Timeline` compiler, `Scene.seek(ms)`, `RenderTier` (`'mobile' \| 'desktop' \| 'video'`) default fallbacks & per-tier overrides, `Param` + `applyBeatParams`, `Camera`, `Shape` / `Group`, custom `Actor` (`fromSVG`, `joint`, `part`, `defineAnchor`, `anchor`), `Curve` / `Surface` / `Solid` / `Formula` / `LiveNumber`, motion verbs, and pure Three.js `mountSceneWebGL`. | `.svelte` files, DOM/viewport globals, CSS, pixel breakpoints, fonts (`@fontsource`, `--font-*`), `isMobile` layout branches, card zones, or UI controls. |
| **2. Story** | `src/lib/story/` + `tinkertales/<slug>/` | Custom complex tale geometry & morph choreography (`scene.svelte.ts` + tale helpers) and pure-TS `defineStory(...)` (`story.svelte.ts`) pairing a `Scene` with ordered `beats` (`section`, `title`, `prose`, `code`, `tinker` `Param` controls) and semantic `attaches` / `callouts`. | `.svelte` markup, CSS, fonts, `window`/`document`, pixel offsets, screen card zones, or Three.js buffers. |
| **3. Web UI** | `src/lib/ui/` + `ui-config.ts` | Typography (`src/lib/ui/typography.css`: IBM Plex Sans + IBM Plex Mono), CSS `Palette` resolution, per-beat Beat & Tinker card configuration (`StoryUIConfig`: all 9 Desktop zones, Mobile zones, `enabled`, `stageDim`, `entryFade`, `maxControls`), Desktop (`>= 920px`) vs. Mobile (`< 920px`) layout, `<StoryPlayer>`, `<Deck>`, `<Beat>`, `<DockRight>`, `<Scrubber>`, `<StageAttach>`, and `<Callout>`. | Tale-specific math, shapes, or story prose. |

---

## 3. Core Engine Interfaces (`src/lib/engine/`)

1. **`Scene` & Anime.js v4 `Timeline` (`scene.svelte.ts`, `timeline.ts`)**
   - Beats are keyed by unique string `id` (`scene.beat('torus', { label, weight, params, cues })`).
   - During `build()`, the compiler seeks the in-progress timeline to `localStartMs` before resolving dynamic `props()` and promotes scalar numeric targets to explicit `[fromAtStart, to]` tuples — ensuring `forward === backward === direct` seek determinism.
   - Active beat interval is `-1` before Beat `0`'s `startMs`, half-open `[startMs, endMs)` for `0 .. N-2`, and closed `[startMs, durationMs]` on the final beat, with `settledMs` marking where each beat's animations finish.
   - `scene.tickIdle(wallSec)` provides a separate ambient wall-clock channel (`beatIdleSec`) while settled; `seek(ms)` resets `beatIdleSec` to `0` and replays `onIdle(0, 0)` whenever idle was active.
   - `scene.setRenderTier(tier)` (`'mobile' | 'desktop' | 'video'`) lets any viewer select the active compute/fidelity tier without introducing DOM or CSS viewport concepts into `$lib/engine` or `$lib/story`.
2. **`Param` (`param.svelte.ts`)**
   - Stage state is a pure function of `(timeMs, params, renderTier)`.
   - `scene.applyBeatParams(beatIndex, weight)` blends or resets beat-scoped overrides cleanly across shared continuous and discrete `Param`s.
3. **`Shape`, `Group` & `Actor` — Pivot Law (`shape.svelte.ts`, `actor.svelte.ts`)**
   - Separates lifecycle `presence` (`0..1`) from material `opacity` (`0..1`), composing parent transforms, `worldScale`, `warp` (with damped Newton-Raphson `invertWarp3D` for placement), and `activeClipPlanes` at read time.
   - **Pivot & Rest-Scale Rule (Single Shapes vs. `Group`s):** Every `Shape` / `Group` latches its build-time resting scale `s0` (`1` unless pre-scaled via `scaleBy` / `fitTo` / `{ scale: s0 }`, falling back to `1` when initialized collapsed at `{ scale: 0 }`). `growFrom(shape)` starting from `scale ≈ 0` grows back to `s0` (not a hardcoded `1`). Unless an explicit `pivot` (`shape.setPivot(pt)`) or step-scoped `{ about }` (`rotate(shape, angle, { about })`) is supplied:
     - **Single `Shape` (`Curve`, `Surface`, `Point`, `Solid`):** Both `scale` and `rotate` track the shape's **live geometric center** across any ordering of `morph`, `scaleTo`, and `rotate` (before, during, or after a morph).
     - **`Group` / `Actor`:** Both `scale` and `rotate` capture one constant `Vec3` pivot when the `Group` leaves its rest state (`scale != s0` or net timeline `rotSteps != I`) and hold that exact `Vec3` until the `Group` returns to `s0` / its starting orientation (including `scaleTo(0) → growFrom(group)`), where `(s0 − s1) + (s1 − s0) = 0` cancels the excursion to `0` with zero residual drift and releases the pivot. Note that on a pre-scaled `g.scale = s0 != 1` group, `scaleTo(1)` is a `1 / s0` zoom around the children's live visible center rather than the `s0` rest pose. Per-frame cost is strictly `O(1)` per child (`O(N)` total across large 77-glyph `Formula`s), and stationary siblings never slide when another sibling moves or morphs inside a scaled or rotated `Group`.
       - Self-closing return-wave verbs (`pulse`, `wiggle`, `indicate`) on a `Group` oscillate around the step-start center (`returnToStart = true`) without capturing or modifying active excursion pivots.
       - An explicit orbital `rotate(group, angle, { about })` swings the `Group` around `{ about }` and clears any prior default rotation excursion, so a subsequent default `rotate(group, -angle)` pivots in place around the `Group`'s new post-orbital center (staying at the orbited position rather than swinging back around `{ about }`).
   - `Actor` extends `Group` with named `parts`, articulated `joint(name, localPivot, ...children)` hinges, `defineAnchor` / `anchor(name)`, and `Actor.fromSVG(name, svgParts)` for custom characters, animals, computers, instruments, and composite story rigs.
   - Colors use semantic `ColorRole`s (`'ink' | 'paper' | 'muted' | 'accent' | 'secondary' | 'tertiary' | 'positive' | 'danger'` plus custom `ROLE_PRESETS` / `Scene.roles`) — zero CSS/hex literals in `engine/`.
4. **Morphable Geometry & Math Typesetting (`curve.svelte.ts`, `surface.svelte.ts`, `shapes.svelte.ts`, `formula.svelte.ts`)**
   - **`Curve`:** Multi-piece `PathSet` (`1 → N` / `N → 1`) with per-form metadata & resampled caches, congruent affine fast-paths, concave ear-clipped fills, and power-of-two `InstancedInterleavedBuffer` capacity. Default fallbacks scale by `RenderTier` (`'crossfade'` glide-fade default on `'mobile'` `transformMatching` at `<= 48` pts, `96`-pt real-time `'morph'` on `'desktop'`, `>= 128`-pt corner-preserving `'morph'` on `'video'`), while artists author bespoke morphs and `{ tiers, samplesByTier }` overrides in each tale's `scene.svelte.ts`.
   - **`Surface` & `Solid`:** Morphable `U × V` grids, all 5 `PLATONIC_SOLIDS` + `dualPolyhedron`, origami `fold` (`-1..0..1`), face `explode`, wireframe crossfade, and GPU `clipPlane` slicing.
   - **`Formula` & `LiveNumber`:** Build-time MathJax Computer Modern glyph contours compiled into engine `Curve`s (`1 em = 0.38` stage units, `stageSpace` / `screenFacing`, accessible MathML) and jitter-free tabular `LiveNumber`s.
5. **`Camera` & `mountSceneWebGL` (`camera.svelte.ts`, `webgl-renderer.ts`)**
   - Device-blind perspective camera fitting `(width, height, safeInsets)` via `pixelsPerUnit` and `frameCamera(targets)`, paired with framework-agnostic Three.js `mountSceneWebGL`.
   - **`frameCamera` rule:** `frameCamera(targets)` frames `targets`' resting bounds at the start of the `frameCamera` tween (ignoring transient `growFrom` / `fadeIn` entrance pinches and shifts across `targets`, their descendants, and their `Group` ancestors). Pass an explicit destination `Bounds3D` box when moving a target and following it to its destination in the same `play()` step.

---

## 4. Review & Communication Discipline

1. **Block Diagrams Over Essays:** Always explain architecture, data flow, and coordinate/design trade-offs with concise ASCII block diagrams and tables — never walls of prose.
2. **Design-First Assessment & Zero Churn:** Never apply review bullets blindly at face value, and never churn working code once all gates pass and `DESIGN.md` defines a coherent contract. Pick the single most robust, consistent design choice, lock it in `DESIGN.md` + tests once, and **reject** nitpicks, file-shuffling refactors, and speculative edge-case rewrites directly without bouncing `"Apply?"` back to the user.
3. **World-Space `(center, span)` Proof on Every Transform Claim:** Before accepting any transform/pivot/morph review probe as a bug, compute the actual rendered stage `(center, width/height)` at each step (never trust raw local-coordinate assertions or mistake `scale = 1` for the rest pose of a pre-scaled `scale = s0` group).
4. **Protect Layer Purity:** Reject or relocate any suggestion that leaks Web UI concerns (fonts, CSS, `920px` breakpoints, `isMobile` layout branches, card corners, slider layout) into `$lib/engine` or `$lib/story`.
5. **Call-Site Audit on Semantic Changes:** Whenever an engine primitive's transform/coordinate behavior is genuinely changed, audit every call-site across `src/` and lock the expected stage coordinates down in `tests/verify-engine.mjs`.

---

## 5. Verification Commands (`npm test` enforces all 3 layer boundaries)

```sh
npm run format:check # Prettier code-style verification
npm run check        # SvelteKit + TypeScript strict check + Knip dead-code check
npm test             # 3-layer boundary check, font isolation in $lib/ui, Actor + multi-checkpoint seek determinism sweep
npm run build        # Production static build
npm run dev          # Local dev server on http://localhost:5200
```
