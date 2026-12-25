/**
 * Convenience top-level barrel re-exporting the three separated subsystems:
 *  - `$lib/engine` — Pure math & animation engine (Three.js + Anime.js + MathJax)
 *  - `$lib/story`  — Pure-TS Story contract (zero Svelte/DOM/CSS/fonts; Web & Video ready)
 *  - `$lib/ui`     — Web UI player, typography, theme palettes, & Desktop/Mobile layout
 */
export * from './engine/index.ts';
export * from './story/index.ts';
export * from './ui/index.ts';
