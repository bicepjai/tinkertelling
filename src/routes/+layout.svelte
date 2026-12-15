<script lang="ts">
	import '../app.css';
	import { navigating, page } from '$app/state';
	import { resolve } from '$app/paths';
	import {
		SHELL_LAYOUT,
		isMobileLayout,
		setSiteLayoutModeContext,
		type DeckLayoutMode
	} from '$lib/ui';
	import type { LayoutProps } from './$types';

	let { children }: LayoutProps = $props();

	let theme = $state<'coral' | 'carbon'>(
		typeof document !== 'undefined' && document.documentElement.dataset.theme === 'carbon'
			? 'carbon'
			: 'coral'
	);
	function toggleTheme() {
		const next = theme === 'coral' ? 'carbon' : 'coral';
		theme = next;
		document.documentElement.dataset.theme = next;
		try {
			localStorage.setItem('tk-theme', next);
		} catch {
			// Ignore storage restrictions
		}
		window.dispatchEvent(new CustomEvent('tk:theme-change'));
	}

	let devCompiling = $state(false);
	$effect(() => {
		if (!import.meta.env.DEV || !import.meta.hot) return;
		let hideTimer: ReturnType<typeof setTimeout> | null = null;
		let safetyTimer: ReturnType<typeof setTimeout> | null = null;
		const clearTimers = () => {
			if (hideTimer) {
				clearTimeout(hideTimer);
				hideTimer = null;
			}
			if (safetyTimer) {
				clearTimeout(safetyTimer);
				safetyTimer = null;
			}
		};
		const startCompiling = () => {
			clearTimers();
			devCompiling = true;
			// Safety cap: Vite skips `vite:afterUpdate` on server-only / pruned invalidations
			safetyTimer = setTimeout(() => {
				devCompiling = false;
			}, 2500);
		};
		const finishCompiling = () => {
			clearTimers();
			hideTimer = setTimeout(() => {
				devCompiling = false;
			}, 300);
		};
		const onFormula = (data: { state?: string }) => {
			if (data?.state === 'compiling') startCompiling();
			else finishCompiling();
		};
		import.meta.hot.on('tk:formula-compile', onFormula);
		import.meta.hot.on('vite:beforeUpdate', startCompiling);
		import.meta.hot.on('vite:beforeFullReload', startCompiling);
		import.meta.hot.on('vite:afterUpdate', finishCompiling);
		import.meta.hot.on('vite:error', finishCompiling);
		import.meta.hot.on('vite:ws:connect', finishCompiling);
		return () => {
			clearTimers();
			import.meta.hot?.off('tk:formula-compile', onFormula);
			import.meta.hot?.off('vite:beforeUpdate', startCompiling);
			import.meta.hot?.off('vite:beforeFullReload', startCompiling);
			import.meta.hot?.off('vite:afterUpdate', finishCompiling);
			import.meta.hot?.off('vite:error', finishCompiling);
			import.meta.hot?.off('vite:ws:connect', finishCompiling);
		};
	});

	const devStatusBanner = $derived(
		import.meta.env.DEV && (devCompiling || Boolean(navigating.to)) ? 'Dev mode: compiling…' : null
	);

	const navItems = [
		{ href: resolve('/'), label: 'Home' },
		{ href: resolve('/tinkertales'), label: 'Tinkertales' },
		{ href: resolve('/tinkertales/engine'), label: 'Engine' },
		{ href: resolve('/about'), label: 'About' }
	];

	const talesPrefix = `${resolve('/tinkertales')}/`;
	const isLesson = $derived(
		page.url.pathname.startsWith(talesPrefix) && page.url.pathname !== talesPrefix
	);

	let devOverride = $state<DeckLayoutMode>('auto');
	let winW = $state(typeof window !== 'undefined' ? window.innerWidth : 1280);
	const siteLayoutMode = $derived<DeckLayoutMode>(import.meta.env.DEV ? devOverride : 'auto');
	const effectiveMobile = $derived(isMobileLayout(siteLayoutMode, winW));
	const activePreviewUiMode = $derived<'mobile' | 'desktop'>(
		effectiveMobile ? 'mobile' : 'desktop'
	);
	const framedMobileSite = $derived(
		import.meta.env.DEV && siteLayoutMode === 'mobile' && winW > SHELL_LAYOUT.mobilePanePx
	);

	setSiteLayoutModeContext(() => siteLayoutMode);

	$effect.pre(() => {
		if (!import.meta.env.DEV) return;
		const rootEl = document.documentElement;
		rootEl.style.setProperty('--mobile-pane-w', `${SHELL_LAYOUT.mobilePanePx}px`);
		if (devOverride === 'mobile' || devOverride === 'desktop') {
			rootEl.dataset.previewMode = devOverride;
		} else {
			delete rootEl.dataset.previewMode;
		}
		return () => {
			delete rootEl.dataset.previewMode;
			rootEl.style.removeProperty('--mobile-pane-w');
		};
	});

	let menuOpen = $state(false);
	let menuWrapEl: HTMLDivElement | undefined = $state();

	$effect(() => {
		void page.url.pathname;
		menuOpen = false;
	});

	$effect(() => {
		if (!effectiveMobile && menuOpen) {
			menuOpen = false;
		}
	});

	function handleWindowPointerDown(e: PointerEvent) {
		if (!menuOpen || !menuWrapEl) return;
		if (!menuWrapEl.contains(e.target as Node)) {
			menuOpen = false;
		}
	}

	function handleWindowKeyDown(e: KeyboardEvent) {
		if (e.key === 'Escape' && menuOpen) {
			menuOpen = false;
		}
	}
