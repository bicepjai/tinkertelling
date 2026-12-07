<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';

	onMount(() => {
		void goto(resolve('/engine'), { replaceState: true });
	});
</script>

<svelte:head>
	<title>Redirecting to Engine · Tinkertelling</title>
</svelte:head>
