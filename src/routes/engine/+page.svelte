<script lang="ts">
	import { SHELL_LAYOUT, StoryPlayer, type DeckLayoutMode } from '$lib/ui';
	import { createEngineStory } from './story.svelte.ts';
	import { engineUI } from './ui-config.ts';

	let mode = $state<DeckLayoutMode>('auto');
	let winW = $state(1280);
	const effectiveMobile = $derived(
		mode === 'mobile' ? true : mode === 'desktop' ? false : winW < SHELL_LAYOUT.mobileBreakPx
	);

	const { story } = createEngineStory();
</script>

<svelte:window bind:innerWidth={winW} />

<svelte:head>
	<title>Engine · API Walkthrough · Tinkertelling</title>
</svelte:head>

<div class="mode-toggle" role="group" aria-label="Preview layout mode">
	<button
		type="button"
		class={['mode-pill', !effectiveMobile && 'active']}
		aria-pressed={!effectiveMobile}
		onclick={() => (mode = 'desktop')}
	>
		Desktop
	</button>
	<button
		type="button"
		class={['mode-pill', effectiveMobile && 'active']}
		aria-pressed={effectiveMobile}
		onclick={() => (mode = 'mobile')}
	>
		Mobile
	</button>
</div>

<StoryPlayer {story} {mode} ui={engineUI} />

<style>
	.mode-toggle {
		position: fixed;
		top: 0.9rem;
		left: 50%;
		transform: translateX(-50%);
		z-index: 35;
		display: inline-flex;
		align-items: center;
		gap: 0.2rem;
		padding: 0.24rem;
		border-radius: 999px;
		background: var(--hud-bg);
		backdrop-filter: blur(12px);
		-webkit-backdrop-filter: blur(12px);
		border: 1px solid var(--hud-border);
		box-shadow: 0 6px 20px rgba(0, 0, 0, 0.22);
	}

	.mode-pill {
		padding: 0.26rem 0.78rem;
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

	@media (max-width: 680px) {
		.mode-toggle {
			top: 0.48rem;
			left: 50%;
			transform: translateX(-50%);
			padding: 0.18rem;
		}

		.mode-pill {
			font-size: 0.68rem;
			padding: 0.22rem 0.58rem;
		}
	}
</style>
