/**
 * Resolves CSS custom properties from the host element into normalized `Rgb` `Palette`s
 * so WebGL renders semantic `ColorRole`s without a single hardcoded hex color in `engine/`.
 */
import {
	ROLE_PRESETS,
	mixRgb,
	type CoreColorRole,
	type CustomRoleSpec,
	type Palette,
	type Rgb
} from '$lib/engine';

export { ROLE_PRESETS };

const CORE_ROLES: readonly CoreColorRole[] = [
	'paper',
	'ink',
	'muted',
	'accent',
	'secondary',
	'tertiary',
	'positive',
	'danger'
];

function parseCssColor(raw: string, fallback: Rgb): Rgb {
	const s = raw.trim();
	if (!s) return fallback;
	if (s.startsWith('#')) {
		const h = s.slice(1);
		const full =
			h.length === 3
				? h
						.split('')
						.map((c) => c + c)
						.join('')
				: h;
		const n = Number.parseInt(full, 16);
		if (Number.isNaN(n)) return fallback;
		return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
	}
	const nums = s.match(/[\d.]+/g);
	if (nums && nums.length >= 3) {
		const scale = s.startsWith('color(') ? 1 : 255;
		return [
			Number(nums[0]) / scale,
			Number(nums[1]) / scale,
			Number(nums[2]) / scale
		];
	}
	return fallback;
}

export type ThemeEndpoints = {
	dark: Palette;
	paper: Palette;
};

const SSR_DARK: Palette = {
	paper: [0.027, 0.11, 0.141],
	ink: [0.933, 0.976, 0.98],
	muted: [0.498, 0.69, 0.737],
	accent: [1.0, 0.624, 0.18],
	secondary: [0.125, 0.867, 0.941],
	tertiary: [0.922, 0.361, 0.659],
	positive: [0.29, 0.91, 0.612],
	danger: [1.0, 0.357, 0.212]
};

const SSR_PAPER: Palette = {
	paper: [0.925, 0.969, 0.961],
	ink: [0.027, 0.133, 0.169],
	muted: [0.239, 0.424, 0.471],
	accent: [0.769, 0.373, 0.0],
	secondary: [0.0, 0.471, 0.573],
	tertiary: [0.678, 0.094, 0.408],
	positive: [0.047, 0.51, 0.306],
	danger: [0.8, 0.184, 0.063]
};

export const DEFAULT_ENDPOINTS: ThemeEndpoints = {
	dark: SSR_DARK,
	paper: SSR_PAPER
};

/** Merges `Scene.roles` (`{ dark, paper? }` normalized RGBs) onto `ThemeEndpoints`. */
export function withSceneRoles(
	base: ThemeEndpoints,
	roles?: Readonly<Record<string, CustomRoleSpec>>
): ThemeEndpoints {
	if (!roles || Object.keys(roles).length === 0) return base;
	const dark: Palette = { ...base.dark };
	const paper: Palette = { ...base.paper };
	for (const [name, spec] of Object.entries(roles)) {
		dark[name] = spec.dark;
		paper[name] = spec.paper ?? spec.dark;
	}
	return { dark, paper };
}

/** Reads CSS custom properties once on mount/theme change (never per animation frame). */
export function readThemeEndpoints(
	el: HTMLElement,
	sceneRoles?: Readonly<Record<string, CustomRoleSpec>>
): ThemeEndpoints {
	const cs = getComputedStyle(el);
	const read = (prop: string, fb: Rgb) => parseCssColor(cs.getPropertyValue(prop), fb);
	const base: ThemeEndpoints = {
		dark: {
			paper: read('--bg-dark', SSR_DARK.paper),
			ink: read('--ink-dark', SSR_DARK.ink),
			muted: read('--muted-dark', SSR_DARK.muted),
			accent: read('--role-accent-dark', SSR_DARK.accent),
			secondary: read('--role-secondary-dark', SSR_DARK.secondary),
			tertiary: read('--role-tertiary-dark', SSR_DARK.tertiary),
			positive: read('--role-positive-dark', SSR_DARK.positive),
			danger: read('--role-danger-dark', SSR_DARK.danger)
		},
		paper: {
			paper: read('--bg-paper', SSR_PAPER.paper),
			ink: read('--ink-paper', SSR_PAPER.ink),
			muted: read('--muted-paper', SSR_PAPER.muted),
			accent: read('--role-accent-paper', SSR_PAPER.accent),
			secondary: read('--role-secondary-paper', SSR_PAPER.secondary),
			tertiary: read('--role-tertiary-paper', SSR_PAPER.tertiary),
			positive: read('--role-positive-paper', SSR_PAPER.positive),
			danger: read('--role-danger-paper', SSR_PAPER.danger)
		}
	};
	return withSceneRoles(base, sceneRoles);
}

export function mixPalettes(endpoints: ThemeEndpoints, paperMix: number): Palette {
	if (paperMix <= 0.001) return endpoints.dark;
	if (paperMix >= 0.999) return endpoints.paper;
	const mixed = {} as Palette;
	for (const key of Object.keys(endpoints.dark)) {
		const d = endpoints.dark[key];
		const p = endpoints.paper[key] ?? d;
		mixed[key] = mixRgb(d, p, paperMix);
	}
	return mixed;
}

/** Emits `--role-<custom>: rgb(...)` inline declarations for any lesson-defined roles in `palette`. */
export function customRoleCssVars(palette: Palette): string {
	const coreSet = new Set<string>(CORE_ROLES);
	const parts: string[] = [];
	for (const [key, [r, g, b]] of Object.entries(palette)) {
		if (coreSet.has(key)) continue;
		parts.push(`--role-${key}: rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`);
	}
	return parts.join('; ');
}
