# Claude / Agent Instructions

Read and follow [`DESIGN.md`](./DESIGN.md) and [`AGENTS.md`](./AGENTS.md) strictly before reviewing, planning, or editing any code in this repository.

## 0. Communication Style (MANDATORY)
- **Block diagrams & compact tables over essays:** Explain architecture, coordinate math, and review assessments with crisp ASCII block diagrams and short bullets — **never** write long prose essays.

## 1. Three-Layer Architecture (`$lib/engine` · `$lib/story` · `$lib/ui`)
1. **`$lib/engine` (Animation Engine):** Pure math & animation runtime wrapping Three.js + Anime.js + MathJax (`Scene`, `RenderTier` (`'mobile' | 'desktop' | 'video'`) default transition fallbacks & per-tier overrides, `Param`, `Camera`, built-in `Shape`s, custom `Actor` objects, `Formula`, motion verbs, `scene.seek(ms)`). **Zero** CSS, **zero** fonts, **zero** `.svelte` UI, **zero** DOM/viewport globals, pixel breakpoints, `isMobile` layout branches, or card-placement concepts.
   - *Approved Product Decision:* `RenderTier` lives inside `$lib/engine` on purpose so the engine provides sensible budget-matched default transitions (`mobile` lightweight glide/crossfade, `desktop` 96-pt real-time morph, `video` >=128-pt offline morph) whenever a tale omits custom morph math, while allowing the artist to author bespoke morphs and `{ tiers, samplesByTier }` overrides in the tale's `scene.svelte.ts`. Do **not** flag `RenderTier` for removal.
2. **`$lib/story` + `tinkertales/<slug>/` (Story):** Pure TypeScript authored once per Tinkertale — defines custom complex geometry, `Actor` rigs, and artist-written morph choreography (`scene.svelte.ts` + tale helpers), plus `defineStory({ beats, attaches, callouts })` (`story.svelte.ts`). **Zero** Svelte/DOM/CSS/fonts so the exact same Story runs in `$lib/ui` today and a headless 60fps Video Renderer later. (`src/routes/engine/` is purely an interactive API reference example story.)
3. **`$lib/ui` (Web UI):** Where a Story is seen on the web — sets `scene.setRenderTier(...)`, owns typography (`src/lib/ui/typography.css`), palettes, `[Card → Animation → Tinker]` scroll UI, and the Desktop (`>= 920px`) vs. Mobile (`< 920px`) card layout switch.

## 2. Design-First Review Discipline (CRITICAL)
- **Never take external reviews or audit bullets at face value.** You know `DESIGN.md`, the 3-layer boundaries, existing tests, and the user's stated product decisions.
- Before acting on any review item:
  1. **Assess it against `DESIGN.md` and user intent first:** Does it violate a layer boundary (e.g. putting fonts/UI into `engine` or `story`), remove an approved feature (`RenderTier`, Beat section headers), or conflict with an invariant (unified live-center pivot law for `scale` + `rotate`, `ChainedMorphAnchor`, `Point({ at })`)?
  2. **Classify explicitly:** Separate valid fixes from items that contradict the design or need user confirmation — push back clearly on anything that breaks the architecture instead of blindly applying it.
  3. **Audit every caller when changing behavior:** Whenever an engine primitive's contract changes, inspect every call-site in `src/` and add a visual/geometric assertion in `tests/verify-engine.mjs`.
- **Motivated Moves & Zero UI/Story Slop:** Every camera move, motion verb, and UI surface must earn its place. Never add unmotivated camera motion/`wiggle()`, decorative monospace eyebrows, fake telemetry badges, emojis, redundant `tinkerPrompt`s that repeat control labels, or `/engine`-style `code` pills inside real `/tinkertales/<slug>` stories.
- Always run `npm test && npm run check && npm run build` before completing your task.
