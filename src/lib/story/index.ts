/**
 * `$lib/story`: Pure TypeScript Story contract — zero Svelte, zero HTML/DOM,
 * zero CSS, zero fonts, zero pixel offsets, and zero screen/card placement rules.
 *
 * A Story packages strictly what a Tinkertale teaches and animates:
 *  1. Its `Scene` (built-in `Shape`s + custom `Actor`s and beat-by-beat choreography from `$lib/engine`)
 *  2. Its beat narrative (`section`, `title`, `prose`, optional `code`), interactive `TinkerControl`s,
 *     and semantic stage `attaches` / `callouts`.
 *
 * How and where Beat cards, Tinker cards, and callout leader offsets sit on screen is configured
 * strictly in the viewer layer (`$lib/ui` for Web Desktop & Mobile, or a future Video Renderer).
 */
import type { ColorRole, Param, Scene, Shape } from '$lib/engine';

type TinkerControlCommon = {
	param: Param;
	target: Shape | readonly Shape[];
	label?: string;
	role?: ColorRole;
};

/**
 * Interactive parameter control declared by a Story beat —
 * always backed by a `Param` and linked to the visible on-stage `target` mark(s) it drives.
 */
export type TinkerControl =
	| (TinkerControlCommon & {
			kind: 'slider';
			format?: (v: number) => string;
	  })
	| (TinkerControlCommon & {
			kind: 'toggle';
	  })
	| (TinkerControlCommon & {
			kind: 'select';
			options: readonly { label: string; value: number }[];
	  });

/** Resolves target shape list, semantic `ColorRole`, and label inherited from `ctrl.target`. */
export function resolveTinkerControlMeta(ctrl: TinkerControl): {
	targets: Shape[];
	label: string;
	role: ColorRole;
} {
	const raw = ctrl.target;
	const targets: Shape[] = Array.isArray(raw) ? [...raw] : [raw as Shape];
	const primary = targets[0];
	let effectiveRole: ColorRole = primary?.resolvedRole ?? 'accent';
	if (primary) {
		for (const step of primary.colorSteps) {
			if (typeof step.target === 'string' && step.progress.value > 0.5) {
				effectiveRole = step.target;
			}
		}
	}
	const role: ColorRole = ctrl.role ?? effectiveRole;
	const label =
		ctrl.label ??
		(ctrl.param.label && ctrl.param.label !== 'Parameter'
			? ctrl.param.label
			: (primary?.name ?? 'Parameter'));
	return { targets, label, role };
}

/** Validates that every `TinkerControl` references at least one valid `target` `Shape`. */
export function validateTinkerTargets(beatId: string, controls?: readonly TinkerControl[]): void {
	if (!controls) return;
	const seenParams = new Set<Param>();
	for (const ctrl of controls) {
		if (seenParams.has(ctrl.param)) {
			throw new Error(
				`Duplicate Param "${ctrl.param?.label ?? 'param'}" in beat "${beatId}" tinker controls.`
			);
		}
		seenParams.add(ctrl.param);
		if (ctrl.kind === 'select') {
			if (!ctrl.options || ctrl.options.length === 0) {
				throw new Error(
					`Tinker select control for "${ctrl.param?.label ?? 'param'}" on beat "${beatId}" must provide at least one option.`
				);
			}
			if (
				ctrl.param &&
				!ctrl.param.isAnimated &&
				!ctrl.options.some((opt) => Math.abs(opt.value - ctrl.param.initial) < 1e-6)
			) {
				throw new Error(
					`Tinker select control for "${ctrl.param.label}" on beat "${beatId}" has initial Param value (${ctrl.param.initial}) outside its options [${ctrl.options.map((o) => o.value).join(', ')}].`
				);
			}
		}
		const rawTarget = ctrl.target;
		const targets = Array.isArray(rawTarget) ? rawTarget : rawTarget ? [rawTarget] : [];
		if (targets.length === 0 || targets.some((t) => !t || typeof t.bounds !== 'function')) {
			throw new Error(
				`Tinker control for "${ctrl.param?.label ?? 'param'}" on beat "${beatId}" must pass a valid target Shape (or non-empty Shape[]).`
			);
		}
	}
}

export type StoryAttach = {
	id?: string;
	of: Shape;
	at?: string;
	role?: ColorRole;
	pill?: boolean;
	opacity?: () => number;
	text: string | (() => string);
};

export type StoryCallout = {
	id?: string;
	of: Shape;
	at?: string;
	role?: ColorRole;
	opacity?: () => number;
	title: string;
	detail?: string | (() => string);
};

export type StoryBeat = {
	id: string;
	section?: string;
	title?: string;
	prose: string | readonly string[];
	code?: string;
	tinker?: readonly TinkerControl[];
	tinkerPrompt?: string;
};

export type StoryConfig = {
	title: string;
	kicker?: string;
	scene: Scene;
	paperMix?: () => number;
	idle?: boolean;
	beats: readonly StoryBeat[];
	attaches?: readonly StoryAttach[];
	callouts?: readonly StoryCallout[];
};

export type Story = Readonly<StoryConfig> & {
	beatById(id: string): StoryBeat | undefined;
	beatAt(index: number): StoryBeat | undefined;
};

/**
 * Validates and binds a pure TypeScript `Story` onto its `Scene`
 * (syncing beat `id`s and registering each beat's `tinker` `Param` bindings onto `scene`).
 */
export function defineStory(config: StoryConfig): Story {
	const { scene, beats } = config;
	if (beats.length !== scene.beats.length) {
		throw new Error(
			`Story "${config.title}" defines ${beats.length} beats, while Scene "${scene.title}" defines ${scene.beats.length} beats.`
		);
	}

	const byId = new Map<string, StoryBeat>();
	for (let i = 0; i < beats.length; i++) {
		const sb = beats[i];
		const eb = scene.beats[i];
		if (sb.id !== eb.id) {
			throw new Error(
				`Story "${config.title}" beat[${i}] id "${sb.id}" does not match Scene beat[${i}] id "${eb.id}".`
			);
		}
		if (byId.has(sb.id)) {
			throw new Error(`Duplicate beat id "${sb.id}" in Story "${config.title}".`);
		}
		validateTinkerTargets(sb.id, sb.tinker);
		if (sb.tinker?.length) {
			scene.setBeatParams(
				sb.id,
				sb.tinker.map((ctrl) => ({
					param: ctrl.param,
					discrete: ctrl.kind === 'toggle' || ctrl.kind === 'select'
				}))
			);
		}
		byId.set(sb.id, sb);
	}

	const seenAttachIds = new Set<string>();
	for (const att of config.attaches ?? []) {
		if (!att.id) continue;
		if (seenAttachIds.has(att.id)) {
			throw new Error(`Duplicate attach id "${att.id}" in Story "${config.title}".`);
		}
		seenAttachIds.add(att.id);
	}

	const seenCalloutIds = new Set<string>();
	for (const c of config.callouts ?? []) {
		if (!c.id) continue;
		if (seenCalloutIds.has(c.id)) {
			throw new Error(`Duplicate callout id "${c.id}" in Story "${config.title}".`);
		}
		seenCalloutIds.add(c.id);
	}

	return {
		...config,
		beatById: (id: string) => byId.get(id),
		beatAt: (index: number) => beats[index]
	};
}
