<script lang="ts">
	/**
	 * `DockRight`: Configurable Tinker card supporting all 9 Desktop placement zones
	 * (`'bottom-right'` default, `'bottom-left'`, `'top-right'`, `'top-left'`, `'bottom'`,
	 * `'top'`, `'left'`, `'right'`, `'center'`) and Mobile placement (`'bottom'` default,
	 * `'center'`, `'top'`).
	 */
	import type { Scene } from '$lib/engine';
	import type { TinkerControl } from '$lib/story';
	import { UI_DEFAULTS, type MobileCardZone, type TinkerPlace } from '../core/deck-context.ts';
	import TinkerPanel from './TinkerPanel.svelte';

	type Props = {
		scene: Scene;
		controls?: readonly TinkerControl[];
		weight?: number;
		cardOpacity?: number;
		offsetVh?: number;
		prompt?: string;
		place?: TinkerPlace;
		mobilePlace?: MobileCardZone;
		isMobile?: boolean;
		oninteract?: () => void;
	};

	let {
		scene,
		controls = [],
		weight = 0,
		cardOpacity,
		offsetVh = 0,
		prompt,
		place = UI_DEFAULTS.tinkerPlace,
		mobilePlace = UI_DEFAULTS.tinkerMobilePlace,
		isMobile = false,
		oninteract
	}: Props = $props();

	const hasControls = $derived(controls.length > 0);
	const alpha = $derived(cardOpacity ?? weight);
	const visible = $derived(hasControls && weight > 0.01 && alpha > 0.01);
	const disabled = $derived(weight < 0.99);
	const hookPrompt = $derived(prompt);
	const hasDirty = $derived(controls.some((c) => c.param.hasRawOverride));
	const wideLayout = $derived(!isMobile && (place === 'bottom' || place === 'top'));
	const centeredHoriz = $derived(
		!isMobile && (place === 'bottom' || place === 'top' || place === 'center')
	);
	const centeredVert = $derived(
		isMobile
			? mobilePlace === 'center'
			: place === 'left' || place === 'right' || place === 'center'
	);
	const singleCompact = $derived(
		wideLayout &&
			controls.length === 1 &&
			(controls[0]?.kind !== 'select' || controls[0].options.length <= 3)
	);
	const transformCss = $derived.by(() => {
		const tx = centeredHoriz ? '-50%' : '0';
		const ty = centeredVert ? `calc(-50% + ${offsetVh.toFixed(2)}vh)` : `${offsetVh.toFixed(2)}vh`;
		return `translate3d(${tx}, ${ty}, 0)`;
	});

	function resetBeatControls() {
		if (disabled) return;
		oninteract?.();
		for (const ctrl of controls) {
			ctrl.param.reset();
		}
		scene.refresh();
	}
</script>

{#if visible}
	<aside
		class={[
			'tinker-card',
			isMobile ? ['is-mobile', `mobile-${mobilePlace}`] : `place-${place}`,
			singleCompact && 'is-single',
			disabled && 'is-fading'
		]}
		style:opacity={alpha}
		style:transform={transformCss}
		inert={disabled}
		aria-label="Interactive parameters"
	>
		{#if hookPrompt || hasDirty}
			<div class="strip-top">
				{#if hookPrompt}
					<p class="tinker-prompt">{hookPrompt}</p>
				{:else}
					<span></span>
				{/if}
				{#if hasDirty}
					<button type="button" class="reset-btn" {disabled} onclick={resetBeatControls}>
						Reset
					</button>
				{/if}
			</div>
		{/if}
		<TinkerPanel {scene} {controls} {wideLayout} {disabled} {oninteract} />
	</aside>
{/if}

<style>
	.tinker-card {
		position: fixed;
		z-index: 22;
		width: min(23.5rem, 46vw, calc(var(--pane-width, 100vw) - 2rem));
		border-radius: 14px;
		background: color-mix(in srgb, var(--bg) 98%, transparent);
		border: 1px solid color-mix(in srgb, var(--ink) 18%, transparent);
		box-shadow:
			0 16px 40px rgba(0, 0, 0, 0.26),
			0 2px 6px rgba(0, 0, 0, 0.14);
		overflow: hidden;
		will-change: opacity, transform;
	}

	.tinker-card.is-fading {
		pointer-events: none;
	}

	.place-bottom-right {
		right: calc(var(--pane-right, 0px) + var(--shell-pad, 1.5rem));
		bottom: 4.15rem;
	}

	.place-bottom-left {
		left: calc(var(--pane-left, 0px) + var(--shell-pad, 1.5rem));
		bottom: 4.15rem;
	}

	.place-top-right {
		right: calc(var(--pane-right, 0px) + var(--shell-pad, 1.5rem));
		top: 4.15rem;
	}

	.place-top-left {
		left: calc(var(--pane-left, 0px) + var(--shell-pad, 1.5rem));
		top: 4.15rem;
	}

	.place-left {
		left: calc(var(--pane-left, 0px) + var(--shell-pad, 1.5rem));
		top: 50%;
	}

	.place-right {
		right: calc(var(--pane-right, 0px) + var(--shell-pad, 1.5rem));
		top: 50%;
	}

	.place-center {
		left: 50%;
		top: 50%;
	}

	.place-bottom {
		left: 50%;
		bottom: 4.15rem;
		width: min(43.5rem, calc(var(--pane-width, 100vw) - 2rem));
	}

	.place-top {
		left: 50%;
		top: 4.15rem;
		width: min(43.5rem, calc(var(--pane-width, 100vw) - 2rem));
	}

	.place-bottom.is-single,
	.place-top.is-single {
		width: min(29rem, calc(var(--pane-width, 100vw) - 2rem));
	}

	.tinker-card.is-mobile {
		left: calc(var(--pane-left, 0px) + 0.65rem);
		right: calc(var(--pane-right, 0px) + 0.65rem);
		top: auto;
		bottom: 4.1rem;
		width: auto;
		max-width: 28rem;
		margin-inline: auto;
	}

	.tinker-card.is-mobile.mobile-top {
		bottom: auto;
		top: 3.6rem;
	}

	.tinker-card.is-mobile.mobile-center {
		bottom: auto;
		top: 50%;
	}

	.strip-top {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.65rem;
		padding: 0.38rem 0.82rem 0.34rem;
		border-bottom: 1px solid var(--hairline);
	}

	.tinker-prompt {
		margin: 0;
		font-family: var(--font-prose);
		font-size: 0.84rem;
		line-height: 1.4;
		color: var(--prose-ink);
	}

	.reset-btn {
		flex-shrink: 0;
		padding: 0.12rem 0.54rem;
		border-radius: 999px;
		border: 1px solid var(--hairline);
		background: transparent;
		color: var(--muted);
		font-family: var(--font-body);
		font-size: 0.72rem;
		font-weight: 500;
		cursor: pointer;
	}

	.reset-btn:hover:not(:disabled) {
		color: var(--ink);
		border-color: color-mix(in srgb, var(--ink) 36%, transparent);
	}
</style>
