<script lang="ts">
	/**
	 * `Scrubber`: Slim bottom bar (`[ Story icon ]  [ ▶ | ‹ | ━━ scroll-phase map ━━ | › | 01/09 ]`).
	 *
	 * - Maps `0..1` of the page's scroll phases (`scrollProgress`), with beat markers at each
	 *   Beat's `cardCenterY` so dragging reaches Beat cards, Animations, and Tinker phases alike.
	 * - `Story` icon toggles the centered Beat hook popover without scrolling or unwinding Tinker.
	 */
	import { clamp, type Scene } from '$lib/engine';

	type BeatMark = { id: string; pos: number };

	type Props = {
		scene: Scene;
		scrollProgress?: number;
		beatMarks?: BeatMark[];
		activeBeatIndex?: number;
		playing?: boolean;
		storyOpen?: boolean;
		isMobile?: boolean;
		pastCurrentCard?: boolean;
		beforeCurrentCard?: boolean;
		ontoggleplay?: () => void;
		ontogglestory?: () => void;
		onjumpbeat?: (beatIndex: number) => void;
		onscrub: (progress: number) => void;
	};

	let {
		scene,
		scrollProgress,
		beatMarks: propBeatMarks,
		activeBeatIndex: propBeatIdx,
		playing = false,
		storyOpen = false,
		isMobile = false,
		pastCurrentCard = false,
		beforeCurrentCard = false,
		ontoggleplay,
		ontogglestory,
		onjumpbeat,
		onscrub
	}: Props = $props();

	const TICK_COUNT = 36;
	const ticks = Array.from({ length: TICK_COUNT }, (_, i) => i / (TICK_COUNT - 1));

	let trackEl: HTMLDivElement | undefined = $state();
	let dragging = $state(false);

	const progress = $derived(clamp(scrollProgress ?? scene.progress, 0, 1));
	const beatIdx = $derived(propBeatIdx ?? scene.activeBeatIndex);
	const totalBeats = $derived(Math.max(1, scene.beats.length));

	const marks = $derived(
		propBeatMarks ??
			scene.beats.slice(1).map((b) => ({
				id: b.id,
				pos: scene.durationMs > 0 ? clamp(b.startMs / scene.durationMs, 0, 1) : 0
			}))
	);

	const ariaValueText = $derived(
		`Beat ${beatIdx + 1} of ${totalBeats}: ${scene.beats[beatIdx]?.label ?? ''}, ${Math.round(
			progress * 100
		)}% through lesson`
	);

	function scrubFromPointer(e: PointerEvent) {
		if (!trackEl) return;
		const rect = trackEl.getBoundingClientRect();
		const p = clamp((e.clientX - rect.left) / Math.max(1, rect.width), 0, 1);
		onscrub(p);
	}

	function pointerDown(e: PointerEvent) {
		if (e.button !== 0 || !trackEl) return;
		dragging = true;
		trackEl.setPointerCapture(e.pointerId);
		scrubFromPointer(e);
	}

	function pointerMove(e: PointerEvent) {
		if (!dragging) return;
		scrubFromPointer(e);
	}

	function pointerUp() {
		dragging = false;
	}

	function stepBeat(delta: number) {
		// `‹` past current card returns to current card; `›` before rising card centers current card first
		const target =
			(delta < 0 && pastCurrentCard) || (delta > 0 && beforeCurrentCard)
				? beatIdx
				: clamp(beatIdx + delta, 0, totalBeats - 1);
		if (onjumpbeat) {
			onjumpbeat(target);
			return;
		}
		const beat = scene.beats[target];
		if (beat && scene.durationMs > 0) {
			onscrub(clamp(beat.startMs / scene.durationMs, 0, 1));
		}
	}
</script>

<nav
	class={['bottom-bar', isMobile && 'is-mobile']}
	aria-label="Lesson story and timeline controls"