</script>

<svelte:window
	bind:innerWidth={winW}
	onpointerdown={handleWindowPointerDown}
	onkeydown={handleWindowKeyDown}
/>

<nav class={['top-bar', isLesson && 'lesson-bar']} aria-label="Site navigation">
	<a class="brand" href={resolve('/')} aria-label="Tinkertelling home">
		<span class="dot"></span>
		<span class="brand-word">tinkertelling</span>
	</a>

	<div class="links desktop-links">
		{#each navItems as item (item.href)}
			<a href={item.href} class={['nav-pill', page.url.pathname === item.href && 'active']}>
				{item.label}
			</a>
		{/each}
		<button
			type="button"
			class="theme-pill"
			title="Switch color theme (Ocean Coral / Carbon)"
			onclick={toggleTheme}
		>
			<span class="theme-swatch" aria-hidden="true"></span>
			<span>{theme === 'coral' ? 'Coral' : 'Carbon'}</span>
		</button>
	</div>

	<div class="burger-wrap" bind:this={menuWrapEl}>
		<button
			type="button"
			class={['burger-btn', menuOpen && 'open']}
			aria-expanded={menuOpen}
			aria-controls="mobile-nav-menu"
			aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'}
			onclick={() => (menuOpen = !menuOpen)}
		>
			<span class="burger-bars" aria-hidden="true">
				<span></span>
				<span></span>
				<span></span>
			</span>
		</button>

		{#if menuOpen}
			<div id="mobile-nav-menu" class="burger-dropdown">
				{#each navItems as item (item.href)}
					<a
						href={item.href}
						class={['dropdown-link', page.url.pathname === item.href && 'active']}
						onclick={() => (menuOpen = false)}
					>
						{item.label}
					</a>
				{/each}
				<div class="dropdown-divider" aria-hidden="true"></div>
				<button
					type="button"
					class="dropdown-theme-btn"
					title="Switch color theme (Ocean Coral / Carbon)"
					onclick={toggleTheme}
				>
					<span>Theme</span>
					<span class="theme-badge">
						<span class="theme-swatch" aria-hidden="true"></span>
						<span>{theme === 'coral' ? 'Coral' : 'Carbon'}</span>
					</span>
				</button>
			</div>
		{/if}
	</div>
</nav>

{#if framedMobileSite && !isLesson}
	<div class="site-mobile-backdrop" aria-hidden="true"></div>
	<div class="site-mobile-pane-bg" aria-hidden="true"></div>
	<div class="site-mobile-pane-border" aria-hidden="true"></div>
{/if}

{#if import.meta.env.DEV}
	<div
		class="mode-toggle"
		data-mode={activePreviewUiMode}
		role="group"
		aria-label="Dev preview layout mode"
	>
		<button
			type="button"
			class={['mode-pill', 'pill-desktop', !effectiveMobile && 'active']}
			aria-pressed={!effectiveMobile}
			onclick={() => (devOverride = 'desktop')}
		>
			Desktop
		</button>
		<button
			type="button"
			class={['mode-pill', 'pill-mobile', effectiveMobile && 'active']}
			aria-pressed={effectiveMobile}
			onclick={() => (devOverride = 'mobile')}
		>
			Mobile
		</button>
	</div>
{/if}

{#if devStatusBanner}
	<div class="dev-compile-pill" role="status" aria-live="polite">
		<span class="dev-pulse"></span>
		<span>{devStatusBanner}</span>
	</div>
{/if}

<main class={[!isLesson && 'site-main']}>
	{@render children()}
</main>

{#if !isLesson}
	<footer class="site-footer">
		<div class="footer-inner">
			<span>
				© {new Date().getFullYear()} Tinkertelling · Let's stand on the shoulders of the giants.
			</span>
			<div class="footer-links">
				<a href={resolve('/')}>Home</a>
				<a href={resolve('/tinkertales')}>Tinkertales</a>
				<a href={resolve('/tinkertales/engine')}>Engine</a>
				<a href={resolve('/about')}>About</a>
			</div>
		</div>
	</footer>
{/if}

<style>
	.top-bar {
		position: fixed;
		top: 0.9rem;
		left: var(--shell-pad, 1.5rem);
		right: var(--shell-pad, 1.5rem);
		z-index: 45;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		pointer-events: none;
	}

	.brand {
		pointer-events: auto;
		display: inline-flex;
		align-items: center;
		gap: 0.48rem;
		padding: 0.42rem 0.85rem;
		border-radius: 999px;
		background: var(--hud-bg);
		border: 1px solid var(--hud-border);
		color: var(--hud-ink);
		text-decoration: none;
		font-family: var(--font-display);
		font-weight: 780;
		font-size: 0.95rem;
		letter-spacing: -0.02em;
	}

	.dot {
		width: 7px;
		height: 7px;
		border-radius: 2px;
		background: var(--needle);
	}

	.links {
		pointer-events: auto;
		display: flex;
		flex-wrap: wrap;
		gap: 0.3rem;
		padding: 0.25rem;
		border-radius: 999px;
		background: var(--hud-bg);
		border: 1px solid var(--hud-border);
	}

	.nav-pill {
		font-family: var(--font-body);
		font-size: 0.78rem;
		font-weight: 500;
		color: var(--hud-muted);
		text-decoration: none;
		padding: 0.28rem 0.72rem;
		border-radius: 999px;
		transition:
			background 0.18s ease,
			color 0.18s ease;
	}

	.nav-pill:hover {
		color: var(--hud-ink);
	}

	.nav-pill.active {
		background: var(--hud-ink);
		color: var(--bg-dark);
		font-weight: 700;
	}

	.theme-pill {
		display: inline-flex;
		align-items: center;
		gap: 0.36rem;
		font-family: var(--font-body);
		font-size: 0.76rem;
		font-weight: 500;
		color: var(--hud-muted);
		background: transparent;
		border: 1px solid var(--hud-border);
		padding: 0.24rem 0.62rem;
		border-radius: 999px;
		cursor: pointer;
		transition:
			color 0.18s ease,
			border-color 0.18s ease;
	}

	.theme-pill:hover {
		color: var(--hud-ink);
		border-color: color-mix(in srgb, var(--hud-ink) 28%, transparent);
	}

	.theme-swatch {
		width: 7px;
		height: 7px;
		border-radius: 999px;
		background: var(--role-accent-dark);
	}

	.site-footer {
		position: relative;
		z-index: 20;
		border-top: 1px solid var(--hud-border);
		background: var(--hud-bg);
	}

	.footer-inner {
		max-width: 82rem;
		margin: 0 auto;
		padding: 1.15rem 1.75rem;
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		font-family: var(--font-body);
		font-size: 0.78rem;
		color: var(--hud-muted);
	}

	.footer-links {
		display: flex;
		gap: 1.25rem;
	}

	.footer-links a {
		color: var(--hud-muted);
		text-decoration: none;
	}

	.footer-links a:hover {
		color: var(--hud-ink);
	}

	.burger-wrap {
		display: none;
		position: relative;
		pointer-events: auto;
	}

	.burger-btn {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 2.25rem;
		height: 2.25rem;
		padding: 0;
		border-radius: 999px;
		background: var(--hud-bg);
		border: 1px solid var(--hud-border);
		color: var(--hud-ink);
		cursor: pointer;
	}

	.burger-bars {
		position: relative;
		width: 15px;
		height: 11px;
		display: inline-block;
	}

	.burger-bars span {
		position: absolute;
		left: 0;
		width: 100%;
		height: 1.7px;
		border-radius: 2px;
		background: var(--hud-ink);
		transition:
			transform 0.18s ease,
			opacity 0.16s ease,
			top 0.18s ease;
	}

	.burger-bars span:nth-child(1) {
		top: 0;
	}

	.burger-bars span:nth-child(2) {
		top: 4.6px;
	}

	.burger-bars span:nth-child(3) {
		top: 9.2px;
	}

	.burger-btn.open .burger-bars span:nth-child(1) {
		top: 4.6px;
		transform: rotate(45deg);
	}

	.burger-btn.open .burger-bars span:nth-child(2) {
		opacity: 0;
	}

	.burger-btn.open .burger-bars span:nth-child(3) {
		top: 4.6px;
		transform: rotate(-45deg);
	}

	.burger-dropdown {
		position: absolute;
		top: calc(100% + 0.45rem);
		right: 0;
		min-width: 12.5rem;
		padding: 0.42rem;
		border-radius: 14px;
		background: var(--hud-bg);
		border: 1px solid var(--hud-border);
		box-shadow: 0 18px 42px rgba(0, 0, 0, 0.36);
		display: flex;
		flex-direction: column;
		gap: 0.18rem;
	}

	.dropdown-link {
		display: flex;
		align-items: center;
		padding: 0.48rem 0.78rem;
		border-radius: 9px;
		font-family: var(--font-body);
		font-size: 0.86rem;
		font-weight: 500;
		color: var(--hud-muted);
		text-decoration: none;
		transition:
			background 0.15s ease,
			color 0.15s ease;
	}

	.dropdown-link:hover {
		color: var(--hud-ink);
		background: color-mix(in srgb, var(--hud-ink) 8%, transparent);
	}

	.dropdown-link.active {
		background: var(--hud-ink);
		color: var(--bg-dark);
		font-weight: 600;
	}

	.dropdown-divider {
		height: 1px;
		margin: 0.22rem 0.35rem;
		background: var(--hud-border);
	}

	.dropdown-theme-btn {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.6rem;
		padding: 0.44rem 0.78rem;
		border-radius: 9px;
		border: 0;
		background: transparent;
		color: var(--hud-muted);
		font-family: var(--font-body);
		font-size: 0.84rem;
		font-weight: 500;
		cursor: pointer;
	}

	.dropdown-theme-btn:hover {
		color: var(--hud-ink);
		background: color-mix(in srgb, var(--hud-ink) 8%, transparent);
	}

	.theme-badge {
		display: inline-flex;
		align-items: center;
		gap: 0.34rem;
		padding: 0.16rem 0.52rem;
		border-radius: 999px;
		font-size: 0.76rem;
		color: var(--hud-ink);
		background: transparent;
		border: 1px solid var(--hud-border);
	}

	@media (max-width: 919px) {
		:global(html:not([data-preview-mode='desktop'])) .desktop-links {
			display: none;
		}

		:global(html:not([data-preview-mode='desktop'])) .burger-wrap {
			display: block;
		}

		:global(html:not([data-preview-mode='desktop'])) .top-bar {
			top: 0.48rem;
			left: 0.6rem;
			right: 0.6rem;
			gap: 0.4rem;
		}

		:global(html:not([data-preview-mode='desktop'])) .brand {
			padding: 0.36rem 0.68rem;
			font-size: 0.82rem;
			gap: 0.36rem;
		}

		:global(html:not([data-preview-mode='desktop'])) .lesson-bar .brand {
			padding: 0.52rem;
		}

		:global(html:not([data-preview-mode='desktop'])) .lesson-bar .brand-word {
			display: none;
		}

		:global(html:not([data-preview-mode='desktop'])) .burger-btn {
			width: 2.05rem;
			height: 2.05rem;
		}

		:global(html:not([data-preview-mode='desktop'])) .footer-inner {
			padding: 1rem;
		}
	}

	:global(html[data-preview-mode='mobile']) {
		--pane-width: min(100vw, var(--mobile-pane-w));
		--pane-left: max(0px, calc(50vw - var(--mobile-pane-w) / 2));
		--pane-right: max(0px, calc(50vw - var(--mobile-pane-w) / 2));
	}

	:global(html[data-preview-mode='mobile']) .desktop-links {
		display: none;
	}

	:global(html[data-preview-mode='mobile']) .burger-wrap {
		display: block;
	}

	:global(html[data-preview-mode='mobile']) .top-bar {
		top: 0.48rem;
		left: calc(var(--pane-left, 0px) + 0.6rem);
		right: calc(var(--pane-right, 0px) + 0.6rem);
		gap: 0.4rem;
	}

	:global(html[data-preview-mode='mobile']) .brand {
		padding: 0.36rem 0.68rem;
		font-size: 0.82rem;
		gap: 0.36rem;
	}

	:global(html[data-preview-mode='mobile']) .lesson-bar .brand {
		padding: 0.52rem;
	}

	:global(html[data-preview-mode='mobile']) .lesson-bar .brand-word {
		display: none;
	}

	:global(html[data-preview-mode='mobile']) .burger-btn {
		width: 2.05rem;
		height: 2.05rem;
	}

	:global(html[data-preview-mode='mobile']) main.site-main,
	:global(html[data-preview-mode='mobile']) .site-footer {
		position: relative;
		z-index: 2;
		width: var(--pane-width, 100vw);
		margin-inline: auto;
	}

	:global(html[data-preview-mode='mobile']) .site-footer {
		z-index: 20;
	}

	:global(html[data-preview-mode='mobile']) .footer-inner {
		padding: 1rem;
	}

	:global(html[data-preview-mode='mobile']) .dev-compile-pill {
		left: calc(var(--pane-left, 0px) + 0.75rem);
	}

	.site-mobile-backdrop {
		position: fixed;
		inset: 0;
		z-index: 0;
		background: color-mix(in srgb, var(--bg-dark) 72%, black);
		pointer-events: none;
	}

	.site-mobile-pane-bg {
		position: fixed;
		top: 0;
		bottom: 0;
		left: var(--pane-left, 0px);
		width: var(--pane-width, 100vw);
		z-index: 0;
		background: var(--bg-dark);
		pointer-events: none;
	}

	.site-mobile-pane-border {
		position: fixed;
		top: 0;
		bottom: 0;
		left: var(--pane-left, 0px);
		width: var(--pane-width, 100vw);
		z-index: 23;
		border-left: 1px solid var(--hud-border);
		border-right: 1px solid var(--hud-border);
		box-shadow: 0 0 64px rgba(0, 0, 0, 0.35);
		pointer-events: none;
	}

	.mode-toggle {
		position: fixed;
		top: 3.55rem;
		right: var(--shell-pad, 1.5rem);
		z-index: 44;
		display: inline-flex;
		align-items: center;
		gap: 0.18rem;
		padding: 0.22rem;
		border-radius: 999px;
		background: var(--hud-bg);
		border: 1px solid var(--hud-border);
	}

	.mode-toggle[data-mode='mobile'] {
		top: 0.48rem;
		right: calc(var(--pane-right, 0px) + 3.1rem);
		padding: 0.18rem;
	}

	.mode-pill {
		padding: 0.26rem 0.74rem;
		border-radius: 999px;
		border: 0;
		background: transparent;
		color: var(--hud-muted);
		font-family: var(--font-body);
		font-size: 0.74rem;
		font-weight: 500;
		cursor: pointer;
		transition:
			background 0.16s ease,
			color 0.16s ease;
	}

	.mode-toggle[data-mode='mobile'] .mode-pill {
		font-size: 0.68rem;
		padding: 0.22rem 0.58rem;
	}

	.mode-pill:hover {
		color: var(--hud-ink);
	}

	.mode-pill.active {
		background: var(--hud-ink);
		color: var(--bg-dark);
	}
	.dev-compile-pill {
		position: fixed;
		bottom: 1rem;
		left: var(--shell-pad, 1.5rem);
		z-index: 40;
		display: inline-flex;
		align-items: center;
		gap: 0.45rem;
		padding: 0.32rem 0.78rem;
		border-radius: 999px;
		background: var(--hud-bg);
		border: 1px solid color-mix(in srgb, var(--role-accent) 45%, var(--hud-border));
		color: var(--hud-ink);
		font-family: var(--font-mono);
		font-size: 0.72rem;
		font-weight: 600;
		pointer-events: none;
		box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25);
	}

	.dev-pulse {
		width: 7px;
		height: 7px;
		border-radius: 50%;
		background: var(--role-accent);
		animation: dev-blink 0.9s ease-in-out infinite;
	}

	@keyframes dev-blink {
		0%,
		100% {
			opacity: 0.35;
		}
		50% {
			opacity: 1;
		}
	}
</style>
