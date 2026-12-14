/**
 * `Param`: first-class reactive mathematical parameter.
 *
 * Everything in Tinkertelling is a pure function of `(time, params)`:
 *  1. Timeline tweens (`param.animate.set(target)`) drive `baseValue`.
 *  2. User tinkering (`param.tinker(next)` from sliders, toggles, or presets)
 *     sets `overrideValue` without mutating timeline state.
 *  3. Leaving a beat (or clicking Reset) calls `param.reset()`, clearing `overrideValue`
 *     so exploratory tinkering never leaks into subsequent beats.
 */
import { SignalCell } from './compile-batch.svelte.ts';
import type { RateFunc } from '../motion/rate-functions.ts';
import type { AnimSpec } from './timeline.ts';

export type ParamOptions = {
	label?: string;
	min?: number;
	max?: number;
	step?: number;
	unit?: string;
	/** Snaps at `tinkerWeight = 0.5` instead of interpolating (set automatically for toggle/select). */
	discrete?: boolean;
};

export class Param {
	readonly #baseValue = new SignalCell(0);
	overrideValue = $state<number | null>(null);
	/** Scroll-driven layer weight `[0..1]` (`1` inside Tinker, `(0..1)` during `150px` unwind, `0` outside). */
	tinkerWeight = $state(1);
	readonly defaultDiscrete: boolean;
	activeDiscrete = $state(false);
	isAnimated = false;

	get baseValue(): number {
		return this.#baseValue.value;
	}
	set baseValue(v: number) {
		this.#baseValue.value = v;
	}
	readonly initial: number;
	readonly label: string;
	readonly min: number;
	readonly max: number;
	readonly step: number;
	readonly unit: string;

	constructor(initial = 0, options: ParamOptions = {}) {
		this.baseValue = initial;
		this.initial = initial;
		this.label = options.label ?? 'Parameter';
		this.min = options.min ?? 0;
		this.max = options.max ?? 1;
		this.step = options.step ?? 0.01;
		this.unit = options.unit ?? '';
		this.defaultDiscrete = options.discrete ?? false;
		this.activeDiscrete = this.defaultDiscrete;
	}

	get value(): number {
		if (this.overrideValue === null || this.tinkerWeight <= 0) {
			return this.baseValue;
		}
		if (this.tinkerWeight >= 1) {
			return this.overrideValue;
		}
		if (this.activeDiscrete) {
			return this.tinkerWeight >= 0.5 ? this.overrideValue : this.baseValue;
		}
		return this.baseValue + (this.overrideValue - this.baseValue) * this.tinkerWeight;
	}

	get isTinkered(): boolean {
		return this.overrideValue !== null && this.tinkerWeight > 0;
	}

	get hasRawOverride(): boolean {
		return this.overrideValue !== null;
	}

	/** Sets the canonical base value and clears any temporary user override. */
	set(next: number): this {
		this.baseValue = next;
		this.overrideValue = null;
		return this;
	}

	/** Applies an interactive user tinker value (undone cleanly via `reset()`). */
	tinker(next: number): this {
		this.overrideValue = next;
		if (this.tinkerWeight <= 0) this.tinkerWeight = 1;
		return this;
	}

	/** Clears user tinkering so `value` returns to the timeline's `baseValue`. */
	reset(): this {
		this.overrideValue = null;
		return this;
	}

	/** Schedules a timeline tween on `baseValue`. */
	get animate() {
		return {
			set: (
				target: number,
				opts: {
					runTime?: number;
					rateFunc?: RateFunc;
					delay?: number;
					window?: [number, number];
				} = {}
			): AnimSpec => ({
				kind: 'tween',
				label: `Param(${this.label} → ${target})`,
				target: this,
				props: { baseValue: target },
				runTime: opts.runTime,
				rateFunc: opts.rateFunc,
				delay: opts.delay,
				window: opts.window
			})
		};
	}
}
