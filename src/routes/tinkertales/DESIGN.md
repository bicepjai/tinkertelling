# `src/routes/tinkertales/` — Tinkertale Story Folder Blueprint

> Root blueprint: [`../../../DESIGN.md`](../../../DESIGN.md) · Story contract: [`../../lib/story/DESIGN.md`](../../lib/story/DESIGN.md) · Detailed guide: [`../../../README.md`](../../../README.md)

## 1. Canonical Per-Story Directory Layout

```text
  src/routes/tinkertales/
  ├── DESIGN.md                       ◄── Story folder convention blueprint (this file)
  ├── +page.svelte                    ◄── Tinkertales gallery / catalog index (/tinkertales)
  └── <slug>/                         ◄── One self-contained folder per interactive Tinkertale
      ├── DESIGN.md                   ◄── Pure ASCII block diagrams of the story's visual arc,
      │                                   persistent morphing objects, camera moves & Params
      ├── README.md                   ◄── Detailed written story spec: historical/math intent,
      │                                   beat-by-beat narrative, equations & Tinker goals
      ├── (optional) *.ts             ◄── Pure procedural geometry, Actors & bespoke morph math
      ├── scene.svelte.ts             ◄── Imports ONLY $lib/engine (Scene, Shapes, play())
      ├── story.svelte.ts             ◄── Imports ONLY $lib/story  (defineStory + Tinker controls)
      ├── ui-config.ts                ◄── Imports ONLY $lib/ui     (StoryUIConfig card zones/offsets)
      └── +page.svelte                ◄── Mounts <StoryPlayer {story} ui={...} />
```

## 2. Layer Boundary Enforcement Inside `src/routes/tinkertales/<slug>/`

```text
  ┌──────────────────────────┐        ┌──────────────────────────┐        ┌──────────────────────────┐
  │ scene.svelte.ts + *.ts   │        │ story.svelte.ts          │        │ ui-config.ts             │
  │                          │        │                          │        │ +page.svelte             │
  │ ONLY $lib/engine         │ ─────► │ ONLY $lib/story          │ ─────► │ ONLY $lib/ui             │
  │ • 0 .svelte / 0 CSS      │ Scene  │ • 0 .svelte / 0 CSS      │ Story  │ • Desktop 9-zone layout  │
  │ • 0 DOM / 0 hex colors   │  &     │ • 0 DOM / 0 fonts        │        │ • Mobile 3-zone layout   │
  │ • 100% seek-deterministic│ Params │ • 0 pixel offsets/zones  │        │ • Overlay pixel offsets  │
  └──────────────────────────┘        └──────────────────────────┘        └──────────────────────────┘
                                                  │
                                    Web Player ◄──┴──► Future 60fps Video Exporter
```
