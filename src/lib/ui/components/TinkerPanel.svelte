<script lang="ts">
	/**
	 * `TinkerPanel`: Compact zero-scroll parameter controls (max 4 per beat) inside the bottom strip.
	 *
	 * - Inherits each control's label and semantic `ColorRole` from `ctrl.target` via
	 *   `resolveTinkerControlMeta(ctrl)` so slider accents match the on-stage marks they drive.
	 * - Single-line inline sliders (`● Label ───●─── 0.40`), side-by-side toggles, and inline
	 *   segmented selectors so the strip stays ultra-compact and never scrolls.
	 */
	import type { Scene } from '$lib/engine';
	import { resolveTinkerControlMeta, type TinkerControl } from '$lib/story';

	let {
		scene,
		controls = [],
		wideLayout = false,
		disabled = false,
		oninteract
	}: {
		scene: Scene;
		controls?: readonly TinkerControl[];
		wideLayout?: boolean;
		disabled?: boolean;
		oninteract?: () => void;
	} = $props();

	const uid = $props.id();
	const multiCol = $derived(controls.length >= 2);
</script>

{#if controls.length > 0}
	<div
		class={[
			'tinker-panel',
			multiCol && 'multi-col',
			!wideLayout && 'compact-box',
			disabled && 'is-disabled'
		]}
	>
		{#each controls as ctrl, i (i)}
			{@const meta = resolveTinkerControlMeta(ctrl)}
			{@const labelId = `${uid}-lbl-${i}`}
			{@const inputId = `${uid}-inp-${i}`}
			{#if ctrl.kind === 'slider'}
				{@const formatted = ctrl.format
					? ctrl.format(ctrl.param.value)
					: `${ctrl.param.value.toFixed(ctrl.param.step >= 1 ? 0 : 2)}${ctrl.param.unit}`}
				<div
					class={[
						'slider-row',
						controls.length % 2 === 1 && i === controls.length - 1 && 'span-full'
					]}
					style:--ctrl-color="var(--role-{meta.role})"
				>
					<label for={inputId} class="ctrl-label">
						<span class="role-dot" aria-hidden="true"></span>
						<span class="label-text">{meta.label}</span>
					</label>
					<input
						id={inputId}
						type="range"
						min={ctrl.param.min}
						max={ctrl.param.max}
						step={ctrl.param.step}
						value={ctrl.param.value}
						aria-valuetext={formatted}
						{disabled}
						onpointerdown={() => oninteract?.()}
						oninput={(e) => {
							if (disabled) return;
							oninteract?.();
							ctrl.param.tinker(e.currentTarget.valueAsNumber);
							scene.refresh();
						}}
					/>
					<span class="ctrl-readout" aria-hidden="true">{formatted}</span>
				</div>
			{:else if ctrl.kind === 'toggle'}
				{@const on = ctrl.param.value > 0.5}
				{@const pairedToggle =
					controls[i - 1]?.kind === 'toggle' || controls[i + 1]?.kind === 'toggle'}
				<div
					class={['toggle-row', !pairedToggle && 'solo-toggle']}
					style:--ctrl-color="var(--role-{meta.role})"
				>
					<span class="ctrl-label">
						<span class="role-dot" aria-hidden="true"></span>
						<span id={labelId} class="label-text">{meta.label}</span>
					</span>
					<button
						type="button"
						role="switch"
						class={['pill-toggle', on && 'on']}
						aria-labelledby={labelId}
						aria-checked={on}
						{disabled}
						onclick={() => {
							if (disabled) return;
							oninteract?.();
							ctrl.param.tinker(on ? 0 : 1);
							scene.refresh();
						}}
					>
						{on ? 'On' : 'Off'}
					</button>
				</div>
			{:else if ctrl.kind === 'select'}
				<div
					class={['select-row', ctrl.options.length >= 4 && 'span-full']}
					style:--ctrl-color="var(--role-{meta.role})"
				>
					<span class="ctrl-label">
						<span class="role-dot" aria-hidden="true"></span>
						<span id={labelId} class="label-text">{meta.label}</span>
					</span>
					<div class="seg-group" role="group" aria-labelledby={labelId}>
						{#each ctrl.options as opt (opt.value)}
							{@const selected = Math.abs(ctrl.param.value - opt.value) < 1e-4}
							<button
								type="button"
								class={['seg-btn', selected && 'selected']}
								aria-label="{meta.label}: {opt.label}"
								aria-pressed={selected}
								{disabled}
								onclick={() => {
									if (disabled) return;
									oninteract?.();
									ctrl.param.tinker(opt.value);
									scene.refresh();
								}}
							>
								{opt.label}
							</button>
						{/each}
					</div>
				</div>
			{/if}
		{/each}
	</div>
{/if}

<style>
	.tinker-panel {
		padding: 0.48rem 0.82rem 0.54rem;
		display: grid;
		grid-template-columns: minmax(0, 1fr);
		gap: 0.38rem 0.9rem;
		align-items: center;
	}

	.tinker-panel.multi-col {
		grid-template-columns: repeat(2, minmax(0, 1fr));
	}

	.tinker-panel.is-disabled {
		pointer-events: none;
	}

	.span-full {
		grid-column: 1 / -1;
	}

	.slider-row {
		display: grid;
		grid-template-columns: auto minmax(4.5rem, 1fr) auto;
		align-items: center;
		gap: 0.55rem;
		min-height: 1.55rem;
	}

	.toggle-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.45rem;
		min-height: 1.55rem;
	}

	.select-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		flex-wrap: wrap;
		gap: 0.35rem 0.65rem;
		min-height: 1.65rem;
	}

	.ctrl-label {
		display: inline-flex;
		align-items: center;
		gap: 0.34rem;
		font-family: var(--font-display);
		font-size: 0.76rem;
		font-weight: 600;
		color: var(--ink);
		white-space: nowrap;
	}

	.label-text {
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.role-dot {
		width: 0.44rem;
		height: 0.44rem;
		border-radius: 999px;
		background: var(--ctrl-color, var(--role-accent));
		flex-shrink: 0;
	}

	.ctrl-readout {
		font-family: var(--font-mono);
		font-size: 0.72rem;
		font-weight: 600;
		font-variant-numeric: tabular-nums;
		color: var(--ctrl-color, var(--role-accent));
		min-width: 2.3rem;
		text-align: right;
	}

	input[type='range'] {
		width: 100%;
		accent-color: var(--ctrl-color, var(--role-accent));
		cursor: pointer;
		margin: 0;
		height: 1.15rem;
	}

	.pill-toggle {
		padding: 0.14rem 0.54rem;
		border-radius: 999px;
		border: 1px solid var(--hairline);
		background: transparent;
		color: var(--muted);
		font-family: var(--font-mono);
		font-size: 0.68rem;
		cursor: pointer;
		flex-shrink: 0;
	}

	.pill-toggle.on {
		background: color-mix(in srgb, var(--ctrl-color, var(--role-accent)) 20%, transparent);
		border-color: var(--ctrl-color, var(--role-accent));
		color: var(--ink);
	}

	.seg-group {
		display: flex;
		flex-wrap: nowrap;
		gap: 0.22rem;
		flex: 1 1 auto;
		justify-content: flex-end;
	}

	.seg-btn {
		flex: 1 1 auto;
		padding: 0.18rem 0.4rem;
		border-radius: 6px;
		border: 1px solid var(--hairline);
		background: transparent;
		color: var(--muted);
		font-family: var(--font-mono);
		font-size: 0.67rem;
		cursor: pointer;
		text-align: center;
	}

	.seg-btn.selected {
		background: color-mix(in srgb, var(--ctrl-color, var(--role-accent)) 22%, transparent);
		border-color: var(--ctrl-color, var(--role-accent));
		color: var(--ink);
		font-weight: 650;
	}

	.compact-box .slider-row,
	.compact-box .select-row,
	.compact-box .solo-toggle {
		grid-column: 1 / -1;
	}

	.compact-box .seg-group {
		width: 100%;
	}

	@media (max-width: 919px) {
		:global(.deck[data-mode='auto']) .slider-row,
		:global(.deck[data-mode='auto']) .select-row,
		:global(.deck[data-mode='auto']) .solo-toggle {
			grid-column: 1 / -1;
		}

		:global(.deck[data-mode='auto']) .seg-group {
			width: 100%;
		}
	}
</style>
