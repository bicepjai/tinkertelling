<script lang="ts">
	/**
	 * `Beat`: Attention hook card (`<Beat id="loop" place="...">`).
	 *
	 * - Desktop: honors `place` (`'center'` default, `'left'`, `'right'`, `'top-left'`, `'top'`,
	 *   `'top-right'`, `'bottom-left'`, `'bottom'`, `'bottom-right'`) while scrolling smoothly
	 *   up through the pane (`translate3d(0, cardOffsetVh, 0)`) just like mobile.
	 * - Mobile: clean single-column card (`'bottom'` default, `'center'`, `'top'`) scrolling up through the pane.
	 * - Re-renders centered when the reader clicks the bottom-bar `Story` icon (`storyPopoverOpen`).
	 */
	import { untrack, type Snippet } from 'svelte';
	import type { TinkerControl } from '$lib/story';
	import {
		UI_DEFAULTS,
		assertMaxTinkerControls,
		getDeckContext,
		validateUITinkerControls,
		type BeatZone,
		type MobileCardZone,
		type TinkerPlace
	} from '../core/deck-context.ts';

	type Props = {
		id: string;
		place?: BeatZone;
		mobilePlace?: MobileCardZone;
		enabled?: boolean;
		stageDim?: number;
		eyebrow?: string;
		title?: string;
		formula?: string;
		prompt?: string;
		tinker?: readonly TinkerControl[];
		tinkerPlace?: TinkerPlace;
		tinkerMobilePlace?: MobileCardZone;
		tinkerEntryFade?: boolean;
		maxControls?: number;
		children: Snippet;
	};

	let {
		id,
		place = UI_DEFAULTS.cardPlace,
		mobilePlace = UI_DEFAULTS.cardMobilePlace,
		enabled = UI_DEFAULTS.cardEnabled,
		stageDim,
		eyebrow,
		title,
		formula,
		prompt,
		tinker,
		tinkerPlace,
		tinkerMobilePlace = UI_DEFAULTS.tinkerMobilePlace,
		tinkerEntryFade = UI_DEFAULTS.tinkerEntryFade,
		maxControls,
		children
	}: Props = $props();

	const ctx = getDeckContext();
	const scene = $derived(ctx.getScene());

	$effect.pre(() => {
		const beatId = id;
		const controls = tinker;
		const alreadyBoundByStory = (scene.beatById(beatId)?.params.length ?? 0) > 0;
		if (alreadyBoundByStory) {
			assertMaxTinkerControls(beatId, controls?.length ?? 0, maxControls);
		} else {
			validateUITinkerControls(beatId, controls, maxControls);
			if (controls?.length) {
				untrack(() => {
					scene.setBeatParams(
						beatId,
						controls.map((c) => ({
							param: c.param,
							discrete: c.kind === 'toggle' || c.kind === 'select'
						}))
					);
				});
			}
		}
		ctx.registerBeatLayout(beatId, {
			zone: place,
			mobileZone: mobilePlace,
			cardEnabled: enabled,
			stageDim,
			prompt,
			tinker: controls,
			tinkerPlace,
			tinkerMobilePlace,
			tinkerEntryFade
		});
		return () => ctx.registerBeatLayout(beatId, null);
	});

	const beat = $derived(scene.beatById(id));
	const isMobile = $derived(ctx.getIsMobile?.() ?? false);
	const phaseState = $derived(ctx.getPhaseState?.());
	const storyPopoverOpen = $derived(ctx.getStoryPopoverOpen?.() ?? false);

	const isCurrentBeat = $derived(
		beat !== undefined &&
			(phaseState ? phaseState.beatIndex === beat.index : scene.activeBeatId === id)
	);
	const isPopover = $derived(
		isCurrentBeat &&
			storyPopoverOpen &&
			(phaseState?.phase !== 'card' ||
				Math.abs(phaseState?.cardOffsetVh ?? 0) > 6 ||
				(phaseState?.cardOpacity ?? 1) < 0.95)
	);
	const isScrollCard = $derived(
		enabled &&
			isCurrentBeat &&
			(!phaseState || (phaseState.phase === 'card' && phaseState.cardOpacity > 0.01))
	);
	const showVisibleCard = $derived(isScrollCard || isPopover);

	const effectiveZone = $derived<BeatZone>(isMobile || isPopover ? 'center' : place);
	const cardOffsetVh = $derived(isPopover ? 0 : (phaseState?.cardOffsetVh ?? 0));
	const cardAlpha = $derived(isPopover ? 1 : (phaseState?.cardOpacity ?? 1));

	const stepIndex = $derived(beat ? beat.index + 1 : 1);
	const totalSteps = $derived(Math.max(1, scene.beats.length));
	const cleanEyebrow = $derived(
		eyebrow?.replace(/^(?:step\s*)?0*\d+\s*[·•:\-–—|/]\s*/i, '').trim()
	);
