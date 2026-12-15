<script lang="ts">
	/**
	 * `Stage`: Full-bleed pinned viewport hosting `WebGLLayer`, `VectorOverlay`,
	 * HTML attach/callout overlays, active cue captions, pure-CSS `.stage-veil` dim,
	 * hidden MathML, and a throttled (`300ms` settle, once-per-beat-visit) `aria-live="polite"`
	 * region announcing on-stage explanatory marks and Tinker arrival without stealing focus.
	 */
	import { untrack, type Snippet } from 'svelte';
	import type { Palette, Scene } from '$lib/engine';
	import {
		getDeckContext,
		getSiteLayoutModeContext,
		hasDeckContext,
		isMobileLayout,
		setDeckContext,
		type MathMLCacheState
	} from '../core/deck-context.ts';
	import { resolveStageVisibleMathML } from '../core/deck-sync.svelte.ts';
	import {
		DEFAULT_ENDPOINTS,
		customRoleCssVars,
		readThemeEndpoints,
		withSceneRoles
	} from '../theme/palette.ts';
	import VectorOverlay from './VectorOverlay.svelte';
	import WebGLLayer from './WebGLLayer.svelte';

	let {
		scene,
		palette: propPalette,
		stageDim = 0,
		idle = false,
		overlays
	}: {
		scene: Scene;
		palette?: Palette;
		stageDim?: number;
		/** Runs `scene.tickIdle` automatically when `<Stage>` is mounted standalone outside `<Deck>`. */
		idle?: boolean;
		overlays?: Snippet;
	} = $props();

	const insideDeck = hasDeckContext();
	const siteModeGetter = getSiteLayoutModeContext();
	if (!insideDeck) {
		setDeckContext({
			getScene: () => scene,
			registerBeatLayout: () => {}
		});
	}
	const deckCtx = getDeckContext();

	$effect.pre(() => {
		if (insideDeck) return;
		const mobile = isMobileLayout(siteModeGetter?.() ?? 'auto', scene.camera.width || 1280);
		scene.setRenderTier(mobile ? 'mobile' : 'desktop');
	});

	let stageEl: HTMLDivElement | undefined = $state();
	let mountedPalette = $state<Palette | null>(null);
	const palette = $derived(
		propPalette ?? mountedPalette ?? withSceneRoles(DEFAULT_ENDPOINTS, scene.roles).dark
	);
	const customRoleStyle = $derived(customRoleCssVars(palette));

	const mathNodes = $derived(
		scene.shapes.flatMap((s) => s.family()).filter((n) => typeof n.accessibleMathML === 'function')
	);

	const labelNodes = $derived(
		scene.shapes.flatMap((s) => s.family()).filter((n) => typeof n.accessibleLabel === 'function')
	);

	const idleQuarterTick = $derived(Math.floor(scene.beatIdleSec * 4));
	let mathCache: MathMLCacheState | undefined;
	const visibleMathML = $derived.by((): { id: number; mml: string }[] => {
		void idleQuarterTick;
		mathCache = resolveStageVisibleMathML(scene, mathNodes, insideDeck, deckCtx, mathCache);
		return mathCache.items;
	});

	// ---- Throttled Polite Live Region (once per beat visit, after 300ms scroll stillness) ----
	let liveAnnouncement = $state('');
	let lastVisitedBeatIdx = -1;
	const announcedInVisit = new Set<string>();

	$effect(() => {
		const settledTick = deckCtx.getScrollSettledTick?.() ?? 0;
		if (!insideDeck || settledTick <= 0) return;

		untrack(() => {
			const phaseState = deckCtx.getPhaseState?.();
			const beatIdx = phaseState?.beatIndex ?? scene.activeBeatIndex;
			if (beatIdx !== lastVisitedBeatIdx) {
				lastVisitedBeatIdx = beatIdx;
				announcedInVisit.clear();
			}

			// Do not announce mid-card while the Beat hook card itself owns focus
			if (phaseState?.phase === 'card') return;

			const fresh: string[] = [];

			for (const node of labelNodes) {
				if (node.effectiveOpacity <= 0.5) continue;
				const lbl = node.accessibleLabel?.();
				if (!lbl) continue;
				// Key by `node.id` so a settled `LiveNumber` announces once per beat visit
				const key = `shape:${node.id}`;
				if (!announcedInVisit.has(key)) {
					announcedInVisit.add(key);
					fresh.push(lbl);
				}
			}

			const callouts = deckCtx.getVisibleCalloutLabels?.() ?? [];
			for (const text of callouts) {
				const key = `callout:${text}`;
				if (!announcedInVisit.has(key)) {
					announcedInVisit.add(key);
					fresh.push(text);
				}
			}

			if (scene.activeCue?.caption) {
				const cueKey = `cue:${scene.activeCue.caption}`;
				if (!announcedInVisit.has(cueKey)) {
					announcedInVisit.add(cueKey);
					fresh.push(scene.activeCue.caption);
				}
			}

			const tinkerInfo = deckCtx.getActiveTinkerInfo?.(beatIdx);
			if (phaseState?.phase === 'tinker' && tinkerInfo && tinkerInfo.count > 0) {
				const tinkerKey = `tinker:${beatIdx}`;
				if (!announcedInVisit.has(tinkerKey)) {
					announcedInVisit.add(tinkerKey);
					const beat = scene.beats[beatIdx];
					fresh.push(
						tinkerInfo.prompt
							? `Interactive controls ready: ${tinkerInfo.prompt}`
							: `Interactive controls ready for ${beat?.label ?? 'this beat'}.`
					);
				}
			}

			if (fresh.length > 0) {
				liveAnnouncement = fresh.join(' — ');
			}
		});
	});

	$effect(() => {
		const el = stageEl;
		if (propPalette || !el) return;
		const syncTheme = () => {
			mountedPalette = readThemeEndpoints(el, scene.roles).dark;
		};
		syncTheme();
		window.addEventListener('tk:theme-change', syncTheme);
		return () => window.removeEventListener('tk:theme-change', syncTheme);
	});

	$effect(() => {
		if (insideDeck || !idle || !scene.hasIdleHandlers) return;
		if (
			typeof matchMedia !== 'undefined' &&
			matchMedia('(prefers-reduced-motion: reduce)').matches
		) {
			return;
		}
		let raf = 0;
		const start = performance.now();
		const loop = (now: number) => {
			scene.tickIdle((now - start) / 1000);
			raf = requestAnimationFrame(loop);
		};
		raf = requestAnimationFrame(loop);
		return () => cancelAnimationFrame(raf);
	});
