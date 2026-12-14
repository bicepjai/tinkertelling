# Design-First Review Discipline & 3-Layer Architecture

1. **Never take reviews at face value:** You know Tinkertelling's architecture (`DESIGN.md`), its 3-layer boundary (`$lib/engine` · `$lib/story` · `$lib/ui`), and the user's explicit decisions. Assess every review item critically first:
   - Adopt valid bug fixes and cleanups.
   - Explicitly flag and push back on any suggestion that blurs layer boundaries (e.g. putting font/UI rules into `$lib/engine` or `$lib/story`), removes features the user asked for (e.g. single-line Beat section headers), or breaks existing invariants.
   - Whenever changing a primitive's coordinate/transform semantics, audit every existing caller in `src/` so nothing shifts or doubles silently on stage.
2. **Strict 3-Layer Separation:**
   - **`$lib/engine`**: Pure math, built-in `Shape`s, custom `Actor`s, motions, `Camera`, `Param`, `scene.seek(ms)`, and `mountSceneWebGL`. Zero CSS, zero fonts, zero `.svelte` files, zero `isMobile`.
   - **`$lib/story` + `story.svelte.ts`**: Pure TypeScript Story (`defineStory`) — zero Svelte/DOM/CSS/fonts so the exact same Story can be viewed in `$lib/ui` today or exported to 60fps Video later.
   - **`$lib/ui`**: Web UI player, typography (`src/lib/ui/typography.css`), palettes, and Desktop (`>= 920px`) vs. Mobile (`< 920px`) layout.
