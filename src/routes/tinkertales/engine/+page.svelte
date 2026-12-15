<script lang="ts">
	import { StoryPlayer } from '$lib/ui';
	import { createEngineStory } from './story.svelte.ts';
	import { engineUI } from './ui-config.ts';

	const { story } = createEngineStory();
</script>

<svelte:head>
	<title>Engine · API Walkthrough · Tinkertelling</title>
</svelte:head>

<StoryPlayer {story} ui={engineUI} />
