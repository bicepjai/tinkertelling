# Tinkertelling

Interactive visual-history stories you can scroll, scrub, and tinker with — built on a strict 3-layer architecture (`$lib/engine` · `$lib/story` · `$lib/ui`) so every Story authored once in TypeScript plays interactively on the web today (Desktop & Mobile) and exports cleanly to video later.

- **[`DESIGN.md`](./DESIGN.md):** Authoritative system block diagrams, 3-layer boundaries, `RenderTier` contract, single-shape & `Group` pivot law, and review discipline.
- **[`AGENTS.md`](./AGENTS.md):** Authoring contract & complete public API reference for building Tinkertales.
- **[`CLAUDE.md`](./CLAUDE.md):** Agent instructions, block-diagram communication rule, & design-first review rules.

## Commands

```sh
npm install
npm run dev      # Local dev server at http://localhost:5200
npm test         # 3-layer boundary guard, font isolation, Actor + multi-checkpoint seek determinism sweep
npm run check    # SvelteKit + TypeScript strict check
npm run build    # Production static build in build/
```

## Repository Structure

- **`src/lib/engine/` (`$lib/engine`):** Pure math & animation runtime wrapping **Three.js + Anime.js v4 + build-time MathJax** (`Scene`, `RenderTier`, `Param`, `Camera`, built-in `Shape`s, custom composite `Actor`s, `Curve`, `Surface`, `Solid`, `Formula`, `LiveNumber`, motion verbs, `scene.seek(ms)`, and framework-free `mountSceneWebGL`). Owns default tier transition fallbacks (`mobile` / `desktop` / `video`) while executing bespoke artist morphs. Zero `.svelte` files, zero CSS, zero fonts, zero DOM/viewport breakpoints.
- **`src/lib/story/` (`$lib/story`):** Pure TypeScript Story contract (`defineStory`) pairing a `Scene` with ordered beats, narrative prose, interactive `TinkerControl`s, and stage `attaches` / `callouts` — zero Svelte/DOM/CSS/fonts so the same Story is Web- and Video-ready.
- **`src/lib/ui/` (`$lib/ui`):** Interactive Web UI player (`<StoryPlayer>`, `<Deck>`, `<Beat>`, `<DockRight>`, `<Scrubber>`, `<Stage>`, `<StageAttach>`, `<Callout>`), IBM Plex typography (`src/lib/ui/typography.css`), theme palettes, and Desktop (`>= 920px`) vs. Mobile (`< 920px`) layout.
- **`src/routes/tinkertales/<slug>/`:** Individual visual stories where artists author custom complex geometry, `Actor` rigs, and bespoke morph choreography (`scene.svelte.ts` + tale helper `.ts` modules), narrative & Tinker bindings (`story.svelte.ts`), and card layout (`ui-config.ts`).
- **`src/routes/engine/`:** Example 9-beat interactive API reference walkthrough (`scene.svelte.ts` + `story.svelte.ts` + `ui-config.ts` + `+page.svelte`) demonstrating how every public `$lib` primitive can be called — an API showcase example, not the ceiling of story geometry.
- **`lessons/`:** Local research workspace (gitignored; holds primary-paper notes, transcripts, and episode drafts).
