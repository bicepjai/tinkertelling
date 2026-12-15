# Tinkertelling — Agent Authoring Contract (`AGENTS.md`)

> **READ THIS FIRST BEFORE WRITING ANY TINKERTALE OR LESSON CODE.**
> Tinkertelling is split into three strict layers — **`$lib/engine`** (pure animation runtime), **`$lib/story`** (pure-TS Story contract, Web & Video ready), and **`$lib/ui`** (Web UI player, typography, & Desktop/Mobile layout). **`npm test` automatically enforces these boundaries and will fail if you bypass them.**

---

## 1. Hard Rules for Lesson / Tinkertale Agents

1. **Respect the 3-Layer Split (`$lib/engine` · `$lib/story` · `$lib/ui`):**
   - **NEVER** `import * as THREE from 'three'`, `import ... from 'animejs'`, or install third-party graphics/animation/charting packages inside `src/routes/`.
   - **NEVER** create `<canvas>`, raw geometric `<svg>`, `requestAnimationFrame` loops, `setInterval`, or custom CSS `@keyframes` to animate lesson math.
   - **NEVER** put CSS, fonts (`@fontsource`, `--font-*`), `isMobile` checks, or UI card placement inside `src/lib/engine/` or `story.svelte.ts` — all typography, palettes, and Desktop (`>= 920px`) vs. Mobile (`< 920px`) layout live strictly in `src/lib/ui/`.
   - **NEVER** modify `src/lib/engine/`, `src/lib/story/`, or `src/lib/ui/` when asked to write a Tinkertale unless the user explicitly asks to extend them.
2. **Zero Hardcoded Colors in `scene.svelte.ts`:**
   - **NEVER** use hex strings (`'#ffbe3b'`), `rgb(...)`, or `hsl(...)` in `scene.svelte.ts`.
   - Always use one of the 8 built-in semantic `ColorRole`s (`'ink' | 'paper' | 'muted' | 'accent' | 'secondary' | 'tertiary' | 'positive' | 'danger'`) — or register named theme-aware custom roles in `[0..1]` RGB via `new Scene({ roles: { harmonic3: { dark: [0.76, 0.52, 0.99], paper: [0.49, 0.13, 0.81] } } })`.
   - Smoothly animate color transitions with `recolor(shape, 'danger')` or `indicate(shape, 'accent')`.
3. **100% Scrub-Determinism (`forward === backward === direct`):**
   - A reader can scroll forward, scroll backward, drag the scrubber, click beat ticks, or tinker with sliders in any order.
   - Any `shape.addUpdater((self, sceneTimeSec) => ...)` MUST be a **pure function** of `(sceneTimeSec, param.value)` — **NEVER** accumulate mutable frame-to-frame state (`angle += 0.02` is forbidden; write `angle = sceneTimeSec * 0.8` or use `scene.onIdle((beatIdleSec) => shape.setIdleRotation(...))`).
4. **One Continuous Visual Story & Single-Focus NYT Rhythm:**
   - Each beat flows through `[ Beat Card (hook) ] ──► [ Scroll-Driven Animation ] ──► [ Tinker Phase (if beat has params) ]` with an overlapping `150px` scroll-driven unwind. **Scroll is the single driver of every frame.**
   - **`<Beat>` prose is an attention hook, never a caption:** Keep `<Beat>` cards short (2–4 sentences) framing the question, intuition, or real historical paper/authors. **NEVER** point at shapes on screen in `<Beat>` prose (no *"this circle"*, *"the red line"*, *"above"*); draw all mid-animation explanations directly on the stage with `Arrow`, `Callout`, `Formula`, and `LiveNumber`.
   - **Tinker controls & Beat cards are independently settable per beat (`$lib/ui` `StoryUIConfig`):** Every `TinkerControl` in `story.svelte.ts` is scoped to objects visible at that beat's settled end frame (`effectiveOpacity > 0.01`, inside the viewport, and clear of the Tinker card at `1280×720` Desktop and `390×844` Mobile). All visual card layout (`card: { place?, mobilePlace?, stageDim?, enabled? }`, `tinker: { place?, mobilePlace?, entryFade?, maxControls? }`, and overlay pixel `offset`s) lives strictly in `$lib/ui` (`ui-config.ts` / `<StoryPlayer ui={...} />`), never in `story.svelte.ts` or `scene.svelte.ts`.
   - Transform existing shapes across beats (`morph`, `replace`, `transformMatching`, `saveState` / `restore`) rather than wiping the screen and spawning unrelated diagrams on every beat.
   - **Never** mention third-party implementation libraries (`Three.js`, `Anime.js`, `WebGL`, `Mobject`, `VMobject`) in `<Beat>` cards. Follow `.claude/tropes.md` if present for writing tone and prose quality.