</script>

<div
	class="stage"
	bind:this={stageEl}
	bind:clientWidth={scene.camera.width}
	bind:clientHeight={scene.camera.height}
	style={customRoleStyle || undefined}
	role="region"
	aria-label={scene.title}
>
	<WebGLLayer {scene} {palette} />
	<VectorOverlay {scene} {palette} />

	{#if visibleMathML.length > 0}
		<div class="sr-mathml">
			{#each visibleMathML as item (item.id)}
				<span class="sr-mathml-item">{@html item.mml}</span>
			{/each}
		</div>
	{/if}

	<div class="sr-live" aria-live="polite" aria-atomic="true">
		{liveAnnouncement}
	</div>

	{#if overlays}
		<div class="html-overlays">
			{@render overlays()}
		</div>
	{/if}

	{#if scene.activeCue?.caption}
		<div class="cue-caption" aria-hidden="true">
			{scene.activeCue.caption}
		</div>
	{/if}

	<div class="stage-veil" style:opacity={stageDim} aria-hidden="true"></div>
</div>

<style>
	.stage {
		position: fixed;
		top: 0;
		bottom: 0;
		left: var(--pane-left, 0px);
		width: var(--pane-width, 100vw);
		z-index: 1;
		overflow: hidden;
		background: var(--bg);
	}

	.sr-mathml,
	.sr-live {
		position: absolute;
		width: 1px;
		height: 1px;
		padding: 0;
		margin: -1px;
		overflow: hidden;
		clip: rect(0, 0, 0, 0);
		white-space: nowrap;
		border: 0;
	}

	.html-overlays {
		position: absolute;
		inset: 0;
		z-index: 4;
		pointer-events: none;
	}

	.cue-caption {
		position: absolute;
		left: 50%;
		bottom: 4.8rem;
		transform: translateX(-50%);
		z-index: 6;
		max-width: min(34rem, calc(var(--pane-width, 100vw) - 1.5rem));
		padding: 0.36rem 0.78rem;
		border-radius: 999px;
		background: color-mix(in srgb, var(--bg) 88%, transparent);
		border: 1px solid var(--hairline);
		font-family: var(--font-prose);
		font-size: 0.88rem;
		color: var(--prose-ink);
		text-align: center;
		pointer-events: none;
	}

	.stage-veil {
		position: absolute;
		inset: 0;
		z-index: 8;
		background: var(--bg);
		pointer-events: none;
	}
</style>
