<script lang="ts">
	/**
	 * `StageAttach`: Pins ordinary CSS-sized HTML markup to a `Shape`'s named attach point
	 * (`'center'`, `'top'`, `'bottom'`, `'left'`, `'right'`, `'tip'`, `'cusp'`, etc.),
	 * a static `Vec3`, or a reactive `() => Vec3`.
	 *
	 * Clamps within the stage viewport using real rendered DOM dimensions (`clientWidth/Height`)
	 * so labels, formulas, and badges never clip off mobile or desktop edges.
	 */
	import type { Snippet } from 'svelte';
	import { clamp, type ColorRole, type Shape, type Vec3 } from '$lib/engine';
	import { UI_DEFAULTS, getDeckContext } from '../core/deck-context.ts';

	type Props = {
		of: Shape | Vec3 | (() => Vec3);
		at?: string;
		offset?: [number, number];
		align?: 'center' | 'left' | 'right';
		role?: ColorRole;
		pill?: boolean;
		mono?: boolean;
		opacity?: number | (() => number);
		children: Snippet;
	};

	let {
		of: target,
		at = 'center',
		offset = UI_DEFAULTS.attachOffset,
		align = UI_DEFAULTS.attachAlign,
		role = 'ink',
		pill = false,
		mono = true,
		opacity: opacityProp,
		children
	}: Props = $props();

	const { getScene } = getDeckContext();
	const scene = $derived(getScene());

	let boxW = $state(80);
	let boxH = $state(24);
	let warnedAttach = '';

	const alpha = $derived.by(() => {
		if (typeof opacityProp === 'function') return opacityProp();
		if (opacityProp !== undefined) return opacityProp;
		if (typeof target === 'object' && !Array.isArray(target)) {
			return target.effectiveOpacity;
		}
		return 1;
	});

	const worldPoint = $derived.by((): Vec3 => {
		if (typeof target === 'function') return target();
		if (Array.isArray(target)) return target;
		if (!target.hasAttach(at)) {
			if (warnedAttach !== at) {
				warnedAttach = at;
				console.warn(`Unknown attach point "${at}" on ${target.name}; falling back to "center".`);
			}
			return target.resolveRenderedAttach('center', scene.camera);
		}
		return target.resolveRenderedAttach(at, scene.camera);
	});

	const coords = $derived.by(() => {
		const cam = scene.camera;
		const p = cam.project(worldPoint);
		const rawX =
			align === 'left'
				? p.x + offset[0]
				: align === 'right'
					? p.x + offset[0] - boxW
					: p.x + offset[0] - boxW * 0.5;
		const rawY = p.y + offset[1] - boxH * 0.5;
		const topSafe = cam.width < 680 ? 40 : 56;
		const x = clamp(rawX, 8, Math.max(8, cam.width - boxW - 8));
		const y = clamp(rawY, topSafe, Math.max(topSafe, cam.height - boxH - 8));
		return { x, y };
	});
</script>

{#if alpha > 0.01}
	<div
		class={['stage-attach', pill && 'pill', mono && 'mono']}
		bind:clientWidth={boxW}
		bind:clientHeight={boxH}
		style:transform="translate3d({coords.x.toFixed(1)}px, {coords.y.toFixed(1)}px, 0)"
		style:opacity={alpha}
		style:--attach-color="var(--role-{role})"
	>
		{@render children()}
	</div>
{/if}

<style>
	.stage-attach {
		position: absolute;
		top: 0;
		left: 0;
		pointer-events: none;
		color: var(--attach-color);
		font-family: var(--font-display);
		font-size: 0.8rem;
		font-weight: 650;
		line-height: 1.25;
		white-space: nowrap;
		text-shadow:
			0 1px 3px var(--bg),
			0 0 8px var(--bg);
		will-change: transform, opacity;
	}

	.stage-attach.mono {
		font-family: var(--font-mono);
		font-size: 0.77rem;
	}

	.stage-attach.pill {
		padding: 0.28rem 0.62rem;
		border-radius: 8px;
		background: color-mix(in srgb, var(--bg) 92%, transparent);
		border: 1px solid var(--hairline);
		border-left: 3px solid var(--attach-color);
		text-shadow: none;
		box-shadow: 0 6px 18px rgba(0, 0, 0, 0.16);
	}
</style>
