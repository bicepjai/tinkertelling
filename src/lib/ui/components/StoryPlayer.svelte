<script lang="ts">
	/**
	 * `StoryPlayer`: Web UI player rendering any pure TypeScript `Story` (`$lib/story`)
	 * across Desktop (`>= 920px`) and Mobile (`< 920px`).
	 *
	 * Accepts an optional `ui` (`StoryUIConfig`) map so every beat's Beat card, Tinker card,
	 * and overlay leader offsets can be configured independently in the Web UI layer without
	 * leaking screen coordinates or layout zones into `$lib/story`.
	 */
	import type { Story } from '$lib/story';
	import Beat from './Beat.svelte';
	import Callout from './Callout.svelte';
	import { resolveStoryUI, type DeckLayoutMode, type StoryUIConfig } from '../core/deck-context.ts';
	import Deck from './Deck.svelte';
	import StageAttach from './StageAttach.svelte';

	let {
		story,
		mode = 'auto',
		ui = {}
	}: {
		story: Story;
		mode?: DeckLayoutMode;
		ui?: StoryUIConfig;
	} = $props();

	const paperMix = $derived(story.paperMix ? story.paperMix() : 0);
	const resolvedUI = $derived(resolveStoryUI(story, ui));
</script>

<Deck scene={story.scene} {mode} {paperMix} idle={story.idle ?? true}>
	{#snippet header()}
		{#if story.kicker}
			<p class="story-kicker">{story.kicker}</p>
		{/if}
		<h1 class="story-title">{story.title}</h1>
	{/snippet}

	{#snippet overlays()}
		{#if story.attaches}
			{#each story.attaches as att, idx (att.id ?? idx)}
				{@const attUi = att.id ? resolvedUI.attaches[att.id] : undefined}
				<StageAttach
					of={att.of}
					at={att.at}
					offset={attUi?.offset}
					align={attUi?.align}
					role={att.role}
					pill={att.pill}
					opacity={att.opacity?.()}
				>
					{typeof att.text === 'function' ? att.text() : att.text}
				</StageAttach>
			{/each}
		{/if}

		{#if story.callouts}
			{#each story.callouts as c, idx (c.id ?? idx)}
				{@const calloutUi = c.id ? resolvedUI.callouts[c.id] : undefined}
				<Callout
					of={c.of}
					at={c.at}
					offset={calloutUi?.offset}
					title={c.title}
					detail={typeof c.detail === 'function' ? c.detail() : c.detail}
					role={c.role}
					opacity={c.opacity?.()}
				/>
			{/each}
		{/if}
	{/snippet}

	{#each story.beats as b (b.id)}
		{@const beatUi = resolvedUI.beats[b.id]}
		{@const paragraphs = Array.isArray(b.prose) ? b.prose : [b.prose]}
		<Beat
			id={b.id}
			place={beatUi.card.place}
			mobilePlace={beatUi.card.mobilePlace}
			enabled={beatUi.card.enabled}
			stageDim={beatUi.card.stageDim}
			eyebrow={b.section}
			title={b.title}
			formula={b.code}
			prompt={b.tinkerPrompt}
			tinker={b.tinker}
			tinkerPlace={beatUi.tinker.place}
			tinkerMobilePlace={beatUi.tinker.mobilePlace}
			tinkerEntryFade={beatUi.tinker.entryFade}
			maxControls={beatUi.tinker.maxControls}
		>
			{#each paragraphs as p, pIdx (pIdx)}
				<p>{p}</p>
			{/each}
		</Beat>
	{/each}
</Deck>

<style>
	.story-kicker {
		font-family: var(--font-body);
		font-size: 0.7rem;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.06em;
		color: var(--role-accent);
		margin-bottom: 0.2rem;
	}

	.story-title {
		font-family: var(--font-display);
		font-size: clamp(1.2rem, 2vw, 1.55rem);
		font-weight: 600;
		color: var(--ink);
	}
</style>