5. **Motivated Moves & Zero UI/Story Slop:**
   - **Every camera move and motion verb must be mathematically motivated:** Only pitch, yaw, zoom, or animate with `moveCamera`, `frameCamera`, `rotate`, `wiggle`, `flash`, or `onIdle` when revealing real geometry or a state transition (e.g., pitching into 3D as a 1D curve extrudes into a surface). Never add unmotivated camera orbits or `wiggle()` flourishes just to make a beat look busy.
   - **Do NOT cargo-cult `/tinkertales/engine`'s API furniture into real `/tinkertales/<slug>` Tinkertales:** `/tinkertales/engine` (`src/routes/tinkertales/engine/story.svelte.ts`) displays `code` pills and API-list `section` headers *only* because it is the interactive API reference. In real Tinkertales:
     - Leave `code` unset on beats (typeset all equations directly on the stage via `Formula(String.raw\`...\`)`).
     - Leave `tinkerPrompt` unset whenever slider/toggle labels already speak for themselves; include `tinkerPrompt` only when posing a genuine "what-if" question or invariant test.
     - Use `section` / `kicker` only for real historical or structural context (e.g., `"Riemann · 1859"`), never decorative monospace eyebrows, fake telemetry badges, emojis, or UI-chrome narration.
6. **Assess Reviews Against `DESIGN.md` / `README.md`, Reject Churn & Communicate via Block Diagrams (Never Essays):**
   - **Block diagrams over essays:** Always explain architecture, coordinate math, and review assessments with concise ASCII block diagrams and tables — never walls of prose. Also keep every `DESIGN.md` (`DESIGN.md`, `src/lib/{engine,story,ui}/DESIGN.md`, `src/routes/tinkertales/DESIGN.md`, `src/routes/tinkertales/<slug>/DESIGN.md`) strictly 100% ASCII block diagrams (detailed written prose belongs in `README.md`).
   - **Zero churn — commit to one robust design & reject nitpicks directly:** When given a review, **do NOT blindly execute bullets or bounce non-bug churn back to the user**. Weigh every item against [`DESIGN.md`](./DESIGN.md), [`README.md`](./README.md), [`CLAUDE.md` §2](./CLAUDE.md) (Settled Decisions table), the 3-layer separation (`$lib/engine/{core,shapes,motion,render}` · `$lib/story` · `$lib/ui/{components,core,theme}`), existing test invariants, and explicit product decisions (`RenderTier` in `$lib/engine`, `src/lib/engine/DESIGN.md §4` single-shape live-center & `GroupExcursion` rest-scale `s0` pivot law, Beat section headers, fonts strictly in `$lib/ui`, dev-only site-wide `[ Desktop | Mobile ]` preview in `+layout.svelte` with intentional `@media` `vw` vs. `[data-preview-mode='mobile']` fixed-`rem` CSS). Once `./scripts/code_quality.sh` passes and the design rule is coherent, reject file-shuffling refactors, cosmetic nits, and speculative edge-case rewrites outright.
   - **Verify every transform claim in world/stage `(center, span)` & check DOM/observer ordering first:** Never accept a transform, pivot, or morph "bug" probe from local-coordinate assertions alone — compute the actual visible stage `(center, width/height)` at each step before classifying it (e.g., scaling a pre-scaled `g.scale = 0.5` group to `scale = 1` is a `2×` zoom around its visible center, not its `0.5` rest pose), and check `ResizeObserver` / effect ordering before accepting UI "simplifications".
   - Accept only proven bugs or race-free structural simplifications, **push back explicitly** on anything that blurs layer boundaries or churns working code, and audit every existing call-site whenever a primitive's behavior genuinely changes.

---

## 2. Complete `$lib` Public API Reference

See [`src/routes/tinkertales/engine/scene.svelte.ts`](./src/routes/tinkertales/engine/scene.svelte.ts), [`src/routes/tinkertales/engine/story.svelte.ts`](./src/routes/tinkertales/engine/story.svelte.ts), [`src/routes/tinkertales/engine/ui-config.ts`](./src/routes/tinkertales/engine/ui-config.ts), and [`src/routes/tinkertales/engine/+page.svelte`](./src/routes/tinkertales/engine/+page.svelte) for a working reference exercising the full API.

