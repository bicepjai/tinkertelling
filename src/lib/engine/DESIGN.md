# `$lib/engine` — Animation Engine Design (`src/lib/engine/`)

> Parent blueprint: [`../../../DESIGN.md`](../../../DESIGN.md) · Detailed specs: [`../../../README.md`](../../../README.md)

## 1. Engine Folder Map

```text
  src/lib/engine/   (0 .svelte · 0 DOM/window · 0 CSS/hex · 0 fonts · 0 UI zones)
  │
  ├── index.ts                     Public barrel export for $lib/engine
  │
  ├── core/                        Clock, reactive signals, parameters & camera
  │   ├── math.ts                    Vec3, Quat, Bounds3D, ColorRole, Palette, ear-clipping
  │   ├── compile-batch.svelte.ts    SignalCell<T> + batched single-write seek() transactions
  │   ├── param.svelte.ts            Reactive Param (baseValue, tinker override, tinkerWeight 0..1)
  │   ├── timeline.ts                AnimSpec tree -> Anime.js v4 Timeline compiler
  │   ├── scene.svelte.ts            Scene, beat(), play(), wait(), seek(ms), tickIdle(), RenderTier
  │   └── camera.svelte.ts           Perspective Camera, SafeInsets, poseForTargets, frameCamera
  │
  ├── shapes/                      Scene graph nodes, primitives, Actors & Formulas
  │   ├── shape.svelte.ts            Shape base, Group, GroupExcursion, saveState, invertWarp3D
  │   ├── actor.svelte.ts            Actor (SVG multi-part normalization, nested joints, anchors)
  │   ├── curve.svelte.ts            Multi-piece PathSet Curve, tier cache, morph & affine glide
  │   ├── surface.svelte.ts          U x V 3D Surface, grid hash cache, Solid (Platonic + fold/explode)
  │   ├── shapes.svelte.ts           Point, Line, BendingArc, Circle, Polygon, Arrow, Brace,
  │   │                              AngleArc, Trail, Axes, NumberLine, VectorField, SpaceGrid
  │   ├── glyph-path.ts              SVG path d -> cubic Bezier contour sampler
  │   └── formula.svelte.ts          Formula (compiled MathJax glyphs) + tabular LiveNumber
  │
  ├── motion/                      Animation verbs & easing curves
  │   ├── motion.ts                  draw, write, growFrom, morph, replace, transformMatching,
  │   │                              rotate, restore, moveAlong, pulse, indicate, wiggle, stagger
  │   └── rate-functions.ts          smooth, linear, doubleSmooth, rushInto, rushFrom, thereAndBack
  │
  └── render/                      Three.js WebGL renderer
      └── webgl-renderer.ts          Framework-free Three.js mountSceneWebGL + GPU clipPlanes
```

## 2. Deterministic Compile & `seek(ms)` Clock

```text
  AUTHORING                       COMPILE (scene.build() — runs ONCE)
  ─────────                       ───────────────────────────────────
  scene.beat('b1')                for each play(...anims) in timeline order:
  scene.play(a, b, { runTime })     1. sort by compileOrder:
  scene.wait(0.45)                       0 = geometry/transforms
                                         1 = moveAlong (reads morphed path end)
                                         2 = frameCamera (reads resting bounds)
                                    2. #prepareCompileAt(startMs)
                                         ──► seeks in-progress Timeline + runs updaters
                                    3. resolve dynamic props() -> explicit [from, to]
                                    4. latch Shape.resolveRestScale() (s0) & excursions
                                    5. freeze Group.#cachedPivot & lock #built

  RUNTIME SEEK  (forward === backward === direct)
  ───────────────────────────────────────────────
  scene.seek(targetMs, { beatIndex, skipRefresh })
    │
    ├──► activeBeatIndex : -1 (ms < beat[0].startMs) | [startMs, endMs) | final <= endMs
    ├──► if idle was active & moved: reset idleRotAngle=0, replay onIdle(0,0)
    ├──► withCompileBatch():
    │       if backward jump: timeline.reset()
    │       timeline.seek(ms)          ──► commits each SignalCell at most ONCE
    └──► refresh()                     ──► runs pure shape.runUpdaters(sec, beatIdleSec)
```

