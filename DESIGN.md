# Tinkertelling — System Design Blueprints

> Block-diagram index: [`src/lib/engine/DESIGN.md`](./src/lib/engine/DESIGN.md) · [`src/lib/story/DESIGN.md`](./src/lib/story/DESIGN.md) · [`src/lib/ui/DESIGN.md`](./src/lib/ui/DESIGN.md) · [`src/routes/tinkertales/DESIGN.md`](./src/routes/tinkertales/DESIGN.md) · Detailed reference: [`README.md`](./README.md)

## 1. Three-Layer Architecture

```text
                        [Three.js]      [Anime.js v4]     [MathJax]
                             ▲                ▲               ▲
                             └────────────────┼───────────────┘
                                              │
┌─────────────────────────────────────────────┴──────────────────────────────────┐
│ 1. ENGINE  ($lib/engine)                           src/lib/engine/DESIGN.md    │
│    Pure math, geometry & deterministic timeline runtime                        │
│                                                                                │
│    Scene ──► Timeline ──► seek(ms)     Param + applyBeatParams(beatIdx, w)     │
│    Shape / Group (GroupExcursion) / Actor (SVG + joints + anchors)             │
│    Point · Line · Curve · Polygon · Surface · Solid · Axes · Formula · Camera  │
│    RenderTier ('mobile' | 'desktop' | 'video') ◄── set by active Viewer        │
│                                                                                │
│    BOUNDARY: 0 .svelte · 0 DOM/window · 0 CSS/hex · 0 fonts · 0 card zones     │
└─────────────────────────────────────────────▲──────────────────────────────────┘
                                              │ imports ONLY $lib/engine
┌─────────────────────────────────────────────┴──────────────────────────────────┐
│ 2. STORY   ($lib/story + routes/tinkertales/<slug>/) src/lib/story/DESIGN.md   │
│    Pure TypeScript story & custom geometry — authored ONCE                     │
│                                                                                │
│    scene.svelte.ts (+ *.ts helpers) ──► Shapes, Actors, Params & bespoke morphs│
│    story.svelte.ts                  ──► defineStory({ beats, attaches,         │
│                                           callouts }) + Tinker target checks   │
│                                                                                │
│    BOUNDARY: 0 .svelte · 0 DOM/window · 0 CSS/fonts · 0 screen zones/offsets   │
└────────────────────┬───────────────────────────────────────────┬───────────────┘
                     │ tier = 'mobile' | 'desktop'               │ tier = 'video'
                     ▼                                           ▼
┌─────────────────────────────────────────┐ ┌────────────────────────────────────┐
│ 3A. WEB UI  ($lib/ui + ui-config.ts)    │ │ 3B. VIDEO RENDERER  (headless)     │
│     src/lib/ui/DESIGN.md                │ │                                    │
│                                         │ │  scene.setRenderTier('video')      │
│  <StoryPlayer {story} {ui} />           │ │  for frame in 0..N:                │
│    ├─ theme/ (typography.css, palette)  │ │    scene.seek(frame * 1000 / 60)   │
│    ├─ core/  (scroll-phases, deck-sync) │ │    mountSceneWebGL ──► frame PNG   │
│    └─ components/ (Desktop / Mobile)    │ │  mux scripted Param sweeps + audio │
│                                         │ │  ──► 16:9 Landscape / 9:16 Shorts  │
└─────────────────────────────────────────┘ └────────────────────────────────────┘
```

## 2. End-to-End Runtime Data Flow

