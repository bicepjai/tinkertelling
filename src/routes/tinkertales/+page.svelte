<svelte:head>
	<title>Tinkertales · Tinkertelling</title>
</svelte:head>

<section class="page">
	<p class="kicker">TINKERTALES</p>
	<h1>Fields &amp; Lessons</h1>
	<p class="lede">
		Chronological journeys through real papers, experiments, and breakthroughs—built one Tinkertale
		at a time.
	</p>

	<div class="empty-box" role="status">
		<span class="empty-dot" aria-hidden="true"></span>
		<p>No Tinkertales published yet.</p>
	</div>
</section>

<style>
	.page {
		min-height: calc(100dvh - 3.6rem);
		max-width: 56rem;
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
		font-size: clamp(2.2rem, 4vw, 3.2rem);
		font-weight: 800;
		margin-bottom: 0.9rem;
	}

	.lede {
		font-size: 1.06rem;
		line-height: 1.58;
		color: var(--muted-dark);
		max-width: 36rem;
		margin-bottom: 2rem;
	}

	.empty-box {
		padding: 1.35rem 1.45rem;
		border-radius: var(--panel-radius, 10px);
		background: var(--hud-bg);
		border: 1px solid var(--hud-border);
		display: flex;
		align-items: center;
		gap: 0.7rem;
	}

	.empty-dot {
		width: 7px;
		height: 7px;
		border-radius: 2px;
		background: var(--hud-muted);
		opacity: 0.6;
		flex-shrink: 0;
	}

	.empty-box p {
		font-family: var(--font-mono);
		font-size: 0.85rem;
		color: var(--hud-muted);
	}
</style>