### A. Core Scene, Beats & Parameters (`$lib/engine`)
| API | Usage |
| :--- | :--- |
| `new Scene({ title, frameWidth?, frameHeight?, camera?, defaults?, roles?, renderTier? })` | Root lesson scene, deterministic timeline clock, viewer `RenderTier` (`'mobile' \| 'desktop' \| 'video'`), & optional custom `ColorRole`s. |
| `scene.add(...shapes)` | Registers top-level shapes/groups/actors on stage. |
| `scene.beat(id, { label?, weight?, params?, cues? })` | Opens a named timeline beat `[startMs, endMs)` (narrative & Tinker controls bind in `defineStory` via `$lib/story`). |
| `scene.play(...anims, { runTime?, rateFunc? }?)` | Schedules animations in parallel at the current cursor (`{ runTime }` overrides/scales child durations). |
| `scene.wait(seconds?)` | Holds stage state cleanly for `seconds` (default `0.45`). |
| `scene.moveCamera(pose, opts?)` | Returns an `AnimSpec` (pass to `scene.play(...)`) animating `{ x, y, z, yaw, pitch, zoom }`. |
| `scene.frameCamera(targets, { padding?, yaw?, pitch?, runTime? })` | Returns an `AnimSpec` (pass to `scene.play(...)`) framing `targets`' resting bounds at tween start inside the safe frustum (pass an explicit destination `Bounds3D` box when moving a shape and framing its destination in the same `play()`). |
| `scene.onIdle((beatIdleSec, dtSec) => ...)` | Pure ambient callback of `beatIdleSec` (`0` at `beatIdleSec = 0`, paired with `shape.setIdleRotation(axis, angle)`). |
| `new Param(initial, { label?, min?, max?, step?, unit?, discrete? })` | Reactive number (`param.value`, `param.animate.set(to, opts)`). Supports `'slider'`, `'toggle'` (`0..1`), and `'select'` in `tinker`. |