>
	{#if ontogglestory}
		<button
			type="button"
			class={['icon-pill', storyOpen && 'active']}
			aria-pressed={storyOpen}
			aria-label={storyOpen ? 'Hide beat story card' : 'Show beat story card'}
			title={storyOpen ? 'Close story card (Esc)' : 'Read current beat story'}
			onclick={ontogglestory}
		>
			<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
				<path
					d="M2.5 3.2h11M2.5 6.8h11M2.5 10.4h7.2"
					fill="none"
					stroke="currentColor"
					stroke-width="1.6"
					stroke-linecap="round"
				/>
			</svg>
			<span class="story-text">Story</span>
		</button>
	{/if}

	{#if ontoggleplay}
		<button
			type="button"
			class={['play-btn', playing && 'active']}
			aria-label={playing ? 'Pause auto-scroll' : 'Play to next beat card'}
			title={playing ? 'Pause' : 'Auto-scroll to next beat card'}
			onclick={ontoggleplay}
		>
			{playing ? '❚❚' : '▶'}
		</button>
	{/if}

	<button
		type="button"
		class="step-btn"
		aria-label="Previous beat card"
		disabled={beatIdx <= 0 && !pastCurrentCard}
		onclick={() => stepBeat(-1)}
	>
		‹
	</button>

	<div
		class={['tick-track', dragging && 'dragging']}
		bind:this={trackEl}
		role="slider"
		tabindex="0"
		aria-label="Lesson scroll scrubber"
		aria-valuemin={0}
		aria-valuemax={100}
		aria-valuenow={Math.round(progress * 100)}
		aria-valuetext={ariaValueText}
		onpointerdown={pointerDown}
		onpointermove={pointerMove}
		onpointerup={pointerUp}
		onpointercancel={pointerUp}
		onlostpointercapture={pointerUp}
		onkeydown={(e) => {
			if (e.key === ' ' && ontoggleplay) {
				e.preventDefault();
				ontoggleplay();
			} else if (e.key === 'ArrowRight') {
				e.preventDefault();
				e.stopPropagation();
				onscrub(clamp(progress + 0.025, 0, 1));
			} else if (e.key === 'ArrowLeft') {
				e.preventDefault();
				e.stopPropagation();
				onscrub(clamp(progress - 0.025, 0, 1));
			} else if (e.key === 'Home') {
				e.preventDefault();
				onscrub(0);
			} else if (e.key === 'End') {
				e.preventDefault();
				onscrub(1);
			}
		}}
	>
		{#each ticks as t (t)}
			<span class={['tick', t <= progress && 'passed']}></span>
		{/each}

		{#each marks as mark (mark.id)}
			<span
				class={['beat-mark', mark.pos <= progress && 'passed']}
				style:left="{mark.pos * 100}%"
			></span>
		{/each}

		<span class="needle" style:left="{progress * 100}%"></span>
	</div>

	<button
		type="button"
		class="step-btn"
		aria-label="Next beat card"
		disabled={beatIdx >= totalBeats - 1}
		onclick={() => stepBeat(1)}
	>
		›
	</button>

	<span class="beat-counter">
		{String(beatIdx + 1).padStart(2, '0')}/{String(totalBeats).padStart(2, '0')}
	</span>
</nav>

<style>
	.bottom-bar {
		position: fixed;
		left: 50%;
		bottom: 0.9rem;
		transform: translateX(-50%);
		z-index: 24;
		display: flex;
		align-items: center;
		gap: 0.45rem;
		width: min(36rem, calc(var(--pane-width, 100vw) - 1.5rem));
		padding: 0.38rem 0.58rem;
		border-radius: 999px;
		background: color-mix(in srgb, var(--bg) 90%, transparent);
		backdrop-filter: blur(14px);
		-webkit-backdrop-filter: blur(14px);
		border: 1px solid color-mix(in srgb, var(--ink) 16%, transparent);
		box-shadow: 0 10px 28px rgba(0, 0, 0, 0.24);
		user-select: none;
		-webkit-user-select: none;
	}

	.icon-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.32rem;
		height: 1.9rem;
		padding: 0 0.62rem;
		border-radius: 999px;
		border: 1px solid var(--hairline);
		background: transparent;
		color: var(--muted);
		font-family: var(--font-body);
		font-size: 0.72rem;
		font-weight: 500;
		cursor: pointer;
		flex-shrink: 0;
	}

	.icon-pill:hover {
		color: var(--ink);
		border-color: color-mix(in srgb, var(--ink) 34%, transparent);
	}

	.icon-pill.active {
		background: color-mix(in srgb, var(--role-accent) 20%, transparent);
		border-color: var(--role-accent);
		color: var(--ink);
	}

	.play-btn,
	.step-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 1.9rem;
		height: 1.9rem;
		border-radius: 999px;
		border: 1px solid var(--hairline);
		background: transparent;
		color: var(--ink);
		font-family: var(--font-body);
		font-size: 0.74rem;
		cursor: pointer;
		flex-shrink: 0;
	}

	.play-btn.active {
		background: var(--role-accent);
		border-color: var(--role-accent);
		color: var(--bg);
	}

	.step-btn:disabled {
		opacity: 0.34;
		cursor: default;
	}

	.tick-track {
		position: relative;
		flex: 1 1 auto;
		height: 1.55rem;
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 0 2px;
		cursor: pointer;
		touch-action: none;
	}

	.tick {
		width: 1.5px;
		height: 0.42rem;
		border-radius: 1px;
		background: color-mix(in srgb, var(--ink) 20%, transparent);
	}

	.tick.passed {
		background: color-mix(in srgb, var(--role-accent) 62%, transparent);
	}

	.beat-mark {
		position: absolute;
		top: 50%;
		width: 3px;
		height: 0.82rem;
		transform: translate(-50%, -50%);
		border-radius: 2px;
		background: color-mix(in srgb, var(--ink) 45%, transparent);
		pointer-events: none;
	}

	.beat-mark.passed {
		background: var(--role-accent);
	}

	.needle {
		position: absolute;
		top: 50%;
		width: 10px;
		height: 10px;
		transform: translate(-50%, -50%);
		border-radius: 999px;
		background: var(--role-accent);
		box-shadow: 0 0 0 3px color-mix(in srgb, var(--role-accent) 26%, transparent);
		pointer-events: none;
	}

	.beat-counter {
		font-family: var(--font-body);
		font-variant-numeric: tabular-nums;
		font-size: 0.76rem;
		font-weight: 600;
		color: var(--muted);
		padding-right: 0.25rem;
		flex-shrink: 0;
	}

	.bottom-bar.is-mobile .story-text {
		display: none;
	}

	@media (max-width: 600px) {
		.story-text {
			display: none;
		}
	}
</style>
