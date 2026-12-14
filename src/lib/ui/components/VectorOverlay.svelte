<script lang="ts">
	/**
	 * `VectorOverlay`: Pure `<path>`-only 2D SVG projection layer above `WebGLLayer`.
	 * Zero per-object type branches, zero text metrics, zero hardcoded colors.
	 */
	import type { ColorRole, OverlayPath, Palette, Rgb, Scene } from '$lib/engine';
	import { DEFAULT_ENDPOINTS } from '../theme/palette.ts';

	let {
		scene,
		palette = DEFAULT_ENDPOINTS.dark
	}: {
		scene: Scene;
		palette?: Palette;
	} = $props();

	type StyledOverlayPath = OverlayPath & {
		strokeCss: string;
		fillCss: string;
	};

	function rgbToCss([r, g, b]: Rgb): string {
		return `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`;
	}

	const paths = $derived.by((): StyledOverlayPath[] => {
		const cam = scene.camera;
		const pal = palette;
		const resolveRole = (role: ColorRole): Rgb => pal[role] ?? pal.ink;
		const out: StyledOverlayPath[] = [];
		for (const shape of scene.shapes.flatMap((s) => s.family())) {
			const items = shape.projectPaths?.(cam);
			if (!items || items.length === 0) continue;
			const ownCss = rgbToCss(shape.resolveColor(resolveRole));
			const ownRole = shape.resolvedRole;
			for (const item of items) {
				const strokeCss =
					!item.fixedStroke && item.role === ownRole ? ownCss : rgbToCss(resolveRole(item.role));
				const fillCss = item.fillRole
					? item.fillRole === ownRole
						? ownCss
						: rgbToCss(resolveRole(item.fillRole))
					: 'none';
				out.push({ ...item, strokeCss, fillCss });
			}
		}
		return out;
	});
</script>

<svg class="overlay" viewBox="0 0 {scene.camera.width} {scene.camera.height}" aria-hidden="true">
	{#each paths as item (item.id)}
		<path
			d={item.d}
			stroke={item.strokeCss}
			stroke-width={item.strokeWidth}
			stroke-linecap="round"
			stroke-linejoin="round"
			stroke-dasharray={item.dashed ? '5 4' : undefined}
			fill={item.fillCss}
			fill-opacity={item.fillOpacity ?? 1}
			opacity={item.opacity}
		/>
	{/each}
</svg>

<style>
	.overlay {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
		overflow: visible;
	}
</style>
