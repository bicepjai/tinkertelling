# Tinkertelling Engine

A scroll-driven visual explanation engine built on **Svelte 5**, **Anime.js v4**, and **Three.js**.

The engine hides all low-level animation, timeline scrubbing, 3D rendering, SVG projection, and HUD mechanics behind a clean, Manim-inspired declarative API—so lesson authors only write **what they are teaching**.

See [`DESIGN.md`](./DESIGN.md) for the full block diagram and data flow.

## Run locally

```sh
cd engine
npm install
npm run dev      # http://localhost:5200
npm run check    # TypeScript + Svelte 5 checks
npm run build    # Static build in engine/build/
```

## What's inside

- **`/`** (`src/routes/+page.svelte`): Clean starting page establishing **Tinkertelling** and linking to the sample Tinkertale.
- **`/tales/point-to-torus`** (`src/lib/scenes/dimensions-demo.svelte.ts`): Sample Tinkertale (*A point unfolds*) showing a single point transforming across 0D → 1D → loop → cylinder → blueprint wireframe → torus, with live bottom-right status, parameter sliders, and frame scrubber.
- **`src/lib/engine/`**: Core scene director, `ValueTracker`, geometric/surface Mobjects, optional `Axes`, and Anime.js v4 timeline compiler.
- **`src/lib/components/`**: Modular Svelte 5 stage (`Stage`, `WebGLLayer`, `VectorOverlay`), left explanation rail (`SectionTrack`), and bottom-right dock (`DockRight`, `StatusPanel`, `TinkerPanel`, `Scrubber`).
# tinkertelling
