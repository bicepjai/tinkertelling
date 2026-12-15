<svelte:head>
	<title>About · Tinkertelling</title>
</svelte:head>

<article class="page">
	<h1>Visual history you can scrub and tinker with.</h1>

	<div class="prose">
		<p>
			Textbooks usually teach a subject backwards—handing you the polished definitions at the end of
			centuries of struggle while hiding why anyone needed them in the first place.
		</p>
		<p>
			<strong>Tinkertelling</strong> combines scrollytelling with explorable explanations:
		</p>
		<ul>
			<li>
				<strong>Real sourced history:</strong> Every chapter follows original papers, letters, and books,
				with numbered citations and honest notes where historians disagree.
			</li>
			<li>
				<strong>One continuous visual:</strong> A single point unfolds and transforms across ideas as
				you scroll or scrub any frame along the timeline.
			</li>
			<li>
				<strong>Live tinkering:</strong> Key parameters stay live on the stage so you can vary numbers
				yourself and watch what changes vs. what stays invariant.
			</li>
		</ul>
	</div>
</article>

<style>
	.page {
		min-height: calc(100dvh - 3.6rem);
		max-width: 52rem;
		margin: 0 auto;
		padding: 7rem 1.75rem 4rem;
	}

	h1 {
		font-size: clamp(2.1rem, 4vw, 3.1rem);
		font-weight: 800;
		margin-bottom: 1.4rem;
	}

	.prose {
		display: flex;
		flex-direction: column;
		gap: 1rem;
		font-size: 1.06rem;
		line-height: 1.62;
		color: color-mix(in srgb, var(--ink-dark) 88%, transparent);
	}

	ul {
		margin: 0.25rem 0 0;
		padding-left: 1.3rem;
		display: flex;
		flex-direction: column;
		gap: 0.65rem;
	}

	strong {
		color: var(--hud-ink);
	}

	@media (max-width: 919px) {
		:global(html:not([data-preview-mode='desktop'])) .page {
			padding: 4.8rem 1.15rem 3rem;
		}

		:global(html:not([data-preview-mode='desktop'])) h1 {
			font-size: clamp(1.85rem, 6.5vw, 2.35rem);
		}

		:global(html:not([data-preview-mode='desktop'])) .prose {
			font-size: 0.98rem;
		}
	}

	:global(html[data-preview-mode='mobile']) .page {
		padding: 4.8rem 1.15rem 3rem;
	}

	:global(html[data-preview-mode='mobile']) h1 {
		font-size: 1.85rem;
	}

	:global(html[data-preview-mode='mobile']) .prose {
		font-size: 0.98rem;
	}
</style>
