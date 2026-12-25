import { flushSync } from 'svelte';
import {
	SignalCell,
	flushCompileBatch,
	withCompileBatch
} from '../src/lib/engine/core/compile-batch.svelte.ts';
import { Param } from '../src/lib/engine/core/param.svelte.ts';
import type { Scene } from '../src/lib/engine/core/scene.svelte.ts';
import { mountRealDeck } from './__real-deck.svelte.ts';
import { mountRealStage } from './__real-stage.svelte.ts';

/**
 * Real Svelte 5 client runes (`$effect.root` + `$effect.pre` + `flushSync`) probe counting actual
 * reactive signal evaluations on `SignalCell`.
 * Fails immediately if `withCompileBatch` stops buffering intermediate `0 -> v` writes!
 */
export function probeSignalCellBatchCommits(): {
	unbatchedCommits: number;
	inBatchReactiveValue: number;
	batchedNoOpCommits: number;
	batchedChangeCommits: number;
	finalValue: number;
} {
	const cell = new SignalCell(10);
	let flushes = 0;
	let latestObserved = 0;
	const stop = $effect.root(() => {
		$effect.pre(() => {
			latestObserved = cell.value;
			flushes += 1;
		});
	});
	flushSync();
	try {
		const base = flushes;
		flushSync(() => {
			cell.value = 0;
		});
		flushSync(() => {
			cell.value = 10;
		});
		const unbatchedCommits = flushes - base;

		let inBatchReactiveValue = -1;
		const beforeNoOp = flushes;
		withCompileBatch(() => {
			flushSync(() => {
				cell.value = 0;
			});
			inBatchReactiveValue = latestObserved;
			flushSync(() => {
				cell.value = 10;
			});
		});
		flushSync(() => {
			flushCompileBatch();
		});
		const batchedNoOpCommits = flushes - beforeNoOp;

		const beforeChange = flushes;
		withCompileBatch(() => {
			flushSync(() => {
				cell.value = 0;
			});
			flushSync(() => {
				cell.value = 25;
			});
		});
		flushSync(() => {
			flushCompileBatch();
		});
		const batchedChangeCommits = flushes - beforeChange;

		return {
			unbatchedCommits,
			inBatchReactiveValue,
			batchedNoOpCommits,
			batchedChangeCommits,
			finalValue: cell.value
		};
	} finally {
		stop();
	}
}

export function createClientParam(initial: number): Param {
	return new Param(initial);
}

/**
 * Mounts the REAL client-compiled `Deck.svelte` + `Stage.svelte` inside `$effect.root` so any
 * broken or unreachable reactive wiring (`if (false) onSettle()`, `if (false) onTinker()`,
 * `getMathSyncTick: () => 1`, constant `canRunIdle` options, or missing `<DockRight oninteract>`)
 * fails behavioral execution immediately.
 */
export function mountRealDeckAndStageProbe(opts: {
	scene: Scene;
	mockDeckEl: unknown;
	initialIdle?: boolean;
}) {
	let activeScene = $state(opts.scene);
	let idleProp = $state(opts.initialIdle ?? true);
	let modeProp = $state<'auto' | 'desktop' | 'mobile'>('auto');
	const stageMathLog: string[][] = [];

	let deckInst!: ReturnType<typeof mountRealDeck>;
	const stop = $effect.root(() => {
		deckInst = mountRealDeck({
			get scene() {
				return activeScene;
			},
			get idle() {
				return idleProp;
			},
			get mode() {
				return modeProp;
			},
			mockDeckEl: opts.mockDeckEl
		});

		$effect.pre(() => {
			stageMathLog.push(deckInst.stage.visibleMathML.map((it: { mml: string }) => it.mml));
		});
	});
	flushSync();

	return {
		get deck() {
			return deckInst;
		},
		get stageMathLog() {
			return stageMathLog;
		},
		flush(fn?: () => void) {
			if (fn) flushSync(fn);
			else flushSync();
		},
		setIdle(next: boolean) {
			flushSync(() => {
				idleProp = next;
			});
		},
		setScene(next: Scene) {
			flushSync(() => {
				activeScene = next;
			});
		},
		setMode(next: 'auto' | 'desktop' | 'mobile') {
			flushSync(() => {
				modeProp = next;
			});
		},
		dispose: stop
	};
}

