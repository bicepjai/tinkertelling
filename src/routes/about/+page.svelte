<svelte:head>
	<title>About · Tinkertelling</title>
</svelte:head>

<article class="page">
	<p class="kicker">ABOUT TINKERTELLING</p>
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
				<strong>Real sourced history:</strong> Every chapter follows original papers, letters, and
				books, with numbered citations and honest notes where historians disagree.
			</li>
			<li>
				<strong>One continuous visual:</strong> A single point unfolds and transforms across ideas as
				you scroll—or as you drag the timeline scrubber along the bottom bar.
			</li>
			<li>
				<strong>Live tinkering:</strong> Key parameters sit right above the scrubber so you can vary
				numbers yourself and watch what changes vs. what stays invariant.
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

	.kicker {
		font-family: var(--font-mono);
		font-size: 0.73rem;
		font-weight: 700;
		letter-spacing: 0.1em;
		color: var(--accent);
		margin-bottom: 0.55rem;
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
</style>
