<script lang="ts">
	/**
	 * `WebGLLayer`: Thin Svelte wrapper mounting `$lib/engine`'s `mountSceneWebGL`.
	 */
	import { mountSceneWebGL, type Palette, type Scene } from '$lib/engine';
	import { DEFAULT_ENDPOINTS } from '../theme/palette.ts';

	let {
		scene,
		palette = DEFAULT_ENDPOINTS.dark
	}: {
		scene: Scene;
		palette?: Palette;
	} = $props();

	function attachWebGL(canvas: HTMLCanvasElement) {
		const controller = mountSceneWebGL(
			canvas,
			() => scene,
			() => palette,
			{ pixelRatio: typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1 }
		);
		$effect(() => {
			controller.renderFrame();
		});
		return () => controller.dispose();
	}
</script>

<canvas {@attach attachWebGL} aria-hidden="true"></canvas>

<style>
	canvas {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		pointer-events: none;
	}
</style>
