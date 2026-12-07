/**
 * Smooth mathematical easing (`RateFunc`) functions `(t: number) => number` on `[0, 1]`.
 * Anime.js v4 accepts `(t: number) => number` directly alongside its built-in `EasingParam`s.
 */
import type { EasingParam } from 'animejs';

export type RateFunc = (t: number) => number;

function sigmoid(x: number): number {
	return 1 / (1 + Math.exp(-x));
}

export const smooth: RateFunc = (t: number) => {
	if (t <= 0) return 0;
	if (t >= 1) return 1;
	const error = sigmoid(-5);
	return Math.min(1, Math.max(0, (sigmoid(10 * (t - 0.5)) - error) / (1 - 2 * error)));
};

export const linear: RateFunc = (t: number) => t;

export const thereAndBack: RateFunc = (t: number) => {
	const newT = t < 0.5 ? 2 * t : 2 * (1 - t);
	return smooth(newT);
};

export const rushInto: RateFunc = (t: number) => 2 * smooth(t / 2);
export const rushFrom: RateFunc = (t: number) => 2 * smooth(t / 2 + 0.5) - 1;

export const doubleSmooth: RateFunc = (t: number) =>
	t < 0.5 ? 0.5 * smooth(2 * t) : 0.5 * (1 + smooth(2 * t - 1));

export function toAnimeEase(rateFunc?: RateFunc | EasingParam): EasingParam {
	return rateFunc ?? smooth;
}

/**
 * Converts any easing into a symmetric `0 -> 1 -> 0` return-to-baseline wave:
 *  - If `rateFunc` already starts and ends at `0` (e.g. `thereAndBack`), keeps it verbatim.
 *  - If `rateFunc` is a monotonic `0 -> 1` `RateFunc` (`linear`, `smooth`, `rushInto`, etc.),
 *    mirrors it cleanly as `t < 0.5 ? fn(2 * t) : fn(2 * (1 - t))` so `t = 1` always returns to `0`.
 */
export function toReturnWave(rateFunc?: RateFunc | EasingParam): RateFunc {
	if (typeof rateFunc === 'function') {
		if (Math.abs(rateFunc(0)) < 1e-4 && Math.abs(rateFunc(1)) < 1e-4) {
			return rateFunc;
		}
		// Normalize any `1 -> 0` decreasing function into `0 -> 1` before mirroring
		const rising =
			Math.abs(rateFunc(0)) > 0.5 && Math.abs(rateFunc(1)) < 1e-4
				? (u: number) => 1 - rateFunc(u)
				: rateFunc;
		return (t: number) => {
			if (t <= 0 || t >= 1) return 0;
			return t < 0.5 ? rising(2 * t) : rising(2 * (1 - t));
		};
	}
	return thereAndBack;
}
