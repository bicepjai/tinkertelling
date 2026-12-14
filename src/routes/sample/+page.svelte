<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { onMount } from 'svelte';

	onMount(() => {
		void goto(resolve('/engine'), { replace: true });
	});
</script>

<svelte:head>
	<title>Redirecting to Engine · Tinkertelling</title>
</svelte:head>
