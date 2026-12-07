# Tinkertelling

Interactive visual-history stories you can scroll, scrub, and tinker with — built on a clean 3-layer separation so every Story authored once in TypeScript plays interactively on the web today (Desktop & Mobile) and exports cleanly to video later.

- **[`DESIGN.md`](./DESIGN.md):** System block diagram, 3-layer boundaries (`$lib/engine` · `$lib/story` · `$lib/ui`), core engine interfaces, and review discipline.
- **[`AGENTS.md`](./AGENTS.md):** Authoring contract & complete public API reference for building Tinkertales.
- **[`CLAUDE.md`](./CLAUDE.md):** Agent instructions & design-first review rules.

## Commands

```sh
npm install
npm run dev      # Local dev server at http://localhost:5200
npm test         # 3-layer boundary guard, font isolation, Actor + 42-checkpoint seek determinism
npm run check    # SvelteKit + TypeScript strict check
npm run build    # Production static build in build/
```

## Repository Structure

- **`src/lib/engine/` (`$lib/engine`):** Pure math & animation runtime wrapping **Three.js + Anime.js v4 + build-time MathJax** (`Scene`, `Param`, `Camera`, built-in `Shape`s, custom composite `Actor`s, `Curve`, `Surface`, `Solid`, `Formula`, `LiveNumber`, motion verbs, `scene.seek(ms)`, and framework-free `mountSceneWebGL`). Zero `.svelte` files, zero CSS, zero fonts, zero `isMobile`.
- **`src/lib/story/` (`$lib/story`):** Pure TypeScript Story contract (`defineStory`) pairing a `Scene` with ordered beats, narrative prose, interactive `TinkerControl`s, and stage `attaches` / `callouts` — zero Svelte/DOM/CSS/fonts so the same Story is Web- and Video-ready.
- **`src/lib/ui/` (`$lib/ui`):** Interactive Web UI player (`<StoryPlayer>`, `<Deck>`, `<Beat>`, `<DockRight>`, `<Scrubber>`, `<Stage>`, `<StageAttach>`, `<Callout>`), IBM Plex typography (`src/lib/ui/typography.css`), theme palettes, and Desktop (`>= 920px`) vs. Mobile (`< 920px`) layout.
- **`src/routes/engine/`:** Complete 9-beat interactive API walkthrough (`scene.svelte.ts` + `story.svelte.ts` + `ui-config.ts` + `+page.svelte`) transforming a single point into 1D, 2D, and 3D geometry.
- **`lessons/`:** Local research workspace (gitignored; holds primary-paper notes, transcripts, and episode drafts).