### B. Shapes, Groups & Coordinate Frames
| Shape / Helper | Usage |
| :--- | :--- |
| `Point(pos, { radius?, ring?, sphere3D?, at?, role?, key?, presence? })` | 2D crisp disc/ring or 3D lit sphere (`sphere3D: true`); `at: () => Vec3` binds reactively. |
| `Line(start, end, style?)` | Straight segment between `Vec3`, `Shape`, or `() => Vec3`. |
| `BendingArc(start, end, () => bend, style?)` | Segment (`bend = 0`) that continuously bends into an arc/circle (`bend = 1`). |
| `Circle(radius, style?)` / `RegularPolygon(sides, radius, style?)` | Closed circular / regular `n`-gon curves. |
| `Rectangle(width, height, style?)` / `Polygon(vertices, style?)` | Sharp-cornered closed polygonal curves (supports `fillOpacity` for concave/convex fills). |
| `Arrow(start, end, { headLength?, ...style })` | 3D/2D vector arrow with `attach('tip')`, `attach('start')`, `attach('mid')`. |
| `Brace(from, to, direction?, { buffPx?, role? })` | Screen-crisp curly brace with `attach('tip')` (alias `'cusp'`) for `<StageAttach of={brace} at="tip">`. |
| `AngleArc(vertex, rayA, rayB, { radius?, elbow?, ...style })` | Reactive circular angle arc or right-angle square (`elbow: true`), with `attach('mid')`. |
| `Trail((sceneTimeSec) => Vec3, { startSec?, windowSec?, samples? })` | Scrub-safe fading trajectory trail. |
| `Curve(() => PathInput, style?)` | Custom single or multi-piece (`PathPiece[]`) curve (`pointAt(t)`, `fillOpacity`, `strokeWidth`). |
| `Surface(() => Vec3[][], { wireframe?, showGridLines?, matte?, clipPlane? })` | Morphable `U × V` 3D surface (`planeGrid`, `sphereGrid`, `saddleGrid`, `sweptTubeGrid`). |
| `Solid(source, { explode?, fold?, wireframe?, clipPlane? })` | `'Tetrahedron' \| 'Cube' \| 'Octahedron' \| 'Dodecahedron' \| 'Icosahedron'` or custom `PolyhedronMesh`; `fold: -1..0..1` unfolds/folds origami nets; `dualPolyhedron(mesh)`. |
| `Group(...shapes)` | Read-time hierarchy (`arrange(dir, { buff, cols })`, `key` matching, inherited transforms/opacity/clip). |
| `Actor({ parts?, anchors? })` / `Actor.fromSVG(name, svgParts)` | Custom composite story object (human, animal, computer, instrument) with shared-bbox SVG normalization, `.part(key)`, nested `.joint(name, pivot, ...children, { parent? })`, `.defineAnchor(name, pt)`, and `.anchor(name)`. |
| `Axes({ xRange, yRange, xLength, yLength, origin })` | `toStage` / `fromStage`, `.plot(fn)`, `.areaUnder(fn, span)`, `.tangentLine(fn, x)`, `.dropLine(fn, x)`. |
| `NumberLine({ range, length, step, origin, arrows? })` | 1D coordinate line (`toStage`, `fromStage`, `pointAtValue(x)`, `ticks`). |
| `VectorField((p) => Vec3, { xRange, yRange, zRange?, step?, scale? })` | Reactive 2D/3D arrow lattice driven by any vector function. |
| `Formula(String.raw\`...\`, { partRoles?, screenFacing?, stageSpace?, scale?, role? })` | Build-time MathJax Computer Modern LaTeX stage shape (`1 em = 0.38` stage units across all formulas; `screenFacing: true` keeps constant screen size & draws on top; `stageSpace: true` pins coordinates to the safe 2D stage frame immune to camera pitch/zoom; hidden MathML exposed for screen readers). Unmarked glyphs get automatic `(symbol, occurrence)` keys (`A#1`, `2#1`) — note that twin symbols like a coefficient `2` and exponent `2` can pair across structural changes unless disambiguated with `\class{coef}{2}` / `\class{exp}{2}` (accessible via `formula.part('coef')`). Always pass a direct `String.raw\`...\`` literal; never alias `Formula` or build dynamic strings. |
| `LiveNumber(paramOrFn, { decimals?, showSign?, minIntegerDigits?, reserveSign?, screenFacing?, stageSpace?, role? })` | Reactive signed tabular number (`0.50 em` equal digit widths, pinned decimal point, zero jitter; compose beside a `Formula` inside `new Group(label, num, { screenFacing: true })` so both share one billboard anchor at any zoom). |
| `SpaceGrid({ span?, opacity?, ...style })` | Subtle 3D reference coordinate grid + XYZ axes. |
| **Pure Generators** | `linePoints`, `bendingArcPoints`, `circlePoints`, `regularPolygonPoints`, `polygonPoints`, `rectanglePoints`, `bezierPoints`, `svgPathPoints`, `planeGrid`, `sphereGrid`, `saddleGrid`, `sweptTubeGrid`, `PLATONIC_SOLIDS`, `dualPolyhedron`. |
| **Placement & State Methods on `Shape`** | `.moveTo(pt)`, `.shift(delta)`, `.scaleBy(k)`, `.nextTo(target, dir, buff)`, `.alignTo(target, dir)`, `.fitTo({ width, height })`, `.wrapAround(target, buff)`, `.warp(fn)`, `.setClipPlane(plane)`, `.setRole(role)`, `.attach(name, fn)`, `.saveState()`, `.animate.moveTo/shift/scaleTo/setOpacity/set`. |

### C. Motion Verbs & Rate Functions
| Verb | Usage |
| :--- | :--- |
| **Creation / Presence** | `draw(curve)`, `erase(curve)`, `drawThenFill(curve, fillOpacity)`, `write(formulaOrCurve, { lagRatio? })`, `fadeIn(shape, { shift? })`, `fadeOut(shape, { shift? })`, `growFrom(shape, origin?)` |
| **Transform & Style** | `morph(curveOrSurface, nextForm, { arcAngle?, tiers?, samplesByTier? })`, `replace(fromShape, toShape, opts?)`, `transformMatching(fromGroup, toGroup, { arcAngle?, keyMap?, tiers?, samplesByTier? })` *(retires `fromGroup` via `presence = 0` while children retain their own `presence`, so fading `fromGroup` back in restores its parts; defaults to `'crossfade'` glide on `'mobile'`, `'morph'` on `'desktop'`/`'video'`)*, `recolor(shape, toRole)`, `restore(shape, { state? })`, `rotate(shape, angleRad, { axis?, about? })`, `moveAlong(shape, curve)`, `setWireframe(surfaceOrSolid, wf)` |
| **Emphasis** | `pulse(shape, scaleFactor?)`, `indicate(shape, toRole?, scaleFactor?)`, `wiggle(shape, { angleRad?, nWiggles? })`, `flash(curve)` |
| **Composition** | `parallel(...anims)`, `sequence(...anims)`, `stagger(groupOrItems, buildFn, lagRatio?, opts?)`, plus `window: [start01, end01]` & `delay` on any motion |
| **Rate Functions** | `smooth` (default), `linear`, `doubleSmooth`, `rushInto`, `rushFrom`, `thereAndBack` |
| **Direction Constants** | `ORIGIN`, `UP`, `DOWN`, `LEFT`, `RIGHT`, `IN`, `OUT`, `PI`, `TAU`, `DEGREES` |

