<script lang="ts">
	import { resolve } from '$app/paths';
</script>

<svelte:head>
	<title>Tinkertales · Tinkertelling</title>
</svelte:head>

<section class="page">
	<h1>Tinkertales</h1>
	<p class="lede">
		Chronological journeys through real papers, experiments, and breakthroughs—built one Tinkertale
		at a time.
	</p>

	<p class="empty-note">
		No Tinkertales are published yet. In the meantime, explore the interactive stage in the
		<a href={resolve('/tinkertales/engine')}>Engine walkthrough</a>.
	</p>
</section>

<style>
	.page {
		min-height: calc(100dvh - 3.6rem);
		max-width: 52rem;
		margin: 0 auto;
		padding: 7rem 1.75rem 4rem;
	}

	h1 {
		font-size: clamp(2.2rem, 4vw, 3.2rem);
		font-weight: 800;
		margin-bottom: 0.9rem;
	}

	.lede {
		font-size: 1.06rem;
		line-height: 1.58;
		color: color-mix(in srgb, var(--ink-dark) 88%, transparent);
		max-width: 36rem;
		margin-bottom: 1.5rem;
	}

	.empty-note {
		font-size: 0.98rem;
		line-height: 1.58;
		color: var(--muted-dark);
		max-width: 36rem;
		padding-top: 1.25rem;
		border-top: 1px solid var(--hud-border);
	}

	.empty-note a {
		color: var(--ink-dark);
		text-underline-offset: 0.2em;
	}

	.empty-note a:hover {
		color: var(--accent);
	}

	@media (max-width: 919px) {
		:global(html:not([data-preview-mode='desktop'])) .page {
			padding: 4.8rem 1.15rem 3rem;
		}

		:global(html:not([data-preview-mode='desktop'])) h1 {
			font-size: clamp(1.9rem, 6.5vw, 2.4rem);
		}

		:global(html:not([data-preview-mode='desktop'])) .lede {
			font-size: 0.98rem;
		}
	}

	:global(html[data-preview-mode='mobile']) .page {
		padding: 4.8rem 1.15rem 3rem;
	}

	:global(html[data-preview-mode='mobile']) h1 {
		font-size: 1.9rem;
	}

	:global(html[data-preview-mode='mobile']) .lede {
		font-size: 0.98rem;
	}
</style>
