<script lang="ts">
	/**
	 * `Callout`: On-stage explanatory callout plate + crisp SVG leader line pinned to a `Shape` attach point.
	 *
	 * - Clamps cleanly inside the full-bleed viewport (above the slim bottom bar and below `.top-bar`).
	 * - Exposes a non-empty accessible label and registers with `DeckContext` so the throttled
	 *   stage live region announces explanatory marks once per beat visit after scrolling settles.
	 */
	import { clamp, type ColorRole, type Shape, type Vec3 } from '$lib/engine';
	import { SHELL_LAYOUT, getDeckContext } from './deck-context.ts';

	type Props = {
		of: Shape | Vec3 | (() => Vec3);
		at?: string;
		offset?: [number, number];
		title: string;
		detail?: string;
		role?: ColorRole;
		opacity?: number | (() => number);
	};

	let {
		of: target,
		at = 'center',
		offset = [64, -52],
		title,
		detail = '',
		role = 'accent',
		opacity: opacityProp
	}: Props = $props();

	const ctx = getDeckContext();
	const scene = $derived(ctx.getScene());
	const calloutId = $props.id();

	let boxW = $state(172);
	let boxH = $state(40);
	let warnedAttach = '';

	const alpha = $derived.by(() => {
		if (typeof opacityProp === 'function') return opacityProp();
		if (opacityProp !== undefined) return opacityProp;
		if (typeof target === 'object' && !Array.isArray(target)) {
			return target.effectiveOpacity;
		}
		return 1;
	});

	const accessibleText = $derived(detail ? `${title}: ${detail}` : title);

	$effect(() => {
		const visible = alpha > 0.5 && accessibleText.trim().length > 0;
		ctx.registerCalloutLabel?.(calloutId, visible ? accessibleText : null);
		return () => {
			ctx.registerCalloutLabel?.(calloutId, null);
		};
	});

	const anchorWorld = $derived.by((): Vec3 => {
		if (typeof target === 'function') return target();
		if (Array.isArray(target)) return target;
		if (!target.hasAttach(at)) {
			if (warnedAttach !== at) {
				warnedAttach = at;
				console.warn(`Unknown attach point "${at}" on ${target.name}; falling back to "center".`);
			}
			return target.resolveRenderedAttach('center', scene.camera);
		}
		return target.resolveRenderedAttach(at, scene.camera);
	});

	const layout = $derived.by(() => {
		const cam = scene.camera;
		const p = cam.project(anchorWorld);
		const phone = cam.width < 600;
		const k = phone ? 0.62 : 1;
		const shelf = phone ? 16 : 34;

		const leftSafe = 12;
		const rightSafe = 12;
		const topSafe = phone ? 48 : SHELL_LAYOUT.navTopPx + 8;
		const bottomSafe = phone ? 70 : 76;

		let goRight = offset[0] >= 0;
		const candidateRight = p.x + offset[0] * k;
		const candidateLeft = p.x + offset[0] * k - boxW;
		if (goRight && candidateRight + boxW > cam.width - rightSafe && p.x - boxW - 24 >= leftSafe) {
			goRight = false;
		} else if (!goRight && candidateLeft < leftSafe && p.x + 24 + boxW <= cam.width - rightSafe) {
			goRight = true;
		}

		const rawBoxX = goRight
			? p.x + Math.abs(offset[0]) * k
			: p.x - Math.abs(offset[0]) * k - boxW;
		const rawBoxY = p.y + offset[1] * k - boxH * 0.5;

		const boxX = clamp(rawBoxX, leftSafe, Math.max(leftSafe, cam.width - rightSafe - boxW));
		const boxY = clamp(rawBoxY, topSafe, Math.max(topSafe, cam.height - bottomSafe - boxH));

		let sx: number;
		let sy: number;
		let ex: number;
		let ey: number;
		if (boxX >= p.x + 12) {
			sx = boxX;
			sy = boxY + boxH * 0.5;
			ey = sy;
			ex = Math.min(sx - 6, Math.max(p.x + 6, sx - shelf));
		} else if (boxX + boxW <= p.x - 12) {
			sx = boxX + boxW;
			sy = boxY + boxH * 0.5;
			ey = sy;
			ex = Math.max(sx + 6, Math.min(p.x - 6, sx + shelf));
		} else {
			sx = clamp(p.x, boxX + 12, boxX + boxW - 12);
			sy = boxY + boxH * 0.5 <= p.y ? boxY + boxH : boxY;
			ex = sx;
			ey = sy;
		}

		return {
			w: cam.width,
			h: cam.height,
			ax: p.x,
			ay: p.y,
			ex,
			ey,
			sx,
			sy,
			boxX,
			boxY,
			goRight
		};
	});
</script>

{#if alpha > 0.01}
	<div
		class="callout-wrap"
		role="note"
		aria-label={accessibleText}
		style:opacity={alpha}
		style:--callout-accent="var(--role-{role})"
	>
		<svg class="leader" viewBox="0 0 {layout.w} {layout.h}" aria-hidden="true">
			<polyline points="{layout.ax},{layout.ay} {layout.ex},{layout.ey} {layout.sx},{layout.sy}" />
			<circle cx={layout.ax} cy={layout.ay} r="3.6" />
		</svg>

		<div
			class={['callout-card', !layout.goRight && 'align-end']}
			bind:clientWidth={boxW}
			bind:clientHeight={boxH}
			style:transform="translate3d({layout.boxX.toFixed(1)}px, {layout.boxY.toFixed(1)}px, 0)"
		>
			<div class="callout-title">{title}</div>
			{#if detail}
				<div class="callout-detail">{detail}</div>
			{/if}
		</div>
	</div>
{/if}

<style>
	.callout-wrap {
		position: absolute;
		inset: 0;
		pointer-events: none;
	}

	.leader {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
		overflow: visible;
	}

	.leader polyline {
		fill: none;
		stroke: var(--callout-accent);
		stroke-width: 1.5;
		stroke-linecap: round;
		stroke-linejoin: round;
		opacity: 0.85;
	}

	.leader circle {
		fill: var(--callout-accent);
	}

	.callout-card {
		position: absolute;
		top: 0;
		left: 0;
		max-width: min(14.5rem, calc(100vw - 2rem));
		padding: 0.42rem 0.68rem;
		border-radius: 9px;
		background: color-mix(in srgb, var(--bg) 90%, transparent);
		backdrop-filter: blur(8px);
		-webkit-backdrop-filter: blur(8px);
		border: 1px solid var(--hairline);
		border-left: 3px solid var(--callout-accent);
		box-shadow: 0 8px 22px rgba(0, 0, 0, 0.18);
		will-change: transform, opacity;
	}

	.callout-card.align-end {
		border-left: 1px solid var(--hairline);
		border-right: 3px solid var(--callout-accent);
		text-align: right;
	}

	.callout-title {
		font-family: var(--font-display);
		font-size: 0.78rem;
		font-weight: 680;
		color: var(--ink);
		line-height: 1.25;
	}

	.callout-detail {
		margin-top: 0.14rem;
		font-family: var(--font-mono);
		font-size: 0.7rem;
		color: var(--muted);
		line-height: 1.3;
	}
</style>
