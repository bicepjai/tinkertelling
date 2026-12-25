<script lang="ts">
	import { resolve } from '$app/paths';
	import {
		Curve,
		Formula,
		LiveNumber,
		Point,
		RIGHT,
		Scene,
		clamp,
		smooth,
		type Vec3
	} from '$lib/engine';
	import { SHELL_LAYOUT, Stage } from '$lib/ui';

	/**
	 * Exact IEEE-754 (`N = 48`, `2^48 < 2^53`) Euler-accelerated Dirichlet `η(0.5 + it)`
	 * evaluator for Riemann's critical-line spiral `ζ(0.5 + it) = η(0.5 + it) / (1 − 2^(0.5 − it))`.
	 * Starts at `t = 0` (`ζ(0.5) ≈ −1.4604`, clearly outside the loops) through `t = 48.0`.
	 */
	const T_MIN = 0.0;
	const T_MAX = 48.0;
	const ZETA_SAMPLES = 1080;
	const SPIRAL_SCALE = 0.82;

	function buildZetaCriticalLine(): {
		pts: Vec3[];
		tVals: Float32Array;
		mags: Float32Array;
		arcFracs: Float32Array;
		originStage: Vec3;
	} {
		const N = 48;
		const cum = new Float64Array(N + 1);
		let binom = 1;
		cum[0] = 1;
		for (let k = 1; k <= N; k++) {
			binom = (binom * (N - k + 1)) / k;
			cum[k] = cum[k - 1] + binom;
		}
		const total = cum[N];
		const weights = new Float64Array(N);
		const invSqrt = new Float64Array(N);
		const logN = new Float64Array(N);
		for (let k = 0; k < N; k++) {
			const tail = total - (k > 0 ? cum[k - 1] : 0);
			weights[k] = ((k % 2 === 0 ? 1 : -1) * tail) / total;
			invSqrt[k] = 1 / Math.sqrt(k + 1);
			logN[k] = Math.log(k + 1);
		}

		const evalZeta05 = (t: number): [number, number] => {
			if (t < 1e-8) return [-1.4603545088, 0];
			let er = 0;
			let ei = 0;
			for (let k = 0; k < N; k++) {
				const mag = weights[k] * invSqrt[k];
				const ang = -t * logN[k];
				er += mag * Math.cos(ang);
				ei += mag * Math.sin(ang);
			}
			const a = -t * Math.LN2;
			const dr = 1 - Math.SQRT2 * Math.cos(a);
			const di = -Math.SQRT2 * Math.sin(a);
			const den = dr * dr + di * di;
			return [(er * dr + ei * di) / den, (ei * dr - er * di) / den];
		};

		const tVals = new Float32Array(ZETA_SAMPLES);
		const raw: [number, number][] = Array.from({ length: ZETA_SAMPLES }, (_, i) => {
			const t = T_MIN + (i / (ZETA_SAMPLES - 1)) * (T_MAX - T_MIN);
			tVals[i] = t;
			return evalZeta05(t);
		});
		let minX = Infinity,
			maxX = -Infinity,
			minY = Infinity,
			maxY = -Infinity;
		for (const [re, im] of raw) {
			if (re < minX) minX = re;
			if (re > maxX) maxX = re;
			if (im < minY) minY = im;
			if (im > maxY) maxY = im;
		}
		const midX = (minX + maxX) * 0.5;
		const midY = (minY + maxY) * 0.5;
		const shiftY = 0.28;

		const mags = new Float32Array(ZETA_SAMPLES);
		const pts: Vec3[] = raw.map(([re, im], i) => {
			mags[i] = Math.hypot(re, im);
			return [(re - midX) * SPIRAL_SCALE, (im - midY) * SPIRAL_SCALE + shiftY, 0];
		});
		const arcFracs = new Float32Array(ZETA_SAMPLES);
		let totalArc = 0;
		for (let i = 1; i < ZETA_SAMPLES; i++) {
			totalArc += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
			arcFracs[i] = totalArc;
		}
		if (totalArc > 0) {
			for (let i = 1; i < ZETA_SAMPLES; i++) arcFracs[i] /= totalArc;
		}
		const originStage: Vec3 = [-midX * SPIRAL_SCALE, -midY * SPIRAL_SCALE + shiftY, 0];
		return { pts, tVals, mags, arcFracs, originStage };
	}

	function indexAtArcFrac(arcFracs: Float32Array, u: number): number {
		let lo = 0;
		let hi = arcFracs.length - 1;
		while (lo < hi) {
			const mid = (lo + hi) >> 1;
			if (arcFracs[mid] < u) lo = mid + 1;
			else hi = mid;
		}
		return lo;
	}

	const {
		pts: ZETA_PTS,
		tVals: ZETA_T,
		mags: ZETA_MAGS,
		arcFracs: ZETA_ARCS,
		originStage: ORIGIN_PT
	} = buildZetaCriticalLine();

	const heroScene = new Scene({
		title: 'Riemann zeta critical line ζ(0.5 + it)',
		frameWidth: 5.5,
		frameHeight: 5.3,
		camera: { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, zoom: 1 }
	});

	let heroEl: HTMLElement | undefined = $state();
	let heroMeasureTick = $state(0);
	let currentT = $state(0);
	let zeroGlow = $state(0);

	const zetaSpiral = new Curve(() => ZETA_PTS, {
		name: 'ZetaCriticalSpiral',
		role: 'accent',
		strokeWidth: 2.3,
		samples: ZETA_SAMPLES,
		drawEnd: 1
	});

	const zetaStart = new Point(ZETA_PTS[0], {
		name: 'ZetaStartPoint',
		role: 'accent',
		radius: 4.2,
		ring: true,
		opacity: 0.85
	});

	const originZeroRing = new Point(ORIGIN_PT, {
		name: 'CriticalOriginZero',
		role: 'positive',
		radius: 4.8,
		ring: true,
		opacity: 0.72
	});

	const zetaTip = new Point([0, 0, 0], {
		name: 'ZetaTip',
		role: 'accent',
		radius: 4.8,
		at: () => zetaSpiral.pointAt(clamp(zetaSpiral.drawEnd || 0, 0, 1))
	});

	const zetaFormula = new Formula(String.raw`\zeta(0.5 + i\class{t}{t})`, {
		name: 'ZetaCriticalFormula',
		role: 'ink',
		partRoles: { t: 'accent' },
		scale: 1.06,
		position: [0, -1.98, 0]
	});

	const tLabelFormula = new Formula(String.raw`t = `, {
		name: 'ZetaTLabel',
		role: () => (zeroGlow > 0.45 ? 'positive' : 'muted'),
		scale: 0.72,
		position: [-0.28, -2.44, 0]
	});

	const tLiveNumber = new LiveNumber(() => currentT, {
		name: 'ZetaTLiveNumber',
		decimals: 2,
		minIntegerDigits: 2,
		role: () => (zeroGlow > 0.45 ? 'positive' : 'muted'),
		scale: 0.72
	}).nextTo(tLabelFormula, RIGHT, 0.08);
	tLiveNumber.shift([0, (tLabelFormula.baselineY - tLiveNumber.baselineY) * 0.72, 0]);

	heroScene.add(
		zetaSpiral,
		zetaStart,
		originZeroRing,
		zetaTip,
		zetaFormula,
		tLabelFormula,
		tLiveNumber
	);

	// 18s ambient cycle: dot starts at t = 0 (exact beginning of the outside tail) and traces to t = 48
	heroScene.onIdle((idleSec) => {
		const cycle = (idleSec % 18) / 18;
		let u = 1;
		let fade = 1;
		if (cycle < 0.78) {
			u = smooth(cycle / 0.78);
		} else if (cycle < 0.94) {
			u = 1;
		} else {
			u = 1;
			fade = 1 - smooth((cycle - 0.94) / 0.06);
		}
		zetaSpiral.drawEnd = u;
		zetaSpiral.opacity = 0.94 * fade;
		zetaStart.opacity = 0.85 * fade;
		zetaTip.opacity = fade;
		zetaFormula.opacity = fade;
		tLabelFormula.opacity = 0.88 * fade;
		tLiveNumber.opacity = 0.88 * fade;

		const sampleIdx = indexAtArcFrac(ZETA_ARCS, u);
		currentT = ZETA_T[sampleIdx];
		const mag = ZETA_MAGS[sampleIdx];
		zeroGlow = clamp(1 - mag / 0.14, 0, 1);
		originZeroRing.scale = 1 + 0.55 * zeroGlow;
		originZeroRing.opacity = (0.36 + 0.64 * zeroGlow) * fade;
	});

	heroScene.build();

	$effect(() => {
		if (!heroEl) return;
		const bumpHeroMeasure = () => {
			heroMeasureTick += 1;
		};
		const ro = new ResizeObserver(bumpHeroMeasure);
		ro.observe(heroEl);
		window.addEventListener('resize', bumpHeroMeasure, { passive: true });
		return () => {
			ro.disconnect();
			window.removeEventListener('resize', bumpHeroMeasure);
		};
	});

	// Frame the spiral strictly past the measured hero text bounds so the curve never intersects words
	$effect(() => {
		const w = heroScene.camera.width;
		const h = heroScene.camera.height;
		void heroMeasureTick;
		if (!w || !h) return;
		const rect = heroEl?.getBoundingClientRect();
		if (w >= SHELL_LAYOUT.mobileBreakPx) {
			const heroRight = rect ? rect.right : 780;
			heroScene.camera.setSafeInsets({
				top: 56,
				right: 36,
				bottom: 44,
				left: Math.min(Math.max(420, w - 260), Math.round(heroRight + 44))
			});
		} else {
			const heroBottom = rect ? rect.bottom : 340;
			heroScene.camera.setSafeInsets({
				top: Math.min(Math.max(220, h - 220), Math.round(heroBottom + 20)),
				right: 16,
				bottom: 28,
				left: 16
			});
		}
	});