</script>

{#if showVisibleCard}
	<section
		id="beat-card-{id}"
		class={[
			'beat-slot',
			`zone-${effectiveZone}`,
			isMobile && 'is-mobile',
			isMobile && `mobile-${mobilePlace}`,
			isPopover && 'is-popover'
		]}
		data-beat={id}
		style:opacity={cardAlpha}
	>
		<div class="card" style:transform="translate3d(0, {cardOffsetVh.toFixed(2)}vh, 0)">
			<div class="meta-row">
				<span class="step-num">
					{String(stepIndex).padStart(2, '0')} / {String(totalSteps).padStart(2, '0')}
				</span>
				{#if cleanEyebrow}
					<span class="eyebrow">{cleanEyebrow}</span>
				{/if}
				{#if isPopover}
					<button
						type="button"
						class="close-popover-btn"
						aria-label="Close story card"
						onclick={() => ctx.closeStoryPopover?.()}
					>
						Close ✕
					</button>
				{/if}
			</div>

			{#if title}
				<h2>{title}</h2>
			{/if}

			<div class="prose">
				{@render children()}
			</div>

			{#if formula}
				<div class="formula-pill">{formula}</div>
			{/if}
		</div>
	</section>
{:else}
	<section id="beat-sr-{id}" class="sr-only" data-beat={id}>
		{#if title}<h2>{title}</h2>{/if}
		{@render children()}
	</section>
{/if}

<style>
	.beat-slot {
		position: fixed;
		top: 3.8rem;
		bottom: 4.6rem;
		left: var(--pane-left, 0px);
		width: var(--pane-width, 100vw);
		padding: 0 1rem;
		box-sizing: border-box;
		z-index: 15;
		display: flex;
		align-items: center;
		justify-content: center;
		pointer-events: none;
		will-change: opacity;
	}

	.zone-center:not(.is-popover) {
		padding-top: clamp(4.2rem, 11vh, 6.4rem);
	}

	.zone-left,
	.zone-top-left,
	.zone-bottom-left {
		justify-content: flex-start;
		padding-left: var(--shell-pad, 1.5rem);
	}

	.zone-right,
	.zone-top-right,
	.zone-bottom-right {
		justify-content: flex-end;
		padding-right: var(--shell-pad, 1.5rem);
	}

	.zone-top,
	.zone-top-left,
	.zone-top-right {
		align-items: flex-start;
		padding-top: 0.75rem;
	}

	.zone-bottom,
	.zone-bottom-left,
	.zone-bottom-right {
		align-items: flex-end;
		padding-bottom: 0.75rem;
	}

	.sr-only {
		position: fixed;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}

	.card {
		pointer-events: auto;
		container-type: inline-size;
		width: min(35rem, calc(var(--pane-width, 100vw) - 2rem));
		max-height: calc(100dvh - 10rem);
		overflow-y: auto;
		padding: clamp(1.35rem, 2.5vw, 1.9rem) clamp(1.4rem, 3vw, 2.2rem);
		border-radius: 16px;
		background: color-mix(in srgb, var(--bg) 98.5%, transparent);
		border: 1px solid color-mix(in srgb, var(--ink) 16%, transparent);
		box-shadow:
			0 24px 64px rgba(0, 0, 0, 0.38),
			0 2px 8px rgba(0, 0, 0, 0.18);
		will-change: transform;
	}

	.zone-left .card,
	.zone-right .card,
	.zone-top-left .card,
	.zone-top-right .card,
	.zone-bottom-left .card,
	.zone-bottom-right .card {
		width: min(32rem, 42vw);
	}

	.meta-row {
		display: flex;
		align-items: center;
		flex-wrap: nowrap;
		gap: 0.6rem;
		margin-bottom: 0.52rem;
		font-family: var(--font-body);
		font-size: 0.78rem;
		font-weight: 500;
		font-variant-numeric: tabular-nums;
		white-space: nowrap;
	}

	.step-num {
		color: var(--role-accent);
		font-weight: 600;
		white-space: nowrap;
		flex-shrink: 0;
	}

	.eyebrow {
		color: var(--muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		min-width: 0;
	}

	.close-popover-btn {
		margin-left: auto;
		padding: 0.18rem 0.56rem;
		border-radius: 999px;
		border: 1px solid var(--hairline);
		background: transparent;
		color: var(--muted);
		font-family: var(--font-body);
		font-size: 0.74rem;
		font-weight: 500;
		cursor: pointer;
	}

	.close-popover-btn:hover {
		color: var(--title-ink);
		border-color: color-mix(in srgb, var(--ink) 35%, transparent);
	}

	h2 {
		margin: 0 0 0.55rem;
		font-family: var(--font-display);
		font-size: clamp(1.24rem, 1.05rem + 1.15cqi, 1.56rem);
		font-weight: 600;
		line-height: 1.24;
		letter-spacing: -0.02em;
		color: var(--title-ink);
	}

	.prose {
		font-family: var(--font-prose);
		font-weight: 400;
		font-size: clamp(1.0625rem, 0.85rem + 1.1cqi, 1.2rem);
		line-height: 1.6;
		color: var(--prose-ink);
	}

	.prose :global(p) {
		margin: 0.7em 0;
	}

	.prose :global(p:first-child) {
		margin-top: 0;
	}

	.prose :global(p:last-child) {
		margin-bottom: 0;
	}

	.prose :global(strong),
	.prose :global(b) {
		color: var(--title-ink);
		font-weight: 500;
	}

	.prose :global(code) {
		font-family: var(--font-code);
		font-size: 0.85em;
		color: var(--muted);
		background: color-mix(in srgb, var(--ink) 7%, transparent);
		padding: 0.12em 0.38em;
		border-radius: 5px;
	}

	.formula-pill {
		margin-top: 0.85rem;
		padding: 0.5rem 0.78rem;
		border-radius: 9px;
		background: color-mix(in srgb, var(--ink) 6%, transparent);
		border: 1px solid var(--hairline);
		font-family: var(--font-code);
		font-size: 0.8rem;
		line-height: 1.48;
		color: var(--muted);
		overflow-x: auto;
	}

	.beat-slot.is-mobile {
		top: 3.1rem;
		bottom: 4.1rem;
		padding: 0 0.75rem 0.9rem;
		justify-content: center;
		align-items: flex-end;
	}

	.beat-slot.is-mobile.mobile-center {
		padding: 0 0.75rem;
		align-items: center;
	}

	.beat-slot.is-mobile.mobile-top {
		padding: 0.75rem 0.75rem 0;
		align-items: flex-start;
	}

	.beat-slot.is-mobile .card {
		width: min(28rem, calc(var(--pane-width, 100vw) - 1.5rem));
		padding: 1.1rem 1.15rem;
		max-height: calc(100dvh - 8rem);
	}

	@media (max-width: 919px) {
		:global(.deck[data-mode='auto']) .beat-slot:not(.is-popover) {
			top: 3.1rem;
			bottom: 4.1rem;
			padding: 0 0.75rem 0.9rem;
			justify-content: center;
			align-items: flex-end;
		}

		:global(.deck[data-mode='auto']) .beat-slot:not(.is-popover).mobile-center {
			padding: 0 0.75rem;
			align-items: center;
		}

		:global(.deck[data-mode='auto']) .beat-slot:not(.is-popover).mobile-top {
			padding: 0.75rem 0.75rem 0;
			align-items: flex-start;
		}

		:global(.deck[data-mode='auto']) .beat-slot:not(.is-popover) .card {
			width: min(28rem, calc(var(--pane-width, 100vw) - 1.5rem));
			padding: 1.1rem 1.15rem;
			max-height: calc(100dvh - 8rem);
		}
	}
</style>
