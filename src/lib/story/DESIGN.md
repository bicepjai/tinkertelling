# `$lib/story` — Story Contract Design (`src/lib/story/`)

> Parent blueprint: [`../../../DESIGN.md`](../../../DESIGN.md) · Detailed specs: [`../../../README.md`](../../../README.md)

## 1. Story Layer Module & Tale Layout

```text
  src/lib/story/
  └── index.ts                   Pure-TS defineStory(), validateTinkerTargets(), types
                                 (0 .svelte · 0 DOM/window · 0 CSS/fonts · 0 screen zones)

  src/routes/tinkertales/<slug>/
  ├── DESIGN.md                  Pure ASCII block diagrams of story progression, objects & Params
  ├── README.md                  Detailed story write-up: intent, math, beats & Tinker controls
  ├── (optional) *.ts            Procedural math, custom geometry generators & Actor rigs
  ├── scene.svelte.ts            Imports ONLY $lib/engine ──► Scene, Params, Shapes, play()
  ├── story.svelte.ts            Imports ONLY $lib/story  ──► defineStory({ scene, beats, ... })
  ├── ui-config.ts               Imports ONLY $lib/ui     ──► StoryUIConfig (card zones/offsets)
  └── +page.svelte               Mounts <StoryPlayer {story} {ui} />
```

## 2. `defineStory(...)` Validation & Binding Flow

```text
  createTaleScene()                              story.svelte.ts
  ┌──────────────────────────┐                   ┌───────────────────────────────────┐
  │ scene: Scene             │                   │ beats: StoryBeat[]                │
  │   beats[0..N-1]          │                   │   id, section?, title, prose,     │
  │   (id, startMs,          │                   │   tinkerPrompt?, tinker?: [       │
  │    settledMs, endMs)     │                   │     slider / toggle / select      │
  │                          │                   │   ]                               │
  │ params: Param[]          │                   │ attaches?: StoryAttach[]          │
  │ shapes: Shape[]          │                   │ callouts?: StoryCallout[]         │
  └────────────┬─────────────┘                   └─────────────────┬─────────────────┘
               │                                                   │
               └─────────────────────────┬─────────────────────────┘
                                         ▼
                                  defineStory(...)
                                         │
          ┌──────────────────────────────┼──────────────────────────────┐
          ▼                              ▼                              ▼
  1. Beat ID Alignment           2. Control Validation          3. Param Binding
  • Every StoryBeat.id must      • slider: finite min < max     • Deduplicates Param[]
    exist on scene.beats         • select: >=2 options; default   per beat
  • Duplicate StoryBeat.id         in options (unless animated) • Calls scene.setBeatParams
    throws immediately           • target Shape(s) belong to      (beatId, bindings)
                                   scene (validateTinkerTargets)
                                         │
                                         ▼
                              Immutable `Story` Object
                     (consumable by Web UI & Video Renderer)
```

## 3. Dual-Viewer Consumption Contract

```text
                             ┌────────────────────────┐
                             │     Story (Pure TS)    │
                             │  • scene: Scene        │
                             │  • beats: StoryBeat[]  │
                             │  • attaches / callouts │
                             │  • paperMix / idle     │
                             └───────────┬────────────┘
                                         │
                 ┌───────────────────────┴───────────────────────┐
                 ▼                                               ▼
  ┌──────────────────────────────┐               ┌──────────────────────────────┐
  │ Web Viewer ($lib/ui)         │               │ Video Exporter (future)      │
  │ • Pair with StoryUIConfig    │               │ • Ignore StoryUIConfig cards │
  │ • Render Beat hook cards     │               │ • Set RenderTier = 'video'   │
  │ • Bind Tinker controls live  │               │ • Drive scene.seek(frameMs)  │
  │ • Project attaches/callouts  │               │ • Render stage + cues/audio  │
  └──────────────────────────────┘               └──────────────────────────────┘
```
