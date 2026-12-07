# Claude / Agent Instructions

Read and follow [`DESIGN.md`](./DESIGN.md) and [`AGENTS.md`](./AGENTS.md) strictly before reviewing, planning, or editing any code in this repository.

## 1. Three-Layer Architecture (`$lib/engine` · `$lib/story` · `$lib/ui`)
1. **`$lib/engine` (Animation Engine):** Pure math & animation runtime wrapping Three.js + Anime.js + MathJax (`Scene`, `Param`, `Camera`, built-in `Shape`s, custom `Actor` objects, `Formula`, motion verbs, `scene.seek(ms)`). **Zero** CSS, **zero** fonts, **zero** `.svelte` UI, **zero** `isMobile` or card-placement concepts.
2. **`$lib/story` + `story.svelte.ts` (Story):** Pure TypeScript authored once per Tinkertale — defines custom `Actor`s + `Shape`s, beat order & choreography (`scene.svelte.ts`), and `defineStory({ beats, attaches, callouts })`. **Zero** Svelte/DOM/CSS/fonts so the exact same Story runs in `$lib/ui` today and a headless 60fps Video Renderer later.
3. **`$lib/ui` (Web UI):** Where a Story is seen on the web — owns typography (`src/lib/ui/typography.css`), palettes, `[Card → Animation → Tinker]` scroll UI, and the Desktop (`>= 920px`) vs. Mobile (`< 920px`) switch.

## 2. Design-First Review Discipline (CRITICAL)
- **Never take external reviews or audit bullets at face value.** You know `DESIGN.md`, the 3-layer boundaries, existing tests, and the user's stated product decisions.
- Before acting on any review item:
  1. **Assess it against `DESIGN.md` and user intent first:** Does it violate a layer boundary (e.g. putting fonts/UI into `engine` or `story`), remove an intentional feature (e.g. Beat section headers), or conflict with an invariant (e.g. `ChainedMorphAnchor` or `Point({ at })` caller contracts)?
  2. **Classify explicitly:** Separate valid fixes from items that contradict the design or need user confirmation — push back clearly on anything that breaks the architecture instead of blindly applying it.
  3. **Audit every caller when changing behavior:** Whenever an engine primitive's contract changes, inspect every call-site in `src/` and add a visual/geometric assertion in `tests/verify-engine.mjs`.
- Always run `npm test && npm run check && npm run build` before completing your task.