</script>

<svelte:head>
	<title>Tinkertelling · Let's stand on the shoulders of the giants</title>
</svelte:head>

<div class="home">
	<Stage scene={heroScene} idle />

	<div class="content">
		<header class="hero" bind:this={heroEl}>
			<h1>Let's stand on the shoulders of the giants.</h1>
			<p class="lede">
				Each <strong>Tinkertale</strong> follows a subject through its original papers, authors, and dead
				ends. A single point on a clean stage unfolds into the visual argument as you scroll, and you
				can pause at any beat to scrub frames or vary the parameters directly on the stage.
			</p>
			<div class="cta-row">
				<a class="cta-primary" href={resolve('/tinkertales/engine')}>Explore the Engine →</a>
				<a class="cta-secondary" href={resolve('/tinkertales')}>Browse Tinkertales</a>
			</div>
		</header>
	</div>
</div>

<style>
	.home {
		position: relative;
		min-height: calc(100dvh - 3.6rem);
		display: flex;
		align-items: center;
		color: var(--ink-dark);
	}

	.content {
		position: relative;
		z-index: 10;
		width: 100%;
		max-width: 82rem;
		margin: 0 auto;
		padding: 5.5rem 1.75rem 3rem;
		pointer-events: none;
	}

	.hero {
		max-width: 33rem;
		pointer-events: auto;
	}

	h1 {
		font-size: clamp(2.5rem, 5vw, 4rem);
		font-weight: 820;
		line-height: 1.03;
		margin-bottom: 1.05rem;
	}

	.lede {
		font-size: 1.08rem;
		line-height: 1.58;
		color: color-mix(in srgb, var(--ink-dark) 88%, transparent);
		margin-bottom: 1.55rem;
	}

	.cta-row {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem;
	}

	.cta-primary,
	.cta-secondary {
		display: inline-flex;
		align-items: center;
		padding: 0.62rem 1.1rem;
		border-radius: 999px;
		font-family: var(--font-mono);
		font-size: 0.8rem;
		font-weight: 700;
		text-decoration: none;
		transition:
			transform 0.15s ease,
			background 0.15s ease;
	}

	.cta-primary {
		background: var(--role-accent);
		color: var(--bg-dark);
	}

	.cta-secondary {
		background: color-mix(in srgb, var(--ink-dark) 8%, transparent);
		border: 1px solid color-mix(in srgb, var(--ink-dark) 18%, transparent);
		color: var(--ink-dark);
	}

	.cta-primary:hover,
	.cta-secondary:hover {
		transform: translateY(-1px);
	}

	@media (max-width: 919px) {
		:global(html:not([data-preview-mode='desktop'])) .home {
			align-items: flex-start;
		}

		:global(html:not([data-preview-mode='desktop'])) .content {
			padding: 4.8rem 1.1rem 22rem;
		}

		:global(html:not([data-preview-mode='desktop'])) h1 {
			font-size: clamp(2rem, 7vw, 2.75rem);
		}

		:global(html:not([data-preview-mode='desktop'])) .lede {
			font-size: 0.96rem;
			margin-bottom: 1.1rem;
		}
	}

	:global(html[data-preview-mode='mobile']) .home {
		align-items: flex-start;
	}

	:global(html[data-preview-mode='mobile']) .content {
		padding: 4.8rem 1.1rem 22rem;
	}

	:global(html[data-preview-mode='mobile']) h1 {
		font-size: 2rem;
	}

	:global(html[data-preview-mode='mobile']) .lede {
		font-size: 0.96rem;
		margin-bottom: 1.1rem;
	}
</style>