## 3. `Param` Channels & Beat Unwind

```text
  Timeline Tween ──► param.baseValue ─────────┐
                                              ├──► lerp(baseValue, overrideValue, tinkerWeight)
  User Tinker    ──► param.overrideValue ─────┤             │
                                              │             ▼
  Scroll Phase   ──► param.tinkerWeight (0..1)┘        param.value  (discrete-snapped if select/toggle)
                       ├─ 1.0   in settled Tinker phase
                       ├─ 1..0  across 150px scroll unwind
                       └─ 0.0   outside beat (auto-clears overrideValue)
```

## 4. Transform Chain & Pivot Law (`Shape` vs. `GroupExcursion`)

```text
  LOCAL-TO-WORLD CHAIN (per Shape / Group node)
  ─────────────────────────────────────────────
  localPt
    ──► scale around localPivot (L) + currentScaleOffset()
    ──► base rotAngle around L
    ──► timeline rotSteps[i] around (step.about ?? L)
    ──► ambient idleRot around L
    ──► + position (x + shiftX, y + shiftY, z + shiftZ)
    ──► warpFn(p)
    ──► parent.transformPoint(...)

  SINGLE LEAF SHAPE (Curve, Surface, Point, Solid)
  ────────────────────────────────────────────────
  excursion = null
  scale & rotate ──► ALWAYS track live geometric center across any order of
                     morph <-> scaleTo <-> rotate (0 residual drift)

  GROUP / ACTOR / FORMULA (excursion = new GroupExcursion(this))
  ──────────────────────────────────────────────────────────────
  Rest state: restScale s0 = (|initialScale| > 1e-6 ? initialScale : 1), rotStepsQuat = I
  localPivot L: cached once from children & frozen at build()

  ┌─────────────────┐    leaves s0 / base rot     ┌──────────────────────────────┐
  │  At Rest State  │ ──────────────────────────► │  Active Excursion            │
  │  #scalePivot =  │   capture live center P     │  Hold constant Vec3 P        │
  │    null         │   (|from|<=1e-6 -> L)       │  push delta = (from−to)(P−L) │
  │  #rotAbout =    │                             │  O(1)/child · 0 sibling slide│
  │    null         │ ◄────────────────────────── │                              │
  └─────────────────┘    returns to s0 / base rot └──────────────────────────────┘
                         Σ(from−to)(P−L) = 0        • pulse / wiggle / indicate:
                         release pivot -> null        returnToStart=true (fresh center,
                         (incl. scaleTo(0)->growFrom) leaves held P untouched)
                                                    • rotate(g, ang, { about }):
                                                      clears #rotAbout -> orbital swing
```

## 5. Geometry, Morph & WebGL Sync Pipeline

```text
  Curve(() => PathInput)                       Surface(() => Vec3[][])
    │                                            │
    ├─ morphStep chain [form_0 .. form_k]        ├─ grid morphStep chain [G_0 .. G_k]
    ├─ RenderTier strategy:                      ├─ content-hashed grid cache (catches
    │    • congruent shape? -> fast affine glide │    in-place array edits)
    │    • 'mobile'  -> 48-pt / crossfade        └─ U x V normal + fill/wireframe mesh
    │    • 'desktop' -> 96-pt contour morph
    │    • 'video'   -> >=128-pt exact morph
    └─ ear-clipped 2D/3D fill + instanced stroke
                    │                                            │
                    └────────────────────┬───────────────────────┘
                                         ▼
                          mountSceneWebGL(canvas, scene)
                            ├─ World 3D pass (lit Solids/Surfaces, depth-tested Curves)
                            ├─ screenFacing billboard pass (constant screen size)
                            └─ stageSpace HUD pass (pinned to safe 2D stage frame)
```