### D. Story Contract (`$lib/story`) & Web UI (`$lib/ui`)
- **`defineStory({ title, kicker?, scene, paperMix?, idle?, beats, attaches?, callouts? })`** (`$lib/story`): Pure TypeScript Story definition (zero Svelte/DOM/CSS/fonts/screen-zones) ready for both Web UI and future Video export.
- **`<StoryPlayer {story} ui={...} />`** (`$lib/ui`): Renders any `Story` interactively across Desktop (`>= 920px`) and Mobile (`< 920px`), with per-beat configurable Beat & Tinker cards (`StoryUIConfig`) and typography isolated in `src/lib/ui/theme/typography.css`.
- Low-level `$lib/ui` primitives (`<Deck>`, `<Beat>`, `<Stage>`, `<StageAttach>`, `<Callout>`) remain available when needed.

---

## 3. How to Add a New Story (`src/routes/tinkertales/<slug>/`)

```text
src/routes/tinkertales/<slug>/
├── DESIGN.md          ONLY ASCII block diagrams explaining the story arc, persistent morphing objects & Params
├── README.md          Detailed written story spec: historical/math intent, beat-by-beat narrative & Tinker goals
├── (optional) *.ts    Custom procedural geometry, point/grid generators & Actor rigs
├── scene.svelte.ts    ONLY $lib/engine — builds Shapes/Actors + bespoke morphs (or relies on Engine RenderTier defaults)
├── story.svelte.ts    ONLY $lib/story  — defineStory({ beats, attaches, callouts }) (0 Svelte · 0 DOM · 0 screen zones)
├── ui-config.ts       ONLY $lib/ui     — Desktop & Mobile Beat/Tinker card placement & pixel offsets
└── +page.svelte       <StoryPlayer {story} {ui} />
```

1. Create a folder in `src/routes/tinkertales/<slug>/`:
   - **`DESIGN.md`**: Pure ASCII block diagrams of the story's visual progression, persistent morphing objects/Actors, camera transitions, and Tinker parameters (zero prose essays).
   - **`README.md`**: Full written companion detailing the story's concept, historical papers/experiments, beat-by-beat breakdown, equations, and interactive Tinker goals.
   - **`scene.svelte.ts`** *(+ optional tale helper `.ts` files)*: Builds `Scene`, `Param`s, `Shape`s, custom `Actor`s, and `scene.beat(...)` / `scene.play(...)` steps using **ONLY `$lib/engine`**. When a transition needs a custom hero morph (or per-tier tuning via `{ tiers, samplesByTier }`), author it here; otherwise omit custom morph math and let `$lib/engine`'s active `RenderTier` (`'mobile' | 'desktop' | 'video'`) fallback run.
   - **`story.svelte.ts`**: Calls `defineStory(...)` from **`$lib/story`** pairing beats with narrative prose, `tinker` `Param` controls, `attaches`, and `callouts` (**zero `$lib/ui` / zero Svelte / zero screen zones**).
   - **`+page.svelte`** *(+ optional `ui-config.ts`)*: Thin wrapper importing `{ StoryPlayer } from '$lib/ui'` and mounting `<StoryPlayer {story} ui={...} />`.
2. Link the new story card on `src/routes/tinkertales/+page.svelte` (using `resolve('/tinkertales/<slug>')`).
3. Run `./scripts/code_quality.sh` (runs Prettier auto-format + `format:check` + `svelte-check` + `knip` + `npm test` + `npm run build` in one command) before finishing:
   ```sh
   ./scripts/code_quality.sh
   ```

---

## 4. Daily Engineering Logs (`docs/daily-logs/`)

- Maintain date-stamped daily activity logs at [`docs/daily-logs/YYYY-MM-DD.md`](./docs/daily-logs/README.md) (indexed in `docs/daily-logs/README.md`).
- Log all architectural decisions, engine/story/UI work, accepted bug fixes, rejected review churn, and open items in concise ASCII block diagrams + tables (never prose essays).
- Update today's `docs/daily-logs/YYYY-MM-DD.md` as work completes, and compile/finalize each day's log every night at **11:50 PM** (`50 23 * * *`).