/**
 * Mounts the REAL client-compiled `Stage.svelte` standalone (outside `Deck`) inside `$effect.root`.
 */
export function mountStandaloneRealStageProbe(opts: { scene: Scene; mockStageEl?: unknown }) {
	const stageMathLog: string[][] = [];
	let stageInst!: ReturnType<typeof mountRealStage>;
	const stop = $effect.root(() => {
		stageInst = mountRealStage({
			get scene() {
				return opts.scene;
			},
			mockStageEl: opts.mockStageEl
		});
		$effect.pre(() => {
			stageMathLog.push(stageInst.visibleMathML.map((it: { mml: string }) => it.mml));
		});
	});
	flushSync();

	return {
		get stage() {
			return stageInst;
		},
		get stageMathLog() {
			return stageMathLog;
		},
		flush(fn: () => void) {
			flushSync(fn);
		},
		dispose: stop
	};
}

/**
 * Verifies that inside `<Deck>`, `Stage.svelte`'s `idleQuarterTick = $derived(Math.floor(beatIdleSec * 4))`
 * genuinely throttles `collectVisibleMathML` evaluations to 4Hz (5 evaluations across 60 frames
 * spanning `0 -> 1.0s`, NEVER 61 per-frame evaluations!), AND that adding a formula to `scene.shapes`
 * on the same `Scene` instance after mount updates `Stage.svelte`'s `visibleMathML` immediately.
 */
export function probeDeckStageIdleThrottleAndDynamicShapes(extraFormulaNode: {
	id: number;
	family: () => unknown[];
	accessibleMathML?: () => string | null;
}): {
	evalCount: number;
	lastMml: string;
	beforeAddCount: number;
	afterAddHasExtra: boolean;
} {
	let beatIdleSec = $state(0);
	let evalCount = 0;
	const mathNode = {
		id: 1,
		family() {
			return [this];
		},
		accessibleMathML() {
			evalCount += 1;
			return `<math><mn>${beatIdleSec.toFixed(2)}</mn></math>`;
		}
	};
	let shapesList = $state<unknown[]>([mathNode]);
	const reactiveIdleScene = {
		title: 'IdleThrottleProbe',
		roles: {},
		get shapes() {
			return shapesList;
		},
		beats: [],
		durationMs: 1000,
		currentTimeMs: 0,
		activeBeatIndex: 0,
		activeCue: null,
		hasIdleHandlers: true,
		camera: {
			width: 1280,
			height: 720,
			setSafeInsets() {}
		},
		build() {
			return this;
		},
		seek() {},
		applyBeatParams() {},
		setRenderTier() {
			return this;
		},
		tickIdle() {},
		beatById() {
			return undefined;
		},
		get beatIdleSec() {
			return beatIdleSec;
		}
	} as unknown as Scene;

	let deckInst!: ReturnType<typeof mountRealDeck>;
	const stop = $effect.root(() => {
		deckInst = mountRealDeck({
			get scene() {
				return reactiveIdleScene;
			}
		});
		$effect.pre(() => {
			void deckInst.stage.visibleMathML;
		});
	});
	flushSync();
	try {
		for (let frame = 1; frame <= 60; frame++) {
			flushSync(() => {
				beatIdleSec = frame / 60;
			});
		}
		const throttledEvalCount = evalCount;
		const beforeAddCount = deckInst.stage.visibleMathML.length;
		const lastMml = deckInst.stage.visibleMathML[0]?.mml ?? '';
		flushSync(() => {
			shapesList = [mathNode, extraFormulaNode];
		});
		const afterAddHasExtra = deckInst.stage.visibleMathML.some(
			(it: { id: number }) => it.id === extraFormulaNode.id
		);
		return {
			evalCount: throttledEvalCount,
			lastMml,
			beforeAddCount,
			afterAddHasExtra
		};
	} finally {
		stop();
	}
}
