# Claude / Agent Instructions

Read and follow [`DESIGN.md`](./DESIGN.md) (+ [`src/lib/engine/DESIGN.md`](./src/lib/engine/DESIGN.md), [`src/lib/story/DESIGN.md`](./src/lib/story/DESIGN.md), [`src/lib/ui/DESIGN.md`](./src/lib/ui/DESIGN.md), [`src/routes/tinkertales/DESIGN.md`](./src/routes/tinkertales/DESIGN.md) block-diagram blueprints), [`README.md`](./README.md) (detailed written contracts), and [`AGENTS.md`](./AGENTS.md) strictly before reviewing, planning, or editing any code in this repository.

## 0. Communication Style (MANDATORY)
- **Block diagrams & compact tables over essays:** Explain architecture, coordinate math, and review assessments with crisp ASCII block diagrams and short bullets — **never** write long prose essays.

## 1. Three-Layer Architecture (`$lib/engine` · `$lib/story` · `$lib/ui`)
1. **`$lib/engine` (Animation Engine):** Pure math & animation runtime wrapping Three.js + Anime.js + MathJax (`Scene`, `RenderTier` (`'mobile' | 'desktop' | 'video'`) default transition fallbacks & per-tier overrides, `Param`, `Camera`, built-in `Shape`s, custom `Actor` objects, `Formula`, motion verbs, `scene.seek(ms)`). **Zero** CSS, **zero** fonts, **zero** `.svelte` UI, **zero** DOM/viewport globals, pixel breakpoints, `isMobile` layout branches, or card-placement concepts.
   - *Approved Product Decision:* `RenderTier` lives inside `$lib/engine` on purpose so the engine provides sensible budget-matched default transitions (`mobile` lightweight glide/crossfade, `desktop` 96-pt real-time morph, `video` >=128-pt offline morph) whenever a tale omits custom morph math, while allowing the artist to author bespoke morphs and `{ tiers, samplesByTier }` overrides in the tale's `scene.svelte.ts`. Do **not** flag `RenderTier` for removal.
2. **`$lib/story` + `src/routes/tinkertales/<slug>/` (Story):** Pure TypeScript authored once per story — defines custom complex geometry, `Actor` rigs, and artist-written morph choreography (`scene.svelte.ts` + tale helpers), `defineStory({ beats, attaches, callouts })` (`story.svelte.ts`), plus a block-diagram `DESIGN.md` and detailed `README.md` in every story folder. **Zero** Svelte/DOM/CSS/fonts in `scene`/`story` modules so the exact same Story runs in `$lib/ui` today and a headless 60fps Video Renderer later. (`src/routes/tinkertales/engine/` is the interactive API reference example story.)
3. **`$lib/ui` (Web UI):** Where a Story is seen on the web — organized into `components/`, `core/`, and `theme/`, sets `scene.setRenderTier(...)`, owns typography (`src/lib/ui/theme/typography.css`), palettes, `[Card → Animation → Tinker]` scroll UI, and the Desktop (`>= 920px`) vs. Mobile (`< 920px`) card layout switch.

## 2. Design-First Review Discipline & Zero Churn (CRITICAL)
- **Never take external reviews or audit bullets at face value.** You know `DESIGN.md`, the 3-layer boundaries, existing tests, and the user's stated product decisions.
- **Reject churning design choices — commit to the most robust, consistent design:**
  - Do **not** oscillate between equivalent representations, shuffle helpers across files, rewrite working contracts for hypothetical nitpicks, or generate endless diff-on-diff review loops when all gates pass and `DESIGN.md` already defines a coherent rule.
  - Make a decisive call: pick the single most robust, consistent design choice, lock its contract in `DESIGN.md` + tests once, and **reject** non-bug review suggestions that only churn working code.
- Before acting on any review item:
  1. **Assess it against `DESIGN.md` and user intent first:** Does it violate a layer boundary (e.g. putting fonts/UI into `engine` or `story`), remove an approved feature (`RenderTier`, Beat section headers), conflict with an invariant (`DESIGN.md §3.3` single-shape live-center & `Group` excursion pivot law, `ChainedMorphAnchor`, `Point({ at })`), or churn a settled design choice?
  2. **Verify every transform/pivot claim in world `(center, span)` before calling it a bug:** Compute the actual visible stage `(center, width/height)` before and after each step — never trust raw local-coordinate probes or mistake `scale = 1` (`1 / s0` zoom) for the rest pose of a pre-scaled `g.scale = s0` group.
  3. **Decide & reject churn up front:** Accept only proven bugs or clear structural simplifications. Reject nitpicks, speculative edge-case rewrites, and cosmetic reshuffles directly — **never** bounce `"Say go"` / `"Want me to apply?"` back to the user on non-bugs.
  4. **Audit every caller when changing behavior:** Whenever an engine primitive's contract genuinely changes, inspect every call-site in `src/` and add a visual/geometric assertion in `tests/verify-engine.mjs`.
- **Motivated Moves & Zero UI/Story Slop:** Every camera move, motion verb, and UI surface must earn its place. Never add unmotivated camera motion/`wiggle()`, decorative monospace eyebrows, fake telemetry badges, emojis, redundant `tinkerPrompt`s that repeat control labels, or `/tinkertales/engine`-style `code` pills inside real `/tinkertales/<slug>` Tinkertales.
- Always run `./scripts/code_quality.sh` (cleans empty dirs, auto-formats with Prettier, and runs `format:check`, `svelte-check`, `knip`, `npm test`, and `npm run build`) before completing your task.

## 3. Daily Engineering Logs (`docs/daily-logs/YYYY-MM-DD.md`)
- Record daily engineering activities, architectural decisions, accepted bug fixes, and rejected review churn in [`docs/daily-logs/YYYY-MM-DD.md`](./docs/daily-logs/README.md) (and keep `docs/daily-logs/README.md` indexed) using block diagrams and compact tables.
- A standing 11:50 PM (`50 23 * * *`) schedule compiles and finalizes each day's `YYYY-MM-DD.md` file; also update today's log directly whenever notable work lands during a session.
