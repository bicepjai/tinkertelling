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
	import { replaceState } from '$app/navigation';
	import { page } from '$app/state';
	import { clamp, type Scene } from '$lib/engine';
	import {
		safeInsetsForZone,
		setDeckContext,
		SHELL_LAYOUT,
		type BeatLayoutMeta,
		type DeckLayoutMode
	} from './deck-context.ts';
	import DockRight from './DockRight.svelte';
	import {
		customRoleCssVars,
		DEFAULT_ENDPOINTS,
		mixPalettes,
		readThemeEndpoints,
		withSceneRoles,
		type ThemeEndpoints
	} from './palette.ts';
	import {
		autoScrollSpeedPxPerSec,
		buildScrollPhaseTable,
		evaluateScrollPhase,
		nextPlayStopScrollY,
		resolveScrollStep,
		scrollYForBeatCard,
		scrollYForPhaseCursor,
		scrollYForRowTimelineMs,
		stepPhaseStopScrollY,
		type EvaluatedScrollState,
		type PhaseCursor,
		type PhaseKind,
		type ScrollBeatInput
	} from './scroll-phases.ts';
	import Scrubber from './Scrubber.svelte';
	import Stage from './Stage.svelte';

	type Props = {
		scene: Scene;
		mode?: DeckLayoutMode;
		paperMix?: number;
		audioSrc?: string;
		idle?: boolean;
		header?: Snippet;
		overlays?: Snippet;
		footer?: Snippet;
		children: Snippet;
	};

	let {
		scene,
		mode = 'auto',
		paperMix = 0,
		audioSrc,
		idle = true,
		header,
		overlays,
		footer,
		children
	}: Props = $props();

	const beatLayouts = new SvelteMap<string, BeatLayoutMeta>();
	// Plain non-reactive Map (read only inside Stage's debounced settle callback — never triggers effect loops!)
	const calloutLabels = new Map<string, string>();

	let deckEl: HTMLDivElement | undefined = $state();
	let footerEl: HTMLElement | undefined = $state();
	let audioEl: HTMLAudioElement | undefined = $state();
	let mountedEndpoints = $state<ThemeEndpoints | null>(null);

	let viewportW = $state(1280);
	let viewportH = $state(720);
	// Stable layout height for `phaseTable` (ignores <140px mobile URL-bar jiggles during scroll)
	let tableH = $state(720);
	let scrollY = $state(0);
	let activeTinkerBeat = $state<number | null>(null);
	let storyPopoverOpen = $state(false);
	let footerVisible = $state(false);
	let scrollSettledTick = $state(0);

	// Auto-scroll state (`Play` & smooth `ArrowRight`/`ArrowLeft` stepping)
	let playing = $state(false);
	let autoScrollTargetY = $state<number | null>(null);

	// Build `scene` eagerly outside `$derived` so all beats (including the final beat) have closed `endMs`
	untrack(() => {
		scene.build();
	});
	$effect.pre(() => {
		const s = scene;
		untrack(() => {
			s.build();
		});
	});

	const endpoints = $derived(mountedEndpoints ?? withSceneRoles(DEFAULT_ENDPOINTS, scene.roles));
	const palette = $derived(mixPalettes(endpoints, clamp(paperMix, 0, 1)));
	const customRoleStyle = $derived(customRoleCssVars(palette));

	const beatInputs = $derived(
		scene.beats.map(
			(b): ScrollBeatInput => {
				const meta = beatLayouts.get(b.id);
				return {
					id: b.id,
					index: b.index,
					weight: b.weight,
					startMs: b.startMs,
					settledMs: b.settledMs,
					endMs: b.endMs,
					hasCard: meta?.cardEnabled !== false,
					hasTinker: (meta?.tinker?.length ?? b.params.length) > 0
				};
			}
		)
	);

	const isMobile = $derived(
		mode === 'mobile'
			? true
			: mode === 'desktop'
				? false
				: viewportW < SHELL_LAYOUT.mobileBreakPx
	);
	const effectiveW = $derived(
		mode === 'mobile'
			? Math.min(viewportW, 412)
			: mode === 'desktop'
				? Math.max(viewportW, 960)
				: viewportW
	);
	const framedMobilePane = $derived(mode === 'mobile' && viewportW > 432);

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

	const effectiveStageDim = $derived.by(() => {
		if (storyPopoverOpen) return 0.52;
		const beat = scene.beats[phaseState.beatIndex];
		const customDim = beat ? beatLayouts.get(beat.id)?.stageDim : undefined;
		if (phaseState.phase === 'card' && customDim !== undefined) {
			return customDim * phaseState.cardOpacity;
		}
		return phaseState.stageDim;
	});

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
	const activeTinkerPlace = $derived(activeTinkerMeta?.tinkerPlace ?? 'bottom-right');
	const activeTinkerMobilePlace = $derived(activeTinkerMeta?.tinkerMobilePlace ?? 'bottom');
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
		const w = scene.camera.width || effectiveW;
		const h = scene.camera.height || viewportH;
		scene.camera.setSafeInsets(safeInsetsForZone('center', isMobile ? Math.min(w, 412) : w, h));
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
			untrack(() => {
				const prevTable = buildScrollPhaseTable(beatInputs, prevEffW, tableH);
				const snapCursor = evaluateScrollPhase(prevTable, scrollY, activeTinkerBeat).cursor;
				const nextTable = buildScrollPhaseTable(beatInputs, nextEffW, tableH);
				scrubbingProgrammatically = true;
				cancelAnimationFrame(unlockRaf);
				requestAnimationFrame(() => {
					scrollProgrammaticallyTo(scrollYForPhaseCursor(nextTable, snapCursor));
				});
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
		getScrollSettledTick: () => scrollSettledTick
	});

	// ---- Scroll Sync, Persistence & Debounced Live-Region Settle ----

	let scrubbingProgrammatically = false;
	let lastProgrammaticY: number | null = null;
	let unlockRaf = 0;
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
			typeof matchMedia !== 'undefined' &&
			matchMedia('(prefers-reduced-motion: reduce)').matches
		);
	}

	function scheduleSettledAnnouncement(stateToPersist?: EvaluatedScrollState) {
		if (settleTimer !== undefined) clearTimeout(settleTimer);
		settleTimer = setTimeout(() => {
			if (stateToPersist) {
				persistPhaseCursor(stateToPersist);
			}
			scrollSettledTick += 1;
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
					replaceState(
						`${window.location.pathname}${window.location.search}${encodedHash}`,
						page.state
					);
				} catch {
					// Ignore history rate-limits or standalone non-router mounts
				}
			}
		}
	}

	function syncAudioToPhase(resolved: EvaluatedScrollState) {
		if (!audioEl) return;
		const targetSec = resolved.timelineMs / 1000;
		if (!playing) {
			if (!audioEl.paused) audioEl.pause();
			audioEl.currentTime = targetSec;
			return;
		}
		if (resolved.phase === 'anim') {
			if (audioEl.paused) {
				audioEl.currentTime = targetSec;
				void audioEl.play().catch(() => {});
			}
		} else {
			if (!audioEl.paused) {
				audioEl.pause();
			}
			audioEl.currentTime = targetSec;
		}
	}

	function applyScrollY(nextY: number, persist = true) {
		const clampedY = clamp(nextY, 0, phaseTable.totalScrollPx);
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
		syncAudioToPhase(resolved);
		scheduleSettledAnnouncement(persist ? resolved : undefined);
	}

	function scrollProgrammaticallyTo(targetY: number, persist = true) {
		const clampedY = clamp(targetY, 0, phaseTable.totalScrollPx);
		scrubbingProgrammatically = true;
		lastProgrammaticY = clampedY;
		cancelAnimationFrame(unlockRaf);
		window.scrollTo({ top: clampedY, behavior: 'instant' });
		applyScrollY(clampedY, persist);
		unlockRaf = requestAnimationFrame(() => {
			scrubbingProgrammatically = false;
		});
	}

	function checkFooterVisibility() {
		if (footerEl && typeof window !== 'undefined') {
			footerVisible = footerEl.getBoundingClientRect().top < window.innerHeight * 0.72;
		}
	}

	function onWindowScroll() {
		checkFooterVisibility();
		if (
			(playing || autoScrollTargetY !== null) &&
			lastProgrammaticY !== null &&
			Math.abs(window.scrollY - lastProgrammaticY) > 3
		) {
			stopAutoScroll();
			scrubbingProgrammatically = false;
		}
		if (scrubbingProgrammatically) return;
		if (storyPopoverOpen) {
			storyPopoverOpen = false;
		}
		applyScrollY(window.scrollY, true);
	}

	function stopAutoScroll() {
		playing = false;
		autoScrollTargetY = null;
		lastProgrammaticY = null;
		audioEl?.pause();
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
		if (playing || autoScrollTargetY !== null) {
			stopAutoScroll();
			return;
		}
		storyPopoverOpen = false;

		if (isReducedMotion() && !audioSrc) {
			const nextStop =
				scrollY >= phaseTable.totalScrollPx - 4
					? 0
					: stepPhaseStopScrollY(phaseTable, scrollY, 1);
			scrollProgrammaticallyTo(nextStop);
			return;
		}

		let startY = scrollY;
		if (startY >= phaseTable.totalScrollPx - 4) {
			scrollProgrammaticallyTo(0);
			startY = 0;
		}
		if (isReducedMotion() && audioSrc) {
			// Under reduced motion with voiceover, jump past any Beat card straight into the beat's animation start
			const curRow = phaseTable.rows[phaseState.beatIndex];
			if (curRow && startY < curRow.animStartY) {
				scrollProgrammaticallyTo(curRow.animStartY);
				startY = curRow.animStartY;
			}
		}
		const targetY = nextPlayStopScrollY(phaseTable, startY);
		autoScrollTargetY = targetY;
		playing = true;
		syncAudioToPhase(evaluateScrollPhase(phaseTable, startY, activeTinkerBeat));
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
			if (
				lastProgrammaticY !== null &&
				Math.abs(window.scrollY - lastProgrammaticY) > 3
			) {
				stopAutoScroll();
				applyScrollY(window.scrollY, true);
				return;
			}
			const dtSec = Math.min(0.1, Math.max(0.001, (now - prev) / 1000));
			prev = now;

			const diff = goalY - virtualY;
			const dir = diff >= 0 ? 1 : -1;

			// When `<audio>` is actively playing inside a beat's `'anim'` phase, lock scroll position
			// directly to `audioEl.currentTime` so voiceover and animation never drift or fight.
			const curEval = evaluateScrollPhase(phaseTable, virtualY, activeTinkerBeat);
			const curRow = phaseTable.rows[curEval.beatIndex];
			if (
				playing &&
				dir > 0 &&
				audioEl &&
				!audioEl.paused &&
				curEval.phase === 'anim' &&
				curRow
			) {
				const audioMs = audioEl.currentTime * 1000;
				if (audioMs >= curRow.endMs - 8) {
					if (isReducedMotion()) {
						scrollProgrammaticallyTo(goalY);
						stopAutoScroll();
						return;
					}
					virtualY = curRow.animEndY;
				} else if (isReducedMotion()) {
					scene.seek(audioMs, { beatIndex: curRow.index });
					raf = requestAnimationFrame(tick);
					return;
				} else {
					virtualY = scrollYForRowTimelineMs(curRow, audioMs);
				}
				if (virtualY >= goalY - 0.5) {
					scrollProgrammaticallyTo(goalY);
					stopAutoScroll();
					return;
				}
				scrollProgrammaticallyTo(virtualY);
				raf = requestAnimationFrame(tick);
				return;
			}

			const speed = autoScrollSpeedPxPerSec(phaseTable, virtualY);
			const stepPx = speed * dtSec;

			if (Math.abs(diff) <= stepPx + 0.5) {
				scrollProgrammaticallyTo(goalY);
				stopAutoScroll();
				return;
			}

			virtualY += dir * stepPx;
			scrollProgrammaticallyTo(virtualY);
			raf = requestAnimationFrame(tick);
		};

		raf = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(raf);
	});

	// Separate ambient idle channel while paused (only runs if the scene registered `onIdle`)
	$effect(() => {
		if (!idle || playing || autoScrollTargetY !== null || !scene.hasIdleHandlers) return;
		if (isReducedMotion()) return;
		let raf = 0;
		const start = performance.now();
		const loop = (now: number) => {
			scene.tickIdle((now - start) / 1000);
			raf = requestAnimationFrame(loop);
		};
		raf = requestAnimationFrame(loop);
		return () => cancelAnimationFrame(raf);
	});

	// One-time mount setup, `#beat-id` deep-link / HMR restore, resize across `920px`, and keyboard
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
					? Math.min(viewportW, 412)
					: mode === 'desktop'
						? Math.max(viewportW, 960)
						: viewportW;
			const initialTable = buildScrollPhaseTable(beatInputs, curEffW(), tableH);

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

			const rawHash = decodeBeatHash(window.location.hash);
			const hashBeat = rawHash ? activeScene.beatById(rawHash) : undefined;

			let savedCursor: PhaseCursor | null = null;
			const navEntry =
				typeof performance !== 'undefined'
					? (performance.getEntriesByType?.('navigation')?.[0] as PerformanceNavigationTiming | undefined)
					: undefined;
			const isReloadOrBackForward =
				navEntry?.type === 'reload' || navEntry?.type === 'back_forward';
			if (isReloadOrBackForward) {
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
							savedCursor = {
								beatIndex: matched.index,
								phase: parsed.phase,
								subProgress: clamp(parsed.subProgress, 0, 1)
							};
						}
					}
				} catch {
					// Ignore storage errors
				}
			}

			let restored = false;
			if (savedCursor && (!hashBeat || hashBeat.index === savedCursor.beatIndex)) {
				const targetY = scrollYForPhaseCursor(initialTable, savedCursor);
				if (targetY > 0) {
					scheduleCursorRestore(savedCursor);
					restored = true;
				}
			} else if (hashBeat) {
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
					const snapCursor = evaluateScrollPhase(
						buildScrollPhaseTable(beatInputs, curEffW(), tableH),
						scrollY,
						activeTinkerBeat
					).cursor;
					viewportW = nextW;
					viewportH = nextH;
					tableH = nextH;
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
				if (playing || autoScrollTargetY !== null) {
					stopAutoScroll();
				}
			};

			const onPointerDown = (e: PointerEvent) => {
				if (!playing && autoScrollTargetY === null) return;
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
				cancelAnimationFrame(restoreRaf);
				cancelAnimationFrame(unlockRaf);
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
	data-layout-mode={isMobile ? 'mobile' : 'desktop'}
	style="--paper-mix: {clamp(paperMix, 0, 1)}; {customRoleStyle}"
>
	{#if framedMobilePane}
		<div class="mobile-backdrop" aria-hidden="true"></div>
		<div class="mobile-pane-border" aria-hidden="true"></div>
	{/if}

	<Stage {scene} {palette} stageDim={effectiveStageDim} {overlays} />

	{#if audioSrc}
		<audio bind:this={audioEl} src={audioSrc} preload="metadata"></audio>
	{/if}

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
		oninteract={stopAutoScroll}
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
		--pane-width: 412px;
		--pane-left: calc(50vw - 206px);
		--pane-right: calc(50vw - 206px);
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
		left: 0;
		right: 0;
		height: 3.8rem;
		z-index: 20;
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
		max-width: 44rem;
		margin: 0 auto;
		padding: 2.5rem 1.75rem 12rem;
		background: var(--bg);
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
