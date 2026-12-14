<script lang="ts">
	import { SHELL_LAYOUT, StoryPlayer, type DeckLayoutMode } from '$lib/ui';
	import { createEngineStory } from './story.svelte.ts';
	import { engineUI } from './ui-config.ts';

	let mode = $state<DeckLayoutMode>('auto');
	let winW = $state(typeof window !== 'undefined' ? window.innerWidth : 1280);
	const effectiveMobile = $derived(
		mode === 'mobile' ? true : mode === 'desktop' ? false : winW < SHELL_LAYOUT.mobileBreakPx
	);
	const activeMode = $derived<'mobile' | 'desktop'>(effectiveMobile ? 'mobile' : 'desktop');

	$effect.pre(() => {
		document.documentElement.dataset.previewMode = activeMode;
		return () => {
			delete document.documentElement.dataset.previewMode;
		};
	});

	const { story } = createEngineStory();
</script>

<svelte:window bind:innerWidth={winW} />

<svelte:head>
	<title>Engine · API Walkthrough · Tinkertelling</title>
</svelte:head>

<div class="mode-toggle" data-mode={activeMode} role="group" aria-label="Preview layout mode">
	<button
		type="button"
		class={['mode-pill', 'pill-desktop', !effectiveMobile && 'active']}
		aria-pressed={!effectiveMobile}
		onclick={() => (mode = 'desktop')}
	>
		Desktop
	</button>
	<button
		type="button"
		class={['mode-pill', 'pill-mobile', effectiveMobile && 'active']}
		aria-pressed={effectiveMobile}
		onclick={() => (mode = 'mobile')}
	>
		Mobile
	</button>
</div>

<StoryPlayer {story} mode={activeMode} ui={engineUI} />

<style>
	.mode-toggle {
		position: fixed;
		top: 3.55rem;
		right: var(--shell-pad, 1.5rem);
		z-index: 44;
		display: inline-flex;
		align-items: center;
		gap: 0.18rem;
		padding: 0.22rem;
		border-radius: 999px;
		background: var(--hud-bg);
		border: 1px solid var(--hud-border);
	}

	.mode-toggle[data-mode='mobile'] {
		top: 0.9rem;
	}

	.mode-pill {
		padding: 0.26rem 0.74rem;
		border-radius: 999px;
		border: 0;
		background: transparent;
		color: var(--hud-muted);
		font-family: var(--font-body);
		font-size: 0.74rem;
		font-weight: 500;
		cursor: pointer;
		transition:
			background 0.16s ease,
			color 0.16s ease;
	}

	.mode-pill:hover {
		color: var(--hud-ink);
	}

	.mode-pill.active {
		background: var(--hud-ink);
		color: var(--bg-dark);
	}

	@media (max-width: 740px) {
		.mode-toggle[data-mode='mobile'] {
			top: 0.48rem;
			right: calc(max(0px, 50vw - 206px) + 3.1rem);
			padding: 0.18rem;
		}

		.mode-toggle[data-mode='mobile'] .mode-pill {
			font-size: 0.68rem;
			padding: 0.22rem 0.58rem;
		}
	}
</style>
