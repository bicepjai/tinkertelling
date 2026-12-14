/**
 * Web UI layout configuration for `/engine` (`StoryUIConfig` from `$lib/ui`).
 *
 * Configures per-beat Beat card placement, Tinker card placement, and overlay offsets
 * strictly in the Web UI layer — keeping `story.svelte.ts` and `scene.svelte.ts` 100% UI-free.
 */
import type { StoryUIConfig } from '$lib/ui';

export const engineUI: StoryUIConfig = {
	beats: {
		point: { card: { place: 'bottom' } },
		segment: { card: { place: 'left' } },
		polygons: { card: { place: 'right' } },
		calculus: { card: { place: 'left' } },
		sheet: { card: { place: 'bottom' } },
		warp: { card: { place: 'right' }, tinker: { place: 'top-left' } },
		blueprint: { card: { place: 'bottom-left' } },
		torus: { card: { place: 'left' } },
		euler: { card: { place: 'bottom' } }
	},
	attaches: {
		'span-brace': { offset: [0, 14] },
		'slope-rider': { offset: [10, -18], align: 'left' },
		'euler-counts': { offset: [0, 18] }
	},
	callouts: {
		meridian: { offset: [-148, -68] },
		ruling: { offset: [148, 66] },
		hole: { offset: [152, -74] },
		'dual-vertex': { offset: [164, -56] }
	}
};