```text
  BUILD TIME (Vite)
  ─────────────────
  Formula(String.raw`...`) ──► vite-formula-plugin.ts (MathJax SVG)
                                    └──► glyph PathSets + MathML baked into module

  AUTHOR & COMPILE TIME (once per Scene)
  ──────────────────────────────────────
  scene.svelte.ts ──► scene.beat(id) / scene.play(...anims)
                           │
                           ▼
                      scene.build()
                        ├─ seeks in-progress Timeline to localStartMs per step
                        ├─ latches [from, to] tweens + Shape restScale (s0)
                        ├─ freezes Group localPivot + compiles GroupExcursion deltas
                        └─ locks #built (or caches #buildError)

  STORY BINDING & UI RESOLUTION
  ─────────────────────────────
  story.svelte.ts ──► defineStory({ scene, beats, attaches, callouts })
                           │   (validates visible Tinker targets & beat bindings)
                           ▼
  ui-config.ts    ──► resolveStoryUI(story, ui)
                           │   (applies 9-zone Desktop / 3-zone Mobile card defaults)
                           ▼
  INTERACTIVE FRAME LOOP ($lib/ui)
  ────────────────────────────────
  window.scrollY ───► evaluateScrollPhase(phaseTable, scrollY)
                           │
                           ├──► scene.seek(timelineMs, { beatIndex })
                           ├──► scene.applyBeatParams(tinkerBeatIdx, tinkerWeight)
                           │         │
                           │         ▼
                           │    Stage State = f(timelineMs, Params, RenderTier)
                           │         ├──► WebGLLayer (Three.js curves/surfaces/solids)
                           │         ├──► VectorOverlay (2D screen-space marks/braces)
                           │         └──► StageAttach / Callout + settled/4Hz MathML
                           │
                           └──► Beat Card opacity/offset + DockRight Tinker controls
```

## 3. `RenderTier` Compute Dispatch

```text
  Viewer calls scene.setRenderTier(tier)   [switchable at seek time, 0 recompile]
          │
          ├──► 'mobile'   (phone real-time budget)
          │       ├─ Engine fallback : <= 48 samples · transformMatching 'crossfade'
          │       └─ Artist override : bespoke mobile morph / { tiers, samplesByTier }
          │
          ├──► 'desktop'  (60fps browser GPU budget)
          │       ├─ Engine fallback : 96 samples · real-time contour 'morph'
          │       └─ Artist override : bespoke desktop morph / { tiers, samplesByTier }
          │
          └──► 'video'    (offline export — unbounded frame budget)
                  ├─ Engine fallback : >= 128 samples · corner-exact 'morph'
                  └─ Artist override : full high-density custom morph
```

## 4. Repository Blueprint Map

```text
  tinkertelling/
  ├── DESIGN.md                       ◄── System overview diagrams (this file)
  ├── README.md                       ◄── Detailed architecture, contracts & CLI guide
  ├── AGENTS.md / CLAUDE.md           ◄── Authoring & zero-churn review rules
  ├── scripts/code_quality.sh         ◄── Single-command clean + format + check + test + build
  ├── docs/daily-logs/YYYY-MM-DD.md   ◄── Daily engineering logs (11:50 PM cron)
  ├── src/lib/
  │   ├── vite-formula-plugin.ts      ◄── Build-time MathJax -> glyph contour compiler
  │   ├── engine/DESIGN.md            ◄── Engine internals & pivot/morph diagrams
  │   ├── story/DESIGN.md             ◄── Story contract & tale structure diagrams
  │   └── ui/DESIGN.md                ◄── Scroll-phase, sync & responsive UI diagrams
  ├── src/routes/
  │   ├── +page.svelte                ◄── Landing page (Riemann zeta stage hero)
  │   ├── about/+page.svelte          ◄── Project mission & authoring overview
  │   └── tinkertales/                ◄── All interactive story animations + catalog
  │       ├── DESIGN.md               ◄── Canonical /tinkertales/<slug>/ blueprint
  │       ├── +page.svelte            ◄── Published Tinkertales catalog page
  │       └── engine/                 ◄── 9-beat API showcase story (DESIGN.md + README.md)
  └── tests/
      ├── verify-engine.mjs           ◄── 3-layer AST boundary + seek-determinism suite
      └── runes-probe.svelte.ts       ◄── Real client-compiled Deck/Stage runes probe
```
