import { untrack } from 'svelte';
import { collectVisibleMathML, type MathMLCacheState } from './deck-context.ts';
import type { Scene } from '$lib/engine';

/**
 * Single reactive `$state` coordinator for `Deck` scroll-pause idle gating and `Stage` screen-reader MathML sync.
 * Holds ONE authoritative copy of `scrollActive`, `scrollSettledTick`, and `mathSyncTick` (zero duplicated state in `Deck.svelte`).
 */
export class DeckScrollSync {
	scrollActive = $state(false);
	scrollSettledTick = $state(0);
	mathSyncTick = $state(1);

	onManualScrollDelta(deltaPx: number): void {
		if (Math.abs(deltaPx) > 0.05) {
			this.scrollActive = true;
		}
	}

	onSettle(): void {
		this.scrollActive = false;
		this.scrollSettledTick += 1;
		this.mathSyncTick += 1;
	}

	onTinker(): void {
		this.mathSyncTick += 1;
	}

	onProgrammaticStepDone(): void {
		this.mathSyncTick += 1;
	}

	canRunIdle(opts: {
		idle: boolean;
		autoScrollActive: boolean;
		hasIdleHandlers: boolean;
		reducedMotion: boolean;
	}): boolean {
		return (
			opts.idle &&
			!opts.autoScrollActive &&
			!this.scrollActive &&
			opts.hasIdleHandlers &&
			!opts.reducedMotion
		);
	}
}

/**
 * Evaluates Stage's reactive screen-reader MathML dependency tracking + cache reuse against `DeckContext`.
 */
export function resolveStageVisibleMathML(
	scene: Scene,
	mathNodes: readonly {
		id: number;
		accessibleMathML?: () => string | null;
	}[],
	insideDeck: boolean,
	deckHooks: {
		getMathSyncTick?: () => number;
	},
	prevCache?: MathMLCacheState
): MathMLCacheState {
	if (insideDeck && deckHooks.getMathSyncTick) {
		void deckHooks.getMathSyncTick();
		return untrack(() => collectVisibleMathML(mathNodes, prevCache));
	}
	// Standalone `<Stage>` (no `DeckScrollSync`): keep reactive tracking on so `LiveNumber(param)` updates on `tinker(...)`
	void scene.currentTimeMs;
	return collectVisibleMathML(mathNodes, prevCache);
}
