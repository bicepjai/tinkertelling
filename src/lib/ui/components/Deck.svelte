<script lang="ts">
	/**
	 * `Deck`: Single-focus NYT scrollytelling shell orchestrator.
	 *
	 * Core guarantees:
	 *  - `window.scrollY` is the single driver of every frame:
	 *      `frame = f(scrollY, viewport, activeTinkerBeat, storyPopoverOpen)`
	 *  - Per-beat rhythm:
	 *      `[ Beat Card ] ──► [ Scroll-Driven Animation ] ──► [ Tinker Phase* ] ──► [ Next Beat Card ]`
	 *  - Overlapping `150px` unwind (both downward into the next Beat card and upward back into
	 *    Animation), reversible mid-fade and cleared once `tinkerWeight === 0`.
	 *  - `Play` and `ArrowRight`/`ArrowLeft` smoothly auto-scroll the page (`1.5s` dwell on Tinker,
	 *    stopping dead-center on the next Beat card so readers read at their own pace; instant
	 *    phase-by-phase steps under `prefers-reduced-motion: reduce`).
	 */
	import { untrack, type Snippet } from 'svelte';
	import { SvelteMap } from 'svelte/reactivity';
	import { afterNavigate, goto } from '$app/navigation';
	import { page } from '$app/state';
	import { clamp, type Scene } from '$lib/engine';
	import {
		getSiteLayoutModeContext,
		isMobileLayout,
		safeInsetsForZone,
		setDeckContext,
		SHELL_LAYOUT,
		UI_DEFAULTS,
		type BeatLayoutMeta,
		type DeckLayoutMode
	} from '../core/deck-context.ts';
	import { DeckScrollSync } from '../core/deck-sync.svelte.ts';
	import DockRight from './DockRight.svelte';
	import {
		customRoleCssVars,
		DEFAULT_ENDPOINTS,
		mixPalettes,
		readThemeEndpoints,
		withSceneRoles,
		type ThemeEndpoints
	} from '../theme/palette.ts';
	import {
		autoScrollSpeedPxPerSec,
		buildScrollPhaseTable,
		evaluateScrollPhase,
		nextPlayStopScrollY,
		resolveScrollStep,
		scrollYForBeatCard,
		scrollYForPhaseCursor,
		stepPhaseStopScrollY,
		type EvaluatedScrollState,
		type PhaseCursor,
		type PhaseKind,
		type ScrollBeatInput
	} from '../core/scroll-phases.ts';
	import Scrubber from './Scrubber.svelte';
	import Stage from './Stage.svelte';

	type Props = {
		scene: Scene;
		mode?: DeckLayoutMode;
		paperMix?: number;
		idle?: boolean;
		header?: Snippet;
		overlays?: Snippet;
		footer?: Snippet;
		children: Snippet;
	};

	let {
		scene,
		mode: propMode,
		paperMix = 0,
		idle = true,
		header,
		overlays,
		footer,
		children
	}: Props = $props();

	const siteModeGetter = getSiteLayoutModeContext();
	const mode = $derived<DeckLayoutMode>(propMode ?? siteModeGetter?.() ?? 'auto');

	const beatLayouts = new SvelteMap<string, BeatLayoutMeta>();
	// Plain non-reactive Map (read only inside Stage's debounced settle callback — never triggers effect loops!)
	const calloutLabels = new Map<string, string>();

	let deckEl: HTMLDivElement | undefined = $state();
	let footerEl: HTMLElement | undefined = $state();
	let mountedEndpoints = $state<ThemeEndpoints | null>(null);

	let viewportW = $state(typeof window !== 'undefined' ? window.innerWidth : 1280);
	let viewportH = $state(typeof window !== 'undefined' ? window.innerHeight : 720);
	// Stable layout height for `phaseTable` (ignores <140px mobile URL-bar jiggles during scroll)
	let tableH = $state(typeof window !== 'undefined' ? window.innerHeight : 720);
	let scrollY = $state(0);
	let activeTinkerBeat = $state<number | null>(null);
	let storyPopoverOpen = $state(false);
	let footerVisible = $state(false);
	const scrollSync = new DeckScrollSync();

	// Auto-scroll state (`Play` & smooth `ArrowRight`/`ArrowLeft` stepping)
	let playing = $state(false);
	let autoScrollTargetY = $state<number | null>(null);

	// Build `scene` eagerly outside `$derived` so all beats (including the final beat) have closed `endMs`
	untrack(() => {
		scene.build();
	});

	const endpoints = $derived(mountedEndpoints ?? withSceneRoles(DEFAULT_ENDPOINTS, scene.roles));
	const palette = $derived(mixPalettes(endpoints, clamp(paperMix, 0, 1)));
	const customRoleStyle = $derived(customRoleCssVars(palette));

	const beatInputs = $derived(
		scene.beats.map((b): ScrollBeatInput => {
			const meta = beatLayouts.get(b.id);
			return {
				id: b.id,
				index: b.index,
				weight: b.weight,
				startMs: b.startMs,
				settledMs: b.settledMs,
				endMs: b.endMs,
				hasCard: meta?.cardEnabled !== false,
				stageDim: meta?.stageDim,
				hasTinker: (meta?.tinker?.length ?? b.params.length) > 0
			};
		})
	);

	const isMobile = $derived(isMobileLayout(mode, viewportW));
	const effectiveW = $derived(
		mode === 'mobile'
			? Math.min(viewportW, SHELL_LAYOUT.mobilePanePx)
			: mode === 'desktop'
				? Math.max(viewportW, 960)
				: viewportW
	);
	const framedMobilePane = $derived(mode === 'mobile' && viewportW > SHELL_LAYOUT.mobilePanePx);

	// Sync active viewer `RenderTier` (`'mobile'` < 920px, `'desktop'` >= 920px) before Stage renders
	$effect.pre(() => {
		scene.setRenderTier(isMobile ? 'mobile' : 'desktop');
	});

	const phaseTable = $derived(buildScrollPhaseTable(beatInputs, effectiveW, tableH));

	const phaseState = $derived.by((): EvaluatedScrollState => {
		return evaluateScrollPhase(phaseTable, scrollY, activeTinkerBeat);
	});

	const beatMarks = $derived(
		phaseTable.rows.slice(1).map((r) => ({
			id: r.id,
			pos: clamp(r.cardCenterY / phaseTable.totalScrollPx, 0, 1)
		}))
	);

	const effectiveStageDim = $derived(storyPopoverOpen ? 0.52 : phaseState.stageDim);

	const activeTinkerRow = $derived(
		phaseState.tinkerBeatIndex !== null
			? scene.beats[phaseState.tinkerBeatIndex]
			: scene.beats[phaseState.beatIndex]
	);
	const activeTinkerMeta = $derived(
		activeTinkerRow ? beatLayouts.get(activeTinkerRow.id) : undefined
	);
	const activeTinkerControls = $derived(activeTinkerMeta?.tinker ?? []);
	const activeTinkerPrompt = $derived(activeTinkerMeta?.prompt);
	const activeTinkerPlace = $derived(activeTinkerMeta?.tinkerPlace ?? UI_DEFAULTS.tinkerPlace);
	const activeTinkerMobilePlace = $derived(
		activeTinkerMeta?.tinkerMobilePlace ?? UI_DEFAULTS.tinkerMobilePlace
	);
	const activeTinkerCardOpacity = $derived(
		activeTinkerMeta?.tinkerEntryFade === false
			? phaseState.tinkerWeight
			: phaseState.tinkerCardOpacity
	);
	const pastCurrentCard = $derived.by(() => {
		const row = phaseTable.rows[phaseState.beatIndex];
		return row ? scrollY > row.cardCenterY + 24 : false;
	});
	const beforeCurrentCard = $derived.by(() => {
		const row = phaseTable.rows[phaseState.beatIndex];
		return row && row.hasCard ? scrollY < row.cardCenterY - 24 : false;
	});

	// Keep symmetric full-bleed camera safe insets synced to effective pane width
	$effect(() => {
		const w =
			mode === 'mobile'
				? Math.min(scene.camera.width || effectiveW, SHELL_LAYOUT.mobilePanePx)
				: mode === 'desktop'
					? Math.max(scene.camera.width || effectiveW, SHELL_LAYOUT.mobileBreakPx)
					: scene.camera.width || effectiveW;
		const h = scene.camera.height || viewportH;
		scene.camera.setSafeInsets(safeInsetsForZone('center', w, h));
	});

	// Re-project scrollY cleanly when switching `mode` between Desktop and Mobile showcase
	let lastMode = untrack(() => mode);
	let lastEffectiveW = untrack(() => effectiveW);
	$effect(() => {
		const nextMode = mode;
		const nextEffW = effectiveW;
		if (nextMode !== lastMode) {
			const prevEffW = lastEffectiveW;
			lastMode = nextMode;
			lastEffectiveW = nextEffW;
			return untrack(() => {
				stopAutoScroll();
				const prevTable = buildScrollPhaseTable(beatInputs, prevEffW, tableH);
				const snapCursor = evaluateScrollPhase(prevTable, scrollY, activeTinkerBeat).cursor;
				const nextTable = buildScrollPhaseTable(beatInputs, nextEffW, tableH);
				scrollY = clamp(scrollYForPhaseCursor(nextTable, snapCursor), 0, nextTable.totalScrollPx);
				scrubbingProgrammatically = true;
				cancelAnimationFrame(unlockRaf);
				const modeRaf = requestAnimationFrame(() => {
					const curTable = buildScrollPhaseTable(beatInputs, effectiveW, tableH);
					scrollProgrammaticallyTo(scrollYForPhaseCursor(curTable, snapCursor));
				});
				return () => cancelAnimationFrame(modeRaf);
			});
		} else {
			lastEffectiveW = nextEffW;
		}
	});

	setDeckContext({
		getScene: () => scene,
		getIsMobile: () => isMobile,
		getPhaseState: () => phaseState,
		getStoryPopoverOpen: () => storyPopoverOpen,
		closeStoryPopover: () => {
			storyPopoverOpen = false;
		},
		registerBeatLayout: (id, meta) => {
			untrack(() => {
				if (meta === null) {
					beatLayouts.delete(id);
					return;
				}
				const prev = beatLayouts.get(id);
				if (
					!prev ||
					prev.zone !== meta.zone ||
					prev.mobileZone !== meta.mobileZone ||
					prev.cardEnabled !== meta.cardEnabled ||
					prev.stageDim !== meta.stageDim ||
					prev.prompt !== meta.prompt ||
					prev.tinker !== meta.tinker ||
					prev.tinkerPlace !== meta.tinkerPlace ||
					prev.tinkerMobilePlace !== meta.tinkerMobilePlace ||
					prev.tinkerEntryFade !== meta.tinkerEntryFade
				) {
					beatLayouts.set(id, meta);
				}
			});
		},
		registerCalloutLabel: (id, label) => {
			if (label) {
				calloutLabels.set(id, label);
			} else {
				calloutLabels.delete(id);
			}
		},
		getVisibleCalloutLabels: () => [...calloutLabels.values()],
		getActiveTinkerInfo: (beatIndex) => {
			const b = scene.beats[beatIndex];
			const meta = b ? beatLayouts.get(b.id) : undefined;
			return {
				count: meta?.tinker?.length ?? b?.params.length ?? 0,
				prompt: meta?.prompt
			};
		},
		getScrollSettledTick: () => scrollSync.scrollSettledTick,
		getMathSyncTick: () => scrollSync.mathSyncTick
	});

	// ---- Scroll Sync, Persistence & Debounced Live-Region Settle ----

	let scrubbingProgrammatically = false;
	let lastProgrammaticY: number | null = null;
	let unlockRaf = 0;
	let scrollRaf = 0;
	let settleTimer: ReturnType<typeof setTimeout> | undefined;
	let storageKey = '';

	function decodeBeatHash(rawHash: string): string {
		const raw = rawHash.replace(/^#/, '');
		if (!raw) return '';
		try {
			return decodeURIComponent(raw).trim();
		} catch {
			return raw.trim();
		}
	}

	type SavedPhaseState = {
		beatId: string;
		phase: PhaseKind;
		subProgress: number;
	};

	function isReducedMotion(): boolean {
		return (
			typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches
		);
	}

	function scheduleSettledAnnouncement(stateToPersist?: EvaluatedScrollState) {
		if (settleTimer !== undefined) clearTimeout(settleTimer);
		settleTimer = setTimeout(() => {
			if (stateToPersist) {
				persistPhaseCursor(stateToPersist);
			}
			scrollSync.onSettle();
		}, 300);
	}

	function persistPhaseCursor(state: EvaluatedScrollState) {
		if (typeof window === 'undefined' || !storageKey) return;
		const payload: SavedPhaseState = {
			beatId: state.beatId,
			phase: state.cursor.phase,
			subProgress: Number(state.cursor.subProgress.toFixed(4))
		};
		try {
			sessionStorage.setItem(storageKey, JSON.stringify(payload));
		} catch {
			// Ignore private-mode storage restrictions
		}
		if (state.beatId) {
			const encodedHash = `#${encodeURIComponent(state.beatId)}`;
			if (window.location.hash !== encodedHash) {
				try {
					void goto(`${window.location.pathname}${window.location.search}${encodedHash}`, {
						state: page.state,
						shallow: true,
						replace: true
					});
				} catch {
					// Ignore history rate-limits or standalone non-router mounts
				}
			}
		}
	}

	function applyScrollY(nextY: number, persist = true) {
		const clampedY = clamp(nextY, 0, phaseTable.totalScrollPx);
		scrollSync.onManualScrollDelta(clampedY - scrollY);
		scrollY = clampedY;

		const { activeTinkerBeat: nextTinkerBeat, state: resolved } = resolveScrollStep(
			phaseTable,
			clampedY,
			activeTinkerBeat
		);
		if (nextTinkerBeat !== activeTinkerBeat) {
			activeTinkerBeat = nextTinkerBeat;
		}

		scene.seek(resolved.timelineMs, { beatIndex: resolved.beatIndex, skipRefresh: true });
		scene.applyBeatParams(resolved.tinkerBeatIndex, resolved.tinkerWeight);
		scheduleSettledAnnouncement(persist ? resolved : undefined);
	}

	function scrollProgrammaticallyTo(targetY: number, persist = true, keepLocked = false) {
		const clampedY = clamp(targetY, 0, phaseTable.totalScrollPx);
		scrubbingProgrammatically = true;
		lastProgrammaticY = clampedY;
		cancelAnimationFrame(unlockRaf);
		window.scrollTo({ top: clampedY, behavior: 'instant' });
		applyScrollY(clampedY, persist);
		if (!keepLocked) {
			scrollSync.onProgrammaticStepDone();
			unlockRaf = requestAnimationFrame(() => {
				scrubbingProgrammatically = false;
			});
		}
	}

	function checkFooterVisibility() {
		if (footerEl && typeof window !== 'undefined' && typeof IntersectionObserver === 'undefined') {
			footerVisible = footerEl.getBoundingClientRect().top < window.innerHeight * 0.72;
		}
	}

	function onWindowScroll() {
		if (
			autoScrollTargetY !== null &&
			lastProgrammaticY !== null &&
			Math.abs(window.scrollY - lastProgrammaticY) > 3
		) {
			stopAutoScroll();
		}
		if (scrubbingProgrammatically) return;
		if (storyPopoverOpen) {
			storyPopoverOpen = false;
		}
		if (scrollRaf) return;
		scrollRaf = requestAnimationFrame(() => {
			scrollRaf = 0;
			if (scrubbingProgrammatically) return;
			checkFooterVisibility();
			applyScrollY(window.scrollY, true);
		});
	}

	function stopAutoScroll() {
		playing = false;
		autoScrollTargetY = null;
		lastProgrammaticY = null;
		scrubbingProgrammatically = false;
		cancelAnimationFrame(unlockRaf);
	}

	function handleTinkerInteract() {
		stopAutoScroll();
		scrollSync.onTinker();
	}

	function handleManualScrub(progress: number) {
		stopAutoScroll();
		storyPopoverOpen = false;
		scrollProgrammaticallyTo(clamp(progress, 0, 1) * phaseTable.totalScrollPx);
	}

	function handleJumpBeat(beatIdx: number) {
		stopAutoScroll();
		storyPopoverOpen = false;
		scrollProgrammaticallyTo(scrollYForBeatCard(phaseTable, beatIdx));
	}

	function togglePlay() {
		if (autoScrollTargetY !== null) {
			stopAutoScroll();
			return;
		}
		storyPopoverOpen = false;

		if (isReducedMotion()) {
			const nextStop =
				scrollY >= phaseTable.totalScrollPx - 4 ? 0 : stepPhaseStopScrollY(phaseTable, scrollY, 1);
			scrollProgrammaticallyTo(nextStop);
			return;
		}

		let startY = scrollY;
		if (startY >= phaseTable.totalScrollPx - 4) {
			scrollProgrammaticallyTo(0);
			startY = 0;
		}
		const targetY = nextPlayStopScrollY(phaseTable, startY);
		autoScrollTargetY = targetY;
		playing = true;
	}

	function stepPhaseByKey(dir: 1 | -1) {
		stopAutoScroll();
		storyPopoverOpen = false;
		const targetY = stepPhaseStopScrollY(phaseTable, scrollY, dir);
		if (Math.abs(targetY - scrollY) < 1) return;
		if (isReducedMotion()) {
			scrollProgrammaticallyTo(targetY);
			return;
		}
		autoScrollTargetY = targetY;
	}

	// Automated page-scroll driver for `Play` and smooth `ArrowRight` / `ArrowLeft` phase steps
	$effect(() => {
		const goalY = autoScrollTargetY;
		if (goalY === null) return;
		let raf = 0;
		let prev = performance.now();
		let virtualY = untrack(() => scrollY);

		const tick = (now: number) => {
			if (autoScrollTargetY === null) return;
			if (lastProgrammaticY !== null && Math.abs(window.scrollY - lastProgrammaticY) > 3) {
				stopAutoScroll();
				applyScrollY(window.scrollY, true);
				return;
			}
			const dtSec = Math.min(0.1, Math.max(0.001, (now - prev) / 1000));
			prev = now;

			const diff = goalY - virtualY;
			const dir = diff >= 0 ? 1 : -1;

			const speed = autoScrollSpeedPxPerSec(phaseTable, virtualY);
			const stepPx = speed * dtSec;

			if (Math.abs(diff) <= stepPx + 0.5) {
				if (Math.abs(goalY - virtualY) > 1e-3) {
					scrollProgrammaticallyTo(goalY, true, false);
				} else {
					scrollSync.onProgrammaticStepDone();
				}
				stopAutoScroll();
				return;
			}

			virtualY += dir * stepPx;
			scrollProgrammaticallyTo(virtualY, true, true);
			raf = requestAnimationFrame(tick);
		};

		raf = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(raf);
	});

	// Separate ambient idle channel ONLY while settled (never fights active scroll or auto-scroll)
	$effect(() => {
		if (
			!scrollSync.canRunIdle({
				idle,
				autoScrollActive: autoScrollTargetY !== null,
				hasIdleHandlers: scene.hasIdleHandlers,
				reducedMotion: isReducedMotion()
			})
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

	let requestSavedPhaseRestore: (() => boolean) | null = null;
	let pendingSavedPhaseRestore = false;

	try {
		afterNavigate(({ type, from, to }) => {
			const samePath =
				from?.url !== undefined && to?.url !== undefined && from.url.pathname === to.url.pathname;
			if (type === 'popstate' && !samePath) {
				if (!requestSavedPhaseRestore || !requestSavedPhaseRestore()) {
					pendingSavedPhaseRestore = true;
				}
			} else if (type === 'enter') {
				const navEntry =
					typeof performance !== 'undefined'
						? (performance.getEntriesByType?.('navigation')?.[0] as
								PerformanceNavigationTiming | undefined)
						: undefined;
				if (navEntry?.type === 'reload' || navEntry?.type === 'back_forward') {
					if (!requestSavedPhaseRestore || !requestSavedPhaseRestore()) {
						pendingSavedPhaseRestore = true;
					}
				}
			} else if ((type === 'link' || type === 'goto') && !samePath && !to?.url.hash) {
				pendingSavedPhaseRestore = false;
				if (typeof window !== 'undefined' && Math.abs(window.scrollY - scrollY) > 0.5) {
					applyScrollY(window.scrollY, false);
				}
			}
		});
	} catch {
		// Standalone mount outside SvelteKit router context
	}

	// Reactive footer visibility observer (tracks conditional `{#if footer}` mounts cleanly)
	$effect(() => {
		const el = footerEl;
		if (!el) {
			footerVisible = false;
			return;
		}
		if (typeof IntersectionObserver === 'undefined') {
			checkFooterVisibility();
			return;
		}
		const observer = new IntersectionObserver(
			(entries) => {
				footerVisible = Boolean(entries[0]?.isIntersecting);
			},
			{ rootMargin: '0px 0px -28% 0px' }
		);
		observer.observe(el);
		return () => observer.disconnect();
	});

	// One-time mount setup, `#beat-id` deep-link / reload & popstate restore, resize across `920px`, and keyboard
	$effect(() => {
		const el = deckEl;
		const activeScene = scene;
		if (!el) return;

		return untrack(() => {
			viewportW = window.innerWidth;
			viewportH = window.innerHeight;
			tableH = viewportH;
			mountedEndpoints = readThemeEndpoints(el, activeScene.roles);
			storageKey = `tinkertelling:phase:${window.location.pathname}`;

			const curEffW = () =>
				mode === 'mobile'
					? Math.min(viewportW, SHELL_LAYOUT.mobilePanePx)
					: mode === 'desktop'
						? Math.max(viewportW, 960)
						: viewportW;

			let restoreRaf = 0;
			let pendingCursor: PhaseCursor | null = null;
			const scheduleCursorRestore = (cursor: PhaseCursor) => {
				pendingCursor = cursor;
				scrubbingProgrammatically = true;
				cancelAnimationFrame(unlockRaf);
				cancelAnimationFrame(restoreRaf);
				restoreRaf = requestAnimationFrame(() => {
					const c = pendingCursor;
					pendingCursor = null;
					if (!c) {
						scrubbingProgrammatically = false;
						return;
					}
					const curTable = buildScrollPhaseTable(beatInputs, curEffW(), tableH);
					scrollProgrammaticallyTo(scrollYForPhaseCursor(curTable, c));
				});
			};

			const readSavedCursor = (): PhaseCursor | null => {
				try {
					const rawSaved = sessionStorage.getItem(storageKey);
					if (rawSaved && rawSaved.trim().startsWith('{')) {
						const parsed = JSON.parse(rawSaved) as Partial<SavedPhaseState>;
						const matched = parsed.beatId ? activeScene.beatById(parsed.beatId) : undefined;
						if (
							matched &&
							(parsed.phase === 'card' || parsed.phase === 'anim' || parsed.phase === 'tinker') &&
							typeof parsed.subProgress === 'number'
						) {
							return {
								beatIndex: matched.index,
								phase: parsed.phase,
								subProgress: clamp(parsed.subProgress, 0, 1)
							};
						}
					}
				} catch {
					// Ignore storage errors
				}
				return null;
			};

			const tryRestoreSavedPhase = (): boolean => {
				const curHash = decodeBeatHash(window.location.hash);
				const curHashBeat = curHash ? activeScene.beatById(curHash) : undefined;
				const saved = readSavedCursor();
				if (saved && (!curHashBeat || curHashBeat.index === saved.beatIndex)) {
					const curTable = buildScrollPhaseTable(beatInputs, curEffW(), tableH);
					if (scrollYForPhaseCursor(curTable, saved) > 0) {
						scheduleCursorRestore(saved);
					}
					return true;
				}
				return false;
			};

			requestSavedPhaseRestore = () => {
				tryRestoreSavedPhase();
				return true;
			};

			const rawHash = decodeBeatHash(window.location.hash);
			const hashBeat = rawHash ? activeScene.beatById(rawHash) : undefined;

			let restored = false;
			if (pendingSavedPhaseRestore) {
				pendingSavedPhaseRestore = false;
				restored = tryRestoreSavedPhase();
			}
			if (!restored && hashBeat) {
				const hashCursor: PhaseCursor = {
					beatIndex: hashBeat.index,
					phase: 'card',
					subProgress: hashBeat.index === 0 ? 0 : 0.5
				};
				if (hashBeat.index > 0) {
					scheduleCursorRestore(hashCursor);
					restored = true;
				}
			}

			if (!restored) {
				applyScrollY(window.scrollY, true);
				checkFooterVisibility();
			}

			let lastResizeWidth = window.innerWidth;
			const onResize = () => {
				const nextW = window.innerWidth;
				const nextH = window.innerHeight;
				const widthChanged = Math.abs(nextW - lastResizeWidth) >= 1;
				// Ignore <140px height-only mobile URL-bar jiggles; re-project on real height changes or any width change
				const majorHeightChange = Math.abs(nextH - tableH) > 140;
				lastResizeWidth = nextW;

				if (pendingCursor !== null) {
					viewportW = nextW;
					viewportH = nextH;
					if (widthChanged || majorHeightChange) tableH = nextH;
					scheduleCursorRestore(pendingCursor);
					return;
				}

				if (widthChanged || majorHeightChange) {
					stopAutoScroll();
					const snapCursor = evaluateScrollPhase(
						buildScrollPhaseTable(beatInputs, curEffW(), tableH),
						scrollY,
						activeTinkerBeat
					).cursor;
					viewportW = nextW;
					viewportH = nextH;
					tableH = nextH;
					const nextTable = buildScrollPhaseTable(beatInputs, curEffW(), nextH);
					scrollY = clamp(scrollYForPhaseCursor(nextTable, snapCursor), 0, nextTable.totalScrollPx);
					scheduleCursorRestore(snapCursor);
				} else {
					viewportH = nextH;
					checkFooterVisibility();
				}
			};

			const onHashChange = () => {
				const id = decodeBeatHash(window.location.hash);
				const target = id ? activeScene.beatById(id) : undefined;
				if (target && phaseState.beatIndex !== target.index) {
					stopAutoScroll();
					storyPopoverOpen = false;
					const curTable = buildScrollPhaseTable(beatInputs, curEffW(), tableH);
					scrollProgrammaticallyTo(scrollYForBeatCard(curTable, target.index));
				}
			};

			const pauseOnUserGesture = () => {
				if (autoScrollTargetY !== null) {
					stopAutoScroll();
				}
			};

			const onPointerDown = (e: PointerEvent) => {
				if (autoScrollTargetY === null) return;
				if (e.target instanceof Element && e.target.closest('.bottom-bar, .beat-slot')) {
					return;
				}
				stopAutoScroll();
			};

			const onKeyDown = (e: KeyboardEvent) => {
				if (e.key === 'Escape' && storyPopoverOpen) {
					e.preventDefault();
					storyPopoverOpen = false;
					return;
				}
				const target = e.target as HTMLElement | null;
				if (
					target &&
					(target.tagName === 'INPUT' ||
						target.tagName === 'TEXTAREA' ||
						target.tagName === 'SELECT' ||
						target.isContentEditable ||
						target.getAttribute('role') === 'slider')
				) {
					return;
				}
				if (
					e.key === 'PageDown' ||
					e.key === 'PageUp' ||
					e.key === 'Home' ||
					e.key === 'End' ||
					e.key === 'ArrowDown' ||
					e.key === 'ArrowUp'
				) {
					stopAutoScroll();
					return;
				}
				if (e.key === ' ' && !e.metaKey && !e.ctrlKey && !e.altKey) {
					if (target?.tagName === 'BUTTON' || target?.tagName === 'A') return;
					e.preventDefault();
					togglePlay();
				} else if (e.key === 'ArrowRight' && !e.metaKey && !e.ctrlKey && !e.altKey) {
					e.preventDefault();
					stepPhaseByKey(1);
				} else if (e.key === 'ArrowLeft' && !e.metaKey && !e.ctrlKey && !e.altKey) {
					e.preventDefault();
					stepPhaseByKey(-1);
				}
			};

			const onThemeChange = () => {
				mountedEndpoints = readThemeEndpoints(el, activeScene.roles);
			};

			window.addEventListener('scroll', onWindowScroll, { passive: true });
			window.addEventListener('resize', onResize);
			window.addEventListener('hashchange', onHashChange);
			window.addEventListener('wheel', pauseOnUserGesture, { passive: true });
			window.addEventListener('touchmove', pauseOnUserGesture, { passive: true });
			window.addEventListener('pointerdown', onPointerDown, { passive: true });
			window.addEventListener('keydown', onKeyDown);
			window.addEventListener('tk:theme-change', onThemeChange);

			return () => {
				requestSavedPhaseRestore = null;
				cancelAnimationFrame(restoreRaf);
				cancelAnimationFrame(unlockRaf);
				cancelAnimationFrame(scrollRaf);
				scrollRaf = 0;
				if (settleTimer !== undefined) clearTimeout(settleTimer);
				window.removeEventListener('scroll', onWindowScroll);
				window.removeEventListener('resize', onResize);
				window.removeEventListener('hashchange', onHashChange);
				window.removeEventListener('wheel', pauseOnUserGesture);
				window.removeEventListener('touchmove', pauseOnUserGesture);
				window.removeEventListener('pointerdown', onPointerDown);
				window.removeEventListener('keydown', onKeyDown);
				window.removeEventListener('tk:theme-change', onThemeChange);
			};
		});
	});
</script>

<div
	class={['deck', framedMobilePane && 'framed-mobile', footerVisible && 'in-footer']}
	bind:this={deckEl}
	data-mode={mode}
	data-layout-mode={isMobile ? 'mobile' : 'desktop'}
	style="--paper-mix: {clamp(
		paperMix,
		0,
		1
	)}; --mobile-pane-w: {SHELL_LAYOUT.mobilePanePx}px; {customRoleStyle}"
>
	{#if framedMobilePane}
		<div class="mobile-backdrop" aria-hidden="true"></div>
		<div class="mobile-pane-border" aria-hidden="true"></div>
	{/if}

	<Stage {scene} {palette} stageDim={effectiveStageDim} {overlays} />

	<div class="top-fade" aria-hidden="true"></div>

	{#if header}
		<header class={['lesson-banner', phaseState.scrollProgress > 0.02 && 'tucked']}>
			{@render header()}
		</header>
	{/if}

	<div class="beats-hud">
		{@render children()}
	</div>

	<div
		class="scroll-track"
		style:height="calc(100dvh + {phaseTable.totalScrollPx.toFixed(0)}px)"
		aria-hidden="true"
	></div>

	{#if footer}
		<footer class="lesson-footer" bind:this={footerEl}>
			{@render footer()}
		</footer>
	{/if}

	<DockRight
		{scene}
		controls={activeTinkerControls}
		weight={phaseState.tinkerWeight}
		cardOpacity={activeTinkerCardOpacity}
		offsetVh={phaseState.tinkerOffsetVh}
		prompt={activeTinkerPrompt}
		place={activeTinkerPlace}
		mobilePlace={activeTinkerMobilePlace}
		{isMobile}
		oninteract={handleTinkerInteract}
	/>

	<Scrubber
		{scene}
		scrollProgress={phaseState.scrollProgress}
		{beatMarks}
		activeBeatIndex={phaseState.beatIndex}
		{playing}
		storyOpen={storyPopoverOpen}
		{isMobile}
		{pastCurrentCard}
		{beforeCurrentCard}
		ontoggleplay={togglePlay}
		ontogglestory={() => (storyPopoverOpen = !storyPopoverOpen)}
		onjumpbeat={handleJumpBeat}
		onscrub={handleManualScrub}
	/>
</div>

<style>
	.deck {
		--bg: color-mix(in srgb, var(--bg-paper) calc(var(--paper-mix) * 100%), var(--bg-dark));
		--ink: color-mix(in srgb, var(--ink-paper) calc(var(--paper-mix) * 100%), var(--ink-dark));
		--muted: color-mix(
			in srgb,
			var(--muted-paper) calc(var(--paper-mix) * 100%),
			var(--muted-dark)
		);
		--hairline: color-mix(in srgb, var(--ink) 16%, transparent);
		--prose-ink: color-mix(
			in srgb,
			var(--prose-paper) calc(var(--paper-mix) * 100%),
			var(--prose-dark)
		);
		--title-ink: color-mix(
			in srgb,
			var(--title-paper) calc(var(--paper-mix) * 100%),
			var(--title-dark)
		);
		--role-ink: var(--ink);
		--role-paper: var(--bg);
		--role-muted: var(--muted);
		--role-accent: color-mix(
			in srgb,
			var(--role-accent-paper) calc(var(--paper-mix) * 100%),
			var(--role-accent-dark)
		);
		--role-secondary: color-mix(
			in srgb,
			var(--role-secondary-paper) calc(var(--paper-mix) * 100%),
			var(--role-secondary-dark)
		);
		--role-tertiary: color-mix(
			in srgb,
			var(--role-tertiary-paper) calc(var(--paper-mix) * 100%),
			var(--role-tertiary-dark)
		);
		--role-positive: color-mix(
			in srgb,
			var(--role-positive-paper) calc(var(--paper-mix) * 100%),
			var(--role-positive-dark)
		);
		--role-danger: color-mix(
			in srgb,
			var(--role-danger-paper) calc(var(--paper-mix) * 100%),
			var(--role-danger-dark)
		);

		position: relative;
		background: var(--bg);
		color: var(--ink);
		min-height: 100dvh;
	}

	.deck.framed-mobile {
		--pane-width: var(--mobile-pane-w);
		--pane-left: calc(50vw - var(--mobile-pane-w) / 2);
		--pane-right: calc(50vw - var(--mobile-pane-w) / 2);
	}

	.mobile-backdrop {
		position: fixed;
		inset: 0;
		z-index: 0;
		background: color-mix(in srgb, var(--bg) 72%, black);
		pointer-events: none;
	}

	.mobile-pane-border {
		position: fixed;
		top: 0;
		bottom: 0;
		left: var(--pane-left);
		width: var(--pane-width);
		z-index: 23;
		border-left: 1px solid var(--hairline);
		border-right: 1px solid var(--hairline);
		box-shadow: 0 0 64px rgba(0, 0, 0, 0.35);
		pointer-events: none;
	}

	.top-fade {
		position: fixed;
		top: 0;
		left: var(--pane-left, 0px);
		width: var(--pane-width, 100vw);
		height: 3.8rem;
		z-index: 12;
		pointer-events: none;
		background: linear-gradient(to bottom, var(--bg) 28%, transparent);
	}

	.lesson-banner {
		position: fixed;
		top: 4.1rem;
		left: var(--shell-pad, 1.5rem);
		z-index: 16;
		max-width: var(--rail-width, 22rem);
		pointer-events: none;
		transition:
			opacity 0.25s ease,
			transform 0.25s ease;
	}

	.lesson-banner.tucked {
		opacity: 0;
		transform: translateY(-8px);
	}

	.scroll-track {
		position: relative;
		width: 1px;
		pointer-events: none;
	}

	.lesson-footer {
		position: relative;
		z-index: 18;
		box-sizing: border-box;
		width: min(44rem, var(--pane-width, 100vw));
		margin: 0 auto;
		padding: 2.5rem 1.75rem 12rem;
		background: var(--bg);
	}

	.deck.framed-mobile .lesson-footer {
		padding-inline: 1.15rem;
	}

	.deck.in-footer .beats-hud :global(.beat-slot),
	.deck.in-footer :global(.tinker-card) {
		opacity: 0 !important;
		pointer-events: none !important;
	}

	.deck[data-layout-mode='mobile'] .top-fade {
		height: 2.7rem;
	}

	.deck[data-layout-mode='mobile'] .lesson-banner {
		display: none;
	}
</style>
