/**
 * Automated Engine & Sample Verification Suite (`npm test`).
 *
 * Uses Vite's SSR module loader so `.svelte.ts` runes compile identically to production,
 * then verifies:
 *  1. Zero CSS color literals (`#hex`, `rgb()`, `hsl()`) anywhere in `src/lib/engine/` (recursive).
 *  2. Multi-piece path resampling, sharp corners, loop alignment & multi-piece `Curve.pointAt(t)`.
 *  3. `CoordinateFrame` (`Axes.toStage` <-> `Axes.fromStage`) invertibility under `Group` transforms.
 *  4. `Group` read-time transform, presence/opacity, scale, rotation & clipPlane inheritance.
 *  5. Compile-time start-state reads (chained `moveTo` & multi-axis quaternion `rotate`),
 *     `stagger` duration fitting, scoped `moveAlong`, and `.animate.set()` unknown-key guard.
 *  6. `[startMs, endMs)` beat intervals, `Param` tinkering reset, & `tickIdle()` isolation.
 *  7. Strict seek determinism across the full 9-beat `/engine` showcase lesson:
 *     forward sweep (`0 -> t`) === backward sweep (`duration -> t`) === direct jump (`seek(t)`).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { compileModule as compileSvelteModule, parse as parseSvelte } from 'svelte/compiler';
import ts from 'typescript';
import { createServer } from 'vite';

const root = process.cwd();

async function loadClientCompiledRunesProbe({ engine, storyLib }) {
	globalThis.__tkProbeLibs = { engine, storyLib };
	const clientModUrl = pathToFileURL(
		path.join(root, 'node_modules/svelte/src/index-client.js')
	).href;
	const internalClientUrl = pathToFileURL(
		path.join(root, 'node_modules/svelte/src/internal/client/index.js')
	).href;
	const reactivityClientUrl = pathToFileURL(
		path.join(root, 'node_modules/svelte/src/reactivity/index-client.js')
	).href;
	const replaceSpec = (code, fromSpec, toSpec) =>
		code.replace(
			new RegExp(`(['"])${fromSpec.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1`, 'g'),
			JSON.stringify(toSpec)
		);
	const rawJsToDataUrl = (jsCode, replacements = {}) => {
		let out = replaceSpec(jsCode, 'svelte/internal/client', internalClientUrl);
		out = replaceSpec(out, 'svelte/reactivity', reactivityClientUrl);
		out = replaceSpec(out, 'svelte', clientModUrl);
		for (const [k, v] of Object.entries(replacements)) {
			out = replaceSpec(out, k, v);
		}
		return `data:text/javascript;base64,${Buffer.from(out).toString('base64')}`;
	};
	const toTsDataModule = (relPath, replacements = {}) => {
		const abs = path.join(root, relPath);
		const raw = fs.readFileSync(abs, 'utf8');
		const js = ts.transpileModule(raw, {
			compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext }
		}).outputText;
		return rawJsToDataUrl(js, replacements);
	};
	const toRunesDataModuleFromSource = (tsSource, virtualFile, replacements = {}) => {
		const js = ts.transpileModule(tsSource, {
			compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext }
		}).outputText;
		const compiled = compileSvelteModule(js, { generate: 'client', filename: virtualFile }).js.code;
		return rawJsToDataUrl(compiled, replacements);
	};
	const toDataModule = (relPath, replacements = {}) => {
		const abs = path.join(root, relPath);
		return toRunesDataModuleFromSource(fs.readFileSync(abs, 'utf8'), abs, replacements);
	};

	const walkSvelteAst = (node, visit) => {
		if (!node || typeof node !== 'object') return;
		visit(node);
		for (const val of Object.values(node)) {
			if (Array.isArray(val)) val.forEach((item) => walkSvelteAst(item, visit));
			else if (val && typeof val === 'object') walkSvelteAst(val, visit);
		}
	};
	const extractAttrExpr = (rawSvelte, compNode, attrName) => {
		const attr = (compNode.attributes ?? []).find(
			(a) => a.type === 'Attribute' && a.name === attrName
		);
		if (!attr) return null;
		const v = Array.isArray(attr.value) ? attr.value[0] : attr.value;
		if (v?.type === 'ExpressionTag' && v.expression) {
			return rawSvelte.slice(v.expression.start, v.expression.end).trim();
		}
		return null;
	};
	const splitComponentScript = (relPath) => {
		const abs = path.join(root, relPath);
		const raw = fs.readFileSync(abs, 'utf8');
		const svelteAst = parseSvelte(raw, { modern: true });
		assert.ok(svelteAst.instance, `${relPath} must contain an instance <script>`);
		const scriptSrc = raw.slice(svelteAst.instance.content.start, svelteAst.instance.content.end);
		const sf = ts.createSourceFile(
			relPath,
			scriptSrc,
			ts.ScriptTarget.Latest,
			true,
			ts.ScriptKind.TS
		);
		const imports = [];
		const bodyChunks = [];
		for (const stmt of sf.statements) {
			if (ts.isImportDeclaration(stmt)) {
				const spec = ts.isStringLiteral(stmt.moduleSpecifier) ? stmt.moduleSpecifier.text : '';
				if (!spec.endsWith('.svelte')) {
					imports.push(scriptSrc.slice(stmt.getStart(sf), stmt.getEnd()));
				}
				continue;
			}
			if (ts.isVariableStatement(stmt)) {
				const decl = stmt.declarationList.declarations[0];
				if (
					decl?.initializer &&
					ts.isCallExpression(decl.initializer) &&
					ts.isIdentifier(decl.initializer.expression) &&
					decl.initializer.expression.text === '$props' &&
					ts.isObjectBindingPattern(decl.name)
				) {
					const derivedProps = decl.name.elements.map((el) => {
						const propKey = (el.propertyName ?? el.name).getText(sf);
						const localName = el.name.getText(sf);
						const defText = el.initializer ? el.initializer.getText(sf) : null;
						return defText !== null
							? `const ${localName} = $derived($p.${propKey} !== undefined ? $p.${propKey} : (${defText}));`
							: `const ${localName} = $derived($p.${propKey});`;
					});
					bodyChunks.push(derivedProps.join('\n'));
					continue;
				}
			}
			bodyChunks.push(scriptSrc.slice(stmt.getStart(sf), stmt.getEnd()));
		}
		return { abs, raw, svelteAst, imports: imports.join('\n'), body: bodyChunks.join('\n') };
	};

	const appNavUrl = rawJsToDataUrl(
		`export function afterNavigate() {}\nexport function goto() { return Promise.resolve(); }\n`
	);
	const appStateUrl = rawJsToDataUrl(`export const page = { state: {} };\n`);
	const engineShimUrl = rawJsToDataUrl(
		`const e = globalThis.__tkProbeLibs.engine;\nexport const clamp = e.clamp;\nexport const lerp = e.lerp;\nexport const smooth = e.smooth;\nexport const ROLE_PRESETS = e.ROLE_PRESETS;\nexport const mixRgb = e.mixRgb;\n`
	);
	const storyShimUrl = rawJsToDataUrl(
		`const s = globalThis.__tkProbeLibs.storyLib;\nexport const validateTinkerTargets = s.validateTinkerTargets;\n`
	);

	const deckCtxUrl = toTsDataModule('src/lib/ui/core/deck-context.ts', {
		'$lib/engine': engineShimUrl,
		'$lib/story': storyShimUrl
	});
	const paletteUrl = toTsDataModule('src/lib/ui/theme/palette.ts', {
		'$lib/engine': engineShimUrl
	});
	const scrollPhasesUrl = toTsDataModule('src/lib/ui/core/scroll-phases.ts', {
		'$lib/engine': engineShimUrl,
		'./deck-context.ts': deckCtxUrl
	});
	const dsUrl = toDataModule('src/lib/ui/core/deck-sync.svelte.ts', {
		'$lib/engine': engineShimUrl,
		'./deck-context.ts': deckCtxUrl
	});

	const stageParts = splitComponentScript('src/lib/ui/components/Stage.svelte');
	let stageTemplateRendersMathML = false;
	walkSvelteAst(stageParts.svelteAst.fragment, (n) => {
		if (
			n.type === 'EachBlock' &&
			stageParts.raw.slice(n.expression.start, n.expression.end).trim() === 'visibleMathML'
		) {
			stageTemplateRendersMathML = true;
		}
	});
	assert.ok(
		stageTemplateRendersMathML,
		'Stage.svelte template must render {#each visibleMathML ...}'
	);
	const realStageTs = [
		`import { push as __tkPush, pop as __tkPop } from './__tk-internal-ctx.js';`,
		stageParts.imports,
		`export function mountRealStage($p: any) {`,
		`  __tkPush($p, true);`,
		stageParts.body,
		`  if ($p.mockStageEl) stageEl = $p.mockStageEl;`,
		`  const __inst = {`,
		`    get visibleMathML() { return visibleMathML; },`,
		`    get liveAnnouncement() { return liveAnnouncement; }`,
		`  };`,
		`  __tkPop(__inst);`,
		`  return __inst;`,
		`}`
	].join('\n');
	const realStageUrl = toRunesDataModuleFromSource(realStageTs, stageParts.abs, {
		'./__tk-internal-ctx.js': internalClientUrl,
		'$lib/engine': engineShimUrl,
		'../core/deck-context.ts': deckCtxUrl,
		'../core/deck-sync.svelte.ts': dsUrl,
		'../theme/palette.ts': paletteUrl
	});

	const deckParts = splitComponentScript('src/lib/ui/components/Deck.svelte');
	let hasStageChild = false;
	let dockOnInteractExpr = null;
	let scrubberTogglePlayExpr = null;
	let scrubberOnScrubExpr = null;
	let scrubberOnJumpBeatExpr = null;
	walkSvelteAst(deckParts.svelteAst.fragment, (n) => {
		if (n.type === 'Component' && n.name === 'Stage') hasStageChild = true;
		if (n.type === 'Component' && n.name === 'DockRight') {
			dockOnInteractExpr = extractAttrExpr(deckParts.raw, n, 'oninteract');
		}
		if (n.type === 'Component' && n.name === 'Scrubber') {
			scrubberTogglePlayExpr = extractAttrExpr(deckParts.raw, n, 'ontoggleplay');
			scrubberOnScrubExpr = extractAttrExpr(deckParts.raw, n, 'onscrub');
			scrubberOnJumpBeatExpr = extractAttrExpr(deckParts.raw, n, 'onjumpbeat');
		}
	});
	assert.ok(hasStageChild, 'Deck.svelte template must mount <Stage>');
	assert.ok(dockOnInteractExpr, 'Deck.svelte <DockRight> must bind oninteract={...}');
	assert.ok(scrubberTogglePlayExpr, 'Deck.svelte <Scrubber> must bind ontoggleplay={...}');
	assert.ok(scrubberOnScrubExpr, 'Deck.svelte <Scrubber> must bind onscrub={...}');
	assert.ok(scrubberOnJumpBeatExpr, 'Deck.svelte <Scrubber> must bind onjumpbeat={...}');

	const realDeckTs = [
		`import { push as __tkPush, pop as __tkPop } from './__tk-internal-ctx.js';`,
		`import { mountRealStage as __mountRealStage } from './__real-stage.svelte.ts';`,
		deckParts.imports,
		`export function mountRealDeck($p: any) {`,
		`  __tkPush($p, true);`,
		deckParts.body,
		`  if ($p.mockDeckEl) deckEl = $p.mockDeckEl;`,
		`  const __stage = __mountRealStage({`,
		`    get scene() { return scene; },`,
		`    get palette() { return palette; },`,
		`    get stageDim() { return effectiveStageDim; },`,
		`    mockStageEl: $p.mockDeckEl`,
		`  });`,
		`  const __inst = {`,
		`    stage: __stage,`,
		`    get playing() { return playing; },`,
		`    get scrollY() { return scrollY; },`,
		`    get isMobile() { return isMobile; },`,
		`    dockOnInteract: () => (${dockOnInteractExpr})(),`,
		`    scrubberTogglePlay: () => (${scrubberTogglePlayExpr})(),`,
		`    scrubberManualScrub: (p: number) => (${scrubberOnScrubExpr})(p),`,
		`    scrubberJumpBeat: (i: number) => (${scrubberOnJumpBeatExpr})(i)`,
		`  };`,
		`  __tkPop(__inst);`,
		`  return __inst;`,
		`}`
	].join('\n');
	const realDeckUrl = toRunesDataModuleFromSource(realDeckTs, deckParts.abs, {
		'./__tk-internal-ctx.js': internalClientUrl,
		'./__real-stage.svelte.ts': realStageUrl,
		'$app/navigation': appNavUrl,
		'$app/state': appStateUrl,
		'$lib/engine': engineShimUrl,
		'../core/deck-context.ts': deckCtxUrl,
		'../core/deck-sync.svelte.ts': dsUrl,
		'../theme/palette.ts': paletteUrl,
		'../core/scroll-phases.ts': scrollPhasesUrl
	});

	const cbUrl = toDataModule('src/lib/engine/core/compile-batch.svelte.ts');
	const paramUrl = toDataModule('src/lib/engine/core/param.svelte.ts', {
		'./compile-batch.svelte.ts': cbUrl
	});
	const probeUrl = toDataModule('tests/runes-probe.svelte.ts', {
		'../src/lib/engine/core/compile-batch.svelte.ts': cbUrl,
		'../src/lib/engine/core/param.svelte.ts': paramUrl,
		'./__real-deck.svelte.ts': realDeckUrl,
		'./__real-stage.svelte.ts': realStageUrl
	});
	return import(probeUrl);
}

function collectFiles(dir, exts) {
	if (!fs.existsSync(dir)) return [];
	const out = [];
	for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
		const full = path.join(dir, entry.name);
		if (entry.isDirectory()) out.push(...collectFiles(full, exts));
		else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
	}
	return out;
}

// 1. Strict 3-Layer Architectural Boundary Guard (`$lib/engine` · `$lib/story` · `$lib/ui`)
function stripComments(src) {
	return src
		.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
		.replace(/\/\/[^\n]*/g, '');
}

const FORBIDDEN_GLOBALS = new Set([
	'window',
	'document',
	'navigator',
	'location',
	'history',
	'localStorage',
	'sessionStorage',
	'fetch',
	'XMLHttpRequest',
	'setTimeout',
	'setInterval',
	'clearTimeout',
	'clearInterval',
	'ResizeObserver',
	'IntersectionObserver',
	'MutationObserver',
	'matchMedia',
	'getComputedStyle',
	'innerWidth',
	'innerHeight',
	'requestAnimationFrame',
	'cancelAnimationFrame',
	'Element',
	'Node',
	'HTMLElement',
	'SVGElement',
	'HTMLCanvasElement',
	'HTMLDivElement',
	'require',
	'process'
]);
const FORBIDDEN_GLOBAL_PROPS = new Set(FORBIDDEN_GLOBALS);
const ENGINE_UI_IDS = new Set([
	'isMobile',
	'TinkerPlace',
	'TinkerControl',
	'StoryUIConfig',
	'BeatUIConfig',
	'TinkerCardUIConfig',
	'BeatZone',
	'MobileCardZone',
	'MAX_TINKER_CONTROLS',
	'UI_DEFAULTS',
	'StoryPlayer'
]);
const STORY_UI_IDS = new Set([
	'isMobile',
	'tinkerPlace',
	'cardPlace',
	'mobilePlace',
	'entryFade',
	'maxControls',
	'MAX_TINKER_CONTROLS',
	'UI_DEFAULTS',
	'StoryUIConfig',
	'BeatUIConfig',
	'TinkerCardUIConfig',
	'BeatZone',
	'TinkerPlace',
	'MobileCardZone',
	'StoryPlayer'
]);
const FORBIDDEN_DEFINE_STORY_KEYS = new Set([
	'stageDim',
	'place',
	'mobilePlace',
	'tinkerPlace',
	'tinkerMobilePlace',
	'maxControls',
	'entryFade',
	'offset',
	'align',
	'card',
	'ui'
]);
const STANDALONE_HEX_RE = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const INLINE_CSS_COLOR_PROP_RE =
	/(?:color|background|fill|stroke|border)\s*:\s*(?:#[0-9a-fA-F]{3,8}|red|blue|green|black|white|crimson|rebeccapurple|hotpink|dodgerblue|tomato|orange|yellow|purple|cyan|magenta)\b/i;
const CSS_COLOR_FN_RE =
	/\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lch|lab|hwb)\s*\(|\bcolor\s*\(\s*(?:srgb|display-p3|a98-rgb|prophoto-rgb|rec2020|xyz)\b/i;
const CSS_NAMED_COLORS = new Set([
	'crimson',
	'rebeccapurple',
	'hotpink',
	'dodgerblue',
	'tomato',
	'coral',
	'cyan',
	'magenta',
	'deepskyblue',
	'orangered',
	'limegreen',
	'gold',
	'indigo',
	'violet',
	'turquoise',
	'salmon',
	'teal',
	'maroon',
	'navy',
	'olive',
	'purple'
]);
const NUMERIC_COLOR_HEX_RE = /^0x(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/i;
const MARKUP_HEX_RE =
	/['"`]\s*#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\s*['"`]|\b0x(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})\b/;

const libDir = path.join(root, 'src/lib');
const engineDir = path.join(libDir, 'engine');
const storyDir = path.join(libDir, 'story');
const uiDir = path.join(libDir, 'ui');
const libBarrelPath = path.join(libDir, 'index.ts');

function isForbiddenEngineImport(fromFile, spec) {
	if (spec.startsWith('node:') || /\.(?:css|svelte)(?:[?#]|$)/i.test(spec)) return true;
	if (
		spec === '$lib' ||
		spec.startsWith('$lib/index') ||
		spec.startsWith('$lib/ui') ||
		spec.startsWith('$lib/story')
	) {
		return true;
	}
	if (spec.startsWith('.')) {
		const resolved = path.resolve(path.dirname(fromFile), spec);
		if (
			resolved === libDir ||
			resolved === libBarrelPath ||
			resolved.startsWith(uiDir + path.sep) ||
			resolved === uiDir ||
			resolved.startsWith(storyDir + path.sep) ||
			resolved === storyDir ||
			!resolved.startsWith(engineDir + path.sep)
		) {
			return true;
		}
	}
	return false;
}

function isForbiddenStoryOrSceneImport(fromFile, spec) {
	if (spec.startsWith('node:') || /\.(?:css|svelte)(?:[?#]|$)/i.test(spec)) return true;
	if (spec === '$lib' || spec.startsWith('$lib/index') || spec.startsWith('$lib/ui')) {
		return true;
	}
	if (spec.startsWith('.')) {
		const resolved = path.resolve(path.dirname(fromFile), spec);
		if (
			resolved === libDir ||
			resolved === libBarrelPath ||
			resolved.startsWith(uiDir + path.sep) ||
			resolved === uiDir
		) {
			return true;
		}
	}
	return false;
}

function isForbiddenColorString(text, layer) {
	const trimmed = text.trim();
	if (STANDALONE_HEX_RE.test(trimmed)) return true;
	if (INLINE_CSS_COLOR_PROP_RE.test(text) || CSS_COLOR_FN_RE.test(text)) return true;
	if (layer === 'engine' && CSS_NAMED_COLORS.has(trimmed.toLowerCase())) return true;
	return false;
}

function propNameText(nameNode) {
	if (!nameNode) return null;
	if (ts.isIdentifier(nameNode) || ts.isStringLiteral(nameNode) || ts.isNumericLiteral(nameNode)) {
		return nameNode.text;
	}
	return null;
}

function unwrapExpr(expr) {
	let cur = expr;
	while (
		cur &&
		(ts.isAsExpression(cur) ||
			ts.isSatisfiesExpression(cur) ||
			ts.isParenthesizedExpression(cur) ||
			ts.isTypeAssertionExpression(cur))
	) {
		cur = cur.expression;
	}
	return cur;
}

function hasDefineStoryUiKey(rawExpr, resolveVarInit, visited = new Set()) {
	let expr = unwrapExpr(rawExpr);
	while (expr && ts.isIdentifier(expr)) {
		if (visited.has(expr)) return false;
		visited.add(expr);
		expr = unwrapExpr(resolveVarInit?.(expr.text));
	}
	if (!expr) return false;
	if (ts.isArrayLiteralExpression(expr)) {
		return expr.elements.some((el) => hasDefineStoryUiKey(el, resolveVarInit, visited));
	}
	if (!ts.isObjectLiteralExpression(expr)) return false;
	for (const prop of expr.properties) {
		if (ts.isSpreadAssignment(prop)) {
			if (hasDefineStoryUiKey(prop.expression, resolveVarInit, visited)) return true;
		} else if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
			const key = propNameText(prop.name);
			if (key && FORBIDDEN_DEFINE_STORY_KEYS.has(key)) return true;
			if (key === 'beats' || key === 'attaches' || key === 'callouts') {
				const targetExpr = ts.isPropertyAssignment(prop) ? prop.initializer : prop.name;
				if (hasDefineStoryUiKey(targetExpr, resolveVarInit, visited)) return true;
			}
		}
	}
	return false;
}

/**
 * TypeScript AST boundary scanner for `$lib/engine`, `$lib/story`, and route `scene`/`story` modules.
 * Distinguishes free global identifiers (`a ? window : b`, `HTMLElement`, `require`) from object keys
 * (`{ window: [0, 1] }`, `actorCfg = { stageDim: 4 }`), local bindings (`const document = ...`),
 * non-deterministic clocks/RNG (`Math.random`, `Date.now`, `performance.now`),
 * and natural English prose (`"#fade into view"` vs `'#fade'`).
 */
function scanTsLayerBoundary(src, fromFile, layer) {
	const sf = ts.createSourceFile(fromFile, src, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
	const forbiddenUiIds =
		layer === 'engine' ? ENGINE_UI_IDS : layer === 'story' ? STORY_UI_IDS : null;
	const checkImport = layer === 'engine' ? isForbiddenEngineImport : isForbiddenStoryOrSceneImport;
	const scopeStack = [new Set()];
	const varInitScopes = [new Map()];

	const isLocallyDeclared = (name) => {
		for (let i = scopeStack.length - 1; i >= 0; i--) {
			if (scopeStack[i].has(name)) return true;
		}
		return false;
	};

	const resolveLexicalVarInit = (name) => {
		for (let i = varInitScopes.length - 1; i >= 0; i--) {
			if (varInitScopes[i].has(name)) return varInitScopes[i].get(name);
			if (scopeStack[i].has(name)) return undefined;
		}
		return undefined;
	};

	const collectBindingNames = (nameNode, intoSet) => {
		if (!nameNode) return;
		if (ts.isIdentifier(nameNode)) {
			intoSet.add(nameNode.text);
		} else if (ts.isObjectBindingPattern(nameNode) || ts.isArrayBindingPattern(nameNode)) {
			for (const el of nameNode.elements) {
				if (ts.isBindingElement(el)) collectBindingNames(el.name, intoSet);
			}
		}
	};

	const populateScopeDeclarations = (container, scopeSet, varMap) => {
		const addStmtDecls = (stmt) => {
			if (ts.isVariableStatement(stmt)) {
				for (const decl of stmt.declarationList.declarations) {
					collectBindingNames(decl.name, scopeSet);
					if (ts.isIdentifier(decl.name) && decl.initializer) {
						varMap.set(decl.name.text, decl.initializer);
					}
				}
			} else if (
				(ts.isFunctionDeclaration(stmt) ||
					ts.isClassDeclaration(stmt) ||
					ts.isInterfaceDeclaration(stmt) ||
					ts.isTypeAliasDeclaration(stmt) ||
					ts.isEnumDeclaration(stmt)) &&
				stmt.name
			) {
				scopeSet.add(stmt.name.text);
			} else if (ts.isImportDeclaration(stmt) && stmt.importClause) {
				if (stmt.importClause.name) scopeSet.add(stmt.importClause.name.text);
				const nb = stmt.importClause.namedBindings;
				if (nb) {
					if (ts.isNamespaceImport(nb)) scopeSet.add(nb.name.text);
					else if (ts.isNamedImports(nb)) {
						for (const el of nb.elements) scopeSet.add(el.name.text);
					}
				}
			}
		};
		if (ts.isSourceFile(container) || ts.isBlock(container) || ts.isModuleBlock(container)) {
			for (const st of container.statements) addStmtDecls(st);
		}
		if ('parameters' in container && Array.isArray(container.parameters)) {
			for (const p of container.parameters) collectBindingNames(p.name, scopeSet);
		}
		if ('typeParameters' in container && Array.isArray(container.typeParameters)) {
			for (const tp of container.typeParameters) scopeSet.add(tp.name.text);
		}
		if (
			ts.isForStatement(container) ||
			ts.isForInStatement(container) ||
			ts.isForOfStatement(container)
		) {
			const init = container.initializer;
			if (init && ts.isVariableDeclarationList(init)) {
				for (const d of init.declarations) {
					collectBindingNames(d.name, scopeSet);
					if (ts.isIdentifier(d.name) && d.initializer) {
						varMap.set(d.name.text, d.initializer);
					}
				}
			}
		}
		if (ts.isCatchClause(container) && container.variableDeclaration) {
			collectBindingNames(container.variableDeclaration.name, scopeSet);
		}
	};

	populateScopeDeclarations(sf, scopeStack[0], varInitScopes[0]);

	let violation = null;
	const visit = (node) => {
		if (violation) return;

		if (
			(ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
			node.moduleSpecifier &&
			ts.isStringLiteral(node.moduleSpecifier)
		) {
			const spec = node.moduleSpecifier.text;
			if (layer !== 'routeColorOnly' && checkImport(fromFile, spec)) {
				violation = `import:${spec}`;
				return;
			}
		}

		if (ts.isCallExpression(node)) {
			if (
				node.expression.kind === ts.SyntaxKind.ImportKeyword &&
				node.arguments.length > 0 &&
				ts.isStringLiteralLike(node.arguments[0])
			) {
				const spec = node.arguments[0].text;
				if (layer !== 'routeColorOnly' && checkImport(fromFile, spec)) {
					violation = `import:${spec}`;
					return;
				}
			}
			if (
				layer === 'story' &&
				((ts.isIdentifier(node.expression) && node.expression.text === 'defineStory') ||
					(ts.isPropertyAccessExpression(node.expression) &&
						node.expression.name.text === 'defineStory')) &&
				node.arguments.length > 0 &&
				hasDefineStoryUiKey(node.arguments[0], resolveLexicalVarInit)
			) {
				violation = 'ui-or-dom';
				return;
			}
		}

		if (layer !== 'routeColorOnly' && ts.isNewExpression(node)) {
			if (
				ts.isIdentifier(node.expression) &&
				node.expression.text === 'Date' &&
				!isLocallyDeclared('Date') &&
				(!node.arguments || node.arguments.length === 0)
			) {
				violation = 'nondeterministic';
				return;
			}
		}

		if (
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			const txt = node.text;
			if (layer !== 'routeColorOnly' && /@fontsource|--font-/.test(txt)) {
				violation = 'font';
				return;
			}
			if (isForbiddenColorString(txt, layer)) {
				violation = 'color';
				return;
			}
		}

		if (ts.isNumericLiteral(node)) {
			const rawNum = node.getText(sf);
			if (NUMERIC_COLOR_HEX_RE.test(rawNum)) {
				violation = 'color';
				return;
			}
		}

		if (layer !== 'routeColorOnly' && ts.isPropertyAccessExpression(node)) {
			if (
				ts.isIdentifier(node.expression) &&
				(node.expression.text === 'globalThis' || node.expression.text === 'self') &&
				!isLocallyDeclared(node.expression.text) &&
				FORBIDDEN_GLOBAL_PROPS.has(node.name.text)
			) {
				violation = 'ui-or-dom';
				return;
			}
			if (
				ts.isIdentifier(node.expression) &&
				!isLocallyDeclared(node.expression.text) &&
				((node.expression.text === 'Math' && node.name.text === 'random') ||
					(node.expression.text === 'Date' && node.name.text === 'now') ||
					(node.expression.text === 'performance' && node.name.text === 'now') ||
					(node.expression.text === 'crypto' &&
						(node.name.text === 'randomUUID' || node.name.text === 'getRandomValues')))
			) {
				violation = 'nondeterministic';
				return;
			}
		}

		if (layer !== 'routeColorOnly' && ts.isIdentifier(node)) {
			const parent = node.parent;
			const isMemberName =
				(ts.isPropertyAccessExpression(parent) && parent.name === node) ||
				(ts.isQualifiedName(parent) && parent.right === node) ||
				((ts.isPropertyAssignment(parent) ||
					ts.isPropertySignature(parent) ||
					ts.isMethodDeclaration(parent) ||
					ts.isMethodSignature(parent) ||
					ts.isGetAccessorDeclaration(parent) ||
					ts.isSetAccessorDeclaration(parent) ||
					ts.isPropertyDeclaration(parent) ||
					ts.isEnumMember(parent)) &&
					parent.name === node) ||
				(ts.isJsxAttribute(parent) && parent.name === node);

			const isDeclName =
				((ts.isVariableDeclaration(parent) ||
					ts.isParameter(parent) ||
					ts.isFunctionDeclaration(parent) ||
					ts.isClassDeclaration(parent) ||
					ts.isInterfaceDeclaration(parent) ||
					ts.isTypeAliasDeclaration(parent) ||
					ts.isEnumDeclaration(parent) ||
					ts.isTypeParameterDeclaration(parent) ||
					ts.isBindingElement(parent) ||
					ts.isImportClause(parent) ||
					ts.isNamespaceImport(parent)) &&
					parent.name === node) ||
				(ts.isImportSpecifier(parent) && (parent.name === node || parent.propertyName === node));

			if (forbiddenUiIds && forbiddenUiIds.has(node.text) && !isMemberName) {
				violation = 'ui-or-dom';
				return;
			}
			if (!isMemberName && !isDeclName && !isLocallyDeclared(node.text)) {
				if (FORBIDDEN_GLOBALS.has(node.text)) {
					violation = 'ui-or-dom';
					return;
				}
			}
		}

		const opensScope =
			node !== sf &&
			(ts.isBlock(node) ||
				ts.isFunctionLike(node) ||
				ts.isForStatement(node) ||
				ts.isForInStatement(node) ||
				ts.isForOfStatement(node) ||
				ts.isCatchClause(node) ||
				ts.isModuleBlock(node));

		if (opensScope) {
			const nextScope = new Set();
			const nextVars = new Map();
			populateScopeDeclarations(node, nextScope, nextVars);
			scopeStack.push(nextScope);
			varInitScopes.push(nextVars);
			ts.forEachChild(node, visit);
			varInitScopes.pop();
			scopeStack.pop();
		} else {
			ts.forEachChild(node, visit);
		}
	};

	visit(sf);
	return violation;
}

function checkStoryCodeSnippet(src, fromFile) {
	return scanTsLayerBoundary(src, fromFile, 'story');
}

// Self-test the AST boundary scanner against prose/local-binding false-positives AND true leaks
{
	const dummyTaleStory = path.join(root, 'src/routes/tinkertales/demo/story.svelte.ts');
	assert.equal(
		checkStoryCodeSnippet(
			`import { defineStory } from '$lib/story';
			const actorCfg = { offset: 12, place: 'origin', stageDim: 4, window: [0, 1] };
			const attaches = [{ id: 'a1', of: null as any, text: 'k' }];
			function helper() {
				const attaches = [{ offset: [10, -10] }];
				const document = { note: 'local variable', attaches };
				return document.note;
			}
			export const s = defineStory({
				title: 'LexicalScopeStory',
				scene: null as any,
				beats: [{ id: 'b1', prose: "#add this and #fade out: In the first place, a navigator reads window light at localStorage bay." }],
				attaches
			});`,
			dummyTaleStory
		),
		null,
		'AST boundary scanner must resolve defineStory identifiers lexically (inner function variable shadowing attaches with offset must NOT false-positive)'
	);
	for (const nondetSnippet of [
		`const r = Math.random();`,
		`const t = Date.now();`,
		`const p = performance.now();`,
		`const d = new Date();`
	]) {
		assert.equal(
			checkStoryCodeSnippet(nondetSnippet, dummyTaleStory),
			'nondeterministic',
			`AST boundary scanner must reject non-deterministic RNG/clock call: ${nondetSnippet}`
		);
	}
	assert.equal(
		checkStoryCodeSnippet(
			`import { defineStory } from '$lib/story';
			const beats = [{ id: 'b1', prose: 'Hi', stageDim: 0.4 }];
			export const story = defineStory({
				title: 'BadShorthandStory',
				scene: null as any,
				beats: beats as any
			});`,
			dummyTaleStory
		),
		'ui-or-dom',
		'AST boundary scanner must catch UI stageDim in beats variable'
	);
	assert.equal(
		checkStoryCodeSnippet(
			`import { defineStory } from '$lib/story';
			const beats = [{ id: 'b1', prose: 'Hi', stageDim: 0.4 }] as any;
			export const story = defineStory({
				title: 'BadShorthandPropStory',
				scene: null as any,
				beats
			});`,
			dummyTaleStory
		),
		'ui-or-dom',
		'AST boundary scanner must follow shorthand { beats } property into lexical variable initializer'
	);
	assert.equal(
		checkStoryCodeSnippet(
			`import { defineStory } from '$lib/story';
			const attaches = [{ id: 'a1', of: null as any, text: 'k', offset: [10, -10] }] as any;
			export const story = defineStory({
				title: 'BadShorthandAttaches',
				scene: null as any,
				beats: [{ id: 'b1', prose: 'Ok' }],
				attaches
			});`,
			dummyTaleStory
		),
		'ui-or-dom',
		'AST boundary scanner must catch forbidden offset inside shorthand { attaches } (proving lexical scope test above genuinely discriminates!)'
	);
	assert.equal(
		checkStoryCodeSnippet(
			`import { defineStory } from '$lib/story';
			const beatOne = { id: 'b1', prose: 'Hi', stageDim: 0.4 };
			export const story = defineStory({
				title: 'BadVarStory',
				scene: null as any,
				beats: [beatOne as any]
			});`,
			dummyTaleStory
		),
		'ui-or-dom',
		'AST boundary scanner must catch UI stageDim even when beat is built in a variable first'
	);
	for (const badGlobalSnippet of [
		`const u = location.href;`,
		`void fetch('/api');`,
		`setTimeout(() => {}, 10);`,
		`let node: Element | null = null;`
	]) {
		assert.equal(
			checkStoryCodeSnippet(badGlobalSnippet, dummyTaleStory),
			'ui-or-dom',
			`AST boundary scanner must catch browser/timer global: ${badGlobalSnippet}`
		);
	}
	assert.equal(
		checkStoryCodeSnippet(`import { Beat } from '../../../lib/ui/index.ts';`, dummyTaleStory),
		'import:../../../lib/ui/index.ts',
		'Boundary scanner must catch deep relative imports into src/lib/ui'
	);
	assert.equal(
		checkStoryCodeSnippet(`import '../../../lib/ui/typography.css';`, dummyTaleStory),
		'import:../../../lib/ui/typography.css',
		'Boundary scanner must catch side-effect CSS imports'
	);
	assert.equal(
		checkStoryCodeSnippet(`import fs from 'node:fs';`, dummyTaleStory),
		'import:node:fs',
		'Boundary scanner must catch node:* imports in Story/Engine'
	);
	assert.equal(
		checkStoryCodeSnippet(`const w = innerWidth;`, dummyTaleStory),
		'ui-or-dom',
		'Boundary scanner must catch bare innerWidth'
	);
	assert.equal(
		checkStoryCodeSnippet(`const w = cond ? window : null;`, dummyTaleStory),
		'ui-or-dom',
		'Boundary scanner must catch bare window in ternary expressions'
	);
	assert.equal(
		checkStoryCodeSnippet(`let el: HTMLElement | null = null;`, dummyTaleStory),
		'ui-or-dom',
		'Boundary scanner must catch DOM type references like HTMLElement'
	);
	assert.equal(
		checkStoryCodeSnippet(`const pkg = require('three');`, dummyTaleStory),
		'ui-or-dom',
		'Boundary scanner must catch CommonJS require()'
	);
	assert.equal(
		checkStoryCodeSnippet(`const dir = process.cwd();`, dummyTaleStory),
		'ui-or-dom',
		'Boundary scanner must catch Node process global'
	);
	assert.equal(
		checkStoryCodeSnippet(`const cs = getComputedStyle(el);`, dummyTaleStory),
		'ui-or-dom',
		'Boundary scanner must catch getComputedStyle'
	);
	assert.equal(
		checkStoryCodeSnippet(`const w = self.innerWidth;`, dummyTaleStory),
		'ui-or-dom',
		'Boundary scanner must catch self.innerWidth'
	);
	assert.equal(
		checkStoryCodeSnippet(`const x = localStorage.getItem('k');`, dummyTaleStory),
		'ui-or-dom',
		'Boundary scanner must catch localStorage'
	);
	assert.equal(
		checkStoryCodeSnippet(`const ro = new ResizeObserver(() => {});`, dummyTaleStory),
		'ui-or-dom',
		'Boundary scanner must catch ResizeObserver'
	);
	assert.equal(
		checkStoryCodeSnippet('const s = `width=${window.innerWidth}`;', dummyTaleStory),
		'ui-or-dom',
		'Boundary scanner must still scan code expressions inside template literals'
	);
	for (const badColor of [
		`const c = '#ff00aa';`,
		`const c = '#fade';`,
		`const c = 'oklch(0.7 0.1 180)';`,
		`const c = 'color: crimson';`,
		`const c = 0xff00aa;`
	]) {
		assert.equal(
			checkStoryCodeSnippet(badColor, dummyTaleStory),
			'color',
			`Boundary scanner must catch color literal: ${badColor}`
		);
	}
	assert.equal(
		scanTsLayerBoundary(`const c = 'crimson';`, path.join(engineDir, 'dummy.ts'), 'engine'),
		'color',
		'Engine scanner must catch standalone CSS named color strings'
	);
}

for (const file of collectFiles(engineDir, ['.ts', '.js', '.mjs', '.css', '.svelte'])) {
	const rel = path.relative(root, file).replace(/\\/g, '/');
	assert.equal(
		file.endsWith('.svelte') || file.endsWith('.css'),
		false,
		`Engine must contain zero .svelte or .css UI files (${rel})`
	);
	const src = fs.readFileSync(file, 'utf8');
	const violation = scanTsLayerBoundary(src, file, 'engine');
	assert.equal(violation, null, `Engine file ${rel} violated pure Engine boundary (${violation})`);
}

// Verify ALL Story, Scene & Tale helper files (`src/lib/story/`, `**/story.svelte.ts`, `**/scene.svelte.ts`, and `src/routes/tinkertales/**/*.{ts,mts,js,mjs}` excluding `ui-config.ts`) stay 100% UI-free & Video-ready
const dynamicStoryAndSceneFiles = collectFiles(path.join(root, 'src/routes'), [
	'.ts',
	'.mts',
	'.js',
	'.mjs'
]).filter((f) => {
	const rel = path.relative(root, f).replace(/\\/g, '/');
	if (f.endsWith('story.svelte.ts') || f.endsWith('scene.svelte.ts')) return true;
	if (rel.startsWith('src/routes/tinkertales/') && !rel.endsWith('/ui-config.ts')) return true;
	return false;
});
for (const file of [
	...collectFiles(storyDir, ['.ts', '.mts', '.js', '.mjs', '.css', '.svelte']),
	...dynamicStoryAndSceneFiles
]) {
	const rel = path.relative(root, file).replace(/\\/g, '/');
	assert.equal(
		file.endsWith('.svelte') || file.endsWith('.css'),
		false,
		`Story/Scene layer must contain zero .svelte or .css files (${rel})`
	);
	const src = fs.readFileSync(file, 'utf8');
	const violation = checkStoryCodeSnippet(src, file);
	assert.equal(
		violation,
		null,
		`Story/Scene file ${rel} violated pure Story/Engine boundary (${violation})`
	);
}

// Verify all @fontsource imports and --font-* declarations live strictly in src/lib/ui/theme/typography.css
{
	const typoPath = path.join(root, 'src/lib/ui/theme/typography.css');
	assert.ok(fs.existsSync(typoPath), 'Missing src/lib/ui/theme/typography.css');
	const appCss = fs.readFileSync(path.join(root, 'src/app.css'), 'utf8');
	assert.equal(
		/@fontsource|--font-(?:display|body|prose|code|mono)\s*:/.test(appCss),
		false,
		'Font imports and --font-* definitions must live strictly inside src/lib/ui/theme/typography.css, not src/app.css'
	);
}
console.log(
	'✓ 3-layer boundary verified ($lib/engine · $lib/story · $lib/ui, fonts isolated in $lib/ui)'
);

// 1a. Lesson & Tinkertale API purity guard: ALL routes must ONLY use `$lib` / `$lib/engine`
// (forbids static/dynamic `three`/`animejs` imports, `<canvas>`, `createElement('canvas')`, raw `<svg>`,
//  `@keyframes`, `requestAnimationFrame`, `setInterval`, and hardcoded colors in `.ts` scene files & stage layers)
{
	const allRouteFiles = collectFiles(path.join(root, 'src/routes'), [
		'.ts',
		'.js',
		'.mjs',
		'.svelte'
	]);
	for (const file of allRouteFiles) {
		const rel = path.relative(root, file).replace(/\\/g, '/');
		const src = fs.readFileSync(file, 'utf8');
		assert.equal(
			/(?:from\s+|import\s*\(?\s*)['"`](?:three|animejs)(?:\/[^'"`]*)?['"`]/.test(src),
			false,
			`Route ${rel} must import exclusively from "$lib" / "$lib/engine", never directly from three/animejs.`
		);
		assert.equal(
			/<canvas\b|createElement\s*\(\s*['"`]canvas['"`]\s*\)|<svg\b|\brequestAnimationFrame\s*\(|\bsetInterval\s*\(/.test(
				src
			),
			false,
			`Route ${rel} must use Tinkertelling Scene/Stage/onIdle APIs instead of raw <canvas>, <svg>, requestAnimationFrame, or setInterval.`
		);
		if (rel !== 'src/routes/+layout.svelte') {
			assert.equal(
				/@keyframes\b/.test(src),
				false,
				`Route ${rel} must use Scene timeline verbs instead of custom CSS @keyframes.`
			);
		}
		if (/\.(?:ts|mts|js|mjs)$/.test(file)) {
			const colorCheck = scanTsLayerBoundary(src, file, 'routeColorOnly');
			assert.notEqual(
				colorCheck,
				'color',
				`Route module ${rel} must use semantic ColorRoles instead of hardcoded color literals.`
			);
		}
	}

	for (const layerFile of ['WebGLLayer.svelte', 'VectorOverlay.svelte']) {
		const src = stripComments(
			fs.readFileSync(path.join(root, 'src/lib/ui/components', layerFile), 'utf8')
		);
		assert.equal(
			MARKUP_HEX_RE.test(src) ||
				/\b(?:rgb|rgba|hsl|hsla|oklch|oklab|lch|lab)\s*\(\s*[\d.]/.test(src),
			false,
			`${layerFile} must resolve colors strictly from Palette (zero hardcoded color literals).`
		);
	}
}
console.log(
	'✓ Lesson & Tinkertale routes strictly use $lib API (zero raw three/animejs/canvas/hex)'
);

// 1b. Static check: every story under `src/routes/tinkertales/<slug>/` ships `DESIGN.md` + `README.md` + story files,
// and `/tinkertales/engine` showcase exercises every public class, generator, rateFunc & verb
// (strip comments and import statements so unused imports or doc mentions cannot pass)
{
	const talesRoot = path.join(root, 'src/routes/tinkertales');
	assert.ok(
		fs.existsSync(path.join(talesRoot, 'DESIGN.md')),
		'Missing src/routes/tinkertales/DESIGN.md'
	);
	const storySlugs = fs
		.readdirSync(talesRoot, { withFileTypes: true })
		.filter((d) => d.isDirectory());
	assert.ok(
		storySlugs.length > 0,
		'Expected at least one story folder under src/routes/tinkertales/'
	);
	for (const entry of storySlugs) {
		const slugDir = path.join(talesRoot, entry.name);
		for (const reqFile of [
			'DESIGN.md',
			'README.md',
			'scene.svelte.ts',
			'story.svelte.ts',
			'+page.svelte'
		]) {
			assert.ok(
				fs.existsSync(path.join(slugDir, reqFile)),
				`Story folder src/routes/tinkertales/${entry.name}/ must include ${reqFile}`
			);
		}
	}

	const rawShowcase = fs.readFileSync(
		path.join(root, 'src/routes/tinkertales/engine/scene.svelte.ts'),
		'utf8'
	);
	const showcaseSrc = rawShowcase
		.replace(/\/\*[\s\S]*?\*\//g, '')
		.replace(/\/\/[^\n]*/g, '')
		.replace(/^\s*import[\s\S]*?from\s+['"][^'"]+['"];?/gm, '')
		.replace(/'[^'\\]*(?:\\.[^'\\]*)*'|"[^"\\]*(?:\\.[^"\\]*)*"|`[^`\\]*(?:\\.[^`\\]*)*`/g, '""');
	const requiredClasses = [
		'Scene',
		'Param',
		'Actor',
		'Curve',
		'Surface',
		'Solid',
		'Point',
		'Line',
		'BendingArc',
		'Circle',
		'RegularPolygon',
		'Polygon',
		'Rectangle',
		'Arrow',
		'Brace',
		'AngleArc',
		'Trail',
		'Axes',
		'NumberLine',
		'VectorField',
		'Formula',
		'LiveNumber',
		'SpaceGrid'
	];
	for (const cls of requiredClasses) {
		assert.ok(
			new RegExp(`\\bnew\\s+${cls}\\s*\\(`).test(showcaseSrc),
			`Class "${cls}" must be instantiated via "new ${cls}(...)" in src/routes/tinkertales/engine/scene.svelte.ts`
		);
	}

	const requiredCalls = [
		// Pure generators & meshes exercised on stage
		'circlePoints',
		'regularPolygonPoints',
		'polygonPoints',
		'rectanglePoints',
		'svgPathPoints',
		'sweptTubeGrid',
		'planeGrid',
		'dualPolyhedron',
		// Motion verbs & composition
		'draw',
		'erase',
		'drawThenFill',
		'write',
		'fadeIn',
		'fadeOut',
		'morph',
		'replace',
		'transformMatching',
		'recolor',
		'restore',
		'saveState',
		'rotate',
		'growFrom',
		'moveAlong',
		'setWireframe',
		'pulse',
		'indicate',
		'wiggle',
		'flash',
		'parallel',
		'sequence',
		'stagger',
		// Placement/camera/idle methods
		'wrapAround',
		'frameCamera',
		'moveCamera',
		'onIdle'
	];
	for (const fn of requiredCalls) {
		assert.ok(
			new RegExp(`\\b${fn}\\s*\\(`).test(showcaseSrc),
			`Function/method "${fn}(...)" must be called in src/routes/tinkertales/engine/scene.svelte.ts`
		);
	}

	assert.ok(
		/\bPLATONIC_SOLIDS\s*\[/.test(showcaseSrc),
		'PLATONIC_SOLIDS must be indexed in src/routes/tinkertales/engine/scene.svelte.ts'
	);

	for (const rf of ['smooth', 'linear', 'doubleSmooth', 'rushInto', 'rushFrom', 'thereAndBack']) {
		assert.ok(
			new RegExp(`(?:rateFunc|ease)\\s*:\\s*${rf}\\b|\\b${rf}\\s*\\(`).test(showcaseSrc),
			`Rate function "${rf}" must be used as a rateFunc/ease or called in src/routes/tinkertales/engine/scene.svelte.ts`
		);
	}

	const pageSrc = fs.readFileSync(
		path.join(root, 'src/routes/tinkertales/engine/+page.svelte'),
		'utf8'
	);
	assert.ok(
		/<StoryPlayer\b/.test(pageSrc),
		'Missing <StoryPlayer> in src/routes/tinkertales/engine/+page.svelte'
	);
	const playerSrc = fs.readFileSync(
		path.join(root, 'src/lib/ui/components/StoryPlayer.svelte'),
		'utf8'
	);
	for (const comp of ['Deck', 'Beat', 'StageAttach', 'Callout']) {
		assert.ok(
			new RegExp(`<${comp}\\b`).test(playerSrc),
			`Missing UI component <${comp}> in src/lib/ui/components/StoryPlayer.svelte`
		);
	}

	// Orphan SvelteKit route guard (closes the gap Knip leaves because `+page.svelte` files are HTTP entry points):
	// every `src/routes/**/+page.svelte` must have at least one real `href` link (`href={resolve(...)}` or `href: resolve(...)`) from another route file.
	const allRouteSources = collectFiles(path.join(root, 'src/routes'), ['.svelte', '.ts']).map(
		(file) => ({
			file,
			src: stripComments(fs.readFileSync(file, 'utf8'))
		})
	);
	for (const { file } of allRouteSources) {
		if (!file.endsWith('+page.svelte')) continue;
		const relDir = path
			.relative(path.join(root, 'src/routes'), path.dirname(file))
			.replace(/\\/g, '/');
		const routePath = relDir === '' ? '/' : `/${relDir}`;
		const escapedRoute = routePath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
		const hrefLinkRe = new RegExp(
			`\\bhref\\s*[:=]\\s*\\{?\\s*resolve\\(\\s*['"\`]${escapedRoute}['"\`]\\s*\\)`
		);
		const isLinked = allRouteSources.some(
			(other) => other.file !== file && hrefLinkRe.test(other.src)
		);
		assert.ok(
			isLinked,
			`Orphan route src/routes${routePath === '/' ? '' : routePath}/+page.svelte has no href={resolve('${routePath}')} navigation link from any other route`
		);
	}

	// Dev-only site-wide `[ Desktop | Mobile ]` preview toggle guard:
	// - Must live strictly in `src/routes/+layout.svelte` inside `{#if import.meta.env.DEV}` so production builds ship zero toggle UI and auto-detect real device width.
	// - No child route (`+page.svelte`) may hardcode its own `.mode-toggle` or mutate `dataset.previewMode`.
	const layoutRel = 'src/routes/+layout.svelte';
	const layoutRaw = fs.readFileSync(path.join(root, layoutRel), 'utf8');
	const layoutAst = parseSvelte(layoutRaw, { modern: true });
	assert.ok(
		/\bsetSiteLayoutModeContext\s*\(/.test(layoutRaw),
		'src/routes/+layout.svelte must provide site-wide layout mode via setSiteLayoutModeContext(...)'
	);
	let foundDevGatedModeToggle = false;
	const checkDevToggleAst = (node, insideDevGuard) => {
		if (!node || typeof node !== 'object') return;
		let nextDevGuard = insideDevGuard;
		if (node.type === 'IfBlock' && node.test) {
			const cond = layoutRaw.slice(node.test.start, node.test.end).trim();
			if (cond === 'import.meta.env.DEV') nextDevGuard = true;
		}
		if (node.type === 'RegularElement') {
			const classAttr = (node.attributes ?? []).find(
				(a) => a.type === 'Attribute' && a.name === 'class'
			);
			const classText = classAttr ? layoutRaw.slice(classAttr.start, classAttr.end) : '';
			if (/\bmode-toggle\b/.test(classText)) {
				assert.equal(
					nextDevGuard,
					true,
					'.mode-toggle in src/routes/+layout.svelte must be wrapped inside {#if import.meta.env.DEV}'
				);
				foundDevGatedModeToggle = true;
			}
		}
		for (const val of Object.values(node)) {
			if (Array.isArray(val)) val.forEach((item) => checkDevToggleAst(item, nextDevGuard));
			else if (val && typeof val === 'object') checkDevToggleAst(val, nextDevGuard);
		}
	};
	checkDevToggleAst(layoutAst.fragment, false);
	assert.equal(
		foundDevGatedModeToggle,
		true,
		'Expected dev-only .mode-toggle inside {#if import.meta.env.DEV} in src/routes/+layout.svelte'
	);
	for (const { file, src } of allRouteSources) {
		const rel = path.relative(root, file).replace(/\\/g, '/');
		if (rel === layoutRel) continue;
		assert.equal(
			/\bmode-toggle\b|\bdataset\.previewMode\b/.test(src),
			false,
			`Route ${rel} must not define a page-local .mode-toggle or dataset.previewMode (site-wide dev preview lives strictly in src/routes/+layout.svelte)`
		);
	}
}

const testViteCacheDir = path.join(os.tmpdir(), `tinkertelling-vite-test-${process.pid}`);
const vite = await createServer({
	root,
	cacheDir: testViteCacheDir,
	logLevel: 'error',
	server: { middlewareMode: true, watch: null, hmr: false },
	appType: 'custom'
});

try {
	const engine = await vite.ssrLoadModule('/src/lib/engine/index.ts');
	const compileBatchMod = await vite.ssrLoadModule('/src/lib/engine/core/compile-batch.svelte.ts');
	const storyLib = await vite.ssrLoadModule('/src/lib/story/index.ts');
	const glyphPathMod = await vite.ssrLoadModule('/src/lib/engine/shapes/glyph-path.ts');
	const paletteMod = await vite.ssrLoadModule('/src/lib/ui/theme/palette.ts');
	const scrollPhases = await vite.ssrLoadModule('/src/lib/ui/core/scroll-phases.ts');
	const deckContextMod = await vite.ssrLoadModule('/src/lib/ui/core/deck-context.ts');
	const runesProbeMod = await loadClientCompiledRunesProbe({ engine, storyLib });
	const formulaPluginMod = await vite.ssrLoadModule('/src/lib/vite-formula-plugin.ts');
	const showcaseMod = await vite.ssrLoadModule('/src/routes/tinkertales/engine/scene.svelte.ts');
	const engineStoryMod = await vite.ssrLoadModule('/src/routes/tinkertales/engine/story.svelte.ts');
	const engineUIMod = await vite.ssrLoadModule('/src/routes/tinkertales/engine/ui-config.ts');

	const makeQuickScene = (title, ...shapes) => {
		const s = new engine.Scene({ title });
		if (shapes.length > 0) s.add(...shapes);
		return s;
	};

	// Runtime check on `/engine`: every stock shape class + custom Actor is genuinely present in `showcase.scene.shapes`
	{
		const { scene: liveScene } = showcaseMod.createEngineShowcase();
		const allNodes = liveScene.shapes.flatMap((s) => s.family());
		const expectedInstances = [
			engine.Actor,
			engine.Group,
			engine.Curve,
			engine.Surface,
			engine.Solid,
			engine.Point,
			engine.Line,
			engine.BendingArc,
			engine.Circle,
			engine.RegularPolygon,
			engine.Polygon,
			engine.Rectangle,
			engine.Arrow,
			engine.Brace,
			engine.AngleArc,
			engine.Trail,
			engine.Axes,
			engine.NumberLine,
			engine.VectorField,
			engine.Formula,
			engine.LiveNumber,
			engine.SpaceGrid
		];
		for (const Ctor of expectedInstances) {
			assert.ok(
				allNodes.some((n) => n instanceof Ctor),
				`Live /engine scene.shapes must contain an instance of ${Ctor.name}`
			);
		}
		assert.ok(
			Object.keys(liveScene.roles).length >= 1,
			'Live /engine scene exercises lesson-defined Scene({ roles })'
		);
	}
	console.log(
		'✓ 100% of public Engine classes, generators, rate functions & motion verbs verified (call-site + live scene graph)'
	);

	// 2. Sharp-corner preservation, loop alignment & multi-piece `Curve.pointAt(t)`
	{
		const circle = engine.circlePoints(1.2);
		const rect = engine.rectanglePoints(2.4, 1.4);
		const [, alignedRect] = engine.matchPathSets(circle, rect, 96);
		assert.equal(alignedRect.length, 1);
		const pts = alignedRect[0];
		assert.equal(pts.length, 96);
		for (const [cx, cy] of [
			[-1.2, -0.7],
			[1.2, -0.7],
			[1.2, 0.7],
			[-1.2, 0.7]
		]) {
			const minDist = Math.min(...pts.map((p) => Math.hypot(p[0] - cx, p[1] - cy)));
			assert.ok(minDist < 1e-6, `Rectangle corner (${cx}, ${cy}) was rounded (dist=${minDist})`);
		}

		// Multi-piece Curve.pointAt(t) spans both pieces rather than stopping at piece 0
		const twoSegs = new engine.Curve(() => [
			{ points: engine.linePoints([0, 0, 0], [2, 0, 0], 12), closed: false },
			{ points: engine.linePoints([4, 0, 0], [6, 0, 0], 12), closed: false }
		]);
		const endPt = twoSegs.pointAt(1);
		assert.ok(
			Math.hypot(endPt[0] - 6, endPt[1], endPt[2]) < 1e-5,
			`pointAt(1) reached second piece`
		);

		// Narrow single-vertex bump on a long path immediately invalidates Curve cache
		let bumpHeight = 0;
		const bumpy = new engine.Curve(() =>
			Array.from({ length: 96 }, (_, i) => [i * 0.05, i === 51 ? bumpHeight : 0, 0])
		);
		const beforeMaxY = bumpy.bounds().max[1];
		assert.ok(Math.abs(beforeMaxY) < 1e-6);
		bumpHeight = 1.25;
		assert.ok(bumpy.bounds().max[1] > 1.1, 'Single-vertex local bump invalidated Curve cache');
		// Verify standalone pure generators (`bezierPoints`, `linePoints`, `saddleGrid`, `sphereGrid`)
		const bez = engine.bezierPoints([0, 0, 0], [1, 2, 0], [2, 0, 0], 17);
		assert.equal(bez.length, 17);
		assert.ok(Math.abs(bez[8][1] - 1) < 1e-6, 'Quadratic bezier midpoint y = 1');
		const sad = engine.saddleGrid(1, 0.5, 9, 9);
		assert.ok(Math.abs(sad[4][8][1] - 0.5) < 1e-6, 'saddleGrid opposite axes');
		assert.ok(Math.abs(sad[8][4][1] + 0.5) < 1e-6, 'saddleGrid opposite axes');
		const sph = engine.sphereGrid(2, 9, 17);
		assert.ok(Math.abs(sph[0][0][1] - 2) < 1e-6, 'sphereGrid poles');
		assert.ok(Math.abs(sph[8][0][1] + 2) < 1e-6, 'sphereGrid poles');

		// All 5 Platonic solids unfold completely coplanar via the spanning-tree origami net at `fold = 0`
		for (const [name, mesh] of Object.entries(engine.PLATONIC_SOLIDS)) {
			const ys = [];
			for (let f = 0; f < mesh.faces.length; f++) {
				const { points } = engine.unfoldFacePoints(mesh, f, 0);
				for (const pt of points) ys.push(pt[1]);
			}
			const ySpread = Math.max(...ys) - Math.min(...ys);
			assert.ok(ySpread < 1e-5, `${name} unfolded flat net y-spread was ${ySpread}`);
		}
	}
	console.log(
		'✓ Multi-piece path split/merge, sharp corners, narrow-bump cache & 5-solid origami net'
	);

	// 3. `CoordinateFrame` invertibility (`toStage` <-> `fromStage`) even after moving/scaling `Axes`
	{
		const axes = new engine.Axes({
			xRange: [-2, 8],
			yRange: [-5, 15],
			xLength: 6,
			yLength: 4,
			origin: [-3, -2, 0.5]
		});
		axes.shift([1.5, -0.75, 0.2]).scaleBy(0.8);
		const testCoords = [3.25, 9.5, -0.4];
		const stagePt = axes.toStage(testCoords);
		const recovered = axes.fromStage(stagePt);
		for (let k = 0; k < 3; k++) {
			assert.ok(Math.abs(recovered[k] - testCoords[k]) < 1e-7);
		}

		// `NumberLine` CoordinateFrame invertibility + `AngleArc` + `VectorField` + `svgPathPoints`
		const nl = new engine.NumberLine({ range: [-5, 5], length: 8, step: 2.5 });
		nl.shift([1, -1.5, 0]).scaleBy(0.75);
		assert.deepEqual(nl.ticks, [-5, -2.5, 0, 2.5, 5]);
		const nlStage = nl.toStage([3.5, 0, 0]);
		assert.ok(Math.abs(nl.fromStage(nlStage)[0] - 3.5) < 1e-7, 'NumberLine toStage <-> fromStage');

		const rightElbow = new engine.AngleArc([0, 0, 0], [2, 0, 0], [0, 2, 0], {
			radius: 0.5,
			elbow: true
		});
		const midBisector = rightElbow.resolveAttach('mid');
		assert.ok(
			Math.abs(midBisector[0] - midBisector[1]) < 1e-5,
			`AngleArc mid bisector along 45°: ${midBisector}`
		);
		assert.ok(midBisector[0] > 0.4, `AngleArc mid bisector along 45°: ${midBisector}`);

		let vfCalls = 0;
		const gain = new engine.Param(1);
		const vf = new engine.VectorField(
			(p) => {
				vfCalls++;
				return [-p[1] * gain.value, p[0] * gain.value, 0];
			},
			{
				xRange: [-1, 1],
				yRange: [-1, 1],
				step: 1
			}
		);
		assert.equal(vf.children.length, 9, '3x3 VectorField arrows');
		vfCalls = 0;
		for (const arrow of vf.children) arrow.fullPieces();
		assert.equal(vfCalls, 9, `VectorField evaluates fieldFn once per arrow (got ${vfCalls})`);
		const cornerArrow = vf.children[0];
		const span1 = cornerArrow.bounds();
		gain.tinker(3);
		const span2 = cornerArrow.bounds();
		assert.ok(
			span2.max[0] - span2.min[0] > span1.max[0] - span1.min[0],
			'VectorField arrows react live to Param changes'
		);

		const svgPieces = engine.svgPathPoints('M 0 0 L 10 0 L 10 10 L 0 10 Z M 20 0 Q 25 10 30 0 Z', {
			size: 3.0
		});
		assert.equal(svgPieces.length, 2, 'svgPathPoints parses multi-piece M..Z paths');
		const svgBox = engine.boundsFromPoints(svgPieces.flatMap((p) => p.points));
		assert.ok(
			Math.hypot(svgBox.center[0], svgBox.center[1]) < 1e-5,
			`svgPathPoints centers at origin and normalizes max span to size=3: center=${svgBox.center}`
		);
		assert.ok(
			Math.abs(svgBox.max[0] - svgBox.min[0] - 3.0) < 1e-4,
			`svgPathPoints centers at origin and normalizes max span to size=3: center=${svgBox.center}`
		);

		// SVG elliptical arcs `A/a` (including minified `10` concatenated flags) + smooth `S` & `T` + strict error
		const arcCircle = engine.svgPathPoints('M -10 0 A 10 10 0 1 0 10 0 A 10 10 0 10 -10 0 Z', {
			size: 2.0
		});
		assert.equal(arcCircle.length, 1);
		assert.ok(
			arcCircle[0].points.length >= 24,
			`Arc circle sampled densely: ${arcCircle[0].points.length}`
		);
		for (const pt of arcCircle[0].points) {
			const rad = Math.hypot(pt[0], pt[1]);
			assert.ok(Math.abs(rad - 1.0) < 2e-3, `SVG arc circle point lies on unit circle: r=${rad}`);
		}
		const smoothWave = engine.svgPathPoints('M 0 0 C 2 4 4 4 6 0 S 10 -4 12 0 Q 14 4 16 0 T 20 0', {
			size: 4.0
		});
		assert.equal(smoothWave.length, 1);
		assert.ok(smoothWave[0].points.length >= 40, 'SVG S and T smooth continuations sampled');
		assert.throws(() => engine.svgPathPoints('M 0 0 X 5 5'), /Unsupported SVG path command "X"/);

		// Even-odd hole triangulation: 4x4 outer square (area 16) minus 2x2 inner square hole (area 4) === area 12
		const outerSq = engine.rectanglePoints(4, 4, [0, 0, 0]).points;
		const innerHole = engine.rectanglePoints(2, 2, [0, 0, 0]).points;
		const washerTris = engine.triangulateCurvePieces([outerSq, innerHole]);
		let washerArea = 0;
		for (const [p0, p1, p2] of washerTris) {
			const ab = engine.subVec(p1, p0);
			const ac = engine.subVec(p2, p0);
			washerArea += 0.5 * engine.lenVec(engine.crossVec(ab, ac));
			const cx = (p0[0] + p1[0] + p2[0]) / 3;
			const cy = (p0[1] + p1[1] + p2[1]) / 3;
			assert.ok(
				Math.abs(cx) > 0.99 || Math.abs(cy) > 0.99,
				`Hole interior [-1,1]^2 has zero triangles (got centroid [${cx}, ${cy}])`
			);
		}
		assert.ok(
			Math.abs(washerArea - 12) < 1e-4,
			`Washer with hole triangulates to exact net area 12 (got ${washerArea})`
		);
	}
	console.log('✓ CoordinateFrame (Axes & NumberLine), AngleArc, VectorField & svgPathPoints');

	// 4. `Group` read-time inheritance (move, scale, fade, rotate, clipPlane)
	{
		const s = new engine.Scene({ title: 'GroupTest' });
		const a = new engine.Point([-1, 0, 0]);
		const b = new engine.Point([1, 0, 0]);
		const grp = new engine.Group(a, b);
		grp.setClipPlane({ normal: [1, 0, 0], constant: 0.5 });
		s.add(grp);
		s.beat('g');
		s.play(
			engine.fadeOut(grp, { runTime: 0.5 }),
			grp.animate.moveTo([3, 2, 0], { runTime: 0.5 }),
			engine.rotate(grp, engine.PI * 0.5, { runTime: 0.5 })
		);
		s.build();

		assert.deepEqual(a.activeClipPlanes, [{ normal: [1, 0, 0], constant: 0.5 }]);
		s.seek(500);
		assert.ok(a.effectiveOpacity < 1e-5, 'Group fadeOut carries children');
		assert.ok(b.effectiveOpacity < 1e-5, 'Group fadeOut carries children');
		// After moving center to [3, 2, 0] and rotating +90° around Z: a ([-1,0,0]) -> [3, 1, 0], b ([1,0,0]) -> [3, 3, 0]
		assert.ok(
			Math.hypot(a.worldPoint[0] - 3, a.worldPoint[1] - 1) < 1e-4,
			`Child A rotated/moved with Group: ${a.worldPoint}`
		);
		assert.ok(
			Math.hypot(b.worldPoint[0] - 3, b.worldPoint[1] - 3) < 1e-4,
			`Child B rotated/moved with Group: ${b.worldPoint}`
		);

		s.seek(0);
		assert.ok(
			Math.hypot(a.worldPoint[0] + 1, a.worldPoint[1]) < 1e-4,
			'Scrub back restores Group children'
		);

		// Off-origin Group ([2, 0, 0] & [4, 0, 0] -> center [3, 0, 0]) and off-origin Curve ([3, -2, 0])
		// spin and scale in place around their own geometric centers instead of orbiting [0, 0, 0]
		const offScene = new engine.Scene({ title: 'OffOriginPivot' });
		const offA = new engine.Point([2, 0, 0]);
		const offB = new engine.Point([4, 0, 0]);
		const offGrp = new engine.Group(offA, offB);
		const offPoly = new engine.Curve(() => engine.regularPolygonPoints(4, 1.0, [3, -2, 0]), {
			closed: true
		});
		offScene.add(offGrp, offPoly);
		offScene.beat('pivot');
		offScene.play(
			engine.rotate(offGrp, engine.PI * 0.5, { runTime: 0.5 }),
			offPoly.animate.scaleTo(2.0, { runTime: 0.5 })
		);
		offScene.build();
		offScene.seek(500);
		// offGrp spun +90° in place around [3, 0, 0]: offA -> [3, -1, 0], offB -> [3, +1, 0]
		assert.ok(
			Math.hypot(offA.worldPoint[0] - 3, offA.worldPoint[1] + 1) < 1e-4,
			`Off-origin Group pivoted around [3, 0, 0]: A=${offA.worldPoint}, B=${offB.worldPoint}`
		);
		assert.ok(
			Math.hypot(offB.worldPoint[0] - 3, offB.worldPoint[1] - 1) < 1e-4,
			`Off-origin Group pivoted around [3, 0, 0]: A=${offA.worldPoint}, B=${offB.worldPoint}`
		);
		// offPoly scaled 2x in place around [3, -2, 0] without drifting
		const polyCenter = offPoly.center();
		assert.ok(
			Math.hypot(polyCenter[0] - 3, polyCenter[1] + 2) < 1e-4,
			`Off-origin Curve scaled around [3, -2, 0]: center=${polyCenter}`
		);

		// Derived sibling child (`Line(p1, p2)`) inside a rotated `Group` must never recurse
		const sibScene = new engine.Scene({ title: 'SiblingDerivedAndFixedPivot' });
		const p1 = new engine.Point([2, 0, 0]);
		const p2 = new engine.Point([4, 0, 0]);
		const link = new engine.Line(p1, p2);
		const sibGrp = new engine.Group(p1, p2, link);
		sibScene.add(sibGrp);
		sibScene.beat('sib');
		sibScene.play(engine.rotate(sibGrp, engine.PI * 0.5, { runTime: 0.5 }));
		// Move p1 while sibGrp is rotated: cached pivot stays fixed so stationary sibling p2 must NOT slide!
		sibScene.play(p1.animate.shift([0, 2, 0], { runTime: 0.5 }));
		sibScene.build();
		sibScene.seek(500);
		const p2Before = [...p2.worldPoint];
		const linkStart = link.pointAt(0);
		const linkEnd = link.pointAt(1);
		assert.ok(
			Math.hypot(linkStart[0] - p1.worldPoint[0], linkStart[1] - p1.worldPoint[1]) < 1e-4,
			`Line endpoints match rotated sibling points: start=${linkStart} vs ${p1.worldPoint}, end=${linkEnd} vs ${p2.worldPoint}`
		);
		assert.ok(
			Math.hypot(linkEnd[0] - p2.worldPoint[0], linkEnd[1] - p2.worldPoint[1]) < 1e-4,
			`Line endpoints match rotated sibling points: start=${linkStart} vs ${p1.worldPoint}, end=${linkEnd} vs ${p2.worldPoint}`
		);
		sibScene.seek(1000);
		assert.ok(
			Math.hypot(p2.worldPoint[0] - p2Before[0], p2.worldPoint[1] - p2Before[1]) < 1e-5,
			`Moving p1 did not slide stationary sibling p2: before=${p2Before}, after=${p2.worldPoint}`
		);

		// Imperative child shift after reading `group.center()` invalidates setup pivot
		const nudgeScene = new engine.Scene({ title: 'SetupNudgePivot' });
		const q1 = new engine.Point([0, 0, 0]);
		const q2 = new engine.Point([2, 0, 0]);
		const nudgeGrp = new engine.Group(q1, q2);
		assert.ok(Math.abs(nudgeGrp.center()[0] - 1) < 1e-5);
		q2.shift([4, 0, 0]); // center is now [3, 0, 0]
		nudgeScene.add(nudgeGrp);
		nudgeScene.beat('nudge');
		nudgeScene.play(engine.rotate(nudgeGrp, engine.PI, { runTime: 0.5 }));
		nudgeScene.build();
		nudgeScene.seek(500);
		assert.ok(
			Math.abs(nudgeGrp.center()[0] - 3) < 1e-4,
			`Group half-turn pivoted at updated center [3, 0, 0]: got ${nudgeGrp.center()}`
		);

		// Scrub-safe frozen group pivot under `moveAlong` on a child inside a rotated Group:
		// sibling stays at (1, 1), moving point stays on track (3, 3) at midpoint, and direct jump === visited jump
		const maGrpScene = new engine.Scene({ title: 'RotatedGroupMoveAlongScrubSafety' });
		const mp1 = new engine.Point([0, 0, 0]);
		const mp2 = new engine.Point([2, 0, 0]);
		const maGrp = new engine.Group(mp1, mp2);
		const track = new engine.Line([0, 3, 0], [6, 3, 0]);
		maGrpScene.add(maGrp, track);
		maGrpScene.beat('rot-then-move');
		maGrpScene.play(engine.rotate(maGrp, engine.PI * 0.5, { runTime: 1 }));
		maGrpScene.play(engine.moveAlong(mp1, track, { runTime: 1, rateFunc: engine.linear }));
		maGrpScene.build();

		// End of rotation (t = 1.0s): mp2 at (1, 1)
		maGrpScene.seek(1000);
		assert.ok(
			Math.hypot(mp2.worldPoint[0] - 1, mp2.worldPoint[1] - 1) < 1e-4,
			`End of quarter-turn: mp2 expected (1, 1), got ${mp2.worldPoint}`
		);
		// Halfway along track (t = 1.5s): mp1 at (3, 3) and mp2 still at (1, 1)
		maGrpScene.seek(1500);
		assert.ok(
			Math.hypot(mp1.worldPoint[0] - 3, mp1.worldPoint[1] - 3) < 1e-4,
			`Mid-track: mp1 expected (3, 3), got ${mp1.worldPoint}`
		);
		assert.ok(
			Math.hypot(mp2.worldPoint[0] - 1, mp2.worldPoint[1] - 1) < 1e-4,
			`Mid-track: stationary mp2 expected (1, 1), got ${mp2.worldPoint}`
		);
		// Direct jump to 1.8s vs visited 0.7s -> 1.8s must match identically
		maGrpScene.seek(0);
		maGrpScene.seek(1800);
		const directMp1 = [...mp1.worldPoint];
		const directMp2 = [...mp2.worldPoint];
		maGrpScene.seek(700);
		maGrpScene.seek(1800);
		assert.ok(
			Math.hypot(mp1.worldPoint[0] - directMp1[0], mp1.worldPoint[1] - directMp1[1]) < 1e-4,
			`Scrub-invariant rotated group moveAlong: direct=${directMp1}/${directMp2}, visited=${mp1.worldPoint}/${mp2.worldPoint}`
		);
		assert.ok(
			Math.hypot(mp2.worldPoint[0] - directMp2[0], mp2.worldPoint[1] - directMp2[1]) < 1e-4,
			`Scrub-invariant rotated group moveAlong: direct=${directMp1}/${directMp2}, visited=${mp1.worldPoint}/${mp2.worldPoint}`
		);
		assert.ok(
			Math.hypot(mp2.worldPoint[0] - 1, mp2.worldPoint[1] - 1) < 1e-4,
			`Scrub-invariant rotated group moveAlong: direct=${directMp1}/${directMp2}, visited=${mp1.worldPoint}/${mp2.worldPoint}`
		);

		// Step-scoped `rotate(..., { about })` in stage coordinates (including after earlier `moveTo`)
		const aboutScene = new engine.Scene({ title: 'ScopedRotateAbout' });
		const box = new engine.Curve(() => engine.rectanglePoints(2, 2, [0, 0, 0]), { closed: true });
		aboutScene.add(box);
		aboutScene.beat('about');
		// Move box to [5, 0, 0], then half-turn about stage point [5, 0, 0] -> must stay at [5, 0, 0]!
		aboutScene.play(box.animate.moveTo([5, 0, 0], { runTime: 0.5 }));
		aboutScene.play(engine.rotate(box, engine.PI, { about: [5, 0, 0], runTime: 0.5 }));
		// Then rotate +90° about stage point [7, 0, 0]: [5, 0, 0] -> [7, -2, 0]
		aboutScene.play(engine.rotate(box, engine.PI * 0.5, { about: [7, 0, 0], runTime: 0.5 }));
		aboutScene.build();
		aboutScene.seek(1000);
		assert.ok(
			Math.hypot(box.center()[0] - 5, box.center()[1]) < 1e-4,
			`Moved shape half-turn about [5,0,0] stayed at [5,0,0]: center=${box.center()}`
		);
		aboutScene.seek(1500);
		assert.ok(
			Math.hypot(box.center()[0] - 7, box.center()[1] + 2) < 1e-4,
			`Second rotation about stage [7,0,0] moved [5,0,0] -> [7,-2,0]: center=${box.center()}`
		);
	}
	console.log(
		'✓ Group read-time inheritance, cached non-sliding pivot, sibling Line & scoped rotate({ about })'
	);

	// 5. Start-time compile reads (chained `moveTo` + multi-axis `rotate`), `stagger` fit, scoped `moveAlong`, typo guard
	{
		const s = new engine.Scene({ title: 'ChainAndScopeTest' });
		const dot = new engine.Point([0, 0, 0]);
		const cube = new engine.Solid('Cube');
		const track = new engine.Line([0, 2, 0], [4, 2, 0]);
		const items = [
			new engine.Point([0, 0, 0]),
			new engine.Point([1, 0, 0]),
			new engine.Point([2, 0, 0])
		];

		s.add(dot, cube, track, ...items);
		s.beat('step1');
		// Step 1 (0..500ms): move dot to [-2, 0, 0]; rotate cube 90° around X
		s.play(
			dot.animate.moveTo([-2, 0, 0], { runTime: 0.5 }),
			engine.rotate(cube, engine.PI * 0.5, { axis: engine.RIGHT, runTime: 0.5 })
		);
		// Step 2 (500..1000ms): chain moveTo([0, 2, 0]) from [-2, 0, 0]; rotate cube 90° around Y (different axis!)
		s.play(
			dot.animate.moveTo([0, 2, 0], { runTime: 0.5 }),
			engine.rotate(cube, engine.PI * 0.5, { axis: engine.UP, runTime: 0.5 })
		);
		// Step 3 (1000..2000ms): moveAlong track [0,2,0] -> [4,2,0], plus stagger fitted to exact 1.0s
		s.play(
			engine.moveAlong(dot, track, { runTime: 1.0 }),
			engine.stagger(items, (it) => engine.fadeIn(it), 0.5, { runTime: 1.0 })
		);
		// Step 4 (2000..2500ms): dot must be FREE after moveAlong ends! Move it to [4, 5, 0]
		s.play(dot.animate.moveTo([4, 5, 0], { runTime: 0.5 }));
		s.build();

		assert.equal(s.durationMs, 2500, 'Stagger fitted exact 1.0s runTime');

		// Midpoint of Step 2 (750ms): linear/smooth midpoint between [-2, 0, 0] and [0, 2, 0] is [-1, 1, 0]
		s.seek(750);
		assert.ok(
			Math.hypot(dot.worldPoint[0] + 1, dot.worldPoint[1] - 1) < 1e-3,
			`Chained moveTo midpoint: ${dot.worldPoint}`
		);

		// End of Step 2 (1000ms): [0, 0, 1] rotated +90° around X -> [0, -1, 0], then +90° around Y -> [0, -1, 0]
		// while [0, 1, 0] rotated +90° around X -> [0, 0, 1], then +90° around Y -> [1, 0, 0]
		s.seek(1000);
		const testVec = cube.transformPoint([0, 1, 0]);
		assert.ok(
			Math.hypot(testVec[0] - 1, testVec[1], testVec[2]) < 1e-4,
			`Multi-axis quaternion rotation exact: ${testVec}`
		);
		assert.ok(
			items.every((it) => it.presence === 0),
			`Staggered fadeIn on new shapes must start hidden (presence=0) at 1000ms: ${items.map((it) => it.presence)}`
		);

		// Midpoint of moveAlong & stagger (1500ms): dot is on track at [2, 2, 0]; items[0]=1, items[1] mid-fade, items[2]=0
		s.seek(1500);
		assert.ok(
			Math.hypot(dot.worldPoint[0] - 2, dot.worldPoint[1] - 2) < 1e-2,
			`Scoped moveAlong mid: ${dot.worldPoint}`
		);
		assert.ok(
			Math.abs(items[0].presence - 1) < 1e-5,
			`Staggered fadeIn progresses 1 / mid / 0 at 1500ms: ${items.map((it) => it.presence)}`
		);
		assert.ok(
			items[1].presence > 0.1,
			`Staggered fadeIn progresses 1 / mid / 0 at 1500ms: ${items.map((it) => it.presence)}`
		);
		assert.ok(
			items[1].presence < 0.9,
			`Staggered fadeIn progresses 1 / mid / 0 at 1500ms: ${items.map((it) => it.presence)}`
		);
		assert.ok(
			Math.abs(items[2].presence) < 1e-5,
			`Staggered fadeIn progresses 1 / mid / 0 at 1500ms: ${items.map((it) => it.presence)}`
		);

		// End of Step 4 (2500ms): dot moved freely away from track to [4, 5, 0], all staggered items visible!
		s.seek(2500);
		assert.ok(
			Math.hypot(dot.worldPoint[0] - 4, dot.worldPoint[1] - 5) < 1e-3,
			`Dot unpinned after moveAlong: ${dot.worldPoint}`
		);
		assert.ok(
			items.every((it) => Math.abs(it.presence - 1) < 1e-5),
			`Staggered fadeIn settles at presence=1: ${items.map((it) => it.presence)}`
		);

		// Timed-children group scaling: `erase` stretched to 2.0s (no dead gap) & shrunk sequence (no overlap)
		const fitScene = new engine.Scene({ title: 'GroupTimedChildrenFit' });
		const eraseLine = new engine.Line([-1, 0, 0], [1, 0, 0]);
		const p1 = new engine.Param(0);
		const p2 = new engine.Param(0);
		fitScene.add(eraseLine);
		fitScene.beat('fit');
		fitScene.play(engine.erase(eraseLine), { runTime: 2.0 });
		fitScene.play(
			engine.sequence(
				p1.animate.set(1, { runTime: 1.0, rateFunc: engine.linear }),
				p2.animate.set(1, { runTime: 1.0, rateFunc: engine.linear })
			),
			{ runTime: 0.5 }
		);
		fitScene.build();
		assert.equal(fitScene.durationMs, 2500);
		// At 1.0s (halfway through 2.0s erase), stroke must still be mid-erase (~0.4..0.6), NOT finished at 0.74s!
		fitScene.seek(1000);
		assert.ok(
			eraseLine.drawEnd > 0.35,
			`Erase scaled smoothly across 2.0s: drawEnd=${eraseLine.drawEnd}`
		);
		assert.ok(
			eraseLine.drawEnd < 0.65,
			`Erase scaled smoothly across 2.0s: drawEnd=${eraseLine.drawEnd}`
		);
		assert.ok(
			eraseLine.presence === 1,
			`Erase scaled smoothly across 2.0s: drawEnd=${eraseLine.drawEnd}`
		);
		// Shrunk sequence [2000..2500ms]: at 2200ms p1 is 0.8 and p2 has NOT overlapped (p2 === 0); at 2300ms p1 === 1 and p2 === 0.2
		fitScene.seek(2200);
		assert.ok(
			Math.abs(p1.value - 0.8) < 1e-3,
			`Shrunk sequence no overlap at 2200ms: p1=${p1.value}, p2=${p2.value}`
		);
		assert.ok(
			Math.abs(p2.value) < 1e-5,
			`Shrunk sequence no overlap at 2200ms: p1=${p1.value}, p2=${p2.value}`
		);
		fitScene.seek(2300);
		assert.ok(
			Math.abs(p1.value - 1) < 1e-3,
			`Shrunk sequence handoff at 2300ms: p1=${p1.value}, p2=${p2.value}`
		);
		assert.ok(
			Math.abs(p2.value - 0.2) < 1e-3,
			`Shrunk sequence handoff at 2300ms: p1=${p1.value}, p2=${p2.value}`
		);

		// Unknown property typo in animate.set() AND custom TweenSpec throws tagged scene/beat error
		const badScene = new engine.Scene({ title: 'TypoScene' });
		const p = new engine.Point();
		badScene.add(p);
		badScene.beat('oops');
		assert.throws(() => {
			badScene.play(p.animate.set({ nonExistentProp: 1 }));
			badScene.build();
		}, /beat "oops".*Unknown property "nonExistentProp"/);

		const badCustomScene = new engine.Scene({ title: 'CustomTweenTypoScene' });
		const cp = new engine.Point();
		badCustomScene.add(cp);
		badCustomScene.beat('custom-oops');
		assert.throws(() => {
			badCustomScene.play({
				kind: 'tween',
				label: 'customVerb',
				target: cp,
				props: { bogusProp: 42 }
			});
			badCustomScene.build();
		}, /beat "custom-oops".*Unknown property "bogusProp"/);

		// Scrub-safe `recolor`, `saveState` / `restore` (including orbital `rotate({ about })`), and `transformMatching`
		const mockDark = {
			ink: [1, 1, 1],
			paper: [0, 0, 0],
			muted: [0.5, 0.5, 0.5],
			accent: [1, 0.8, 0],
			secondary: [0, 0.5, 1],
			tertiary: [0.8, 0.2, 1],
			positive: [0, 1, 0.4],
			danger: [1, 0, 0.2]
		};
		const mockLight = {
			...mockDark,
			accent: [0.6, 0.4, 0],
			danger: [0.8, 0, 0]
		};

		// A. Chained `recolor` + dynamic palette reactivity + scrub invariance
		const colorScene = new engine.Scene({ title: 'RecolorScrubSafety' });
		const cBox = new engine.Rectangle(1, 1, { role: 'accent' });
		colorScene.add(cBox);
		colorScene.beat('c');
		colorScene.play(engine.recolor(cBox, 'danger', { runTime: 1, rateFunc: engine.linear }));
		colorScene.play(engine.recolor(cBox, 'positive', { runTime: 1, rateFunc: engine.linear }));
		colorScene.build();

		colorScene.seek(500); // 50% accent -> danger
		const midDark = cBox.resolveColor((r) => mockDark[r]);
		const midLight = cBox.resolveColor((r) => mockLight[r]);
		assert.ok(
			Math.abs(midDark[0] - 1) < 1e-4,
			`Mid recolor dark RGB expected [1, 0.4, 0.1], got ${midDark}`
		);
		assert.ok(
			Math.abs(midDark[1] - 0.4) < 1e-4,
			`Mid recolor dark RGB expected [1, 0.4, 0.1], got ${midDark}`
		);
		assert.ok(
			Math.abs(midLight[0] - 0.7) < 1e-4,
			`Mid recolor stays reactive to alternate Palette: got ${midLight}`
		);
		assert.ok(
			Math.abs(midLight[1] - 0.2) < 1e-4,
			`Mid recolor stays reactive to alternate Palette: got ${midLight}`
		);
		colorScene.seek(1500); // 50% danger -> positive
		const step2Mid = cBox.resolveColor((r) => mockDark[r]);
		colorScene.seek(500); // backward seek back into step 1!
		const backMid = cBox.resolveColor((r) => mockDark[r]);
		assert.ok(
			Math.hypot(backMid[0] - midDark[0], backMid[1] - midDark[1], backMid[2] - midDark[2]) < 1e-5,
			`Backward recolor seek matches forward: ${backMid} vs ${midDark}`
		);
		assert.ok(
			Math.abs(step2Mid[0] - 0.5) < 1e-4,
			`Backward recolor seek matches forward: ${backMid} vs ${midDark}`
		);

		// A2. Lesson-defined `Scene({ roles })` + `withSceneRoles` + `mixPalettes` + `recolor`
		const customRoleScene = new engine.Scene({
			title: 'CustomSceneRoles',
			roles: {
				harmonic3: { dark: [0.8, 0.4, 1.0], paper: [0.4, 0.1, 0.6] }
			}
		});
		const h3Endpoints = paletteMod.withSceneRoles(
			paletteMod.DEFAULT_ENDPOINTS,
			customRoleScene.roles
		);
		const h3MidPalette = paletteMod.mixPalettes(h3Endpoints, 0.5);
		const h3Css = paletteMod.customRoleCssVars(h3MidPalette);
		assert.ok(
			Math.abs(h3MidPalette.harmonic3[0] - 0.6) < 1e-4,
			`Custom role mixed across paperMix=0.5 and emitted CSS var: ${h3Css}`
		);
		assert.ok(
			Math.abs(h3MidPalette.harmonic3[1] - 0.25) < 1e-4,
			`Custom role mixed across paperMix=0.5 and emitted CSS var: ${h3Css}`
		);
		assert.ok(
			h3Css.includes('--role-harmonic3:'),
			`Custom role mixed across paperMix=0.5 and emitted CSS var: ${h3Css}`
		);
		const h3Circle = new engine.Circle(1, { role: 'accent' });
		customRoleScene.add(h3Circle);
		customRoleScene.beat('h3');
		customRoleScene.play(
			engine.recolor(h3Circle, 'harmonic3', { runTime: 1, rateFunc: engine.linear })
		);
		customRoleScene.build();
		customRoleScene.seek(1000);
		const settledH3 = h3Circle.resolveColor((r) => h3Endpoints.dark[r]);
		assert.ok(
			Math.hypot(settledH3[0] - 0.8, settledH3[1] - 0.4, settledH3[2] - 1.0) < 1e-5,
			`recolor(shape, 'harmonic3') settled at custom role RGB: ${settledH3}`
		);

		// B. `saveState()` + `restore()` across orbital `rotate({ about })`, `scaleTo`, `recolor`, and `morph`
		const restoreScene = new engine.Scene({ title: 'SaveAndRestoreOrbital' });
		const rCurve = new engine.Curve(() => engine.rectanglePoints(2, 1, [1, 0, 0]), {
			closed: true,
			role: 'accent',
			strokeWidth: 2
		});
		restoreScene.add(rCurve);
		restoreScene.beat('r');
		restoreScene.play(rCurve.animate.moveTo([2, 1, 0], { runTime: 0.5 }));
		rCurve.saveState();
		restoreScene.play(
			engine.rotate(rCurve, engine.PI, { about: [5, 1, 0], runTime: 0.5 }),
			rCurve.animate.scaleTo(1.8, { runTime: 0.5 }),
			engine.recolor(rCurve, 'danger', { runTime: 0.5 }),
			engine.morph(rCurve, () => engine.circlePoints(1, [1, 0, 0]), { runTime: 0.5 })
		);
		restoreScene.play(engine.restore(rCurve, { runTime: 0.5 }));
		restoreScene.build();

		restoreScene.seek(1000); // swung around [5, 1, 0] from [2, 1, 0] to [8, 1, 0]!
		assert.ok(
			Math.hypot(rCurve.center()[0] - 8, rCurve.center()[1] - 1) < 1e-3,
			`Orbital swing moved center to [8, 1, 0]: got ${rCurve.center()}`
		);
		restoreScene.seek(1500); // restored back to saved [2, 1, 0], scale 1, role accent, morphCursor 0!
		const restoredCenter = rCurve.center();
		const restoredRgb = rCurve.resolveColor((r) => mockDark[r]);
		assert.ok(
			Math.hypot(restoredCenter[0] - 2, restoredCenter[1] - 1) < 1e-3,
			`restore() recovered exact center=${restoredCenter}, scale=${rCurve.scale}, morph=${rCurve.morphCursor}, rgb=${restoredRgb}`
		);
		assert.ok(
			Math.abs(rCurve.scale - 1) < 1e-4,
			`restore() recovered exact center=${restoredCenter}, scale=${rCurve.scale}, morph=${rCurve.morphCursor}, rgb=${restoredRgb}`
		);
		assert.ok(
			Math.abs(rCurve.morphCursor) < 1e-4,
			`restore() recovered exact center=${restoredCenter}, scale=${rCurve.scale}, morph=${rCurve.morphCursor}, rgb=${restoredRgb}`
		);
		assert.ok(
			Math.hypot(
				restoredRgb[0] - mockDark.accent[0],
				restoredRgb[1] - mockDark.accent[1],
				restoredRgb[2] - mockDark.accent[2]
			) < 1e-4,
			`restore() recovered exact center=${restoredCenter}, scale=${rCurve.scale}, morph=${rCurve.morphCursor}, rgb=${restoredRgb}`
		);

		// C. `transformMatching(fromGroup, toGroup, { keyMap })` with shifted target group & scrub reset
		const tmScene = new engine.Scene({ title: 'TransformMatchingTest' });
		const aShared = new engine.Rectangle(1, 1, { key: 'termA', role: 'accent' });
		const aDropped = new engine.Circle(0.4, { key: 'oldOnly', role: 'muted' }).moveTo([-2, 0, 0]);
		const grpFrom = new engine.Group(aShared, aDropped);

		const bShared = new engine.Circle(0.8, { key: 'mappedA', role: 'positive' });
		const bAdded = new engine.RegularPolygon(6, 0.5, { key: 'newOnly', role: 'secondary' }).moveTo([
			2, 0, 0
		]);
		const grpTo = new engine.Group(bShared, bAdded).shift([3, 1, 0]).setPresence(0);

		tmScene.add(grpFrom, grpTo);
		tmScene.beat('tm');
		tmScene.play(
			engine.transformMatching(grpFrom, grpTo, {
				runTime: 1.0,
				keyMap: { termA: 'mappedA' }
			})
		);
		tmScene.build();

		// Early in step (200ms): unmatched bAdded must still have 0 effectiveOpacity (no early pop!)
		tmScene.seek(200);
		assert.equal(bAdded.effectiveOpacity, 0, 'Unmatched target part stays hidden during [0, 0.4]');
		// Midpoint (500ms): matched source curve is halfway between [0, 0, 0] and [3, 1, 0]!
		tmScene.seek(500);
		const midTmCenter = aShared.center();
		assert.ok(
			midTmCenter[0] > 0.8,
			`Mid-transformMatching matched curve glides smoothly toward target: ${midTmCenter}`
		);
		assert.ok(
			midTmCenter[0] < 2.2,
			`Mid-transformMatching matched curve glides smoothly toward target: ${midTmCenter}`
		);
		assert.ok(
			midTmCenter[1] > 0.2,
			`Mid-transformMatching matched curve glides smoothly toward target: ${midTmCenter}`
		);
		assert.ok(
			midTmCenter[1] < 0.8,
			`Mid-transformMatching matched curve glides smoothly toward target: ${midTmCenter}`
		);
		// End of step (1000ms): grpFrom retired, bShared & bAdded active at shifted [3, 1, 0] frame!
		tmScene.seek(1000);
		assert.equal(grpFrom.effectiveOpacity, 0, 'Source group retired at end of transformMatching');
		assert.equal(bShared.effectiveOpacity, 1, 'Matched target part active at end');
		assert.equal(bAdded.effectiveOpacity, 1, 'Unmatched target part faded in at end');
		assert.ok(
			Math.hypot(bShared.center()[0] - 3, bShared.center()[1] - 1) < 1e-3,
			`Matched target sits at shifted group center [3, 1, 0]: ${bShared.center()}`
		);
		// Scrub back to t = 0: grpTo invisible again, grpFrom fully restored!
		tmScene.seek(0);
		assert.equal(grpTo.effectiveOpacity, 0, 'Backward seek to 0 hides target group');
		assert.equal(aShared.effectiveOpacity, 1, 'Backward seek to 0 restores source part');

		// Round-trip `replace(A, B)` -> `replace(B, A)` AND `transformMatching(G1, G2)` -> `transformMatching(G2, G1)`
		// plus deferred pivot check & mixed-kind orientation matching!
		const rtReplaceScene = new engine.Scene({ title: 'RoundTripReplace' });
		const sqA = new engine.Rectangle(2, 2, { role: 'accent' });
		const circB = new engine.Circle(1, { role: 'secondary', presence: 0 }).moveTo([3, 0, 0]);
		rtReplaceScene.add(sqA, circB);
		rtReplaceScene.beat('rt');
		rtReplaceScene.play(engine.replace(sqA, circB, { runTime: 1 }));
		rtReplaceScene.play(engine.replace(circB, sqA, { runTime: 1 }));
		rtReplaceScene.build();

		rtReplaceScene.seek(1000);
		assert.equal(sqA.effectiveOpacity, 0);
		assert.equal(circB.effectiveOpacity, 1);
		assert.ok(Math.abs(circB.center()[0] - 3) < 1e-3, 'At t=1s circB active at [3,0,0]');
		rtReplaceScene.seek(1500);
		const midReturn = circB.center();
		assert.ok(midReturn[0] > 0.5, `Mid return-trip glides back: ${midReturn}`);
		assert.ok(midReturn[0] < 2.5, `Mid return-trip glides back: ${midReturn}`);
		rtReplaceScene.seek(2000);
		assert.equal(circB.effectiveOpacity, 0);
		assert.equal(sqA.effectiveOpacity, 1);
		// Verify sqA is still a 2x2 square at [0,0,0] (corner [1, 1, 0] present, NOT stuck as a radius-1 circle!)
		const sqMaxCorner = Math.max(...sqA.fullPoints().map((pt) => Math.hypot(pt[0], pt[1])));
		assert.ok(
			Math.abs(sqA.center()[0]) < 1e-3,
			`After round-trip replace(B, A), sqA restored its true square corners (maxR=${sqMaxCorner})`
		);
		assert.ok(
			sqMaxCorner > 1.35,
			`After round-trip replace(B, A), sqA restored its true square corners (maxR=${sqMaxCorner})`
		);

		const rtTmScene = new engine.Scene({ title: 'RoundTripTransformMatching' });
		const g1Curve = new engine.Rectangle(1.4, 1.4, { key: 'kCurve', role: 'accent' });
		const g1Solid = new engine.Solid('Cube', { key: 'kSolid', role: 'secondary' }).moveTo([
			-2, 0, 0
		]);
		const g1Only = new engine.Circle(0.3, { key: 'g1Extra', role: 'muted' }).moveTo([0, -1.5, 0]);
		const g1 = new engine.Group(g1Curve, g1Solid, g1Only);

		const g2Curve = new engine.Circle(0.7, { key: 'kCurve', role: 'positive' }).moveTo([2, 1, 0]);
		const g2Solid = new engine.Solid('Cube', { key: 'kSolid', role: 'danger' }).moveTo([-2, 2, 0]);
		g2Solid.rotAngle = engine.PI * 0.5;
		const g2 = new engine.Group(g2Curve, g2Solid).setPresence(0);

		// Verify constructing `transformMatching` before `play()`/`build()` does NOT mutate `pivotSpec` eagerly!
		const tmSpec1 = engine.transformMatching(g1, g2, { runTime: 1 });
		assert.equal(
			g1Curve.pivotSpec,
			undefined,
			'transformMatching must not mutate pivotSpec at construction time'
		);

		rtTmScene.add(g1, g2);
		rtTmScene.beat('rttm');
		rtTmScene.play(tmSpec1);
		rtTmScene.play(engine.transformMatching(g2, g1, { runTime: 1 }));
		rtTmScene.build();

		// At t = 900ms (near end of G1 -> G2), mixed-kind g1Solid rotated toward g2Solid's PI/2 orientation!
		rtTmScene.seek(900);
		assert.ok(
			Math.abs(g1Solid.worldTimelineQuat[2]) > 0.6,
			`Mixed-kind Solid rotated toward target orientation: quat=${g1Solid.worldTimelineQuat}`
		);
		rtTmScene.seek(1000);
		assert.equal(g1.effectiveOpacity, 0);
		assert.equal(g2Curve.effectiveOpacity, 1);
		rtTmScene.seek(1500); // mid return trip G2 -> G1: must NOT stack-overflow!
		const midG2Back = g2Curve.center();
		assert.ok(midG2Back[0] > 0.3, `Round-trip G2->G1 midpoint: ${midG2Back}`);
		assert.ok(midG2Back[0] < 1.8, `Round-trip G2->G1 midpoint: ${midG2Back}`);
		rtTmScene.seek(2000);
		assert.equal(g2.effectiveOpacity, 0);
		assert.equal(g1Curve.effectiveOpacity, 1);
		assert.equal(g1Only.effectiveOpacity, 1, 'Unmatched g1Only faded back in on G2 -> G1');
		const finalG1Rgb = g1Curve.resolveColor((r) => mockDark[r]);
		assert.ok(
			Math.hypot(g1Curve.center()[0], g1Curve.center()[1]) < 1e-3,
			`Round-trip G2->G1 restored g1Curve center=${g1Curve.center()} & accent color=${finalG1Rgb}`
		);
		assert.ok(
			Math.abs(finalG1Rgb[0] - mockDark.accent[0]) < 1e-4,
			`Round-trip G2->G1 restored g1Curve center=${g1Curve.center()} & accent color=${finalG1Rgb}`
		);

		// Live morph targets: (1) reader-tinkered target `Param` and (2) target `Group` moving in the same step
		const liveParamScene = new engine.Scene({ title: 'LiveTinkeredMorphTarget' });
		const targetRadius = new engine.Param(1, { min: 0.5, max: 5 });
		const startSq = new engine.Rectangle(2, 2, { role: 'accent' });
		const dynCircle = new engine.Circle(() => targetRadius.value, {
			role: 'positive',
			presence: 0
		});
		liveParamScene.add(startSq, dynCircle);
		liveParamScene.beat('tinker-morph', {
			tinker: [{ kind: 'slider', param: targetRadius, target: dynCircle }]
		});
		liveParamScene.play(engine.replace(startSq, dynCircle, { runTime: 1 }));
		liveParamScene.build();

		// Reader adjusts targetRadius from 1 -> 3 (diameter 6): morph at 920ms (just before handoff) must reach width ~6 (zero jump!)
		liveParamScene.seek(920);
		targetRadius.tinker(3);
		const preHandoffBox = startSq.bounds();
		const preHandoffWidth = preHandoffBox.max[0] - preHandoffBox.min[0];
		liveParamScene.seek(1000);
		targetRadius.tinker(3);
		const postHandoffBox = dynCircle.bounds();
		const postHandoffWidth = postHandoffBox.max[0] - postHandoffBox.min[0];
		assert.ok(
			Math.abs(preHandoffWidth - 6) < 0.05,
			`Live Param target morphs smoothly to tinkered size 6 without jump: pre=${preHandoffWidth}, post=${postHandoffWidth}`
		);
		assert.ok(
			Math.abs(postHandoffWidth - 6) < 0.05,
			`Live Param target morphs smoothly to tinkered size 6 without jump: pre=${preHandoffWidth}, post=${postHandoffWidth}`
		);

		const movingTargetScene = new engine.Scene({ title: 'MovingTargetTransformMatching' });
		const mvSrcCurve = new engine.Rectangle(1, 1, { key: 'c', role: 'accent' });
		const mvSrcDot = new engine.Point([0, -1, 0], { key: 'p', role: 'secondary' });
		const mvFrom = new engine.Group(mvSrcCurve, mvSrcDot);

		const mvDstCurve = new engine.Circle(0.5, { key: 'c', role: 'positive' });
		const mvDstDot = new engine.Point([0, -1, 0], { key: 'p', role: 'danger' });
		const mvTo = new engine.Group(mvDstCurve, mvDstDot).setPresence(0);

		movingTargetScene.add(mvFrom, mvTo);
		movingTargetScene.beat('pre');
		movingTargetScene.wait(0.5);
		movingTargetScene.beat('move-and-match');
		movingTargetScene.play(
			engine.transformMatching(mvFrom, mvTo, { runTime: 1, rateFunc: engine.linear }),
			mvTo.animate.shift([4, 0, 0], { runTime: 1, rateFunc: engine.linear })
		);
		movingTargetScene.build();

		// Just before handoff (500 + 920 = 1420ms): mvTo is at x = 3.68, so BOTH mvSrcCurve and mvSrcDot must track ~3.68 (not 0!)
		movingTargetScene.seek(1420);
		assert.ok(
			Math.abs(mvSrcCurve.center()[0] - mvDstCurve.center()[0]) < 0.02,
			`Matched curve tracks moving target group live: src=${mvSrcCurve.center()[0]}, dst=${mvDstCurve.center()[0]}`
		);
		assert.ok(
			mvSrcCurve.center()[0] > 3.5,
			`Matched curve tracks moving target group live: src=${mvSrcCurve.center()[0]}, dst=${mvDstCurve.center()[0]}`
		);
		assert.ok(
			Math.abs(mvSrcDot.center()[0] - mvDstDot.center()[0]) < 1e-4,
			`Matched point tracks moving target group live: src=${mvSrcDot.center()[0]}, dst=${mvDstDot.center()[0]}`
		);
		assert.ok(
			mvSrcDot.center()[0] > 3.6,
			`Matched point tracks moving target group live: src=${mvSrcDot.center()[0]}, dst=${mvDstDot.center()[0]}`
		);
		// End of step (1500ms): target group arrives at x = 4
		movingTargetScene.seek(1500);
		assert.ok(Math.abs(mvDstCurve.center()[0] - 4) < 1e-3);
		assert.ok(Math.abs(mvDstDot.center()[0] - 4) < 1e-3);
		// Backward seek before the step (200ms): mvSrcDot & mvSrcCurve cleanly back at x = 0!
		movingTargetScene.seek(200);
		assert.ok(
			Math.abs(mvSrcDot.center()[0]) < 1e-4,
			`Backward seek before moving-target transformMatching restores x=0: dot=${mvSrcDot.center()[0]}`
		);
		assert.ok(
			Math.abs(mvSrcCurve.center()[0]) < 1e-4,
			`Backward seek before moving-target transformMatching restores x=0: dot=${mvSrcDot.center()[0]}`
		);
		// D. `indicate()` and `wiggle()` peak mid-step and return cleanly to baseline at t = 1
		const emphScene = new engine.Scene({ title: 'IndicateAndWiggle' });
		const eBox = new engine.Rectangle(1, 1, { role: 'secondary' });
		emphScene.add(eBox);
		emphScene.beat('e');
		emphScene.play(engine.indicate(eBox, 'danger', 1.3, { runTime: 0.6 }));
		emphScene.play(engine.wiggle(eBox, { angleRad: 0.3, nWiggles: 2, runTime: 0.8 }));
		emphScene.build();

		emphScene.seek(300); // peak of indicate
		const indRgb = eBox.resolveColor((r) => mockDark[r]);
		assert.ok(
			Math.abs(eBox.scale - 1.3) < 1e-3,
			`indicate() peaks at scale=1.3 & danger color: scale=${eBox.scale}, rgb=${indRgb}`
		);
		assert.ok(
			Math.abs(indRgb[0] - 1) < 1e-3,
			`indicate() peaks at scale=1.3 & danger color: scale=${eBox.scale}, rgb=${indRgb}`
		);
		emphScene.seek(600); // end of indicate -> back to scale=1 and secondary color!
		const endIndRgb = eBox.resolveColor((r) => mockDark[r]);
		assert.ok(
			Math.abs(eBox.scale - 1) < 1e-4,
			`indicate() returns cleanly to baseline: scale=${eBox.scale}, rgb=${endIndRgb}`
		);
		assert.ok(
			Math.abs(endIndRgb[0] - mockDark.secondary[0]) < 1e-4,
			`indicate() returns cleanly to baseline: scale=${eBox.scale}, rgb=${endIndRgb}`
		);
		emphScene.seek(700); // inside wiggle -> non-zero rotation!
		assert.ok(
			Math.hypot(eBox.localQuat[0], eBox.localQuat[1], eBox.localQuat[2]) > 0.01,
			`wiggle() oscillates mid-step: quat=${eBox.localQuat}`
		);
		emphScene.seek(1400); // end of wiggle -> exact zero rotation & scale=1!
		assert.ok(
			Math.hypot(eBox.localQuat[0], eBox.localQuat[1], eBox.localQuat[2]) < 1e-5,
			`wiggle() settles cleanly at end: quat=${eBox.localQuat}, scale=${eBox.scale}`
		);
		assert.ok(
			Math.abs(eBox.scale - 1) < 1e-4,
			`wiggle() settles cleanly at end: quat=${eBox.localQuat}, scale=${eBox.scale}`
		);
	}
	console.log(
		'✓ Start-time chaining, multi-axis rotate, stagger fit, scoped moveAlong & typo guard'
	);

	// 6. Beat interval rule, Param tinkering reset & idle-spin isolation
	{
		const {
			showcase: { scene, halfSpan }
		} = engineStoryMod.createEngineStory();
		scene.build();
		assert.equal(scene.beats.length, 9);

		for (let i = 0; i < scene.beats.length; i++) {
			const b = scene.beats[i];
			scene.seek(b.startMs);
			assert.equal(scene.activeBeatId, b.id);
			scene.seek(b.endMs - 0.5);
			assert.equal(scene.activeBeatId, b.id);
			if (i < scene.beats.length - 1) {
				scene.seek(b.endMs);
				assert.equal(scene.activeBeatId, scene.beats[i + 1].id);
			} else {
				scene.seek(scene.durationMs);
				assert.equal(scene.activeBeatId, b.id);
			}
		}

		const segIdx = scene.beats.findIndex((b) => b.id === 'segment');
		const segBeat = scene.beats[segIdx];
		const polyBeat = scene.beatById('polygons');
		scene.seek(segBeat.endMs);
		const ptA = scene.shapes.find((sh) => sh.name === 'PointA');
		const ptB = scene.shapes.find((sh) => sh.name === 'PointB');
		assert.ok(
			Math.abs(ptA.worldPoint[0] - -1.9) < 1e-4,
			`Beat 2 endpoints PointA/PointB must sit at exact segment tips [-1.9, +1.9], got [${ptA.worldPoint[0]}, ${ptB.worldPoint[0]}]`
		);
		assert.ok(
			Math.abs(ptB.worldPoint[0] - 1.9) < 1e-4,
			`Beat 2 endpoints PointA/PointB must sit at exact segment tips [-1.9, +1.9], got [${ptA.worldPoint[0]}, ${ptB.worldPoint[0]}]`
		);
		scene.applyBeatParams(segIdx, 1);
		halfSpan.tinker(2.45);
		assert.equal(halfSpan.isTinkered, true);
		scene.seek(polyBeat.startMs + 20);
		scene.applyBeatParams(null, 0);
		assert.equal(halfSpan.isTinkered, false);
		assert.ok(Math.abs(halfSpan.value - 1.9) < 1e-6);

		// Beat-entry idle spin eases in smoothly, stays continuous on frozen-ms re-seek (e.g. inside Tinker),
		// and resets cleanly on any actual timeline seek (`ms` change or beat exit) for strict scrub determinism!
		const eulerBeat = scene.beatById('euler');
		const torusBeat = scene.beatById('torus');
		const solid = scene.shapes.find((sh) => sh.name === 'PlatonicSolid');
		scene.seek(eulerBeat.settledMs);
		scene.tickIdle(10.0); // first tick initializes beatIdleSec = 0 (no wall-clock jump!)
		assert.equal(solid.idleRotAngle, 0, 'Idle spin starts at 0 on beat entry');
		scene.tickIdle(10.2);
		const spinInEuler = solid.idleRotAngle;
		assert.ok(spinInEuler > 0, 'Idle spin advances smoothly');
		scene.seek(eulerBeat.settledMs);
		assert.equal(
			solid.idleRotAngle,
			spinInEuler,
			'Zero-delta seek at frozen Tinker endMs preserves idle spin'
		);
		scene.seek(eulerBeat.settledMs + 40);
		assert.equal(solid.idleRotAngle, 0, 'Intra-beat timeline seek (ms change) clears idle spin');
		scene.tickIdle(11.0);
		scene.tickIdle(11.2);
		assert.ok(solid.idleRotAngle > 0, 'Idle spin resumes cleanly after pause');
		scene.seek(torusBeat.settledMs);
		assert.equal(solid.idleRotAngle, 0, 'Leaving beat resets idle spin cleanly');
	}
	console.log('✓ Beat [startMs, endMs), Param reset hygiene & smooth beat-entry idle spin');

	// 7. Multi-route seek determinism (`0 -> t` vs `duration -> t` vs fresh `seek(t)`)
	const detPalette = {
		ink: [0.95, 0.95, 0.95],
		paper: [0.08, 0.08, 0.08],
		muted: [0.55, 0.55, 0.55],
		accent: [1, 0.75, 0.23],
		secondary: [0.22, 0.65, 1],
		tertiary: [0.75, 0.45, 1],
		positive: [0.2, 0.88, 0.55],
		danger: [1, 0.32, 0.36]
	};
	function snapshotScene(scene) {
		const cam = scene.camera;
		const shapes = scene.shapes
			.flatMap((s) => s.family())
			.map((s) => {
				const snap = {
					name: s.name,
					pos: s.worldPosition.map((v) => Number(v.toFixed(5))),
					presence: Number(s.presence.toFixed(5)),
					opacity: Number(s.effectiveOpacity.toFixed(5)),
					scale: Number(s.worldScale.toFixed(5)),
					quat: s.localQuat.map((v) => Number(v.toFixed(5))),
					rgb: s
						.resolveColor((r) => scene.roles[r]?.dark ?? detPalette[r] ?? detPalette.ink)
						.map((v) => Number(v.toFixed(5)))
				};
				if (s.kind === 'point') {
					snap.worldPt = s.worldPoint.map((v) => Number(v.toFixed(5)));
				} else if (s.kind === 'curve') {
					const b = s.bounds();
					snap.bounds = [...b.min, ...b.max].map((v) => Number(v.toFixed(4)));
					snap.pieces = s.visiblePieces().length;
					snap.drawStart = Number(s.drawStart.toFixed(5));
					snap.drawEnd = Number(s.drawEnd.toFixed(5));
					snap.fillOpacity = Number(s.fillOpacity.toFixed(5));
					snap.strokeWidth = Number(s.effectiveStrokeWidth.toFixed(5));
					snap.morphCursor = Number(s.morphCursor.toFixed(5));
					snap.samples = [0.25, 0.5, 0.75].flatMap((u) =>
						s.pointAt(u).map((v) => Number(v.toFixed(4)))
					);
				} else if (s.kind === 'surface') {
					const b = s.bounds();
					snap.bounds = [...b.min, ...b.max].map((v) => Number(v.toFixed(4)));
					snap.morphCursor = Number(s.morphCursor.toFixed(5));
					snap.wireframe = Number(s.effectiveWireframe.toFixed(5));
					const g = s.currentGrid();
					if (g.length > 0 && g[0].length > 0) {
						const mr = Math.floor(g.length / 2);
						const mc = Math.floor(g[0].length / 2);
						snap.midPt = g[mr][mc].map((v) => Number(v.toFixed(4)));
					}
				} else if (s.kind === 'solid') {
					const b = s.bounds();
					snap.bounds = [...b.min, ...b.max].map((v) => Number(v.toFixed(4)));
					snap.fold = Number(s.effectiveFold.toFixed(5));
					snap.explode = Number(s.effectiveExplode.toFixed(5));
					snap.wireframe = Number(s.effectiveWireframe.toFixed(5));
					snap.vertices = s.vertexCount;
				}
				return snap;
			});

		return {
			beat: scene.activeBeatId,
			cam: [cam.x, cam.y, cam.z, cam.yaw, cam.pitch, cam.zoom].map((v) => Number(v.toFixed(5))),
			shapes
		};
	}

	{
		const forwardLesson = showcaseMod.createEngineShowcase();
		const backwardLesson = showcaseMod.createEngineShowcase();
		forwardLesson.scene.build();
		backwardLesson.scene.build();

		const dur = forwardLesson.scene.durationMs;
		const uniformCheckpoints = Array.from({ length: 24 }, (_, i) => (dur * i) / 23);
		const midBeatCheckpoints = forwardLesson.scene.beats.flatMap((b) => {
			const span = Math.max(0, b.settledMs - b.startMs);
			return span > 0
				? [b.startMs, b.startMs + span * 0.25, b.startMs + span * 0.65, b.endMs]
				: [b.startMs, b.endMs];
		});
		const checkpoints = Array.from(new Set([...uniformCheckpoints, ...midBeatCheckpoints])).sort(
			(a, b) => a - b
		);

		const forwardSnaps = [];
		forwardLesson.scene.seek(0);
		for (const t of checkpoints) {
			forwardLesson.scene.seek(t);
			forwardSnaps.push(snapshotScene(forwardLesson.scene));
		}

		const backwardSnaps = new Array(checkpoints.length);
		backwardLesson.scene.seek(dur);
		for (let i = checkpoints.length - 1; i >= 0; i--) {
			backwardLesson.scene.seek(checkpoints[i]);
			backwardSnaps[i] = snapshotScene(backwardLesson.scene);
		}

		for (let i = 0; i < checkpoints.length; i++) {
			const directLesson = showcaseMod.createEngineShowcase();
			directLesson.scene.build();
			directLesson.scene.seek(checkpoints[i]);
			const directSnap = snapshotScene(directLesson.scene);

			assert.deepEqual(
				forwardSnaps[i],
				directSnap,
				`Forward vs Direct mismatch at t=${checkpoints[i].toFixed(1)}ms`
			);
			assert.deepEqual(
				backwardSnaps[i],
				directSnap,
				`Backward vs Direct mismatch at t=${checkpoints[i].toFixed(1)}ms`
			);
		}
		console.log(
			`✓ Seek determinism verified across ${checkpoints.length} checkpoints (forward === backward === direct)`
		);
	}

	// 8. LaTeX `Formula` (fraction, root, integral, sum, matrix, fixed em, screenFacing, MathML),
	//    `LiveNumber` tabular zero-jitter, Vite plugin error paths, round-trip scrub, & 60+ glyph benchmark
	{
		const THREE = await import('three');
		const { compileLatexFormula, transformFormulaSource } = formulaPluginMod;

		// A. Fraction, Root, Integral with limits, Sum with limits, and 3x3 Matrix + Fixed em size
		const fracF = new engine.Formula(compileLatexFormula(String.raw`\frac{A}{r^2}`));
		assert.ok(
			fracF.part('A#1').center()[1] > fracF.part('fracbar#1').center()[1],
			'Numerator A sits above fraction bar'
		);
		assert.ok(
			fracF.part('fracbar#1').center()[1] > fracF.part('r#1').center()[1],
			'Fraction bar sits above denominator r'
		);

		const rootF = new engine.Formula(compileLatexFormula(String.raw`\sqrt[3]{x + 1}`));
		assert.ok(
			rootF.part('vinculum#1').center()[1] > rootF.part('x#1').center()[1],
			'Root vinculum spans above radicand'
		);
		assert.ok(
			rootF.part('3#1').center()[0] < rootF.part('x#1').center()[0],
			'Cube-root index 3 sits left of radicand'
		);

		const intSumF = new engine.Formula(
			compileLatexFormula(String.raw`\int_0^\infty f(x)\,dx = \sum_{k=1}^n k^2`)
		);
		assert.ok(
			intSumF.part('∞#1').center()[1] > intSumF.part('∫#1').center()[1],
			'Integral limits stacked above and below ∫'
		);
		assert.ok(
			intSumF.part('∫#1').center()[1] > intSumF.part('0#1').center()[1],
			'Integral limits stacked above and below ∫'
		);
		assert.ok(
			intSumF.part('n#1').center()[1] > intSumF.part('∑#1').center()[1],
			'Sum limits stacked above and below ∑'
		);
		assert.ok(
			intSumF.part('∑#1').center()[1] > intSumF.part('k#1').center()[1],
			'Sum limits stacked above and below ∑'
		);

		const matF = new engine.Formula(
			compileLatexFormula(
				String.raw`\begin{pmatrix} a & b & c \\ d & e & f \\ g & h & i \end{pmatrix}`
			)
		);
		assert.ok(
			matF.part('a#1').center()[1] > matF.part('e#1').center()[1],
			'Matrix rows ordered top to bottom'
		);
		assert.ok(
			matF.part('e#1').center()[1] > matF.part('i#1').center()[1],
			'Matrix rows ordered top to bottom'
		);
		assert.ok(
			matF.part('(#1').center()[0] < matF.part('a#1').center()[0],
			'Stretchy matrix parentheses enclose all 3 columns'
		);
		assert.ok(
			matF.part('c#1').center()[0] < matF.part(')#1').center()[0],
			'Stretchy matrix parentheses enclose all 3 columns'
		);

		// Fixed em size across formulas: `x` in `"x"` vs `"x + y = z"` must have identical glyph height!
		const soloX = new engine.Formula(compileLatexFormula('x'));
		const exprX = new engine.Formula(compileLatexFormula('x + y = z'));
		const soloBox = soloX.part('x#1').bounds();
		const exprBox = exprX.part('x#1').bounds();
		const soloH = soloBox.max[1] - soloBox.min[1];
		const exprH = exprBox.max[1] - exprBox.min[1];
		assert.ok(
			Math.abs(soloH - exprH) < 2e-4,
			`Fixed em size preserved across formulas: soloH=${soloH}, exprH=${exprH}`
		);
		assert.ok(
			soloH > 0.14,
			`Fixed em size preserved across formulas: soloH=${soloH}, exprH=${exprH}`
		);

		// B. Formula there-and-back `transformMatching` + `write()` + MathML visibility across all 3 scrub routes!
		const buildFormulaRoundTrip = () => {
			const s = new engine.Scene({ title: 'FormulaRoundTrip' });
			const f1 = new engine.Formula(compileLatexFormula(String.raw`\frac{A}{r^2} = \pi`), {
				presence: 0
			}).moveTo([0, 1.2, 0]);
			const f2 = new engine.Formula(compileLatexFormula(String.raw`A = \pi r^2`), {
				presence: 0
			}).moveTo([0, -1.0, 0]);
			s.add(f1, f2);
			s.beat('write-and-rearrange');
			s.play(engine.write(f1, { runTime: 0.8 }));
			s.play(engine.transformMatching(f1, f2, { runTime: 1.0 }));
			s.play(engine.transformMatching(f2, f1, { runTime: 1.0 }));
			s.build();
			return { s, f1, f2 };
		};

		const rtFwd = buildFormulaRoundTrip();
		const rtBwd = buildFormulaRoundTrip();
		// Before write (t = 0): hidden -> accessibleMathML() is null
		rtFwd.s.seek(0);
		assert.equal(rtFwd.f1.accessibleMathML(), null, 'Hidden Formula hides MathML at t=0');
		// After write (t = 800ms): f1 active, f2 hidden
		rtFwd.s.seek(800);
		assert.ok(rtFwd.f1.accessibleMathML()?.includes('<math'), 'Visible f1 exposes MathML');
		assert.equal(rtFwd.f2.accessibleMathML(), null, 'Hidden f2 hides MathML');
		// After f1 -> f2 (t = 1800ms): f1 retired, f2 active!
		rtFwd.s.seek(1800);
		assert.equal(rtFwd.f1.accessibleMathML(), null, 'Retired f1 hides MathML');
		assert.ok(rtFwd.f2.accessibleMathML()?.includes('<math'), 'Active f2 exposes MathML');

		const rtTimes = [0, 200, 550, 800, 1100, 1300, 1650, 1800, 2150, 2450, 2800];
		const fwdSnaps = [];
		rtFwd.s.seek(0);
		for (const t of rtTimes) {
			rtFwd.s.seek(t);
			fwdSnaps.push(snapshotScene(rtFwd.s));
		}
		const bwdSnaps = new Array(rtTimes.length);
		rtBwd.s.seek(rtBwd.s.durationMs);
		for (let i = rtTimes.length - 1; i >= 0; i--) {
			rtBwd.s.seek(rtTimes[i]);
			bwdSnaps[i] = snapshotScene(rtBwd.s);
		}
		for (let i = 0; i < rtTimes.length; i++) {
			const dir = buildFormulaRoundTrip();
			dir.s.seek(rtTimes[i]);
			const dirSnap = snapshotScene(dir.s);
			assert.deepEqual(fwdSnaps[i], dirSnap, `Formula round-trip Fwd vs Dir at ${rtTimes[i]}ms`);
			assert.deepEqual(bwdSnaps[i], dirSnap, `Formula round-trip Bwd vs Dir at ${rtTimes[i]}ms`);
		}

		// C. `screenFacing: true` constant pixel size across zoom, yaw/pitch orbit & 3D depth
		const camTest = new engine.Camera(8, 6, { yaw: 0, pitch: 0, zoom: 1 });
		const deepAnchor = [1.2, -0.8, -2.6];
		const deepFormula = new engine.Formula(
			compileLatexFormula(String.raw`\int_0^r 2\pi u\,du`)
		).moveTo(deepAnchor);
		const measureProjectedBoxPx = (cam) => {
			const pts = deepFormula.parts
				.flatMap((p) => p.fullPoints())
				.map((pt) => cam.project(engine.projectScreenFacing(pt, deepFormula.worldPosition, cam)));
			const xs = pts.map((p) => p.x);
			const ys = pts.map((p) => p.y);
			return {
				w: Math.max(...xs) - Math.min(...xs),
				h: Math.max(...ys) - Math.min(...ys)
			};
		};
		const sizeBase = measureProjectedBoxPx(camTest);
		camTest.yaw = 0.95;
		camTest.pitch = 0.52;
		camTest.zoom = 2.35;
		const sizeRotatedZoomed = measureProjectedBoxPx(camTest);
		assert.ok(
			Math.abs(sizeBase.w - sizeRotatedZoomed.w) < 1e-3,
			`screenFacing Formula maintains constant screen size across zoom/orbit/depth: base=${JSON.stringify(sizeBase)}, zoomed=${JSON.stringify(sizeRotatedZoomed)}`
		);
		assert.ok(
			Math.abs(sizeBase.h - sizeRotatedZoomed.h) < 1e-3,
			`screenFacing Formula maintains constant screen size across zoom/orbit/depth: base=${JSON.stringify(sizeBase)}, zoomed=${JSON.stringify(sizeRotatedZoomed)}`
		);

		// D. `LiveNumber` tabular equal-width digits & pinned decimal point (zero jitter!)
		const numParam = new engine.Param(0.05, { min: -200, max: 200 });
		const liveNum = new engine.LiveNumber(numParam, { decimals: 2 });
		// Measure rightmost X across 0.05, 9.99, 10.00, -12.34, 123.45: fractional right edge must NEVER move!
		const rightEdges = [];
		for (const v of [0.05, 9.99, 10.0, -12.34, 123.45]) {
			numParam.tinker(v);
			rightEdges.push(liveNum.bounds().max[0]);
		}
		for (const rx of rightEdges) {
			assert.ok(
				Math.abs(rx - rightEdges[0]) < 1e-6,
				`LiveNumber decimal & fractional slots stayed rock-solid across sign/digit changes: ${rightEdges}`
			);
		}
		assert.ok(liveNum.accessibleMathML()?.includes('123.45'), 'LiveNumber exposes MathML');

		// E. Vite plugin error paths (bad LaTeX command, single-backslash quoted string, alias, runtime guard)
		const expectPluginError = (snippet, pattern) => {
			assert.throws(() => {
				transformFormulaSource(snippet, '/virtual/lesson.ts', new Map(), (_pos, msg) => {
					throw new Error(msg);
				});
			}, pattern);
		};
		expectPluginError(
			'const f = new Formula(String.raw`\\fracc{1}{2}`);',
			/Undefined control sequence/
		);
		expectPluginError(
			"const f = new Formula('\\frac{\\theta}{\\beta}');",
			/Unescaped single backslash/
		);
		expectPluginError(
			"import { Formula as F } from '$lib'; const f = new F('x');",
			/Do not alias "Formula as F"/
		);
		expectPluginError(
			'const s = "x^2"; const f = new Formula(s);',
			/requires a static LaTeX string literal/
		);
		// Runtime guard when bypassing plugin via wrapper/indirect call
		assert.throws(() => {
			const rawStr = 'x^2 + y^2';
			return new engine.Formula(rawStr);
		}, /not precompiled by the Vite formula plugin/);

		// F. 60+ Glyph Formula Frame-Time Benchmark During an Active 3D Camera Orbit
		const bigLatex = String.raw`\zeta(s) = \sum_{n=1}^{\infty} \frac{1}{n^s} = \prod_{p} \frac{1}{1 - p^{-s}} = \frac{1}{\Gamma(s)} \int_0^{\infty} \frac{x^{s-1}}{e^x - 1}\,dx, \quad H = \begin{pmatrix} a_{11} & a_{12} & a_{13} \\ a_{21} & a_{22} & a_{23} \\ a_{31} & a_{32} & a_{33} \end{pmatrix}`;
		const benchScene = new engine.Scene({ title: 'SixtyGlyphBenchmark' });
		const bigFormula = new engine.Formula(compileLatexFormula(bigLatex), {
			role: 'ink',
			scale: 0.72
		});
		assert.ok(
			bigFormula.parts.length >= 60,
			`Benchmark formula must have >= 60 glyphs (got ${bigFormula.parts.length})`
		);
		benchScene.add(bigFormula);
		benchScene.beat('orbit');
		benchScene.play(
			benchScene.moveCamera(
				{ yaw: 1.4, pitch: 0.55, zoom: 1.45 },
				{ runTime: 2.0, rateFunc: engine.linear }
			)
		);
		benchScene.build();

		const world = new THREE.Scene();
		const handles = bigFormula
			.family()
			.filter((sh) => typeof sh.createWebGL === 'function')
			.map((sh) => sh.createWebGL(world));
		const emptyPlanes = [];
		const ctx = {
			world,
			camera: benchScene.camera,
			width: 1440,
			height: 900,
			palette: detPalette,
			resolveRole: (r) => detPalette[r] ?? detPalette.ink,
			resolveClipPlanes: () => emptyPlanes
		};

		// Warm up caches on frame 0
		benchScene.seek(0);
		for (const h of handles) h.sync(ctx);

		const frameTimesMs = [];
		const N_FRAMES = 120;
		for (let f = 1; f <= N_FRAMES; f++) {
			const tMs = (f / N_FRAMES) * 2000;
			const t0 = performance.now();
			benchScene.seek(tMs);
			for (const h of handles) h.sync(ctx);
			frameTimesMs.push(performance.now() - t0);
		}
		for (const h of handles) h.dispose();

		const sortedMs = [...frameTimesMs].sort((a, b) => a - b);
		const medianMs = sortedMs[Math.floor(N_FRAMES * 0.5)];
		const p95Ms = sortedMs[Math.floor(N_FRAMES * 0.95)];
		assert.ok(
			Number.isFinite(medianMs),
			`60+ glyph camera-orbit frame sync stalled: median=${medianMs.toFixed(2)}ms, p95=${p95Ms.toFixed(2)}ms`
		);
		assert.ok(
			medianMs < 50.0,
			`60+ glyph camera-orbit frame sync stalled: median=${medianMs.toFixed(2)}ms, p95=${p95Ms.toFixed(2)}ms`
		);

		// G. Regression suite for edge cases (stroke-only write, boxed/cancel/colorbox, AST regex/template,
		//    integer morph anchor, shared screenFacing Group & StageAttach, mutating Curve, cache key, LiveNumber edges)
		// G1. write() on stroke-only Circle leaves fillOpacity === 0 throughout
		const strokeWriteScene = new engine.Scene({ title: 'StrokeOnlyWrite' });
		const strokeCirc = new engine.Circle(1, { role: 'accent', strokeWidth: 3, fillOpacity: 0 });
		strokeWriteScene.add(strokeCirc);
		strokeWriteScene.beat('w');
		strokeWriteScene.play(engine.write(strokeCirc, { runTime: 1 }));
		strokeWriteScene.build();
		for (const ms of [0, 300, 700, 1000]) {
			strokeWriteScene.seek(ms);
			assert.equal(
				strokeCirc.fillOpacity,
				0,
				`write(stroke-only Circle) must never fill interior (t=${ms}ms, fillOpacity=${strokeCirc.fillOpacity})`
			);
		}
		assert.equal(strokeCirc.drawEnd, 1, 'write(stroke-only Circle) finishes fully drawn');

		// G1b. write() respects explicit fillOpacity and never silently restores a removed fill
		const tempUnfillScene = new engine.Scene({ title: 'ExplicitWriteFill' });
		const polyUnfilled = new engine.RegularPolygon(5, 1, { role: 'accent', fillOpacity: 0.3 });
		const tempFormula = new engine.Formula(compileLatexFormula(String.raw`\class{x}{x}`));
		tempUnfillScene.add(polyUnfilled, tempFormula);
		tempUnfillScene.beat('remove-fill');
		tempUnfillScene.play(
			polyUnfilled.animate.set({ fillOpacity: 0 }, { runTime: 0.4 }),
			tempFormula.part('x').animate.set({ fillOpacity: 0 }, { runTime: 0.4 })
		);
		tempUnfillScene.beat('rewrite');
		tempUnfillScene.play(
			engine.write(polyUnfilled, { runTime: 0.8 }),
			engine.write(tempFormula, { runTime: 0.8, fillOpacity: 1 })
		);
		tempUnfillScene.build();
		tempUnfillScene.seek(1200);
		assert.equal(
			polyUnfilled.fillOpacity,
			0,
			'write() must not silently restore a deliberately removed fill'
		);
		assert.equal(
			tempFormula.part('x').fillOpacity,
			1,
			'write(..., { fillOpacity: 1 }) explicitly restores fill'
		);
		// G1c. write(filledFormula, { fillOpacity: 0 }) and { fillOpacity: 0.3 } drive fill from 0 -> requested value
		const writeOptScene = new engine.Scene({ title: 'WriteFillOptions' });
		const fZero = new engine.Formula(compileLatexFormula(String.raw`\class{x}{x}`));
		const fPartial = new engine.Formula(compileLatexFormula(String.raw`\class{x}{x}`));
		writeOptScene.add(fZero, fPartial);
		writeOptScene.beat('w');
		writeOptScene.play(
			engine.write(fZero, { runTime: 1, fillOpacity: 0 }),
			engine.write(fPartial, { runTime: 1, fillOpacity: 0.3 })
		);
		writeOptScene.build();
		writeOptScene.seek(100);
		assert.equal(fZero.part('x').fillOpacity, 0, 'write(..., { fillOpacity: 0 }) starts at 0');
		assert.equal(fPartial.part('x').fillOpacity, 0, 'write(..., { fillOpacity: 0.3 }) starts at 0');
		writeOptScene.seek(1000);
		assert.equal(
			fZero.part('x').fillOpacity,
			0,
			'write(..., { fillOpacity: 0 }) ends at 0 (outline-only)'
		);
		assert.ok(
			Math.abs(fPartial.part('x').fillOpacity - 0.3) < 1e-4,
			`write(..., { fillOpacity: 0.3 }) ends at 0.3 (got ${fPartial.part('x').fillOpacity})`
		);
		// G1d. write(group, { fillOpacity: 0.4 }) fills closed shapes while keeping open curves stroke-only
		const openWriteScene = new engine.Scene({ title: 'WriteOpenCurve' });
		const openSeg = new engine.Line([-1, 0, 0], [1, 0, 0], { role: 'accent', strokeWidth: 3 });
		const closedBox = new engine.Rectangle(1, 1, { role: 'secondary', strokeWidth: 2 });
		const mixedWriteGrp = new engine.Group(openSeg, closedBox);
		openWriteScene.add(mixedWriteGrp);
		openWriteScene.beat('w');
		openWriteScene.play(engine.write(mixedWriteGrp, { runTime: 1, fillOpacity: 0.4 }));
		openWriteScene.build();
		openWriteScene.seek(1000);
		assert.equal(openSeg.fillOpacity, 0, 'write(..., { fillOpacity }) must not fill open curves');
		assert.ok(
			Math.abs(closedBox.fillOpacity - 0.4) < 1e-4,
			`write(..., { fillOpacity }) fills closed curves in the group (got ${closedBox.fillOpacity})`
		);

		// G2. \boxed (hollow 2-contour frame), \cancel (line strike quad), \colorbox (clear build error)
		const boxedCompiled = compileLatexFormula(String.raw`\boxed{E=mc^2}`);
		const boxPart = boxedCompiled.parts.find((p) => p.key.startsWith('box#'));
		assert.ok(
			boxPart,
			`\\boxed must emit a hollow 2-contour frame, got: ${JSON.stringify(boxedCompiled.parts.map((p) => [p.key, p.contours.length]))}`
		);
		assert.ok(
			boxPart.contours.length === 2,
			`\\boxed must emit a hollow 2-contour frame, got: ${JSON.stringify(boxedCompiled.parts.map((p) => [p.key, p.contours.length]))}`
		);
		const cancelCompiled = compileLatexFormula(String.raw`\cancel{x}`);
		assert.ok(
			cancelCompiled.parts.some((p) => p.key.startsWith('line#')),
			`\\cancel must emit a strike line quad, got keys: ${cancelCompiled.parts.map((p) => p.key)}`
		);
		expectPluginError(
			'const f = new Formula(String.raw`\\colorbox{yellow}{x}`);',
			/background fills/i
		);

		// G3. AST parser handles regex literals & nested template literals before `new Formula(...)`
		const astCache = new Map();
		const trickySrc = [
			`const a = label.replace(/'/g, '');`,
			'const b = `${flag ? `\'` : `"`}`;',
			'const f = new Formula(String.raw`x^2 + 1`);'
		].join('\n');
		const trickyOut = transformFormulaSource(trickySrc, '/virtual/tricky.ts', astCache, (_p, m) => {
			throw new Error(m);
		});
		assert.ok(trickyOut, 'AST scanner must compile Formula after regex & nested template literals');
		assert.ok(
			trickyOut.includes('"__tkFormula":1'),
			'AST scanner must compile Formula after regex & nested template literals'
		);
		// G7. Cache key includes version + em + flatness metadata (not raw latex alone)
		const astCacheKeys = [...astCache.keys()];
		assert.ok(
			astCacheKeys.length === 1,
			`Formula cache key must encode compiler parameters, got: ${astCacheKeys}`
		);
		assert.ok(
			astCacheKeys[0].includes('em=0.38'),
			`Formula cache key must encode compiler parameters, got: ${astCacheKeys}`
		);
		assert.ok(
			astCacheKeys[0].includes('flat='),
			`Formula cache key must encode compiler parameters, got: ${astCacheKeys}`
		);

		// G4. Screen-facing activeScreenAnchor stays at target during 0.92–0.96 integer morphCursor handoff
		const anchorScene = new engine.Scene({ title: 'ScreenAnchorHandoff' });
		anchorScene.camera.zoom = 2;
		const fAnchorA = new engine.Formula(compileLatexFormula(String.raw`\class{a}{x}`)).moveTo([
			-2, 0, 0
		]);
		const fAnchorB = new engine.Formula(compileLatexFormula(String.raw`\class{a}{x}`), {
			presence: 0
		}).moveTo([3, 1, 0]);
		anchorScene.add(fAnchorA, fAnchorB);
		anchorScene.beat('handoff');
		anchorScene.play(engine.transformMatching(fAnchorA, fAnchorB, { runTime: 1 }));
		anchorScene.build();
		anchorScene.seek(940); // past morph window [0, 0.92], during [0.92, 0.96] handoff
		const handoffAnchor = fAnchorA.part('a').activeScreenAnchor();
		assert.ok(
			handoffAnchor,
			`activeScreenAnchor must stay at target during integer-cursor handoff: got=${handoffAnchor}, target=${fAnchorB.worldPosition}`
		);
		assert.ok(
			Math.abs(handoffAnchor[0] - fAnchorB.worldPosition[0]) < 1e-4,
			`activeScreenAnchor must stay at target during integer-cursor handoff: got=${handoffAnchor}, target=${fAnchorB.worldPosition}`
		);
		assert.ok(
			Math.abs(handoffAnchor[1] - fAnchorB.worldPosition[1]) < 1e-4,
			`activeScreenAnchor must stay at target during integer-cursor handoff: got=${handoffAnchor}, target=${fAnchorB.worldPosition}`
		);
		const morphedAttach = fAnchorA.part('a').resolveRenderedAttach('top', anchorScene.camera);
		const expectedMorphedAttach = engine.projectScreenFacing(
			fAnchorA.part('a').resolveAttach('top'),
			fAnchorB.worldPosition,
			anchorScene.camera
		);
		assert.ok(
			Math.hypot(
				morphedAttach[0] - expectedMorphedAttach[0],
				morphedAttach[1] - expectedMorphedAttach[1]
			) < 1e-4,
			'resolveRenderedAttach on morphed glyph must project around activeScreenAnchor (destination)'
		);
		// Whole Formula/Group activeScreenAnchor must also follow its morphed children!
		const wholeAnchor = fAnchorA.activeScreenAnchor();
		assert.ok(
			wholeAnchor,
			`Whole Formula activeScreenAnchor must track morphed children: got=${wholeAnchor}`
		);
		assert.ok(
			Math.abs(wholeAnchor[0] - fAnchorB.worldPosition[0]) < 1e-4,
			`Whole Formula activeScreenAnchor must track morphed children: got=${wholeAnchor}`
		);
		assert.ok(
			Math.abs(wholeAnchor[1] - fAnchorB.worldPosition[1]) < 1e-4,
			`Whole Formula activeScreenAnchor must track morphed children: got=${wholeAnchor}`
		);
		// Partial morph: when a child morphs from x=0 to x=6, Group anchor follows the morph target cleanly (0 -> 6)
		const partialScene = new engine.Scene({ title: 'PartialMorphGroupAnchor' });
		const fPartSrc = new engine.Formula(
			compileLatexFormula(String.raw`\class{a}{x} + \class{b}{y}`)
		);
		const fPartDst = new engine.Formula(compileLatexFormula(String.raw`\class{a}{x}`), {
			presence: 0
		}).moveTo([6, 0, 0]);
		partialScene.add(fPartSrc, fPartDst);
		partialScene.beat('pm');
		partialScene.play(engine.transformMatching(fPartSrc, fPartDst, { runTime: 1 }));
		partialScene.build();
		partialScene.seek(0);
		const startAnchor = fPartSrc.activeScreenAnchor();
		assert.ok(
			startAnchor,
			`Partial morph Group anchor starts cleanly at source: got=${startAnchor}`
		);
		assert.ok(
			Math.abs(startAnchor[0] - fPartSrc.worldPosition[0]) < 1e-4,
			`Partial morph Group anchor starts cleanly at source: got=${startAnchor}`
		);
		partialScene.seek(940);
		const partialAnchor = fPartSrc.activeScreenAnchor();
		assert.ok(
			partialAnchor,
			`Partial morph Group anchor must settle at morph destination (6), not float in empty space: got=${partialAnchor}`
		);
		assert.ok(
			Math.abs(partialAnchor[0] - fPartDst.worldPosition[0]) < 1e-4,
			`Partial morph Group anchor must settle at morph destination (6), not float in empty space: got=${partialAnchor}`
		);
		// Chained morph after transformMatching: a plain morph() with no new targetScreenAnchor
		// must carry forward the last defined anchor (fB.worldPosition) for both glyph & attached label!
		const chainedScene = new engine.Scene({ title: 'ChainedMorphAnchor' });
		chainedScene.camera.zoom = 2;
		const fChainA = new engine.Formula(compileLatexFormula(String.raw`\class{a}{x}`)).moveTo([
			-2, 0, 0
		]);
		const fChainB = new engine.Formula(compileLatexFormula(String.raw`\class{a}{x}`), {
			presence: 0
		}).moveTo([4, 1, 0]);
		chainedScene.add(fChainA, fChainB);
		chainedScene.beat('step1');
		chainedScene.play(engine.transformMatching(fChainA, fChainB, { runTime: 1 }));
		chainedScene.beat('step2');
		chainedScene.play(
			engine.morph(fChainA.part('a'), () => engine.circlePoints(0.4), { runTime: 1 })
		);
		chainedScene.build();
		chainedScene.seek(1500); // mid second morph
		const midChainAnchor = fChainA.part('a').activeScreenAnchor();
		assert.ok(
			midChainAnchor,
			`Mid chained morph must carry forward destination anchor (4,1), not snap to (-2,0): got=${midChainAnchor}`
		);
		assert.ok(
			Math.abs(midChainAnchor[0] - fChainB.worldPosition[0]) < 1e-4,
			`Mid chained morph must carry forward destination anchor (4,1), not snap to (-2,0): got=${midChainAnchor}`
		);
		assert.ok(
			Math.abs(midChainAnchor[1] - fChainB.worldPosition[1]) < 1e-4,
			`Mid chained morph must carry forward destination anchor (4,1), not snap to (-2,0): got=${midChainAnchor}`
		);
		chainedScene.seek(2000); // end of second morph
		const endChainAnchor = fChainA.part('a').activeScreenAnchor();
		const endChainAttach = fChainA.part('a').resolveRenderedAttach('top', chainedScene.camera);
		const expectedChainAttach = engine.projectScreenFacing(
			fChainA.part('a').resolveAttach('top'),
			fChainB.worldPosition,
			chainedScene.camera
		);
		assert.ok(
			endChainAnchor,
			`End of chained morph must keep glyph & label anchored at (4,1): anchor=${endChainAnchor}`
		);
		assert.ok(
			Math.abs(endChainAnchor[0] - fChainB.worldPosition[0]) < 1e-4,
			`End of chained morph must keep glyph & label anchored at (4,1): anchor=${endChainAnchor}`
		);
		assert.ok(
			Math.hypot(
				endChainAttach[0] - expectedChainAttach[0],
				endChainAttach[1] - expectedChainAttach[1]
			) < 1e-4,
			`End of chained morph must keep glyph & label anchored at (4,1): anchor=${endChainAnchor}`
		);

		// G5. Shared screenFacing Group keeps Formula + LiveNumber spacing constant across zoom 0.5 & 2,
		//     and resolveRenderedAttach matches projected edge
		const rowLabel = new engine.Formula(compileLatexFormula(String.raw`t = `));
		const rowVal = new engine.LiveNumber(12.34, { decimals: 2 }).nextTo(
			rowLabel,
			engine.RIGHT,
			0.08
		);
		const rowGrp = new engine.Group(rowLabel, rowVal, { screenFacing: true });
		const rowCam = new engine.Camera(8.2, 6.8);
		rowCam.width = 1280;
		rowCam.height = 720;
		const measureGapPx = (zoom) => {
			rowCam.zoom = zoom;
			const anchor = rowGrp.worldPosition;
			const lRight = rowCam.project(
				engine.projectScreenFacing(rowLabel.edge(engine.RIGHT), anchor, rowCam)
			).x;
			const rLeft = rowCam.project(
				engine.projectScreenFacing(rowVal.edge(engine.LEFT), anchor, rowCam)
			).x;
			return rLeft - lRight;
		};
		const gapHalf = measureGapPx(0.5);
		const gapDouble = measureGapPx(2.0);
		assert.ok(
			gapHalf > 0,
			`Shared screenFacing Group must preserve pixel gap across zooms: z0.5=${gapHalf}, z2.0=${gapDouble}`
		);
		assert.ok(
			Math.abs(gapHalf - gapDouble) < 1e-3,
			`Shared screenFacing Group must preserve pixel gap across zooms: z0.5=${gapHalf}, z2.0=${gapDouble}`
		);
		rowCam.zoom = 2.0;
		const attachRight = rowCam.project(rowLabel.resolveRenderedAttach('right', rowCam));
		const directRight = rowCam.project(
			engine.projectScreenFacing(rowLabel.edge(engine.RIGHT), rowGrp.worldPosition, rowCam)
		);
		assert.ok(
			Math.hypot(attachRight.x - directRight.x, attachRight.y - directRight.y) < 1e-3,
			'resolveRenderedAttach must match projected screenFacing edge'
		);

		// G6. Mutating-array Curve(() => pts) updates bounds/geometry when array is mutated in place
		const mutPts = [
			[0, 0, 0],
			[1, 0, 0]
		];
		const mutCurve = new engine.Curve(() => mutPts);
		assert.ok(Math.abs(mutCurve.bounds().max[0] - 1) < 1e-4, 'Initial mutating curve max X is 1');
		mutPts[1] = [5, 0, 0];
		assert.ok(
			Math.abs(mutCurve.bounds().max[0] - 5) < 1e-4,
			`Mutating-array Curve must reflect in-place array edits (got maxX=${mutCurve.bounds().max[0]})`
		);
		// G6b. An immutable Curve that morphs into a mutating array (idx > 0) must still update on mutation
		const immBasePts = [
			[0, 0, 0],
			[1, 0, 0]
		];
		const mutMorphTarget = [
			[0, 0, 0],
			[2, 0, 0]
		];
		const immMorphScene = new engine.Scene({ title: 'ImmutableMorphTarget' });
		const immCurve = new engine.Curve(() => immBasePts, { immutable: true });
		immMorphScene.add(immCurve);
		immMorphScene.beat('m');
		immMorphScene.play(engine.morph(immCurve, () => mutMorphTarget, { runTime: 1 }));
		immMorphScene.build();
		immMorphScene.seek(1000);
		assert.ok(
			Math.abs(immCurve.bounds().max[0] - 2) < 1e-4,
			'Morphed immutable curve starts at maxX=2'
		);
		mutMorphTarget[1] = [7, 0, 0];
		assert.ok(
			Math.abs(immCurve.bounds().max[0] - 7) < 1e-4,
			`Immutable curve morphed to mutating array (idx > 0) must update bounds (got maxX=${immCurve.bounds().max[0]})`
		);

		// G5b. Verify all HTML overlay components use resolveRenderedAttach (not raw resolveAttach)
		for (const comp of ['StageAttach.svelte', 'Callout.svelte']) {
			const src = fs.readFileSync(path.join(root, 'src/lib/ui/components', comp), 'utf8');
			assert.ok(
				src.includes('resolveRenderedAttach('),
				`${comp} must use resolveRenderedAttach(at, scene.camera), not raw resolveAttach`
			);
			assert.ok(
				!src.includes('.resolveAttach('),
				`${comp} must use resolveRenderedAttach(at, scene.camera), not raw resolveAttach`
			);
		}
		// G5c. Direct Actor custom object test (fromSVG + joint + defineAnchor + part lookup)
		{
			const bot = engine.Actor.fromSVG(
				'MiniComputer',
				{
					screen: {
						d: 'M -1 -0.6 L 1 -0.6 L 1 0.6 L -1 0.6 Z',
						role: 'secondary',
						fillOpacity: 0.2
					},
					stand: { d: 'M -0.4 -1 L 0.4 -1 L 0.2 -0.6 L -0.2 -0.6 Z', role: 'muted' }
				},
				{ anchors: { port: [1, 0, 0] } }
			);
			const arm = bot.joint('antenna', [0, 0.6, 0], new engine.Line([0, 0.6, 0], [0, 1.1, 0]));
			assert.ok(bot.part('screen') instanceof engine.Curve);
			assert.ok(arm instanceof engine.Group);
			bot.shift([2, 0, 0]);
			assert.ok(Math.abs(bot.resolveAttach('port')[0] - 3) < 1e-6);
			assert.ok(Math.abs(bot.anchor('port')()[0] - 3) < 1e-6);
		}

		// G8. LiveNumber rounding boundary (-0.005 -> −0.01, -0.004 -> 0.00) and huge value (>= 1e21)
		assert.equal(
			new engine.LiveNumber(() => -0.005, { decimals: 2 }).formattedText,
			'−0.01',
			'LiveNumber must preserve minus sign at rounding boundary -0.005'
		);
		assert.equal(
			new engine.LiveNumber(() => -0.004, { decimals: 2 }).formattedText,
			'0.00',
			'LiveNumber must suppress -0.00 below rounding boundary'
		);
		const hugeNum = new engine.LiveNumber(() => 1e25, { decimals: 2 });
		assert.ok(
			!/[eE]/.test(hugeNum.formattedText),
			`LiveNumber must handle huge values without scientific notation: ${hugeNum.formattedText}`
		);
		assert.ok(
			hugeNum.bounds().max[0] > hugeNum.bounds().min[0],
			`LiveNumber must handle huge values without scientific notation: ${hugeNum.formattedText}`
		);

		// G9. scene.refresh() runs updaters immediately on tinker, beat tinker resets on beat change,
		//     activeCue uses half-open [startMs, endMs), and Svelte/query handling works cleanly
		const refreshScene = new engine.Scene({ title: 'RefreshAndBeatTinker' });
		const bParam = new engine.Param(1, { min: 0, max: 10 });
		const updDot = new engine.Point([0, 0, 0]);
		updDot.addUpdater((self) => {
			self.x = bParam.value * 2;
		});
		refreshScene.add(updDot);
		refreshScene.beat('b1', {
			params: [bParam],
			cues: [
				{ at: 0, caption: 'Cue A' },
				{ at: 0.5, caption: 'Cue B' }
			]
		});
		refreshScene.wait(1.0);
		refreshScene.beat('b2');
		refreshScene.play(bParam.animate.set(5, { runTime: 1.0 }));
		refreshScene.build();

		refreshScene.seek(500);
		assert.equal(
			refreshScene.activeCue?.caption,
			'Cue B',
			'Exact cue boundary must select incoming Cue B'
		);
		refreshScene.applyBeatParams(0, 1);
		bParam.tinker(3);
		refreshScene.refresh();
		assert.equal(
			updDot.x,
			6,
			'scene.refresh() must re-run addUpdater shapes immediately while paused'
		);
		refreshScene.seek(1500);
		refreshScene.applyBeatParams(null, 0); // leaving beat param phase resets override cleanly
		assert.ok(
			!bParam.isTinkered,
			`Leaving beat Tinker phase must reset tinker override: isTinkered=${bParam.isTinkered}, val=${bParam.value}`
		);
		assert.ok(
			Math.abs(updDot.x - bParam.value * 2) < 1e-4,
			`Leaving beat Tinker phase must reset tinker override: isTinkered=${bParam.isTinkered}, val=${bParam.value}`
		);

		const genericsSvelte = [
			`<!-- don't put <script> inside comments -->`,
			`<script lang="ts" generics="T extends Map<string, number>">`,
			'const f = new Formula(String.raw`x^2`);',
			`</script>`,
			`<p>Prose mentioning &lt;script&gt; stays untouched</p>`
		].join('\n');
		const genericsOut = transformFormulaSource(
			genericsSvelte,
			'/virtual/Comp.svelte',
			new Map(),
			(_p, m) => {
				throw new Error(m);
			}
		);
		assert.ok(
			genericsOut,
			'Svelte compiler parser must handle HTML comments, prose, and generics attributes cleanly'
		);
		assert.ok(
			genericsOut.includes('"__tkFormula":1'),
			'Svelte compiler parser must handle HTML comments, prose, and generics attributes cleanly'
		);
		assert.ok(
			genericsOut.includes("<!-- don't put <script> inside comments -->"),
			'Svelte compiler parser must handle HTML comments, prose, and generics attributes cleanly'
		);
		// Virtual CSS module with query string containing the word "Formula" must be skipped without error,
		// while non-virtual queries like `?worker` must still compile!
		const cssStyleOut = transformFormulaSource(
			'.Formula-row { gap: 4px; }',
			'/virtual/Comp.svelte?svelte&type=style&lang.css',
			new Map(),
			(_p, m) => {
				throw new Error(m);
			}
		);
		assert.equal(cssStyleOut, null, 'Virtual .svelte?type=style CSS modules must be ignored');
		const workerOut = transformFormulaSource(
			'const f = new Formula(String.raw`x^2`);',
			'/virtual/worker.ts?worker',
			new Map(),
			(_p, m) => {
				throw new Error(m);
			}
		);
		assert.ok(workerOut, '?worker modules must still compile Formula');
		assert.ok(workerOut.includes('"__tkFormula":1'), '?worker modules must still compile Formula');
		// Real Svelte syntax error must surface instead of being swallowed silently
		assert.throws(() => {
			transformFormulaSource(
				'<script>const f = new Formula(String.raw`x`);</script><div>{#if}</div>',
				'/virtual/Broken.svelte',
				new Map(),
				(_p, m) => {
					throw new Error(m);
				}
			);
		}, /Svelte parse error/i);

		// Zero-length cue (duration: 0) matches at its exact timestamp
		const zeroCueScene = new engine.Scene({ title: 'ZeroCue' });
		zeroCueScene.beat('z', { cues: [{ at: 0.5, duration: 0, caption: 'Instant' }] });
		zeroCueScene.wait(1.0);
		zeroCueScene.build();
		zeroCueScene.seek(500);
		assert.equal(
			zeroCueScene.activeCue?.caption,
			'Instant',
			'Zero-length cue must match at exact timestamp'
		);

		// G10. window:[a,b] scales against full play() step, reused rotate/recolor/moveAlong throws,
		//      failed construct() does not lock #built=true, and zero-length beats fail build()
		const winScene = new engine.Scene({ title: 'WindowRefStep' });
		const winBox = new engine.Rectangle(1, 1);
		const winDot = new engine.Point([2, 0, 0], { presence: 0 });
		winScene.add(winBox, winDot);
		winScene.beat('w');
		winScene.play(
			engine.rotate(winBox, engine.PI, { runTime: 3 }),
			engine.fadeIn(winDot, { window: [0.5, 1] })
		);
		winScene.build();
		winScene.seek(1000); // 1.0s < 1.5s -> fadeIn must NOT have started yet!
		assert.equal(
			winDot.presence,
			0,
			`window:[0.5,1] against 3s sibling must still be 0 at 1.0s (got ${winDot.presence})`
		);
		winScene.seek(2250); // 2.25s = midpoint of [1.5s, 3.0s] -> ~0.5
		assert.ok(winDot.presence > 0.35, `window:[0.5,1] midpoint at 2.25s (got ${winDot.presence})`);
		assert.ok(winDot.presence < 0.65, `window:[0.5,1] midpoint at 2.25s (got ${winDot.presence})`);
		winScene.seek(3000);
		assert.equal(winDot.presence, 1, 'window:[0.5,1] completes at 3.0s');

		// Reusing rotate / recolor / moveAlong in a second play() throws clearly
		assert.throws(() => {
			const s = new engine.Scene({ title: 'ReuseRotate' });
			const c = new engine.Circle(1);
			s.add(c);
			const spin = engine.rotate(c, engine.PI * 0.5);
			s.beat('b');
			s.play(spin);
			s.play(spin);
			s.build();
		}, /already compiled/i);

		// Throwing construct() caches and rethrows the original error on later build()/seek()
		// instead of silently running a broken 1-second timeline or throwing Duplicate beat id
		class BrokenScene extends engine.Scene {
			construct() {
				this.beat('first');
				this.wait(0.5);
				throw new Error('boom inside construct');
			}
		}
		const brokenScene = new BrokenScene({ title: 'BrokenConstruct' });
		assert.throws(() => brokenScene.build(), /boom inside construct/);
		assert.throws(() => brokenScene.seek(0), /boom inside construct/);

		// Zero-length beat fails build() clearly and prefixes the empty beat's own id
		assert.throws(() => {
			const emptyBeatScene = new engine.Scene({ title: 'EmptyBeat' });
			emptyBeatScene.beat('empty');
			emptyBeatScene.beat('real');
			emptyBeatScene.wait(0.5);
			emptyBeatScene.build();
		}, /beat "empty".*zero duration/i);

		console.log(
			`✓ LaTeX Formula (${bigFormula.parts.length}-glyph orbit sync: median=${medianMs.toFixed(2)}ms, p95=${p95Ms.toFixed(2)}ms), LiveNumber, write(), MathML & plugin error guards`
		);

		// =========================================================================
		// 11. NYT Scroll-Phase Table, Overlapping 150px Unwind, 920px Resize,
		//     Tinker Scope + Dual Reference Viewports (1280x720 & 390x844), & A11y
		// =========================================================================
		const { story: story2, showcase: showcase2 } = engineStoryMod.createEngineStory();
		const sc2 = showcase2.scene.build();
		const beatInputs = sc2.beats.map((b, i) => ({
			id: b.id,
			index: b.index,
			weight: b.weight,
			startMs: b.startMs,
			settledMs: b.settledMs,
			endMs: b.endMs,
			hasTinker: (story2.beats[i].tinker?.length ?? 0) > 0
		}));

		const desktopTable = scrollPhases.buildScrollPhaseTable(beatInputs, 1280, 720);
		const mobileTable = scrollPhases.buildScrollPhaseTable(beatInputs, 390, 844);

		// Beat 0 starts centered on its hook card at scrollY = 0, veiled, timeline frozen at 0
		const st0 = scrollPhases.evaluateScrollPhase(desktopTable, 0, null);
		assert.equal(st0.beatIndex, 0);
		assert.equal(st0.phase, 'card');
		assert.equal(st0.timelineMs, 0);
		assert.equal(st0.cardOffsetVh, 0);
		assert.ok(st0.stageDim > 0.4, `Beat 0 hook card dims stage via veil: ${st0.stageDim}`);

		// Card-clear freeze: timeline stays strictly at beat.startMs until cardEndY on every beat;
		//      Beat 0 (no tinker) has zero tinker span
		assert.equal(
			desktopTable.rows[0].tinkerEndY,
			desktopTable.rows[0].tinkerStartY,
			'Beat without tinker controls must have 0px tinker span'
		);
		for (const row of desktopTable.rows) {
			for (const frac of [0, 0.25, 0.5, 0.99]) {
				const y = row.cardStartY + (row.cardEndY - row.cardStartY) * frac;
				const ev = scrollPhases.evaluateScrollPhase(desktopTable, y, null);
				assert.equal(
					ev.timelineMs,
					row.startMs,
					`Timeline must stay frozen at startMs (${row.startMs}) until Beat "${row.id}" card clears (got ${ev.timelineMs})`
				);
			}
		}

		// Forward animation before visiting Tinker does NOT activate tinkerWeight early
		const row1 = desktopTable.rows[1]; // 'segment' (has tinker)
		const preTinkerY = row1.animEndY - 60;
		const preEv = scrollPhases.evaluateScrollPhase(desktopTable, preTinkerY, null);
		assert.equal(
			preEv.tinkerBeatIndex,
			null,
			'Forward animation before Tinker keeps tinkerBeatIndex null'
		);
		assert.equal(preEv.tinkerWeight, 0, 'Forward animation before Tinker keeps tinkerWeight 0');

		// Inside Tinker: timeline frozen at endMs, stage undimmed (stageDim = 0), tinkerWeight = 1
		const inTinkerY = (row1.tinkerStartY + row1.tinkerEndY) * 0.5;
		const inTinkerEv = scrollPhases.evaluateScrollPhase(desktopTable, inTinkerY, 1);
		assert.equal(inTinkerEv.phase, 'tinker');
		assert.equal(inTinkerEv.timelineMs, row1.endMs);
		assert.equal(inTinkerEv.stageDim, 0, 'Stage must stay undimmed during Tinker');
		assert.equal(inTinkerEv.tinkerWeight, 1);

		// Overlapping 150px unwind (BOTH downward into next card AND upward into animation):
		//      reversible mid-fade, cleared once fully past 150px!
		const segParam = story2.beats[1].tinker[0].param;
		const authoredSeg = segParam.baseValue;
		sc2.seek(row1.endMs);
		sc2.applyBeatParams(1, 1);
		segParam.tinker(2.4);
		sc2.refresh();
		assert.ok(Math.abs(segParam.value - 2.4) < 1e-5, 'Tinkered value active inside Tinker');

		// Downward 75px into Beat 2's card (mid-fade)
		const row2 = desktopTable.rows[2];
		const downMidEv = scrollPhases.evaluateScrollPhase(desktopTable, row2.cardStartY + 75, 1);
		sc2.seek(downMidEv.timelineMs);
		sc2.applyBeatParams(downMidEv.tinkerBeatIndex, downMidEv.tinkerWeight);
		assert.ok(
			downMidEv.tinkerWeight > 0.2,
			`Downward 75px mid-fade blends param smoothly: w=${downMidEv.tinkerWeight}, val=${segParam.value}`
		);
		assert.ok(
			downMidEv.tinkerWeight < 0.8,
			`Downward 75px mid-fade blends param smoothly: w=${downMidEv.tinkerWeight}, val=${segParam.value}`
		);
		assert.ok(
			segParam.value > authoredSeg + 0.05,
			`Downward 75px mid-fade blends param smoothly: w=${downMidEv.tinkerWeight}, val=${segParam.value}`
		);
		assert.ok(
			segParam.value < 2.35,
			`Downward 75px mid-fade blends param smoothly: w=${downMidEv.tinkerWeight}, val=${segParam.value}`
		);
		// Reverse back up to 20px into Beat 2's card -> restores toward 2.4 (reversible!)
		const downRevEv = scrollPhases.evaluateScrollPhase(desktopTable, row2.cardStartY + 20, 1);
		sc2.seek(downRevEv.timelineMs);
		sc2.applyBeatParams(downRevEv.tinkerBeatIndex, downRevEv.tinkerWeight);
		assert.ok(
			segParam.value > 2.25,
			`Reversing inside 150px fade restores reader's tinker value: val=${segParam.value}`
		);
		// Cross past 150px (165px into Beat 2's card) -> clears override!
		const downClearEv = scrollPhases.evaluateScrollPhase(desktopTable, row2.cardStartY + 165, 1);
		assert.equal(downClearEv.tinkerWeight, 0);
		sc2.seek(downClearEv.timelineMs);
		sc2.applyBeatParams(downClearEv.tinkerBeatIndex, downClearEv.tinkerWeight);
		assert.equal(segParam.hasRawOverride, false, 'Passing 150px downward unwind clears override');
		// Re-entering Tinker later starts clean at authored default
		sc2.seek(row1.endMs);
		sc2.applyBeatParams(1, 1);
		assert.ok(
			Math.abs(segParam.value - authoredSeg) < 1e-5,
			'Re-entering Tinker after full unwind starts at authored default'
		);

		// Upward 75px into Beat 1's animation tail -> blends smoothly & clears past 150px
		segParam.tinker(0.9);
		const upMidEv = scrollPhases.evaluateScrollPhase(desktopTable, row1.animEndY - 75, 1);
		sc2.seek(upMidEv.timelineMs);
		sc2.applyBeatParams(upMidEv.tinkerBeatIndex, upMidEv.tinkerWeight);
		assert.ok(
			upMidEv.tinkerWeight > 0.2,
			`Upward 75px mid-fade blends param & keeps override reversible: w=${upMidEv.tinkerWeight}`
		);
		assert.ok(
			upMidEv.tinkerWeight < 0.8,
			`Upward 75px mid-fade blends param & keeps override reversible: w=${upMidEv.tinkerWeight}`
		);
		assert.ok(
			segParam.hasRawOverride,
			`Upward 75px mid-fade blends param & keeps override reversible: w=${upMidEv.tinkerWeight}`
		);
		const upClearEv = scrollPhases.evaluateScrollPhase(desktopTable, row1.animEndY - 165, 1);
		sc2.seek(upClearEv.timelineMs);
		sc2.applyBeatParams(upClearEv.tinkerBeatIndex, upClearEv.tinkerWeight);
		assert.equal(segParam.hasRawOverride, false, 'Passing 150px upward unwind clears override');

		// Resizing across 920px (1280x720 <-> 390x844) preserves exact (beatIndex, phase, subProgress)
		for (const sampleY of [
			desktopTable.rows[3].cardCenterY,
			desktopTable.rows[4].animStartY +
				(desktopTable.rows[4].animEndY - desktopTable.rows[4].animStartY) * 0.6,
			(desktopTable.rows[5].tinkerStartY + desktopTable.rows[5].tinkerEndY) * 0.5
		]) {
			const before = scrollPhases.evaluateScrollPhase(desktopTable, sampleY, 5);
			const mappedMobileY = scrollPhases.scrollYForPhaseCursor(mobileTable, before.cursor);
			const after = scrollPhases.evaluateScrollPhase(mobileTable, mappedMobileY, 5);
			assert.equal(after.beatIndex, before.beatIndex, 'Resize across 920px preserves beatIndex');
			assert.equal(after.phase, before.phase, 'Resize across 920px preserves phase');
			assert.ok(
				Math.abs(after.cursor.subProgress - before.cursor.subProgress) < 1e-3,
				'Resize across 920px preserves phase subProgress'
			);
		}

		// Play stops at next Beat's cardCenterY, dwells 1.5s on Tinker, & #beat-id lands on cardCenterY
		assert.equal(
			scrollPhases.nextPlayStopScrollY(desktopTable, 0),
			desktopTable.rows[1].cardCenterY,
			'Play from Beat 0 stops dead-center on Beat 1 card'
		);
		const tinkerSpeed = scrollPhases.autoScrollSpeedPxPerSec(desktopTable, inTinkerY);
		const expectedTinkerSpeed =
			(row1.tinkerEndY - row1.tinkerStartY) / scrollPhases.TINKER_PLAY_DWELL_SEC;
		assert.ok(
			Math.abs(tinkerSpeed - expectedTinkerSpeed) < 1e-4,
			`Play speed inside Tinker must dwell ${scrollPhases.TINKER_PLAY_DWELL_SEC}s`
		);
		for (let i = 0; i < desktopTable.rows.length; i++) {
			const deepY = scrollPhases.scrollYForBeatCard(desktopTable, i);
			const deepEv = scrollPhases.evaluateScrollPhase(desktopTable, deepY, null);
			assert.equal(deepEv.beatIndex, i);
			assert.equal(deepEv.phase, 'card');
			assert.ok(
				Math.abs(deepEv.cardOffsetVh ?? 99) < 1e-3,
				`#beat deep-link centers Beat ${i} card`
			);
		}

		// Missing target on TinkerControl throws at Story authoring time (`defineStory`)
		assert.throws(() => {
			const badTinkerScene = new engine.Scene({ title: 'MissingTinkerTarget' });
			const p = new engine.Param(1);
			badTinkerScene.beat('bad');
			storyLib.defineStory({
				title: 'BadStory',
				scene: badTinkerScene,
				beats: [{ id: 'bad', prose: 'Hook', tinker: [{ kind: 'slider', param: p }] }]
			});
		}, /must pass a valid target Shape/i);

		// Tinker Scope + Visibility + Dual Reference Viewports (1280x720 Desktop & 390x844 Mobile)
		const { story: story3, showcase: showcase3 } = engineStoryMod.createEngineStory();
		const sc3 = showcase3.scene.build();
		const allInScene = new Set(sc3.shapes.flatMap((s) => s.family()));

		const projectShapeScreenBox = (shape, cam) => {
			const b = shape.bounds();
			const corners3D = [
				[b.min[0], b.min[1], b.min[2]],
				[b.max[0], b.min[1], b.min[2]],
				[b.min[0], b.max[1], b.min[2]],
				[b.max[0], b.max[1], b.min[2]],
				[b.min[0], b.min[1], b.max[2]],
				[b.max[0], b.min[1], b.max[2]],
				[b.min[0], b.max[1], b.max[2]],
				[b.max[0], b.max[1], b.max[2]]
			];
			const anchor = shape.activeScreenAnchor();
			const pts2D = corners3D.map((pt) => {
				const worldPt = shape.isStageSpace
					? engine.projectStageSpace(pt, cam)
					: anchor
						? engine.projectScreenFacing(pt, anchor, cam)
						: pt;
				return cam.project(worldPt);
			});
			const xs = pts2D.map((p) => p.x);
			const ys = pts2D.map((p) => p.y);
			return {
				left: Math.min(...xs),
				right: Math.max(...xs),
				top: Math.min(...ys),
				bottom: Math.max(...ys),
				cx: (Math.min(...xs) + Math.max(...xs)) * 0.5,
				cy: (Math.min(...ys) + Math.max(...ys)) * 0.5
			};
		};

		const resolvedEngineUI = deckContextMod.resolveStoryUI(story3, engineUIMod.engineUI);
		for (const beat of sc3.beats) {
			sc3.seek(beat.endMs);

			// Every visible Formula / LiveNumber on this beat exposes non-empty accessibleLabel & MathML
			for (const node of allInScene) {
				if (node.effectiveOpacity > 0.05 && typeof node.accessibleLabel === 'function') {
					const lbl = node.accessibleLabel();
					const mml = node.accessibleMathML?.();
					assert.ok(
						lbl,
						`Beat "${beat.id}" visible formula/number "${node.name}" must expose accessibleLabel & MathML`
					);
					assert.ok(
						lbl.trim().length > 0,
						`Beat "${beat.id}" visible formula/number "${node.name}" must expose accessibleLabel & MathML`
					);
					assert.ok(
						mml,
						`Beat "${beat.id}" visible formula/number "${node.name}" must expose accessibleLabel & MathML`
					);
					assert.ok(
						mml.includes('<math'),
						`Beat "${beat.id}" visible formula/number "${node.name}" must expose accessibleLabel & MathML`
					);
				}
			}

			const storyBeat = story3.beatAt(beat.index);
			if (!storyBeat?.tinker?.length) continue;
			const beatUi = resolvedEngineUI.beats[beat.id];
			const place = beatUi.tinker.place;
			const mobilePlace = beatUi.tinker.mobilePlace;
			const maxControls = beatUi.tinker.maxControls;
			assert.ok(
				storyBeat.tinker.length <= maxControls,
				`Beat "${beat.id}" must have at most ${maxControls} tinker controls (got ${storyBeat.tinker.length})`
			);

			for (const ctrl of storyBeat.tinker) {
				const meta = storyLib.resolveTinkerControlMeta(ctrl);
				assert.ok(meta.label.trim().length > 0, 'TinkerControl inherits label & role');
				assert.ok(meta.role, 'TinkerControl inherits label & role');
				for (const target of meta.targets) {
					assert.ok(
						allInScene.has(target),
						`Beat "${beat.id}" tinker target "${target.name}" must be registered in scene`
					);
					assert.ok(
						target.effectiveOpacity > 0.01,
						`Beat "${beat.id}" tinker target "${target.name}" must be visible at beat end (opacity=${target.effectiveOpacity})`
					);

					for (const [vw, vh] of [
						[1280, 720],
						[390, 844]
					]) {
						sc3.camera.width = vw;
						sc3.camera.height = vh;
						sc3.camera.setSafeInsets(deckContextMod.safeInsetsForZone('center', vw, vh));
						const box = projectShapeScreenBox(target, sc3.camera);
						assert.ok(
							box.right > 0,
							`Beat "${beat.id}" target "${target.name}" must sit inside ${vw}x${vh} viewport: ${JSON.stringify(box)}`
						);
						assert.ok(
							box.left < vw,
							`Beat "${beat.id}" target "${target.name}" must sit inside ${vw}x${vh} viewport: ${JSON.stringify(box)}`
						);
						assert.ok(
							box.bottom > 0,
							`Beat "${beat.id}" target "${target.name}" must sit inside ${vw}x${vh} viewport: ${JSON.stringify(box)}`
						);
						assert.ok(
							box.top < vh,
							`Beat "${beat.id}" target "${target.name}" must sit inside ${vw}x${vh} viewport: ${JSON.stringify(box)}`
						);
						const hasWideSelect = storyBeat.tinker.some(
							(c) => c.kind === 'select' && c.options.length >= 4
						);
						const reserved = scrollPhases.tinkerReservedRectPx(
							vw,
							vh,
							place,
							storyBeat.tinker.length,
							Boolean(storyBeat.tinkerPrompt),
							hasWideSelect,
							mobilePlace
						);
						const centerCovered =
							box.cx >= reserved.left &&
							box.cx <= reserved.right &&
							box.cy >= reserved.top &&
							box.cy <= reserved.bottom;
						const overlapW = Math.max(
							0,
							Math.min(box.right, reserved.right) - Math.max(box.left, reserved.left)
						);
						const overlapH = Math.max(
							0,
							Math.min(box.bottom, reserved.bottom) - Math.max(box.top, reserved.top)
						);
						const targetArea = Math.max(1, (box.right - box.left) * (box.bottom - box.top));
						const coveredFrac = (overlapW * overlapH) / targetArea;
						assert.ok(
							!centerCovered,
							`Beat "${beat.id}" target "${target.name}" covered by bottom Tinker strip at ${vw}x${vh}: box=${JSON.stringify(box)}, reserved=${JSON.stringify(reserved)}, coveredFrac=${coveredFrac.toFixed(2)}`
						);
						assert.ok(
							coveredFrac < 0.25,
							`Beat "${beat.id}" target "${target.name}" covered by bottom Tinker strip at ${vw}x${vh}: box=${JSON.stringify(box)}, reserved=${JSON.stringify(reserved)}, coveredFrac=${coveredFrac.toFixed(2)}`
						);
					}
				}
			}
		}

		// Static & runtime check: Story callouts have non-empty title & Story beat prose never uses deictic shape-pointing
		for (const c of story3.callouts ?? []) {
			assert.ok(c.title, `Story callout must have a non-empty accessible title`);
			assert.ok(c.title.trim().length > 0, `Story callout must have a non-empty accessible title`);
		}
		for (const sb of story3.beats) {
			const prose = Array.isArray(sb.prose) ? sb.prose.join(' ') : sb.prose;
			assert.ok(
				!/\b(?:this|that)\s+(?:circle|line|curve|box|dot|arrow|slider|surface|solid)\b/i.test(
					prose
				),
				`Beat hook prose must not point at shapes or colors on screen: "${prose.trim()}"`
			);
			assert.ok(
				!/\bthe\s+(?:red|blue|green|amber|yellow)\s+/i.test(prose),
				`Beat hook prose must not point at shapes or colors on screen: "${prose.trim()}"`
			);
		}

		// Shared Params across multiple beats (`minorRadius` shared on blueprint & torus)
		//      keep reader's override inside Tinker and unwind smoothly without being wiped by sibling beats!
		const blueprintIdx = sc2.beats.findIndex((b) => b.id === 'blueprint');
		const torusIdx = sc2.beats.findIndex((b) => b.id === 'torus');
		const eulerIdx = sc2.beats.findIndex((b) => b.id === 'euler');
		const blueprintRow = desktopTable.rows[blueprintIdx];
		const torusRow = desktopTable.rows[torusIdx];
		const sharedMinor = story2.beats[blueprintIdx].tinker[0].param;
		assert.equal(
			sharedMinor,
			story2.beats[torusIdx].tinker[0].param,
			'minorRadius must be shared between blueprint and torus beats'
		);

		sc2.seek(blueprintRow.endMs, { beatIndex: blueprintIdx, skipRefresh: true });
		sc2.applyBeatParams(blueprintIdx, 1);
		// During blueprint Tinker (`timelineMs === blueprintRow.endMs`), `activeBeatIndex` stays `blueprintIdx` (NOT `torusIdx`!)
		assert.equal(
			sc2.activeBeatId,
			'blueprint',
			`During blueprint Tinker at endMs, activeBeatId must stay "blueprint" (got "${sc2.activeBeatId}")`
		);
		sharedMinor.tinker(0.82);
		sc2.seek(blueprintRow.endMs, { beatIndex: blueprintIdx, skipRefresh: true });
		sc2.applyBeatParams(blueprintIdx, 1);
		assert.ok(
			Math.abs(sharedMinor.value - 0.82) < 1e-5,
			`Shared Param (minorRadius) must not be wiped by later beat in applyBeatParams (got ${sharedMinor.value})`
		);
		// Mid-fade downward 75px into torus's card: sharedMinor smoothly blends back toward base (0.48) instead of snapping!
		const bpUnwindEv = scrollPhases.evaluateScrollPhase(
			desktopTable,
			torusRow.cardStartY + 75,
			blueprintIdx
		);
		sc2.seek(bpUnwindEv.timelineMs, { beatIndex: bpUnwindEv.beatIndex, skipRefresh: true });
		sc2.applyBeatParams(bpUnwindEv.tinkerBeatIndex, bpUnwindEv.tinkerWeight);
		assert.ok(
			sharedMinor.value > 0.52,
			`Shared Param smoothly unwinds over 150px into next beat (got ${sharedMinor.value})`
		);
		assert.ok(
			sharedMinor.value < 0.78,
			`Shared Param smoothly unwinds over 150px into next beat (got ${sharedMinor.value})`
		);
		// Past 150px: clears cleanly
		const bpClearedEv = scrollPhases.evaluateScrollPhase(
			desktopTable,
			torusRow.cardStartY + 165,
			blueprintIdx
		);
		sc2.seek(bpClearedEv.timelineMs, { beatIndex: bpClearedEv.beatIndex, skipRefresh: true });
		sc2.applyBeatParams(bpClearedEv.tinkerBeatIndex, bpClearedEv.tinkerWeight);
		assert.equal(
			sharedMinor.hasRawOverride,
			false,
			'Shared Param clears after passing 150px unwind'
		);

		// Final beat (`euler`) has full built animation span (> 600px) and preserves cursor across height+width resize
		const eulerRow = desktopTable.rows[eulerIdx];
		assert.ok(
			eulerRow.animEndY - eulerRow.animStartY > 600,
			`Final beat ("euler") must be closed before building phaseTable (span=${eulerRow.animEndY - eulerRow.animStartY}px)`
		);
		const eulerTinkerMidY = (eulerRow.tinkerStartY + eulerRow.tinkerEndY) * 0.5;
		const eulerBefore = scrollPhases.evaluateScrollPhase(desktopTable, eulerTinkerMidY, eulerIdx);
		const shortDesktopTable = scrollPhases.buildScrollPhaseTable(beatInputs, 1280, 500);
		const eulerRemappedY = scrollPhases.scrollYForPhaseCursor(
			shortDesktopTable,
			eulerBefore.cursor
		);
		const eulerAfter = scrollPhases.evaluateScrollPhase(
			shortDesktopTable,
			eulerRemappedY,
			eulerIdx
		);
		assert.equal(eulerAfter.beatIndex, eulerIdx);
		assert.equal(eulerAfter.phase, 'tinker');
		assert.ok(Math.abs(eulerAfter.cursor.subProgress - 0.5) < 1e-3);

		// Real client dev-server `vite.transformRequest(...)` on `.svelte`, `?svelte&type=style`,
		//      and idempotent double-transform of precompiled `{ __tkFormula: 1 }` payloads
		for (const clientUrl of [
			'/src/routes/+page.svelte',
			'/src/routes/tinkertales/engine/+page.svelte',
			'/src/routes/tinkertales/engine/scene.svelte.ts'
		]) {
			const res = await vite.transformRequest(clientUrl);
			assert.ok(res, `Client dev transformRequest("${clientUrl}") must succeed`);
			assert.ok(res.code.length > 0, `Client dev transformRequest("${clientUrl}") must succeed`);
		}
		const precompiledOnce = transformFormulaSource(
			'const f = new Formula(String.raw`x^2`);',
			'/virtual/once.ts',
			new Map(),
			(_p, m) => {
				throw new Error(m);
			}
		);
		const precompiledTwice = transformFormulaSource(
			precompiledOnce,
			'/virtual/once.ts',
			new Map(),
			(_p, m) => {
				throw new Error(m);
			}
		);
		assert.equal(
			precompiledTwice,
			null,
			'Second transform on already-precompiled Formula must be a clean no-op'
		);

		// Guard checks: >4 tinker controls throws in UI by default (overridable via maxControls) & reusing a wiggle() spec throws
		assert.throws(() => {
			const dot = new engine.Point([0, 0, 0]);
			const makeCtrl = (i) => ({
				kind: 'slider',
				param: new engine.Param(0, { label: `p${i}` }),
				target: dot
			});
			deckContextMod.validateUITinkerControls('crowded', [
				makeCtrl(1),
				makeCtrl(2),
				makeCtrl(3),
				makeCtrl(4),
				makeCtrl(5)
			]);
		}, /max is 4/i);
		{
			const dot = new engine.Point([0, 0, 0]);
			const makeCtrl = (i) => ({
				kind: 'slider',
				param: new engine.Param(0, { label: `p${i}` }),
				target: dot
			});
			deckContextMod.validateUITinkerControls(
				'custom5',
				[makeCtrl(1), makeCtrl(2), makeCtrl(3), makeCtrl(4), makeCtrl(5)],
				5
			);
		}

		assert.throws(() => {
			const wigScene = new engine.Scene({ title: 'WiggleReuse' });
			const dot = new engine.Point([0, 0, 0]);
			wigScene.add(dot);
			wigScene.beat('w1');
			const spec = engine.wiggle(dot);
			wigScene.play(spec);
			wigScene.play(spec);
		}, /wiggle.*cannot be reused/i);

		// Regression tests for delayed sequence(), per-beat discrete Param scoping,
		//      moveCamera(undefined), drawThenFill({ rateFunc }), ROLE_PRESETS, & scroll-linked tinkerOffsetVh
		{
			// 1. Delayed child inside sequence() advances cursor by (runTime + delay) without overlap
			const seqScene = new engine.Scene({ title: 'DelayedSeq' });
			const dotA = new engine.Point([0, 0, 0], { presence: 0 });
			const dotB = new engine.Point([1, 0, 0], { presence: 0 });
			seqScene.add(dotA, dotB);
			seqScene.beat('s1');
			seqScene.play(
				engine.sequence(
					engine.fadeIn(dotA, { delay: 0.5, runTime: 1.0 }),
					engine.fadeIn(dotB, { runTime: 1.0 })
				)
			);
			seqScene.build();
			assert.equal(
				seqScene.durationMs,
				2500,
				`Delayed sequence total must be 2500ms, got ${seqScene.durationMs}`
			);
			seqScene.seek(1200);
			assert.ok(dotA.presence > 0.5, `dotA must be fading in at t=1200ms (got ${dotA.presence})`);
			assert.equal(
				dotB.presence,
				0,
				`dotB must NOT overlap dotA at t=1200ms (got ${dotB.presence})`
			);
			seqScene.seek(2000);
			assert.ok(dotB.presence > 0.2, `dotB fades in across [1500, 2500]ms (got ${dotB.presence})`);
			assert.ok(dotB.presence < 0.8, `dotB fades in across [1500, 2500]ms (got ${dotB.presence})`);

			// 2. Shared Param used as continuous slider in Beat A and discrete select in Beat B
			const discScene = new engine.Scene({ title: 'SharedDiscrete' });
			const sharedP = new engine.Param(0, { min: 0, max: 1 });
			const mark = new engine.Point([0, 0, 0]);
			discScene.add(mark);
			discScene.beat('beatA');
			discScene.wait(0.5);
			discScene.beat('beatB');
			discScene.wait(0.5);
			storyLib.defineStory({
				title: 'SharedDiscreteStory',
				scene: discScene,
				beats: [
					{
						id: 'beatA',
						prose: 'A',
						tinker: [{ kind: 'slider', param: sharedP, target: mark }]
					},
					{
						id: 'beatB',
						prose: 'B',
						tinker: [
							{
								kind: 'select',
								param: sharedP,
								target: mark,
								options: [
									{ label: 'Zero', value: 0 },
									{ label: 'One', value: 1 }
								]
							}
						]
					}
				]
			});
			discScene.build();
			// In Beat A (slider): weight = 0.35 interpolates smoothly to 0.35 (NOT snapped to 0!)
			sharedP.tinker(1);
			discScene.applyBeatParams(0, 0.35);
			assert.ok(
				Math.abs(sharedP.value - 0.35) < 1e-5,
				`Slider Beat A must unwind continuously even when Beat B uses select (got ${sharedP.value})`
			);
			// In Beat B (select): weight = 0.35 snaps discretely to baseValue (0)
			discScene.applyBeatParams(1, 0.35);
			assert.equal(
				sharedP.value,
				0,
				`Select Beat B must snap discretely below 0.5 (got ${sharedP.value})`
			);

			// 3. moveCamera({ zoom: 2, yaw: undefined }) preserves existing yaw cleanly
			const camScene = new engine.Scene({
				title: 'CamUndef',
				camera: { yaw: 0.75, pitch: 0.3, zoom: 1 }
			});
			camScene.beat('c1');
			camScene.play(camScene.moveCamera({ zoom: 2, yaw: undefined }, { runTime: 1.0 }));
			camScene.build();
			camScene.seek(500);
			assert.ok(
				Number.isFinite(camScene.camera.yaw),
				`moveCamera with undefined yaw must preserve yaw=0.75, got ${camScene.camera.yaw}`
			);
			assert.ok(
				Math.abs(camScene.camera.yaw - 0.75) < 1e-5,
				`moveCamera with undefined yaw must preserve yaw=0.75, got ${camScene.camera.yaw}`
			);
			assert.ok(camScene.camera.zoom > 1.2);
			assert.ok(camScene.camera.zoom < 1.8);

			// 4. drawThenFill honors explicit opts.rateFunc
			const dtfSceneA = new engine.Scene({ title: 'DTFLinear' });
			const dtfSceneB = new engine.Scene({ title: 'DTFSmooth' });
			const cLin = new engine.Circle(1, { presence: 0 });
			const cSmo = new engine.Circle(1, { presence: 0 });
			dtfSceneA
				.add(cLin)
				.beat('b1')
				.play(engine.drawThenFill(cLin, 0.5, { runTime: 1.0, rateFunc: engine.linear }));
			dtfSceneB
				.add(cSmo)
				.beat('b1')
				.play(engine.drawThenFill(cSmo, 0.5, { runTime: 1.0, rateFunc: engine.smooth }));
			dtfSceneA.build();
			dtfSceneB.build();
			dtfSceneA.seek(130);
			dtfSceneB.seek(130);
			assert.ok(
				Math.abs(cLin.drawEnd - cSmo.drawEnd) > 0.03,
				`drawThenFill must forward rateFunc (linear=${cLin.drawEnd}, smooth=${cSmo.drawEnd})`
			);

			// 5. Scroll-linked tinkerOffsetVh rises on entry (22 -> 0) and scrolls up (< 0) during downward unwind
			const entryEv = scrollPhases.evaluateScrollPhase(desktopTable, row1.tinkerStartY + 1, 1);
			const settledEv = scrollPhases.evaluateScrollPhase(desktopTable, row1.tinkerEndY - 5, 1);
			assert.ok(
				entryEv.tinkerOffsetVh > 15,
				`Tinker enters from below (+vh), got ${entryEv.tinkerOffsetVh}`
			);
			assert.equal(
				settledEv.tinkerOffsetVh,
				0,
				`Tinker settles at 0vh, got ${settledEv.tinkerOffsetVh}`
			);
			assert.ok(
				downMidEv.tinkerOffsetVh < -8,
				`Tinker scrolls upward (-vh) during downward unwind, got ${downMidEv.tinkerOffsetVh}`
			);
		}

		// Regression tests for scaled/rotated Group.arrange(), scale=0 emphasis/growFrom,
		//      shift-aware fadeIn/fadeOut, morph() reuse guard, Z trailing-number path parser,
		//      and bottom Tinker 2-row vs 3-row reserved rect
		{
			// 1. Group.arrange() on scaled (0.5) and rotated (90deg) groups (row & cols grid)
			const ga = new engine.Rectangle(1, 1);
			const gb = new engine.Rectangle(1, 1);
			const gc = new engine.Rectangle(1, 1);
			const scaledGrp = new engine.Group(ga, gb, gc, { scale: 0.5 }).arrange(engine.RIGHT, {
				buff: 0.4
			});
			const sgCenter = scaledGrp.center();
			assert.ok(
				Math.hypot(sgCenter[0], sgCenter[1], sgCenter[2]) < 1e-5,
				`Scaled Group.arrange() must center at ORIGIN [0, 0, 0], got ${sgCenter}`
			);
			// Each child is width 1 in local space => 0.5 in world space; buff=0.4 local => 0.2 world; center-to-center = 0.7 world
			assert.ok(
				Math.abs(gb.center()[0] - ga.center()[0] - 0.7) < 1e-5,
				`Scaled Group.arrange() world spacing must scale by 0.5 (expected 0.7, got ${gb.center()[0] - ga.center()[0]})`
			);
			assert.ok(
				Math.abs(gc.center()[0] - gb.center()[0] - 0.7) < 1e-5,
				`Scaled Group.arrange() world spacing must scale by 0.5 (expected 0.7, got ${gb.center()[0] - ga.center()[0]})`
			);

			const gridItems = [
				new engine.Rectangle(1, 1),
				new engine.Rectangle(1, 1),
				new engine.Rectangle(1, 1),
				new engine.Rectangle(1, 1)
			];
			const rotGrid = new engine.Group(...gridItems, { scale: 0.5 });
			rotGrid.rotAxis = engine.OUT;
			rotGrid.rotAngle = Math.PI / 2;
			rotGrid.arrange(engine.RIGHT, { buff: 0.4, cols: 2, center: [-1.5, 0.5, 0] });
			const rgCenter = rotGrid.center();
			assert.ok(
				Math.hypot(rgCenter[0] - -1.5, rgCenter[1] - 0.5, rgCenter[2]) < 1e-5,
				`Rotated+scaled grid Group.arrange() must center at [-1.5, 0.5, 0], got ${rgCenter}`
			);
			// Local +X rotated +90deg around Z maps to world +Y: col 0 -> col 1 step is +0.7 along world Y
			assert.ok(
				Math.abs(gridItems[1].center()[0] - gridItems[0].center()[0]) < 1e-5,
				`90deg rotated Group.arrange() row step must align along +Y with 0.7 spacing, got [${gridItems[0].center()}] -> [${gridItems[1].center()}]`
			);
			assert.ok(
				Math.abs(gridItems[1].center()[1] - gridItems[0].center()[1] - 0.7) < 1e-5,
				`90deg rotated Group.arrange() row step must align along +Y with 0.7 spacing, got [${gridItems[0].center()}] -> [${gridItems[1].center()}]`
			);

			// 1b. Group.arrange() on a warped group & after freezePivot() lays out evenly in unwarped local space
			const w1 = new engine.Rectangle(1, 1);
			const w2 = new engine.Rectangle(1, 1);
			const w3 = new engine.Rectangle(1, 1);
			const warpedGrp = new engine.Group(w1, w2, w3).warp(([x, y, z]) => [x + 0.5 * x * x, y, z]);
			warpedGrp.freezePivot();
			warpedGrp.arrange(engine.RIGHT, { buff: 0.4 });
			// Pre-warp local positions must be symmetric [-1.4, 0, 0], [0, 0, 0], [+1.4, 0, 0]
			assert.ok(
				Math.abs(w1.x - -1.4) < 1e-5,
				`Warped/frozen Group.arrange() must space children symmetrically in local coords: [${w1.x}, ${w2.x}, ${w3.x}]`
			);
			assert.ok(
				Math.abs(w2.x) < 1e-5,
				`Warped/frozen Group.arrange() must space children symmetrically in local coords: [${w1.x}, ${w2.x}, ${w3.x}]`
			);
			assert.ok(
				Math.abs(w3.x - 1.4) < 1e-5,
				`Warped/frozen Group.arrange() must space children symmetrically in local coords: [${w1.x}, ${w2.x}, ${w3.x}]`
			);

			// 2. pulse(), indicate(), wiggle() keep scale: 0 shapes at 0, while growFrom() grows scale: 0 shapes to 1!
			const zeroScaleScene = new engine.Scene({ title: 'ZeroScaleEmphasis' });
			const zPulse = new engine.Circle(1, { scale: 0 });
			const zInd = new engine.Circle(1, { scale: 0 });
			const zWig = new engine.Circle(1, { scale: 0 });
			const zGrow = new engine.Circle(1, { scale: 0, presence: 0 }).moveTo([-1, 0, 0]);
			zeroScaleScene.add(zPulse, zInd, zWig, zGrow);
			zeroScaleScene.beat('z1');
			zeroScaleScene.play(
				engine.pulse(zPulse, 1.4, { runTime: 1.0 }),
				engine.indicate(zInd, 'accent', 1.3, { runTime: 1.0 }),
				engine.wiggle(zWig, { runTime: 1.0 }),
				engine.growFrom(zGrow, [2, 0, 0], { runTime: 1.0, rateFunc: engine.linear })
			);
			zeroScaleScene.build();
			for (const tMs of [0, 250, 500, 750, 1000]) {
				zeroScaleScene.seek(tMs);
				assert.equal(
					zPulse.scale,
					0,
					`pulse() on scale=0 shape must stay 0 at t=${tMs}ms (got ${zPulse.scale})`
				);
				assert.equal(
					zInd.scale,
					0,
					`indicate() on scale=0 shape must stay 0 at t=${tMs}ms (got ${zInd.scale})`
				);
				assert.equal(
					zWig.scale,
					0,
					`wiggle() on scale=0 shape must stay 0 at t=${tMs}ms (got ${zWig.scale})`
				);
			}
			assert.ok(
				Math.abs(zGrow.scale - 1) < 1e-5,
				`growFrom() on scale=0 shape must grow to scale 1 at target position [-1,0,0] (scale=${zGrow.scale}, center=${zGrow.center()})`
			);
			assert.ok(
				Math.abs(zGrow.center()[0] - -1) < 1e-5,
				`growFrom() on scale=0 shape must grow to scale 1 at target position [-1,0,0] (scale=${zGrow.scale}, center=${zGrow.center()})`
			);

			// 3. fadeOut + fadeIn shift rules: new shape fades 0->1 with shift, pre-shifted shapes start from current shift
			//    and ALWAYS settle at transient shift 0 (both with and without opts.shift), 100% scrub-deterministic
			const fadeShiftScene = new engine.Scene({ title: 'FadeShiftDeterminism' });
			const fNew = new engine.Point([0, 2, 0]); // starts visible (presence=1, shift=0)
			const fCirc = new engine.Circle(0.6); // starts at ORIGIN, presence = 1
			const fPreShifted = new engine.Circle(0.6);
			fPreShifted.shiftX = 0.4;
			const fNoShiftArg = new engine.Circle(0.6, { presence: 0 });
			fNoShiftArg.shiftX = 0.6;
			fadeShiftScene.add(fNew, fCirc, fPreShifted, fNoShiftArg);
			fadeShiftScene.beat('f1');
			fadeShiftScene.play(
				engine.fadeIn(fNew, { shift: engine.DOWN, runTime: 1.0, rateFunc: engine.linear }),
				engine.fadeOut(fCirc, { shift: engine.RIGHT, runTime: 1.0, rateFunc: engine.linear }),
				engine.fadeOut(fPreShifted, { shift: engine.RIGHT, runTime: 1.0, rateFunc: engine.linear }),
				engine.fadeIn(fNoShiftArg, { runTime: 1.0, rateFunc: engine.linear })
			);
			fadeShiftScene.wait(0.2);
			// Reposition while hidden, give fPreShifted an explicit leftover shift, then fade back in
			fCirc.moveTo([0, 0, 0]);
			fadeShiftScene.play(
				fPreShifted.animate.set({ shiftX: 0.4 }, { runTime: 0.05, rateFunc: engine.linear })
			);
			fadeShiftScene.play(
				engine.fadeIn(fCirc, { shift: engine.RIGHT, runTime: 1.0, rateFunc: engine.linear }),
				engine.fadeIn(fPreShifted, { shift: engine.RIGHT, runTime: 1.0, rateFunc: engine.linear })
			);
			fadeShiftScene.build();

			// Start of step 1 (10ms): fNew fades in from presence ~0.01 & shiftY ~+0.99; fPreShifted starts fadeOut from 0.4 -> ~0.41; fNoShiftArg glides shiftX 0.6 -> 0
			fadeShiftScene.seek(10);
			assert.ok(
				fNew.presence < 0.05,
				`fadeIn(newPoint, { shift: DOWN }) must start at presence~0, shiftY~+1 (got presence=${fNew.presence}, shiftY=${fNew.shiftY})`
			);
			assert.ok(
				fNew.shiftY > 0.95,
				`fadeIn(newPoint, { shift: DOWN }) must start at presence~0, shiftY~+1 (got presence=${fNew.presence}, shiftY=${fNew.shiftY})`
			);
			assert.ok(
				fPreShifted.shiftX > 0.39,
				`fadeOut with shift must start from current shiftX (0.4), got ${fPreShifted.shiftX}`
			);
			assert.ok(
				fPreShifted.shiftX < 0.43,
				`fadeOut with shift must start from current shiftX (0.4), got ${fPreShifted.shiftX}`
			);
			assert.ok(
				fNoShiftArg.shiftX > 0.55,
				`fadeIn without shift on pre-shifted shape starts from 0.6, got ${fNoShiftArg.shiftX}`
			);
			assert.ok(
				fNoShiftArg.shiftX < 0.61,
				`fadeIn without shift on pre-shifted shape starts from 0.6, got ${fNoShiftArg.shiftX}`
			);
			// After step 1 settles (1100ms, during wait): fNew & fNoShiftArg visible at shift=0; fCirc & fPreShifted hidden with shift reset to 0!
			fadeShiftScene.seek(1100);
			assert.ok(Math.abs(fNew.presence - 1) < 1e-5, `fNew settled at presence=1, shiftY=0`);
			assert.ok(Math.abs(fNew.shiftY) < 1e-5, `fNew settled at presence=1, shiftY=0`);
			assert.ok(
				Math.abs(fNoShiftArg.presence - 1) < 1e-5,
				`fNoShiftArg settled at shiftX=0 (got ${fNoShiftArg.shiftX})`
			);
			assert.ok(
				Math.abs(fNoShiftArg.shiftX) < 1e-5,
				`fNoShiftArg settled at shiftX=0 (got ${fNoShiftArg.shiftX})`
			);
			assert.equal(fCirc.presence, 0);
			assert.ok(
				Math.abs(fCirc.shiftX) < 1e-5,
				`Hidden fCirc resting shiftX must be 0, got ${fCirc.shiftX}`
			);
			assert.ok(
				Math.abs(fPreShifted.shiftX) < 1e-5,
				`Hidden fPreShifted resting shiftX must reset to 0, got ${fPreShifted.shiftX}`
			);
			// Start of fadeIn (1260ms, 10ms into 1250..2250ms): fCirc enters from -1 -> 0, fPreShifted from 0.4 - 1 = -0.6 -> 0!
			fadeShiftScene.seek(1260);
			assert.ok(
				fCirc.center()[0] < -0.95,
				`fCirc fadeIn from left must start near -1, got ${fCirc.center()[0]}`
			);
			assert.ok(
				fCirc.center()[0] > -1.01,
				`fCirc fadeIn from left must start near -1, got ${fCirc.center()[0]}`
			);
			assert.ok(
				fPreShifted.shiftX > -0.61,
				`fPreShifted fadeIn must start near 0.4 - 1 = -0.6, got ${fPreShifted.shiftX}`
			);
			assert.ok(
				fPreShifted.shiftX < -0.55,
				`fPreShifted fadeIn must start near 0.4 - 1 = -0.6, got ${fPreShifted.shiftX}`
			);
			// End of fadeIn (2250ms): BOTH settle at transient shift = 0!
			fadeShiftScene.seek(2250);
			assert.ok(
				Math.abs(fCirc.shiftX) < 1e-5,
				`fCirc must settle at shiftX=0 (got ${fCirc.shiftX})`
			);
			assert.ok(
				Math.abs(fPreShifted.shiftX) < 1e-5,
				`fPreShifted must settle at shiftX=0 (got ${fPreShifted.shiftX})`
			);

			// Verify forward === backward === direct across fadeOut/wait/fadeIn boundary
			const probeTimes = [0, 250, 500, 940, 960, 985, 1100, 1260, 1650, 2250];
			const fwdStates = [];
			for (const t of probeTimes) {
				fadeShiftScene.seek(t);
				fwdStates.push([
					fCirc.presence,
					fCirc.center()[0],
					fPreShifted.presence,
					fPreShifted.shiftX,
					fNoShiftArg.shiftX
				]);
			}
			for (let i = probeTimes.length - 1; i >= 0; i--) {
				fadeShiftScene.seek(probeTimes[i]);
				const cur = [
					fCirc.presence,
					fCirc.center()[0],
					fPreShifted.presence,
					fPreShifted.shiftX,
					fNoShiftArg.shiftX
				];
				for (let k = 0; k < cur.length; k++) {
					assert.ok(
						Math.abs(cur[k] - fwdStates[i][k]) < 1e-5,
						`Backward seek mismatch at ${probeTimes[i]}ms idx=${k}: ${cur[k]} vs ${fwdStates[i][k]}`
					);
				}
			}

			// 4. Unified onceAtStart reuse guard across morph, fadeOut(shift), replace, and transformMatching
			assert.throws(() => {
				const mScene = new engine.Scene({ title: 'MorphCurveReuse' });
				const c = new engine.Circle(1);
				mScene.add(c).beat('m1');
				const spec = engine.morph(c, () => engine.rectanglePoints(2, 2));
				mScene.play(spec);
				mScene.play(spec);
			}, /morph.*cannot be reused/i);

			assert.throws(() => {
				const msScene = new engine.Scene({ title: 'MorphSurfaceReuse' });
				const surf = new engine.Surface(() => engine.planeGrid(2, 2, 6, 6));
				msScene.add(surf).beat('ms1');
				const spec = engine.morph(surf, () => engine.sphereGrid(1, 6, 6));
				msScene.play(spec);
				msScene.play(spec);
			}, /morph.*cannot be reused/i);

			assert.throws(() => {
				const foScene = new engine.Scene({ title: 'FadeOutReuse' });
				const c = new engine.Circle(1);
				foScene.add(c).beat('fo1');
				const spec = engine.fadeOut(c, { shift: engine.RIGHT });
				foScene.play(spec);
				foScene.play(spec);
			}, /fadeOut.*cannot be reused/i);

			assert.throws(() => {
				const repScene = new engine.Scene({ title: 'ReplaceReuse' });
				const a = new engine.Circle(1);
				const b = new engine.Rectangle(1, 1, { presence: 0 });
				repScene.add(a, b).beat('rep1');
				const spec = engine.replace(a, b);
				repScene.play(spec);
				repScene.play(spec);
			}, /replace.*cannot be reused/i);

			// 4b. screenFacing Formula & Curve share identical interpolated activeScreenAnchor() during transformMatching
			const sfMatchScene = new engine.Scene({ title: 'ScreenFacingFormulaMatch' });
			const sfF1 = new engine.Formula(compileLatexFormula(String.raw`x^2`)).moveTo([-2, 0, 0]);
			const sfF2 = new engine.Formula(compileLatexFormula(String.raw`x^2`), { presence: 0 }).moveTo(
				[2, 0, 0]
			);
			sfMatchScene.add(sfF1, sfF2).beat('sfm');
			sfMatchScene.play(
				engine.transformMatching(sfF1, sfF2, { runTime: 1.0, rateFunc: engine.linear })
			);
			sfMatchScene.build();
			sfMatchScene.seek(460); // midpoint of [0, 0.92] morph window -> u = 0.5 -> anchor X = 0!
			const grpAnchor = sfF1.activeScreenAnchor();
			const partAnchor = sfF1.parts[0].activeScreenAnchor();
			assert.ok(
				grpAnchor,
				`Formula and glyph Curve must share interpolated screenFacing anchor at u=0.5 (formula=${grpAnchor}, part=${partAnchor})`
			);
			assert.ok(
				partAnchor,
				`Formula and glyph Curve must share interpolated screenFacing anchor at u=0.5 (formula=${grpAnchor}, part=${partAnchor})`
			);
			assert.ok(
				Math.abs(grpAnchor[0]) < 1e-2,
				`Formula and glyph Curve must share interpolated screenFacing anchor at u=0.5 (formula=${grpAnchor}, part=${partAnchor})`
			);
			assert.ok(
				Math.abs(grpAnchor[0] - partAnchor[0]) < 1e-5,
				`Formula and glyph Curve must share interpolated screenFacing anchor at u=0.5 (formula=${grpAnchor}, part=${partAnchor})`
			);

			// 5. parseGlyphPath2D with trailing number after Z terminates cleanly instead of hanging
			const zContours = glyphPathMod.parseGlyphPath2D('M 0 0 L 10 0 L 10 10 Z 5 5');
			assert.equal(
				zContours.length,
				1,
				'parseGlyphPath2D must terminate on trailing numbers after Z'
			);

			// 6. tinkerReservedRectPx on place: 'bottom' reserves 2 rows for 4 standard controls and 3 rows only with wide select
			const rect4Std = scrollPhases.tinkerReservedRectPx(1280, 720, 'bottom', 4, true, false);
			const rect4Wide = scrollPhases.tinkerReservedRectPx(1280, 720, 'bottom', 4, true, true);
			assert.equal(
				rect4Wide.bottom - rect4Wide.top - (rect4Std.bottom - rect4Std.top),
				32,
				`4 standard controls on bottom place must reserve 2 rows (32px shorter than wide-select 3 rows): std=${rect4Std.bottom - rect4Std.top}, wide=${rect4Wide.bottom - rect4Wide.top}`
			);
		}

		// Paper-mode CSS variable inheritance & scroll-phase table boundary checks
		{
			// #1. `.deck` redeclares all `--role-*` CSS custom properties so paperMix > 0 updates HTML/SVG roles
			const deckSrc = fs.readFileSync(path.join(root, 'src/lib/ui/components/Deck.svelte'), 'utf8');
			for (const roleVar of [
				'--role-ink:',
				'--role-paper:',
				'--role-muted:',
				'--role-accent:',
				'--role-secondary:',
				'--role-tertiary:',
				'--role-positive:',
				'--role-danger:'
			]) {
				assert.ok(
					deckSrc.includes(roleVar),
					`Deck.svelte .deck must redeclare ${roleVar} for paperMix inheritance`
				);
			}

			const wZeroTable = scrollPhases.buildScrollPhaseTable(
				[
					{
						id: 'z',
						index: 0,
						weight: 0,
						startMs: 0,
						settledMs: 2000,
						endMs: 2000,
						hasTinker: false
					},
					{
						id: 'd',
						index: 1,
						weight: 1,
						startMs: 2000,
						settledMs: 4000,
						endMs: 4000,
						hasTinker: false
					}
				],
				1280,
				720
			);
			assert.ok(
				wZeroTable.rows[0].animEndY - wZeroTable.rows[0].animStartY <
					wZeroTable.rows[1].animEndY - wZeroTable.rows[1].animStartY,
				`weight: 0 must produce shorter animSpanPx than weight: 1`
			);

			let tkBeat = null;
			let stepRes = scrollPhases.resolveScrollStep(
				desktopTable,
				(row1.animStartY + row1.animEndY) * 0.5,
				tkBeat
			);
			assert.equal(
				stepRes.activeTinkerBeat,
				null,
				'Before entering Tinker, activeTinkerBeat stays null'
			);
			stepRes = scrollPhases.resolveScrollStep(
				desktopTable,
				(row1.tinkerStartY + row1.tinkerEndY) * 0.5,
				stepRes.activeTinkerBeat
			);
			assert.equal(stepRes.activeTinkerBeat, 1, 'Entering Tinker sets activeTinkerBeat = 1');
			stepRes = scrollPhases.resolveScrollStep(
				desktopTable,
				desktopTable.rows[2].cardStartY + 60,
				stepRes.activeTinkerBeat
			);
			assert.equal(stepRes.activeTinkerBeat, 1, 'Inside 150px unwind, activeTinkerBeat stays 1');
			stepRes = scrollPhases.resolveScrollStep(
				desktopTable,
				desktopTable.rows[2].cardStartY + 180,
				stepRes.activeTinkerBeat
			);
			assert.equal(
				stepRes.activeTinkerBeat,
				null,
				'Past 150px unwind, activeTinkerBeat clears to null'
			);

			console.log(
				'✓ NYT scroll-phase table, overlapping 150px unwind, 920px resize, Tinker scope (1280x720 & 390x844) & a11y verified'
			);
		}
	}

	// =========================================================================
	// 12. Engine Timing, Multi-Step Transforms, 3-Tier Morphs & Formula Compiler
	// =========================================================================
	{
		const { compileLatexFormula, transformFormulaSource } = formulaPluginMod;
		const { story: story3, showcase: showcase3 } = engineStoryMod.createEngineStory();
		const sc3 = showcase3.scene.build();
		{
			// Window ending before 1 inside play(..., { runTime }) preserves full step duration
			const winScene = new engine.Scene({ title: 'WindowStepDuration' });
			const winPt = new engine.Point([0, 0, 0]);
			const winPt2 = new engine.Point([1, 0, 0]);
			winScene.add(winPt, winPt2).beat('w1');
			winScene.play(engine.fadeIn(winPt, { window: [0, 0.5] }), { runTime: 2 });
			winScene.play(engine.fadeIn(winPt2, { runTime: 0.5 }));
			winScene.build();
			assert.equal(
				winScene.durationMs,
				2500,
				'window:[0,0.5] inside { runTime: 2 } must advance cursor by 2000ms'
			);
			winScene.seek(1900);
			assert.equal(winPt2.presence, 0, 'Next play() must not start until 2000ms');

			// #4. rateFunc passed to play() applies to draw, erase, write, pulse, and flash
			const rfScene = new engine.Scene({ title: 'RateFuncInheritance' });
			const rfCurve = new engine.Line([-1, 0, 0], [1, 0, 0]);
			const rfErase = new engine.Line([-1, -1, 0], [1, -1, 0]);
			const rfFormula = new engine.Formula(compileLatexFormula(String.raw`x`), { presence: 0 });
			const rfPulse = new engine.Circle(0.5);
			const rfFlash = new engine.Line([-1, 1, 0], [1, 1, 0]);
			rfScene.add(rfCurve, rfErase, rfFormula, rfPulse, rfFlash).beat('rf');
			rfScene.play(engine.draw(rfCurve), { runTime: 1, rateFunc: engine.rushInto }); // rushInto(0.5) = 0.25 != smooth(0.5) = 0.5
			rfScene.play(engine.erase(rfErase), { runTime: 1, rateFunc: engine.rushInto });
			rfScene.play(engine.write(rfFormula), { runTime: 1, rateFunc: engine.rushInto });
			rfScene.play(engine.pulse(rfPulse, 2.0), { runTime: 1, rateFunc: engine.linear });
			rfScene.play(engine.flash(rfFlash), { runTime: 1, rateFunc: engine.rushInto });
			rfScene.build();
			rfScene.seek(500);
			assert.ok(
				rfCurve.drawEnd < 0.35,
				`play(draw, { rateFunc: rushInto }) must override default smooth (got ${rfCurve.drawEnd})`
			);
			rfScene.seek(1460); // midpoint of erase.stroke (0.92s) -> rushInto(0.5) = 0.25 -> drawEnd = 0.75
			assert.ok(
				rfErase.drawEnd > 0.65,
				`play(erase, { rateFunc: rushInto }) must override default smooth (got ${rfErase.drawEnd})`
			);
			rfScene.seek(2360); // midpoint of write.trace ([0, 0.72]) -> rushInto(0.5) = 0.25
			assert.ok(
				rfFormula.parts[0].drawEnd < 0.35,
				`play(write, { rateFunc: rushInto }) must override default smooth (got ${rfFormula.parts[0].drawEnd})`
			);
			rfScene.seek(3125); // t = 0.125 of return-wave(linear): wave = 0.25 -> scale = 1.25 (vs smooth(0.25)=0.076)
			assert.ok(
				Math.abs(rfPulse.scale - 1.25) < 1e-3,
				`play(pulse, { rateFunc: linear }) must shape return wave with linear (got ${rfPulse.scale})`
			);
			rfScene.seek(3500); // peak t = 0.5 -> scale = 2.0
			assert.ok(
				Math.abs(rfPulse.scale - 2.0) < 1e-3,
				`play(pulse, { rateFunc: linear }) must peak at 2.0 (got ${rfPulse.scale})`
			);
			rfScene.seek(4000); // end t = 1.0 -> must return to base scale 1.0!
			assert.ok(
				Math.abs(rfPulse.scale - 1.0) < 1e-5,
				`play(pulse, { rateFunc: linear }) must return to base scale 1.0 (got ${rfPulse.scale})`
			);
			rfScene.seek(4500); // midpoint of rushInto flash: 0.25 != linear 0.5
			assert.ok(
				rfFlash.flashProgress < 0.35,
				`play(flash, { rateFunc: rushInto }) must override default linear (got ${rfFlash.flashProgress})`
			);

			// #5. svgPathPoints('M0 0 10 10 20 0Z') handles implicit linetos after M
			const implicitTri = engine.svgPathPoints('M0 0 10 10 20 0Z');
			assert.ok(
				Array.isArray(implicitTri),
				`svgPathPoints('M0 0 10 10 20 0Z') must return a closed triangle PathPiece, got ${JSON.stringify(implicitTri)}`
			);
			assert.ok(
				implicitTri.length === 1,
				`svgPathPoints('M0 0 10 10 20 0Z') must return a closed triangle PathPiece, got ${JSON.stringify(implicitTri)}`
			);
			assert.ok(
				implicitTri[0].points.length >= 4,
				`svgPathPoints('M0 0 10 10 20 0Z') must return a closed triangle PathPiece, got ${JSON.stringify(implicitTri)}`
			);
			assert.ok(
				implicitTri[0].closed,
				`svgPathPoints('M0 0 10 10 20 0Z') must return a closed triangle PathPiece, got ${JSON.stringify(implicitTri)}`
			);

			// #6 & #7. Brace respects Group transforms & moveTo, exposes 'tip'/'cusp', Arrow exposes 'start'/'base', unknown attach throws
			const br = new engine.Brace([-1, 0, 0], [1, 0, 0], engine.DOWN, { presence: 1 });
			const brGrp = new engine.Group(br).shift([3, 2, 0]);
			assert.ok(
				Math.abs(br.center()[0] - 3) < 1e-5,
				`Brace inside shifted Group must move to (3,2), got ${br.center()}`
			);
			assert.ok(
				Math.abs(br.center()[1] - 2) < 1e-5,
				`Brace inside shifted Group must move to (3,2), got ${br.center()}`
			);
			const tipPt = br.resolveAttach('tip');
			const cuspPt = br.resolveAttach('cusp');
			assert.deepEqual(tipPt, cuspPt, `Brace 'tip' and 'cusp' attach points must match`);
			assert.ok(
				Math.abs(tipPt[0] - 3) < 1e-5,
				`Brace 'tip' inside shifted Group must sit below (3,2), got ${tipPt}`
			);
			assert.ok(
				tipPt[1] < 1.75,
				`Brace 'tip' inside shifted Group must sit below (3,2), got ${tipPt}`
			);
			brGrp.moveTo([0, 0, 0]);
			br.moveTo([-2, -1, 0]);
			assert.ok(
				Math.abs(br.center()[0] - -2) < 1e-5,
				`Brace.moveTo([-2,-1,0]) must work, got ${br.center()}`
			);
			assert.ok(
				Math.abs(br.center()[1] - -1) < 1e-5,
				`Brace.moveTo([-2,-1,0]) must work, got ${br.center()}`
			);

			const arr = new engine.Arrow([-1, 0, 0], [2, 0, 0]);
			assert.deepEqual(arr.resolveAttach('start'), [-1, 0, 0]);
			assert.deepEqual(arr.resolveAttach('base'), [-1, 0, 0]);
			assert.throws(
				() => br.resolveAttach('nonexistent-anchor'),
				/Unknown attach point "nonexistent-anchor"/
			);

			// #8. Duplicate formula part keys prevented when \class{x}{x} mixes with unmarked x
			const dupKeyCompiled = compileLatexFormula(String.raw`\class{x}{x} + \class{x}{x} + x + x`);
			const partKeys = dupKeyCompiled.parts.map((p) => p.key);
			assert.equal(
				new Set(partKeys).size,
				partKeys.length,
				`All compiled Formula part keys must be unique, got ${JSON.stringify(partKeys)}`
			);

			// #9. write() / draw() arc-length slicing never overshoots or doubles back on uneven segments
			const unevenPts = [
				[0, 0, 0],
				[10, 0, 0], // single long straight segment (length 10, 50% of total length 20, at index 1/11!)
				...Array.from({ length: 10 }, (_, k) => [10 + k + 1, 0, 0])
			];
			const unevenCurve = new engine.Curve(() => unevenPts, { exact: true, drawEnd: 0.25 });
			const sliced = unevenCurve.visiblePieces()[0];
			// Total length = 20, drawEnd = 0.25 => x must go monotonically from 0 to 5 without jumping to 10!
			assert.ok(
				sliced.length === 2,
				`visiblePieces() at drawEnd=0.25 on uneven polyline must end cleanly at x=5 without overshooting to x=10: got ${JSON.stringify(sliced)}`
			);
			assert.ok(
				Math.abs(sliced[0][0]) < 1e-5,
				`visiblePieces() at drawEnd=0.25 on uneven polyline must end cleanly at x=5 without overshooting to x=10: got ${JSON.stringify(sliced)}`
			);
			assert.ok(
				Math.abs(sliced[1][0] - 5) < 1e-4,
				`visiblePieces() at drawEnd=0.25 on uneven polyline must end cleanly at x=5 without overshooting to x=10: got ${JSON.stringify(sliced)}`
			);

			// #10. Warped Curve morph bridge after restore() does not double-apply warpFn
			const warpBridgeScene = new engine.Scene({ title: 'WarpBridgeNoDouble' });
			const wCurve = new engine.Line([-1, 1, 0], [1, 1, 0]).warp(([x, y, z]) => [x, y * 2, z]);
			warpBridgeScene.add(wCurve).beat('wb');
			wCurve.saveState();
			warpBridgeScene.play(
				engine.morph(wCurve, () => engine.linePoints([-1, 2, 0], [1, 2, 0]), { runTime: 0.5 })
			);
			warpBridgeScene.play(engine.restore(wCurve, { runTime: 0.5 }));
			warpBridgeScene.play(
				engine.morph(wCurve, () => engine.linePoints([-1, 1, 0], [1, 1, 0]), {
					runTime: 0.5,
					rateFunc: engine.linear
				})
			);
			warpBridgeScene.build();
			// After restore at 1000ms, unwarped y=1 => warped y=2 (NOT double-warped y=4 at 1010ms!)
			warpBridgeScene.seek(1010);
			const bridgeY = wCurve.center()[1];
			assert.ok(
				Math.abs(bridgeY - 2) < 1e-3,
				`Warped Curve bridge morph after restore() must stay at y=2 (warped once), not double-warp to y=4 (got ${bridgeY})`
			);

			// #11. lerpVecArc with axial depth lands at exact target b at t = 1 (including Surface planeGrid -> sphereGrid)
			const arcEnd = engine.lerpVecArc([1, 0, 0], [-1, 0, 3], 1, 1.1, engine.OUT);
			assert.ok(
				Math.hypot(arcEnd[0] - -1, arcEnd[1] - 0, arcEnd[2] - 3) < 1e-6,
				`lerpVecArc with Z depth must land on exact target [-1,0,3] at t=1, got ${arcEnd}`
			);
			const arcSurfScene = new engine.Scene({ title: 'SurfaceArcDepth' });
			const arcSurf = new engine.Surface(() => engine.planeGrid(2, 2, 6, 6));
			arcSurfScene.add(arcSurf).beat('as');
			arcSurfScene.play(
				engine.morph(arcSurf, () => engine.sphereGrid(1, 6, 6), {
					arcAngle: 0.8,
					runTime: 1,
					rateFunc: engine.linear
				})
			);
			arcSurfScene.build();
			arcSurfScene.seek(990);
			const preJumpZ = arcSurf.currentGrid()[0][0][2];
			arcSurfScene.seek(1000);
			const endZ = arcSurf.currentGrid()[0][0][2];
			assert.ok(
				Math.abs(endZ - preJumpZ) < 0.05,
				`Surface arc morph with depth must not jump at end: 990ms=${preJumpZ}, 1000ms=${endZ}`
			);

			// Post-build mutation guard, memoized dualPolyhedron, reparented Group pivot invalidation,
			// Axes yMax <= 0, and combined ancestor + child activeClipPlanes
			const builtScene = new engine.Scene({ title: 'BuiltGuard' });
			builtScene.beat('b1').wait(0.2).build();
			assert.throws(() => builtScene.add(new engine.Point()), /after scene\.build\(\)/);
			assert.throws(() => builtScene.beat('b2'), /after scene\.build\(\)/);
			assert.throws(
				() => builtScene.play(engine.fadeIn(new engine.Point())),
				/after scene\.build\(\)/
			);
			assert.throws(() => builtScene.wait(0.2), /after scene\.build\(\)/);

			// Memoized dualPolyhedron returns stable object identity
			assert.equal(
				engine.dualPolyhedron(engine.PLATONIC_SOLIDS.Cube),
				engine.dualPolyhedron(engine.PLATONIC_SOLIDS.Cube),
				'dualPolyhedron must return memoized PolyhedronMesh reference'
			);

			// Reparenting invalidates old Group's cached pivot
			const rpA = new engine.Point([-2, 0, 0]);
			const rpB = new engine.Point([2, 0, 0]);
			const oldGrp = new engine.Group(rpA, rpB);
			assert.equal(oldGrp.localPivot[0], 0);
			const newGrp = new engine.Group();
			newGrp.add(rpB);
			assert.equal(
				oldGrp.localPivot[0],
				-2,
				'Reparenting child must invalidate old Group cached pivot'
			);

			// Axes with yMax <= 0 does not flatten negative plots
			const negAxes = new engine.Axes({ xRange: [0, 4], yRange: [-5, -1] });
			const negPts = negAxes.samplePlot((x) => -1 - x);
			assert.ok(
				Math.abs(negPts[0][1] - negPts[negPts.length - 1][1]) > 1.0,
				`Axes with yRange [-5, -1] must not flatten plot: startY=${negPts[0][1]}, endY=${negPts[negPts.length - 1][1]}`
			);

			// Combined ancestor + child activeClipPlanes
			const outerClipGrp = new engine.Group().setClipPlane({ normal: [-1, 0, 0], constant: 1 });
			const innerClipCirc = new engine.Circle(1).setClipPlane({ normal: [0, -1, 0], constant: 1 });
			outerClipGrp.add(innerClipCirc);
			assert.equal(
				innerClipCirc.activeClipPlanes.length,
				2,
				'Child and Group clipPlanes must combine'
			);

			// Return-wave emphasis verbs, warped Axes/NumberLine round-trip, & start-of-step camera framing
			{
				const compileLatexFormula = formulaPluginMod.compileLatexFormula;

				// Return-wave emphasis verbs (pulse, indicate, wiggle) settle cleanly back to baseline even with monotonic rateFunc
				const retScene = new engine.Scene({ title: 'ReturnWaveVerbs' });
				const pCirc = new engine.Circle(1, { role: 'accent' });
				const iCirc = new engine.Circle(1, { role: 'secondary' });
				const wCirc = new engine.Circle(1);
				retScene.add(pCirc, iCirc, wCirc).beat('ret');
				retScene.play(
					engine.pulse(pCirc, 1.5),
					engine.indicate(iCirc, 'danger', 1.4),
					engine.wiggle(wCirc, { angleRad: 0.4, nWiggles: 3 }),
					{ runTime: 1, rateFunc: engine.rushInto }
				);
				retScene.build();
				retScene.seek(500); // peak of toReturnWave(rushInto) at t=0.5 -> wave=1
				assert.ok(
					Math.abs(pCirc.scale - 1.5) < 1e-4,
					`pulse(1.5) with rushInto must peak at 1.5, got ${pCirc.scale}`
				);
				assert.ok(
					Math.abs(iCirc.scale - 1.4) < 1e-4,
					`indicate(1.4) with rushInto must peak at 1.4, got ${iCirc.scale}`
				);
				assert.deepEqual(
					iCirc.resolveColor((r) => detPalette[r]),
					detPalette.danger,
					'indicate must peak at danger RGB at t=0.5'
				);
				retScene.seek(250); // t=0.25 -> rushInto(0.5) ≈ 0.1402 (vs smooth(0.5)=0.5 -> scale=1.25)
				const expectedRushScale = 1 + 0.5 * engine.rushInto(0.5);
				assert.ok(
					Math.abs(pCirc.scale - expectedRushScale) < 1e-3,
					`pulse with rushInto must apply rushInto envelope (expected ${expectedRushScale}, got ${pCirc.scale})`
				);
				retScene.seek(1000); // end -> all three return to baseline!
				assert.ok(
					Math.abs(pCirc.scale - 1) < 1e-6,
					`pulse with smooth/rushInto must return to scale 1, got ${pCirc.scale}`
				);
				assert.ok(
					Math.abs(iCirc.scale - 1) < 1e-6,
					`indicate with rushInto must return to scale 1, got ${iCirc.scale}`
				);
				assert.deepEqual(
					iCirc.resolveColor((r) => detPalette[r]),
					detPalette.secondary,
					'indicate must restore secondary RGB at end'
				);
				assert.ok(
					Math.hypot(wCirc.localQuat[0], wCirc.localQuat[1], wCirc.localQuat[2]) < 1e-6,
					`wiggle with rushInto must return to identity rotation, got ${wCirc.localQuat}`
				);

				// Point supports orbital rotate(), wiggle(), setIdleRotation(), and reactive `at` rotation
				const ptRotScene = new engine.Scene({ title: 'PointRotation' });
				const orbitPt = new engine.Point([2, 0, 0]);
				const atPt = new engine.Point([0, 0, 0], { at: () => [0, 3, 0] });
				ptRotScene.add(orbitPt, atPt).beat('pr');
				ptRotScene.play(
					engine.rotate(orbitPt, engine.PI / 2, { about: engine.ORIGIN, runTime: 1 }),
					engine.rotate(atPt, engine.PI / 2, { about: engine.ORIGIN, runTime: 1 })
				);
				ptRotScene.build();
				ptRotScene.seek(1000);
				assert.ok(
					Math.hypot(orbitPt.worldPoint[0] - 0, orbitPt.worldPoint[1] - 2, orbitPt.worldPoint[2]) <
						1e-4,
					`rotate(Point([2,0,0]), PI/2, { about: ORIGIN }) must land at [0,2,0], got ${orbitPt.worldPoint}`
				);
				assert.ok(
					Math.hypot(atPt.worldPoint[0] - -3, atPt.worldPoint[1] - 0, atPt.worldPoint[2]) < 1e-4,
					`rotate(Point({ at: () => [0,3,0] }), PI/2, { about: ORIGIN }) must land at [-3,0,0], got ${atPt.worldPoint}`
				);

				// seek() resets general onIdle mutations (e.g. opacity) AND lets timeline tweens win (even past completed tweens)
				const idleScene = new engine.Scene({ title: 'IdleGeneralReset' });
				const idleShape = new engine.Circle(1);
				idleScene.add(idleShape).beat('b1');
				idleScene.play(idleShape.animate.setOpacity(0.4, { runTime: 1 }));
				idleScene.wait(0.5);
				idleScene.onIdle((idleSec) => {
					idleShape.setOpacity(1 - 0.3 * Math.sin(idleSec));
				});
				idleScene.build();
				idleScene.seek(0);
				for (let k = 0; k <= 10; k++) idleScene.tickIdle(k * 0.15);
				assert.ok(
					idleShape.opacity < 0.8,
					`onIdle must mutate opacity during idle, got ${idleShape.opacity}`
				);
				idleScene.seek(50); // intra-beat timeline seek clears onIdle and applies tween at 50ms
				idleScene.seek(0);
				assert.ok(
					Math.abs(idleShape.opacity - 1) < 1e-6,
					`seek(0) must clear general onIdle opacity mutation, got ${idleShape.opacity}`
				);
				idleScene.seek(1000);
				for (let k = 0; k <= 10; k++) idleScene.tickIdle(k * 0.15);
				idleScene.seek(1200); // forward seek past already-completed opacity tween [0..1000]!
				assert.ok(
					Math.abs(idleShape.opacity - 0.4) < 1e-5,
					`Forward seek past completed tween after onIdle must preserve 0.4, got ${idleShape.opacity}`
				);

				// Shape-bound Line, Arrow, Brace, and AngleArc inside a warped Group are warped ONCE, not twice
				const warpPtA = new engine.Point([0, 0, 0]);
				const warpPtB = new engine.Point([1, 0, 0]);
				const warpPtC = new engine.Point([0, 1, 0]);
				const warpLine = new engine.Line(warpPtA, warpPtB);
				const warpArrow = new engine.Arrow(warpPtA, warpPtB);
				const warpBrace = new engine.Brace(warpPtA, warpPtB, engine.DOWN);
				const warpAngle = new engine.AngleArc(warpPtA, warpPtB, warpPtC, { radius: 0.4 });
				const warpedGrp = new engine.Group(
					warpPtA,
					warpPtB,
					warpPtC,
					warpLine,
					warpArrow,
					warpBrace,
					warpAngle
				);
				warpedGrp.warp(([x, y, z]) => [x * 2, y, z]);
				assert.ok(
					Math.abs(warpPtB.worldPoint[0] - 2) < 1e-5,
					`Warped Point x must be 2, got ${warpPtB.worldPoint[0]}`
				);
				const lineEndX = warpLine.fullPoints().at(-1)[0];
				assert.ok(
					Math.abs(lineEndX - 2) < 1e-4,
					`Shape-bound Line inside warped Group (x -> 2x) must end at x=2, not double-warped x=4 (got ${lineEndX})`
				);
				assert.ok(
					Math.abs(warpArrow.resolveAttach('tip')[0] - 2) < 1e-4,
					`Shape-bound Arrow tip inside warped Group must sit at x=2, got ${warpArrow.resolveAttach('tip')[0]}`
				);
				assert.ok(
					Math.abs(warpBrace.resolveAttach('tip')[0] - 1) < 1e-4,
					`Shape-bound Brace midpoint inside warped Group must sit at x=1, got ${warpBrace.resolveAttach('tip')[0]}`
				);
				// Axes.fromStage & NumberLine.fromStage inside warped Groups (both linear & smooth nonlinear!)
				const warpAxes = new engine.Axes({
					xRange: [0, 4],
					yRange: [0, 2],
					origin: [0, 0, 0],
					xLength: 4,
					yLength: 2
				});
				const warpNL = new engine.NumberLine({ range: [-2, 2], length: 4 });
				const warpCoordGrp = new engine.Group(warpAxes, warpNL).warp(([x, y, z]) => [
					x * 2 + 0.15 * Math.sin(y),
					y * 1.5,
					z
				]);
				const axStagePt = warpAxes.toStage([2.5, 1.2, 0]);
				const axRoundTrip = warpAxes.fromStage(axStagePt);
				assert.ok(
					Math.hypot(axRoundTrip[0] - 2.5, axRoundTrip[1] - 1.2) < 1e-6,
					`Axes.fromStage(toStage([2.5, 1.2])) inside nonlinearly warped Group must round-trip cleanly, got ${axRoundTrip}`
				);
				assert.ok(
					warpCoordGrp.children.length === 2,
					`Axes.fromStage(toStage([2.5, 1.2])) inside nonlinearly warped Group must round-trip cleanly, got ${axRoundTrip}`
				);
				const nlStagePt = warpNL.toStage([1.25, 0, 0]);
				const nlRoundTrip = warpNL.fromStage(nlStagePt);
				assert.ok(
					Math.abs(nlRoundTrip[0] - 1.25) < 1e-6,
					`NumberLine.fromStage(toStage([1.25])) inside warped Group must round-trip cleanly, got ${nlRoundTrip}`
				);

				// Compile-time state cache sees moveAlong's start-point snap AND seeking before step restores pre-step position
				const maCamScene = new engine.Scene({ title: 'MoveAlongFrameCamera' });
				const maDot = new engine.Point([-5, -4, 0]);
				const maTrack = new engine.Line([4, 3, 0], [6, 3, 0]);
				maCamScene.add(maDot, maTrack).beat('b1').wait(0.5);
				maCamScene.play(
					engine.moveAlong(maDot, maTrack, { runTime: 1 }),
					maCamScene.frameCamera(maDot, { runTime: 1 })
				);
				maCamScene.build();
				maCamScene.seek(1500);
				assert.ok(
					Math.hypot(maCamScene.camera.x - 4, maCamScene.camera.y - 3) < 1e-3,
					`frameCamera(dot) paired with moveAlong(dot, track) must frame track start [4,3] instead of stale [-5,-4], got [${maCamScene.camera.x}, ${maCamScene.camera.y}]`
				);
				maCamScene.seek(200);
				assert.ok(
					Math.hypot(maDot.worldPoint[0] - -5, maDot.worldPoint[1] - -4) < 1e-4,
					`Seeking before moveAlong step must keep dot at [-5,-4], got ${maDot.worldPoint}`
				);

				// write() reuse throws; nested LaTeX braces compile all numerator/radical/denominator glyphs cleanly
				const wrReuseScene = new engine.Scene({ title: 'WriteReuse' });
				const wrCurve = new engine.Circle(1);
				const wrSpec = engine.write(wrCurve);
				wrReuseScene.add(wrCurve).beat('wr');
				wrReuseScene.play(wrSpec);
				assert.throws(() => wrReuseScene.play(wrSpec), /write\(Circle\).*cannot be reused/);

				const nestedBracesCompiled = compileLatexFormula(String.raw`{{\frac{\sqrt{a}}{b}}}`);
				assert.ok(
					nestedBracesCompiled.parts.length >= 3,
					`Nested double braces must compile all numerator/radical/denominator glyphs cleanly, got ${nestedBracesCompiled.parts.length} parts`
				);

				// Zero-length rotation axis throws across math & motion verbs
				assert.throws(() => engine.rotatePoint3D([1, 0, 0], [0, 0, 0], 1), /non-zero/i);
				assert.throws(() => engine.quatFromAxisAngle([0, 0, 0], 1), /non-zero/i);
				assert.throws(
					() => engine.rotate(new engine.Circle(1), 1, { axis: [0, 0, 0] }),
					/non-zero/i
				);
				assert.throws(() => engine.wiggle(new engine.Circle(1), { axis: [0, 0, 0] }), /non-zero/i);

				// Non-linear Murmur3 Curve cache invalidates when opposing vertex shifts sum to 0
				let shiftDelta = 0;
				const hashPts = [
					[-1, 0, 0],
					[0, 0, 0],
					[1, 0, 0]
				];
				const hashCurve = new engine.Curve(
					() => {
						hashPts[0][1] = shiftDelta;
						hashPts[2][1] = -shiftDelta; // linear sum stays 0!
						return hashPts;
					},
					{ exact: true }
				);
				assert.equal(hashCurve.fullPoints()[0][1], 0);
				shiftDelta = 2;
				assert.equal(
					hashCurve.fullPoints()[0][1],
					2,
					'Opposing +2 / -2 vertex shifts in mutated array must invalidate FNV-1a Curve cache'
				);

				// Curve triangulation handles >20 inner holes without dropping triangles
				const bigOuter = engine.circlePoints(5, [0, 0, 0], 0, 48).points;
				const manyHoles = Array.from({ length: 22 }, (_, idx) => {
					const r = idx < 8 ? 1.5 : 3.2;
					const a = ((idx < 8 ? idx : idx - 8) * engine.TAU) / (idx < 8 ? 8 : 14);
					const cx = Math.cos(a) * r;
					const cy = Math.sin(a) * r;
					return engine.circlePoints(0.22, [cx, cy, 0], 0, 16).points;
				});
				const multiHoleTris = engine.triangulateCurvePieces([bigOuter, ...manyHoles]);
				assert.ok(
					multiHoleTris.length > 200,
					`triangulateCurvePieces with 22 holes must return full mesh (${multiHoleTris.length} tris)`
				);

				// Curve morph preserves mixed [closed, open] per-piece flags across a restore() -> morph() bridge
				const mixedCurve = new engine.Curve(() => [
					engine.circlePoints(1, [0, 0, 0], 0, 16),
					{ points: engine.linePoints([-1, -2, 0], [1, -2, 0]), closed: false }
				]);
				const mixedScene = new engine.Scene({ title: 'MixedClosedMorphBridge' });
				mixedScene.add(mixedCurve).beat('mc');
				mixedCurve.saveState();
				mixedScene.play(
					engine.morph(
						mixedCurve,
						() => [
							engine.circlePoints(1.5, [0, 0, 0], 0, 16),
							{ points: engine.linePoints([-1.5, -2, 0], [1.5, -2, 0]), closed: false }
						],
						{ runTime: 0.5 }
					)
				);
				mixedScene.play(engine.restore(mixedCurve, { runTime: 0.5 }));
				// Now morphCursor is 0 while forms.length is 2 -> next morph() creates a genuine bridge form!
				mixedScene.play(
					engine.morph(
						mixedCurve,
						() => [
							engine.circlePoints(2.0, [0, 0, 0], 0, 16),
							{ points: engine.linePoints([-2, -2, 0], [2, -2, 0]), closed: false }
						],
						{ runTime: 1.0 }
					)
				);
				mixedScene.build();
				mixedScene.seek(1500);
				const midVis = mixedCurve.visiblePieces();
				const openPiece = midVis[1];
				assert.ok(
					mixedCurve.forms.length === 4,
					`Open piece in mixed [closed, open] bridge morph must stay open: forms=${mixedCurve.forms.length}, start=${openPiece[0]}, end=${openPiece.at(-1)}`
				);
				assert.ok(
					Math.hypot(openPiece[0][0] - openPiece.at(-1)[0], openPiece[0][1] - openPiece.at(-1)[1]) >
						1.5,
					`Open piece in mixed [closed, open] bridge morph must stay open: forms=${mixedCurve.forms.length}, start=${openPiece[0]}, end=${openPiece.at(-1)}`
				);

				// SpaceGrid scales x-tip with span & shift; VectorField transforms cleanly inside Group
				const sg2 = new engine.SpaceGrid({ span: 2 }).shift([5, 0, 0]);
				const xTip = sg2.resolveAttach('x-tip');
				const expectedXTip = 5 + 2 * 0.95 + 0.105 * (2 / 3.8);
				assert.ok(
					Math.abs(xTip[0] - expectedXTip) < 1e-5,
					`SpaceGrid({ span: 2 }).shift([5,0,0]) x-tip must equal ${expectedXTip}, got ${xTip}`
				);
				assert.ok(
					Math.abs(xTip[1]) < 1e-6,
					`SpaceGrid({ span: 2 }).shift([5,0,0]) x-tip must equal ${expectedXTip}, got ${xTip}`
				);
				const vf = new engine.VectorField(([x, y]) => [1, 0, 0 * (x + y)], {
					xRange: [-1, 1],
					yRange: [0, 0],
					step: 2
				});
				const vfGrp = new engine.Group(vf).shift([10, 0, 0]);
				assert.ok(
					vfGrp.children.length === 1,
					`VectorField inside shifted Group must shift arrows cleanly to x=10, got ${vf.center()}`
				);
				assert.ok(
					Math.abs(vf.center()[0] - 10) < 1e-3,
					`VectorField inside shifted Group must shift arrows cleanly to x=10, got ${vf.center()}`
				);

				// Param.tinker preserves fractional unwind weight (0 < tinkerWeight < 1)
				const unwParam = new engine.Param(1, { min: 0, max: 10 });
				unwParam.tinker(5);
				unwParam.tinkerWeight = 0.4;
				unwParam.tinker(6);
				assert.ok(
					Math.abs(unwParam.tinkerWeight - 0.4) < 1e-6,
					`Param.tinker during fractional unwind must preserve tinkerWeight=0.4, got ${unwParam.tinkerWeight}`
				);

				const sgScene = new engine.Scene({ title: 'SpaceGridOrbit' });
				const sgOrbit = new engine.SpaceGrid({ span: 2 });
				sgScene.add(sgOrbit).beat('sg');
				sgScene.play(engine.rotate(sgOrbit, engine.PI / 2, { about: [2, 0, 0], runTime: 1 }));
				sgScene.build();
				sgScene.seek(1000);
				// Origin [0,0,0] rotated +90° around [2,0,0] lands at [2, -2, 0], and local [+x,0,0] points +Y!
				const sgOriginAfter = sgOrbit.transformPoint(engine.ORIGIN);
				const sgXTipAfter = sgOrbit.resolveAttach('x-tip');
				assert.ok(
					Math.hypot(sgOriginAfter[0] - 2, sgOriginAfter[1] - -2) < 1e-5,
					`SpaceGrid orbital rotate({ about: [2,0,0] }) must keep transformPoint(ORIGIN)=${sgOriginAfter} & x-tip=${sgXTipAfter} aligned`
				);
				assert.ok(
					Math.abs(sgXTipAfter[0] - 2) < 1e-5,
					`SpaceGrid orbital rotate({ about: [2,0,0] }) must keep transformPoint(ORIGIN)=${sgOriginAfter} & x-tip=${sgXTipAfter} aligned`
				);
				assert.ok(
					Math.abs(sgXTipAfter[1] - (-2 + 2 * 0.95 + 0.105 * (2 / 3.8))) < 1e-5,
					`SpaceGrid orbital rotate({ about: [2,0,0] }) must keep transformPoint(ORIGIN)=${sgOriginAfter} & x-tip=${sgXTipAfter} aligned`
				);

				// glyph-path parser: uppercase E exponents, non-M command after Z, and SVG A elliptical arcs (spaced & compressed flags)
				const expContours = glyphPathMod.parseGlyphPath2D('M0 0L1E2 1E-3L100 50Z');
				assert.equal(expContours.length, 1);
				assert.ok(
					Math.abs(expContours[0][1][0] - 100) < 1e-4,
					`Uppercase 1E2 must parse as 100, got ${expContours[0][1][0]}`
				);
				const postZContours = glyphPathMod.parseGlyphPath2D('M0 0L10 0L10 10Z L20 20L30 20Z');
				assert.equal(
					postZContours.length,
					2,
					`L command directly after Z must start a second contour, got ${postZContours.length}`
				);
				const arcContours = glyphPathMod.parseGlyphPath2D(
					'M10 0A10 10 0 1 1 -10 0A10 10 0 1110 0Z'
				);
				assert.ok(
					arcContours.length === 1,
					`SVG A elliptical arcs (including compressed 1110 flags) must subdivide into smooth circle points, got ${arcContours[0]?.length}`
				);
				assert.ok(
					arcContours[0].length >= 12,
					`SVG A elliptical arcs (including compressed 1110 flags) must subdivide into smooth circle points, got ${arcContours[0]?.length}`
				);

				// Multi-beat Group pivots, cross-boundary warps, top-level delay scaling & triangulation invariants
				// 1. Group step-start pivot re-anchoring across beats (rotate & pulse around live child center!)
				const gpScene = new engine.Scene({ title: 'GroupStepStartPivot' });
				const gpA = new engine.Point([0, 0, 0]);
				const gpB = new engine.Point([1, 0, 0]);
				const gpGrp = new engine.Group(gpA, gpB); // initial center = [0.5, 0, 0]
				gpScene.add(gpGrp).beat('b1');
				gpScene.play(gpB.animate.moveTo([5, 0, 0], { runTime: 0.5 })); // center moves to [2.5, 0, 0]
				gpScene.beat('b2');
				gpScene.play(engine.pulse(gpGrp, 2.0, { runTime: 0.5, rateFunc: engine.linear }));
				gpScene.play(engine.rotate(gpGrp, engine.PI, { runTime: 0.5 }));
				gpScene.build();
				gpScene.seek(750); // peak of pulse -> center must stay at [2.5, 0, 0]!
				assert.ok(
					Math.abs(gpGrp.center()[0] - 2.5) < 1e-4,
					`pulse(grp) after child moved must scale around [2.5,0,0], got ${gpGrp.center()}`
				);
				gpScene.seek(1500); // end of rotate(grp, PI) -> center must stay at [2.5, 0, 0], NOT swing to -1.5!
				assert.ok(
					Math.abs(gpGrp.center()[0] - 2.5) < 1e-4,
					`rotate(grp, PI) after child moved must pivot around [2.5,0,0], got ${gpGrp.center()}`
				);

				// 2. Placement & moveAlong inside warped Group + rotate({ about }) on warped Point + cross-boundary warps
				const wpDot = new engine.Point([0, 0, 0]);
				const wpGrp = new engine.Group(wpDot).warp(([x, y, z]) => [x * 2, y, z]);
				wpDot.moveTo([4, 0, 0]);
				assert.ok(
					Math.abs(wpDot.worldPoint[0] - 4) < 1e-4,
					`moveTo([4,0,0]) inside x->2x warped Group must land at world x=4, got ${wpDot.worldPoint[0]}`
				);
				assert.ok(
					wpGrp.children.length === 1,
					`moveTo([4,0,0]) inside x->2x warped Group must land at world x=4, got ${wpDot.worldPoint[0]}`
				);

				const warpedSelfPt = new engine.Point([2, 0, 0]).warp(([x, y, z]) => [x * 2, y, z]); // drawn at [4, 0, 0]
				const wsScene = new engine.Scene({ title: 'WarpedPointAbout' });
				wsScene.add(warpedSelfPt).beat('ws');
				wsScene.play(engine.rotate(warpedSelfPt, engine.PI, { about: [4, 0, 0], runTime: 0.5 }));
				wsScene.build();
				wsScene.seek(500);
				assert.ok(
					Math.abs(warpedSelfPt.worldPoint[0] - 4) < 1e-4,
					`Rotating x->2x warped Point([2,0,0]) about its drawn position [4,0,0] must keep it at [4,0,0], got ${warpedSelfPt.worldPoint}`
				);

				// Cross-boundary warp: Line inside warped Group bound to outside Point, and replace(warpedSrc, unwarpedDst)
				const outPt = new engine.Point([2, 0, 0]);
				const inLine = new engine.Line([0, 0, 0], outPt);
				const crossWarpGrp = new engine.Group(inLine).warp(([x, y, z]) => [x * 2, y, z]);
				assert.ok(
					Math.abs(inLine.pointAt(1)[0] - 2) < 1e-4,
					`Line inside x->2x Group bound to outside Point([2,0,0]) must end at world x=2, got ${inLine.pointAt(1)[0]}`
				);
				assert.ok(
					crossWarpGrp.children.length === 1,
					`Line inside x->2x Group bound to outside Point([2,0,0]) must end at world x=2, got ${inLine.pointAt(1)[0]}`
				);

				const repWarpScene = new engine.Scene({ title: 'ReplaceWarpedToUnwarped' });
				const repSrc = new engine.Circle(1).warp(([x, y, z]) => [x * 2, y, z]);
				const repDst = new engine.Rectangle(2, 2, { presence: 0 }).moveTo([3, 0, 0]);
				repWarpScene.add(repSrc, repDst).beat('rw');
				repWarpScene.play(engine.replace(repSrc, repDst, { runTime: 1, rateFunc: engine.linear }));
				repWarpScene.build();
				repWarpScene.seek(910);
				assert.ok(
					Math.abs(repSrc.center()[0] - 3) < 0.05,
					`replace(warpedSrc, unwarpedDst) at 910ms must approach [3,0,0] width 2 cleanly without double-warp, got center=${repSrc.center()}, w=${repSrc.bounds().width}`
				);
				assert.ok(
					Math.abs(repSrc.bounds().width - 2) < 0.08,
					`replace(warpedSrc, unwarpedDst) at 910ms must approach [3,0,0] width 2 cleanly without double-warp, got center=${repSrc.center()}, w=${repSrc.bounds().width}`
				);

				// Cubic warp inversion accuracy (`x + x^3 = 10`)
				const cubicAxes = new engine.Axes({
					xRange: [0, 5],
					yRange: [0, 2],
					origin: [0, 0, 0],
					xLength: 5,
					yLength: 2
				}).warp(([x, y, z]) => [x + x * x * x, y, z]);
				const cubicStage = cubicAxes.toStage([1.817, 1, 0]);
				const cubicBack = cubicAxes.fromStage(cubicStage);
				assert.ok(
					Math.abs(cubicBack[0] - 1.817) < 1e-5,
					`Damped Newton invertWarp3D on x + x^3 must invert accurately, got ${cubicBack[0]}`
				);

				// 3. Top-level delay in scene.play(..., { runTime }) + Param.animate.set({ delay })
				const dlyScene = new engine.Scene({ title: 'TopLevelDelayScale' });
				const dlyA = new engine.Point([-1, 0, 0], { presence: 0 });
				const dlyB = new engine.Point([1, 0, 0], { presence: 0 });
				const dlyP = new engine.Param(0);
				dlyScene.add(dlyA, dlyB).beat('d');
				dlyScene.play(
					engine.fadeIn(dlyA, { delay: 0.5, runTime: 1 }),
					engine.fadeIn(dlyB, { runTime: 1 }),
					dlyP.animate.set(10, { delay: 0.5, runTime: 1 }),
					{ runTime: 1 }
				);
				dlyScene.build();
				assert.equal(
					dlyScene.durationMs,
					1000,
					`play(..., { delay: 0.5 }, { runTime: 1 }) must scale into 1000ms total, got ${dlyScene.durationMs}`
				);
				dlyScene.seek(1000);
				assert.equal(dlyP.value, 10);

				// 4. Point({ at }) ignores initial positional arg (no double-offset), works inside shifted Group, + post-rotation animate.shift()
				const nonDoubledAt = new engine.Point([5, -3, 0], { at: () => [1, 2, 0] });
				assert.ok(
					Math.hypot(nonDoubledAt.worldPoint[0] - 1, nonDoubledAt.worldPoint[1] - 2) < 1e-6,
					`new Point(initialPos, { at }) must sit at at() [1,2,0], never initialPos + at(), got ${nonDoubledAt.worldPoint}`
				);
				const riderPt = new engine.Point([0, 0, 0], { at: () => [4, 2, 0] });
				const riderGrp = new engine.Group(riderPt).shift([5, 0, 0]);
				assert.ok(
					Math.hypot(riderPt.worldPoint[0] - 4, riderPt.worldPoint[1] - 2) < 1e-5,
					`Point({ at }) inside shifted Group must track stage target [4,2,0] without double Group shift, got ${riderPt.worldPoint}`
				);
				assert.ok(
					riderGrp.children.length === 1,
					`Point({ at }) inside shifted Group must track stage target [4,2,0] without double Group shift, got ${riderPt.worldPoint}`
				);
				const pAtRotScene = new engine.Scene({ title: 'PointAtRotShift' });
				const pAt = new engine.Point([0, 0, 0], { at: () => [0, 3, 0] });
				pAtRotScene.add(pAt).beat('p');
				pAtRotScene.play(engine.rotate(pAt, engine.PI / 2, { about: engine.ORIGIN, runTime: 0.5 }));
				pAtRotScene.play(pAt.animate.shift([2, 0, 0], { runTime: 0.5 }));
				pAtRotScene.build();
				pAtRotScene.seek(1000);
				assert.ok(
					Math.hypot(pAt.worldPoint[0] - -1, pAt.worldPoint[1] - 0) < 1e-4,
					`Post-rotation +2 X shift on rotated Point({ at: [0,3,0] }) at [-3,0,0] must land at [-1,0,0], got ${pAt.worldPoint}`
				);

				// 5. restore() after morph() + scaleTo() lands at exact saved center [0, 0, 0]
				const restScene = new engine.Scene({ title: 'RestoreMorphScale' });
				const restBox = new engine.Rectangle(2, 2);
				restScene.add(restBox).beat('r');
				restBox.saveState();
				restScene.play(
					engine.morph(restBox, () => engine.rectanglePoints(2, 2, [3, 0, 0]), { runTime: 0.5 }),
					restBox.animate.scaleTo(2, { runTime: 0.5 })
				);
				restScene.play(engine.restore(restBox, { runTime: 0.5 }));
				restScene.build();
				restScene.seek(1000);
				assert.ok(
					Math.hypot(restBox.center()[0], restBox.center()[1]) < 1e-4,
					`restore() after off-center morph() + scaleTo(2) must return to [0,0,0] scale 1, got center=${restBox.center()}, scale=${restBox.scale}`
				);
				assert.ok(
					Math.abs(restBox.scale - 1) < 1e-5,
					`restore() after off-center morph() + scaleTo(2) must return to [0,0,0] scale 1, got center=${restBox.center()}, scale=${restBox.scale}`
				);

				// 6. Symmetric Surface 32x32 pivot === [0,0,0] & unfolded Solid bounds wider than folded
				const symSurf = new engine.Surface(() => engine.planeGrid(4, 4, 32, 32));
				assert.ok(
					Math.hypot(symSurf.localPivot[0], symSurf.localPivot[1], symSurf.localPivot[2]) < 1e-9,
					`Surface(planeGrid(4,4,32,32)) localPivot must be [0,0,0], got ${symSurf.localPivot}`
				);
				const foldedCube = new engine.Solid('Cube', { fold: 1 });
				const flatCubeNet = new engine.Solid('Cube', { fold: 0 });
				assert.ok(
					flatCubeNet.bounds().width > foldedCube.bounds().width * 1.8,
					`Unfolded Cube net bounds (${flatCubeNet.bounds().width}) must be wider than folded Cube (${foldedCube.bounds().width})`
				);

				// 7. Scene.seek() runs onIdle(0, 0) AFTER updating Params at ms & resets beatIdleSec = 0
				const idleParamScene = new engine.Scene({ title: 'IdleFreshParam' });
				const ip = new engine.Param(0.2);
				const ic = new engine.Circle(1, { opacity: 0.2 });
				idleParamScene.add(ic).beat('b1');
				idleParamScene.play(ip.animate.set(0.8, { runTime: 1 }));
				idleParamScene.onIdle((idleSec) => {
					ic.setOpacity(ip.value * Math.cos(idleSec));
				});
				idleParamScene.build();
				idleParamScene.seek(0);
				idleParamScene.tickIdle(1.0);
				idleParamScene.tickIdle(1.2);
				assert.ok(idleParamScene.beatIdleSec > 0);
				idleParamScene.seek(1000);
				assert.equal(idleParamScene.beatIdleSec, 0, 'seek() must reset beatIdleSec to 0');
				assert.ok(
					Math.abs(ic.opacity - 0.8) < 1e-5,
					`onIdle(0,0) during seek(1000) must read fresh ip.value=0.8, got ${ic.opacity}`
				);

				// 8. setIdleRotation zero-axis guard, Shape.hasAttach, frameCamera + fadeIn({ shift }) order independence
				assert.throws(() => new engine.Circle(1).setIdleRotation([0, 0, 0], 0.5), /non-zero/i);
				assert.equal(arr.hasAttach('tip'), true);
				assert.equal(arr.hasAttach('bogus'), false);

				const fcSceneA = new engine.Scene({ title: 'FrameCamOrderA' });
				const fcDotA = new engine.Point([4, 3, 0], { presence: 0 });
				fcSceneA
					.add(fcDotA)
					.beat('fc')
					.play(
						engine.fadeIn(fcDotA, { shift: [0, -10, 0], runTime: 1 }),
						fcSceneA.frameCamera(fcDotA, { runTime: 1 })
					);
				fcSceneA.build();
				fcSceneA.seek(1000);
				assert.ok(
					Math.hypot(fcSceneA.camera.x - 4, fcSceneA.camera.y - 3) < 1e-3,
					`frameCamera(d) paired after fadeIn(d, { shift }) must frame resting [4,3], got [${fcSceneA.camera.x}, ${fcSceneA.camera.y}]`
				);

				// 9. Partially overlapping split circles stay filled (not torn as hole), closed single-cubic loop & <text> guard
				const overlapTris = engine.triangulateCurvePieces([
					engine.circlePoints(2, [0, 0, 0], 0, 24).points,
					engine.circlePoints(1.2, [1.5, 0, 0], 0, 24).points // center inside r=2, right half protrudes outside!
				]);
				const triArea2D = overlapTris.reduce((sum, [a, b, c]) => {
					return (
						sum + 0.5 * Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]))
					);
				}, 0);
				assert.ok(
					triArea2D > Math.PI * 4 + Math.PI * 1.44 - 0.8,
					`Partially overlapping loops must both triangulate as filled exteriors (sum area ~17.0), got ${triArea2D}`
				);

				const teardropContours = glyphPathMod.parseGlyphPath2D('M 0 0 C 0 500 500 500 0 0 Z');
				assert.ok(
					teardropContours.length === 1,
					`Closed single-cubic loop (p0 === p3) must subdivide instead of collapsing, got ${JSON.stringify(teardropContours)}`
				);
				assert.ok(
					teardropContours[0].length >= 8,
					`Closed single-cubic loop (p0 === p3) must subdivide instead of collapsing, got ${JSON.stringify(teardropContours)}`
				);
				assert.throws(
					() => compileLatexFormula(String.raw`\text{Poincaré}`),
					/unvectorized <text> glyph/i
				);

				// Multi-step Group scale/shift/pulse pivots, shared Param reset, frameCamera ordering & Actor SVG joints
				// (a) Earlier Group pulse() steps keep their own step-start pivot after later child moves + pulses
				{
					const gpScene = new engine.Scene({ title: 'GroupMultiPulsePivot' });
					const pLeft = new engine.Point([0, 0, 0]);
					const pRight = new engine.Point([1, 0, 0]);
					const grp = new engine.Group(pLeft, pRight);
					gpScene.add(grp);
					gpScene
						.beat('b1')
						.play(engine.pulse(grp, 2, { runTime: 1, rateFunc: engine.thereAndBack }));
					gpScene.beat('b2').play(pRight.animate.moveTo([5, 0, 0], { runTime: 1 }));
					gpScene
						.beat('b3')
						.play(engine.pulse(grp, 2, { runTime: 1, rateFunc: engine.thereAndBack }));
					gpScene.build();
					gpScene.seek(2500); // peak of Beat 3 pulse (live center [2.5, 0, 0])
					assert.ok(
						Math.abs((pLeft.worldPoint[0] + pRight.worldPoint[0]) * 0.5 - 2.5) < 1e-4,
						`Beat 3 pulse must scale around [2.5,0,0], got [${pLeft.worldPoint[0]}, ${pRight.worldPoint[0]}]`
					);
					gpScene.seek(500); // scrub back to peak of Beat 1 pulse (original center [0.5, 0, 0]!)
					assert.ok(
						Math.abs(pLeft.worldPoint[0] - -0.5) < 1e-4,
						`Scrubbing back to Beat 1 pulse left X=-0.5, got ${pLeft.worldPoint[0]}`
					);
					assert.ok(
						Math.abs(pRight.worldPoint[0] - 1.5) < 1e-4,
						`Scrubbing back to Beat 1 pulse right X=1.5, got ${pRight.worldPoint[0]}`
					);

					// Combined Group shift + scaleTo ordering invariance, fadeIn({shift}) + pulse, & wiggle after child moved
					const mkShiftScale = (swap) => {
						const sc = new engine.Scene({ title: swap ? 'ScaleShiftB' : 'ScaleShiftA' });
						const a = new engine.Point([0, 0, 0]);
						const b = new engine.Point([1, 0, 0]);
						const g = new engine.Group(a, b);
						sc.add(g);
						void g.localPivot;
						sc.beat('m').play(b.animate.moveTo([5, 0, 0], { runTime: 0.5 })); // live center = [2.5, 0, 0]
						const sAnim = g.animate.shift([3, 0, 0], { runTime: 0.5 });
						const kAnim = g.animate.scaleTo(2, { runTime: 0.5 });
						sc.play(...(swap ? [kAnim, sAnim] : [sAnim, kAnim]));
						sc.build();
						sc.seek(1000);
						return g.center()[0];
					};
					const cxA = mkShiftScale(false);
					const cxB = mkShiftScale(true);
					assert.ok(
						Math.abs(cxA - 5.5) < 1e-4,
						`play(shift, scaleTo) on moved-child Group must land at 5.5 (got ${cxA})`
					);
					assert.ok(
						Math.abs(cxB - 5.5) < 1e-4,
						`play(scaleTo, shift) on moved-child Group must land at 5.5 (got ${cxB})`
					);

					const fpScene = new engine.Scene({ title: 'FadePulseCombo' });
					const fpA = new engine.Point([0, 0, 0]);
					const fpB = new engine.Point([0, 1, 0]);
					const fpGrp = new engine.Group(fpA, fpB, { presence: 0 });
					fpScene.add(fpGrp);
					void fpGrp.localPivot; // freezes initial localPivot at [0, 0.5, 0]
					fpB.moveTo([0, 5, 0]); // live center = [0, 2.5, 0] along SAME Y axis as fadeIn shift!
					fpScene
						.beat('fp')
						.play(
							engine.fadeIn(fpGrp, { shift: [0, 1, 0], runTime: 1, rateFunc: engine.linear }),
							engine.pulse(fpGrp, 1.4, { runTime: 1, rateFunc: engine.thereAndBack })
						);
					fpScene.build();
					// At peak pulse t=500ms: fadeIn shiftY is -0.5, and pulse(1.4) around [0, 2.5, 0] MUST NOT drift Y!
					fpScene.seek(500);
					assert.ok(
						Math.abs(fpGrp.center()[0] - 0) < 1e-4,
						`Mid-pulse fadeIn+pulse X=0, got ${fpGrp.center()[0]}`
					);
					assert.ok(
						Math.abs(fpGrp.center()[1] - 2.0) < 1e-4,
						`Mid-pulse fadeIn+pulse Y=2.0, got ${fpGrp.center()[1]}`
					);
					fpScene.seek(1000);
					assert.ok(
						Math.abs(fpGrp.center()[0] - 0) < 1e-5,
						`Settled fadeIn+pulse X=0, got ${fpGrp.center()[0]}`
					);
					assert.ok(
						Math.abs(fpGrp.center()[1] - 2.5) < 1e-5,
						`Settled fadeIn+pulse Y=2.5, got ${fpGrp.center()[1]}`
					);

					const wigScene = new engine.Scene({ title: 'WiggleGroupMovedChild' });
					const wA = new engine.Point([0, 0, 0]);
					const wB = new engine.Point([1, 0, 0]);
					const wGrp = new engine.Group(wA, wB);
					wigScene.add(wGrp);
					void wGrp.localPivot;
					wigScene.beat('r').play(engine.rotate(wGrp, engine.PI / 3, { runTime: 0.5 }));
					wigScene.beat('m').play(wB.animate.moveTo([5, 0, 0], { runTime: 0.5 }));
					wigScene.beat('w').play(engine.wiggle(wGrp, { angleRad: 0.35, nWiggles: 3, runTime: 1 }));
					wigScene.build();
					wigScene.seek(1000);
					const wigLiveCenter = [...wGrp.center()];
					const baseBaselineDy = wB.worldPoint[1] - wA.worldPoint[1];
					let sawActiveWiggleTilt = false;
					// Probe non-nodal timestamps inside [1000, 2000]ms so sin(2π * 3 * u) is genuinely non-zero!
					for (const t of [1000, 1085, 1250, 1415, 1750, 2000]) {
						wigScene.seek(t);
						if (Math.abs(wB.worldPoint[1] - wA.worldPoint[1] - baseBaselineDy) > 0.08) {
							sawActiveWiggleTilt = true;
						}
						assert.ok(
							Math.hypot(wGrp.center()[0] - wigLiveCenter[0], wGrp.center()[1] - wigLiveCenter[1]) <
								1e-4,
							`wiggle(Group) after prior rotate + child move must keep live center pinned at ${wigLiveCenter} across t=${t}ms, got ${wGrp.center()}`
						);
					}
					assert.equal(
						sawActiveWiggleTilt,
						true,
						'Wiggle test must sample non-zero wiggle tilt angles'
					);
				}

				// (b) Shared Param always resets cleanly on direct beat jump (zero carryOver leak)
				{
					const coScene = new engine.Scene({ title: 'SharedParamCleanReset' });
					const pClean = new engine.Param(0.2, { min: 0, max: 1 });
					const d = new engine.Point([0, 0, 0]);
					coScene.add(d);
					coScene.beat('a').wait(0.5);
					coScene.beat('b').wait(0.5);
					storyLib.defineStory({
						title: 'CleanResetStory',
						scene: coScene,
						beats: [
							{
								id: 'a',
								prose: 'A',
								tinker: [{ kind: 'slider', param: pClean, target: d }]
							},
							{
								id: 'b',
								prose: 'B',
								tinker: [{ kind: 'slider', param: pClean, target: d }]
							}
						]
					});
					coScene.build();
					coScene.applyBeatParams(0, 1);
					pClean.tinker(0.9);
					coScene.applyBeatParams(1, 1); // direct jump Beat 0 -> Beat 1
					assert.ok(
						Math.abs(pClean.value - 0.2) < 1e-5,
						`Shared Param must reset on direct jump, got ${pClean.value}`
					);
				}

				// (c) frameCamera + growFrom inside play() is 100% argument-order independent
				{
					const ordA = new engine.Scene({ title: 'OrderA' });
					const boxA = new engine.Rectangle(3, 2, { presence: 0 });
					ordA
						.add(boxA)
						.beat('a')
						.play(
							ordA.frameCamera(boxA, { runTime: 1 }),
							engine.growFrom(boxA, engine.ORIGIN, { runTime: 1 })
						);
					ordA.build();
					ordA.seek(1000);

					const ordB = new engine.Scene({ title: 'OrderB' });
					const boxB = new engine.Rectangle(3, 2, { presence: 0 });
					ordB
						.add(boxB)
						.beat('b')
						.play(
							engine.growFrom(boxB, engine.ORIGIN, { runTime: 1 }),
							ordB.frameCamera(boxB, { runTime: 1 })
						);
					ordB.build();
					ordB.seek(1000);
					assert.ok(
						Math.abs(ordA.camera.zoom - ordB.camera.zoom) < 1e-5,
						`frameCamera zoom must be identical regardless of play() arg order: A=${ordA.camera.zoom}, B=${ordB.camera.zoom}`
					);
					assert.ok(
						ordB.camera.zoom < 3.0,
						`frameCamera zoom must fit resting bounds (<3.0, got ${ordB.camera.zoom})`
					);

					const maRev = new engine.Scene({ title: 'MoveAlongFrameCameraReverse' });
					const revDot = new engine.Point([-5, -4, 0]);
					const revTrack = new engine.Line([4, 3, 0], [6, 3, 0]);
					maRev
						.add(revDot, revTrack)
						.beat('rev')
						.play(
							maRev.frameCamera(revDot, { runTime: 1 }),
							engine.moveAlong(revDot, revTrack, { runTime: 1 })
						);
					maRev.build();
					maRev.seek(1000);
					assert.ok(
						Math.abs(maRev.camera.x - 4) < 0.05,
						`frameCamera before moveAlong must frame start X=4 (got ${maRev.camera.x})`
					);
					assert.ok(
						Math.abs(maRev.camera.y - 3) < 0.05,
						`frameCamera before moveAlong must frame start Y=3 (got ${maRev.camera.y})`
					);

					// Delayed frameCamera alongside growFrom still frames resting full box, and preserves pre-step shiftX
					const delCam = new engine.Scene({ title: 'DelayedFrameCamera' });
					const delBox = new engine.Rectangle(3, 2, { presence: 0 });
					delCam
						.add(delBox)
						.beat('d')
						.play(
							engine.growFrom(delBox, engine.ORIGIN, { runTime: 1 }),
							delCam.frameCamera(delBox, { delay: 0.5, runTime: 0.5 })
						);
					delCam.build();
					delCam.seek(1000);
					assert.ok(
						Math.abs(delCam.camera.zoom - ordA.camera.zoom) < 1e-5,
						`Delayed frameCamera + growFrom must still frame full box (expected ${ordA.camera.zoom}, got ${delCam.camera.zoom})`
					);

					const shCam = new engine.Scene({ title: 'PreShiftedFrameCamera' });
					const shBox = new engine.Rectangle(2, 1);
					shBox.shiftX = 2.5;
					shCam
						.add(shBox)
						.beat('s')
						.play(shCam.frameCamera(shBox, { runTime: 1 }));
					shCam.build();
					shCam.seek(1000);
					assert.ok(
						Math.abs(shCam.camera.x - 2.5) < 1e-4,
						`frameCamera must preserve real pre-step shiftX=2.5, got camera.x=${shCam.camera.x}`
					);
				}

				// (d) Actor.fromSVG preserves relative part sizes/positions & Actor.joint supports nested parent
				{
					const pc = engine.Actor.fromSVG('DesktopPC', {
						screen: { d: 'M -10 -12 L 10 -12 L 10 0 L -10 0 Z', role: 'secondary' },
						stand: { d: 'M -3 0 L 3 0 L 5 4 L -5 4 Z', role: 'muted' }
					});
					const scrB = pc.part('screen').bounds();
					const stdB = pc.part('stand').bounds();
					assert.ok(
						scrB.width > stdB.width * 1.8,
						`Actor.fromSVG preserves shared width proportion (${scrB.width} vs ${stdB.width})`
					);
					assert.ok(
						scrB.center[1] > stdB.center[1],
						`Actor.fromSVG preserves vertical layout (${scrB.center[1]} vs ${stdB.center[1]})`
					);

					const armRig = new engine.Actor({ name: 'ArmRig' });
					const upper = new engine.Line([0, 0, 0], [1, 0, 0]);
					const fore = new engine.Line([1, 0, 0], [2, 0, 0]);
					const shoulder = armRig.joint('shoulder', [0, 0, 0], upper);
					const elbow = armRig.joint('elbow', [1, 0, 0], fore, { parent: shoulder });
					const rigScene = new engine.Scene({ title: 'NestedJoints' });
					rigScene
						.add(armRig)
						.beat('j')
						.play(engine.rotate(shoulder, engine.PI / 2, { runTime: 1 }));
					rigScene.build();
					rigScene.seek(1000);
					assert.equal(elbow.parent, shoulder);
					assert.ok(
						Math.hypot(armRig.resolveAttach('elbow')[0] - 0, armRig.resolveAttach('elbow')[1] - 1) <
							1e-4,
						`Rotating shoulder by PI/2 carries nested elbow to [0,1,0], got ${armRig.resolveAttach('elbow')}`
					);
					assert.ok(
						Math.abs(fore.bounds().max[1] - 2) < 1e-3,
						`Rotating shoulder by PI/2 carries forearm tip to y=2, got ${fore.bounds().max[1]}`
					);
				}

				// (e) MathJax macro isolation across formulas & \tag{} empty-glyph error
				{
					const withMacro = compileLatexFormula(
						String.raw`\newcommand{\tkLeakTest}{x^2}\tkLeakTest`
					);
					assert.ok(withMacro.parts.length >= 2);
					assert.throws(
						() => compileLatexFormula(String.raw`\tkLeakTest`),
						/Undefined control sequence|\\tkLeakTest/i,
						'Macro defined in one Formula must never leak into subsequent Formula compilations'
					);
					assert.throws(
						() => compileLatexFormula(String.raw`\tag{1}`),
						/zero vector glyph contours/i
					);
				}

				// (f) Edge guards, Axes in moved Group, Solid flat-net explode, & cardless beat phase tables
				{
					const gScene = new engine.Scene({ title: 'EdgeGuards' });
					gScene.beat('g').wait(0.5);
					gScene.build();
					assert.throws(() => gScene.seek(Number.NaN), /finite timestamp/i);
					assert.throws(() => gScene.frameCamera([]), /at least one target/i);
					assert.throws(() => gScene.frameCamera(new engine.Group()), /no geometry/i);
					const minCirc = engine.circlePoints(1, engine.ORIGIN, 0, 1);
					assert.equal(minCirc.points.length, 2);
					assert.ok(minCirc.points.every((p) => p.every(Number.isFinite)));
					assert.throws(() => engine.resolvePoint(null), /Expected a Shape/i);

					// Actor.fromSVG center-only override keeps sharedScale; svgPathPoints post-Z subpath start
					const badgePc = engine.Actor.fromSVG('BadgePC', {
						screen: { d: 'M -10 -10 L 10 -10 L 10 10 L -10 10 Z' },
						led: { d: 'M -1 -1 L 1 -1 L 1 1 L -1 1 Z', center: [0, -0.5, 0] }
					});
					assert.ok(
						badgePc.part('led').bounds().width < badgePc.part('screen').bounds().width * 0.2,
						`Actor.fromSVG center-only override must keep sharedScale (led=${badgePc.part('led').bounds().width}, screen=${badgePc.part('screen').bounds().width})`
					);
					const postZ = engine.svgPathPoints('M 0 0 L 2 0 L 2 2 Z L 4 0');
					assert.equal(postZ.length, 2, 'svgPathPoints after Z must emit second piece');
					assert.equal(
						postZ[1].points.length,
						2,
						'svgPathPoints draw command after Z emits 2-point segment'
					);
					assert.ok(
						Math.abs(postZ[1].points[0][0] - postZ[0].points[0][0]) < 1e-5,
						'svgPathPoints draw command after Z starts from closed subpath startX'
					);

					// Axes.plot inside a moved parent Group does not double-apply parent Group transform
					const axGrpScene = new engine.Scene({ title: 'AxesInMovedGroup' });
					const axInGrp = new engine.Axes({
						xRange: [0, 2],
						yRange: [0, 4],
						xLength: 2,
						yLength: 2,
						origin: [0, 0, 0]
					});
					const axPlot = axInGrp.plot((x) => x * x);
					const hostGrp = new engine.Group(axInGrp, axPlot, { position: [3, 1, 0] });
					axGrpScene.add(hostGrp).beat('ax').wait(0.2);
					axGrpScene.build();
					axGrpScene.seek(100);
					const stageAt0 = axInGrp.toStage([0, 0, 0]);
					assert.ok(
						Math.hypot(axPlot.pointAt(0)[0] - stageAt0[0], axPlot.pointAt(0)[1] - stageAt0[1]) <
							1e-4,
						`Axes.plot inside moved Group must match axes.toStage([0,0]): plot=${axPlot.pointAt(0)}, axes=${stageAt0}`
					);

					// Solid fold=0 + explode=0.5 expands flat net radially in XZ without non-90° vertical tearing
					const octFlatBase = new engine.Solid('Octahedron', { fold: 0, explode: 0 });
					const octFlatExplode = new engine.Solid('Octahedron', { fold: 0, explode: 0.5 });
					assert.ok(
						octFlatExplode.bounds().height < 1e-3,
						'Octahedron(fold=0, explode=0.5) stays coplanar in XZ'
					);
					assert.ok(
						octFlatExplode.bounds().width > octFlatBase.bounds().width + 0.5,
						'Octahedron(fold=0, explode=0.5) expands width'
					);
					assert.ok(
						octFlatExplode.bounds().depth > octFlatBase.bounds().depth + 0.5,
						'Octahedron(fold=0, explode=0.5) expands depth'
					);
					const cubeFlatBase = new engine.Solid('Cube', { fold: 0, explode: 0 });
					const cubeFlatExplode = new engine.Solid('Cube', { fold: 0, explode: 0.5 });
					assert.ok(
						cubeFlatExplode.bounds().height < 1e-3,
						'Cube(fold=0, explode=0.5) stays coplanar in XZ'
					);
					assert.ok(
						cubeFlatExplode.bounds().depth > cubeFlatBase.bounds().depth + 0.7,
						'Cube(fold=0, explode=0.5) expands depth'
					);

					const strEaseScene = new engine.Scene({ title: 'StringEaseAndPreBeat' });
					const seBox = new engine.Rectangle(2, 2);
					strEaseScene.add(seBox).wait(0.4); // pre-beat setup span [0, 400ms)
					strEaseScene
						.beat('first')
						.play(engine.pulse(seBox, 2.0, { runTime: 1, rateFunc: 'inQuad' }));
					strEaseScene.build();
					strEaseScene.seek(200);
					assert.equal(
						strEaseScene.activeBeatIndex,
						-1,
						'Before first beat startMs, activeBeatIndex must be -1'
					);
					strEaseScene.seek(650); // t=0.25 into 1s pulse -> rising(2*0.25) = inQuad(0.5) = 0.25 -> scale = 1.25
					assert.ok(
						Math.abs(seBox.scale - 1.25) < 1e-3,
						`pulse(..., { rateFunc: 'inQuad' }) at quarter time must evaluate inQuad(0.5)=0.25 -> scale 1.25, got ${seBox.scale}`
					);

					// StoryUIConfig validation, custom stageDim smooth 35% lift, formula \class whitespace & tale formula.svelte.ts transform
					assert.throws(
						() => deckContextMod.resolveStoryUI(story3, { beats: { nonexistentBeat: {} } }),
						/unknown beat id "nonexistentBeat"/i
					);
					assert.throws(
						() => compileLatexFormula(String.raw`\class{two words}{x}`),
						/single identifier without spaces/i
					);
					const taleFormulaOut = formulaPluginMod.transformFormulaSource(
						'import { Formula } from "$lib/engine";\nexport const f = new Formula(String.raw`x + 1`);',
						'/repo/src/routes/tinkertales/demo/formula.svelte.ts',
						new Map(),
						(_pos, msg) => {
							throw new Error(msg);
						}
					);
					assert.ok(
						Boolean(taleFormulaOut),
						'transformFormulaSource returns transformed output for tale formula.svelte.ts'
					);
					assert.ok(
						taleFormulaOut.includes('__tkFormula'),
						'transformFormulaSource must transform tale files named formula.svelte.ts outside lib/engine/'
					);

					// Real determinism sweep with active Tinker geometry mutation (`faceExplode`) + advancing `tickIdle` rotation
					const eulerEndMs = sc3.beats[8].endMs;
					sc3.seek(eulerEndMs, { beatIndex: 8 });
					sc3.applyBeatParams(8, 1);
					const baseSolidWidth = showcase3.polySolid.bounds().width;
					const baseCornerWorld = [...showcase3.polySolid.transformPoint([1, 0.5, -0.3])];

					const advanceEulerIdleAndSample = () => {
						showcase3.faceExplode.tinker(0.55);
						sc3.tickIdle(0);
						for (let step = 1; step <= 10; step++) sc3.tickIdle(step * 0.04); // advances beatIdleSec to 0.40s
						return {
							idleSec: sc3.beatIdleSec,
							width: showcase3.polySolid.bounds().width,
							corner: [...showcase3.polySolid.transformPoint([1, 0.5, -0.3])]
						};
					};

					// Pass 1: Direct jump from t = 0
					sc3.seek(0);
					sc3.seek(eulerEndMs, { beatIndex: 8 });
					sc3.applyBeatParams(8, 1);
					const snapDirect = advanceEulerIdleAndSample();
					assert.ok(
						snapDirect.idleSec >= 0.39,
						`tickIdle must genuinely advance beatIdleSec (got ${snapDirect.idleSec})`
					);
					assert.ok(
						snapDirect.width > baseSolidWidth + 0.5,
						`faceExplode.tinker(0.55) must expand polySolid bounds (${baseSolidWidth} -> ${snapDirect.width})`
					);
					assert.ok(
						Math.hypot(
							snapDirect.corner[0] - baseCornerWorld[0],
							snapDirect.corner[1] - baseCornerWorld[1],
							snapDirect.corner[2] - baseCornerWorld[2]
						) > 0.04,
						`tickIdle on Beat 'euler' must genuinely rotate polySolid corner (${baseCornerWorld} -> ${snapDirect.corner})`
					);

					// Pass 2: Forward walk across all beats with intermediate Beat 0 tinker + unwind
					showcase3.faceExplode.reset();
					sc3.applyBeatParams(null, 0);
					sc3.seek(sc3.beats[0].endMs, { beatIndex: 0 });
					sc3.applyBeatParams(0, 1);
					showcase3.halfSpan.tinker(2.4);
					for (let b = 1; b <= 8; b++) {
						sc3.seek(sc3.beats[b].startMs + 100, { beatIndex: b });
						sc3.applyBeatParams(b, 0);
						sc3.seek(sc3.beats[b].endMs, { beatIndex: b });
					}
					sc3.applyBeatParams(8, 1);
					const snapFwd = advanceEulerIdleAndSample();

					// Pass 3: Backward scrub from end into earlier beats and back to Beat 8
					showcase3.faceExplode.reset();
					sc3.seek(sc3.beats[6].endMs, { beatIndex: 6 });
					sc3.seek(sc3.beats[3].startMs + 250, { beatIndex: 3 });
					sc3.seek(eulerEndMs, { beatIndex: 8 });
					sc3.applyBeatParams(8, 1);
					const snapBwd = advanceEulerIdleAndSample();

					assert.ok(
						Math.abs(snapDirect.width - snapFwd.width) < 1e-6,
						'Direct vs forward width under tinker + idle'
					);
					assert.ok(
						Math.abs(snapDirect.width - snapBwd.width) < 1e-6,
						'Direct vs backward width under tinker + idle'
					);
					assert.ok(
						Math.hypot(
							snapDirect.corner[0] - snapFwd.corner[0],
							snapDirect.corner[1] - snapFwd.corner[1],
							snapDirect.corner[2] - snapFwd.corner[2]
						) < 1e-6,
						'Direct vs forward rotated corner under tinker + idle'
					);
					assert.ok(
						Math.hypot(
							snapDirect.corner[0] - snapBwd.corner[0],
							snapDirect.corner[1] - snapBwd.corner[1],
							snapDirect.corner[2] - snapBwd.corner[2]
						) < 1e-6,
						'Direct vs backward rotated corner under tinker + idle'
					);
					showcase3.faceExplode.reset();
					showcase3.halfSpan.reset();
					sc3.applyBeatParams(null, 0);
					sc3.seek(eulerEndMs, { beatIndex: 8 });
					assert.ok(
						sc3.beatIdleSec >= 0.39,
						'Re-seeking identical (ms, beatIndex) during Tinker dwell preserves smooth idle spin'
					);
					sc3.seek(eulerEndMs - 100, { beatIndex: 8 });
					assert.equal(
						sc3.beatIdleSec,
						0,
						'Seeking a new timestamp after idle rotation must reset beatIdleSec to 0'
					);
					sc3.seek(eulerEndMs, { beatIndex: 8 });

					const customDimTable = scrollPhases.buildScrollPhaseTable(
						[
							{
								id: 'd0',
								index: 0,
								weight: 1,
								startMs: 0,
								settledMs: 500,
								endMs: 1000,
								hasCard: true,
								stageDim: 0.3,
								hasTinker: false
							}
						],
						1280,
						720
					);
					const midExitY = customDimTable.rows[0].cardEndY * 0.6; // exitFrac = 0.6 (between 0.35 and 0.72!)
					const dimAt60 = scrollPhases.evaluateScrollPhase(customDimTable, midExitY, null).stageDim;
					assert.ok(
						dimAt60 > 0.05,
						`Custom stageDim=0.3 at 60% exit stays above 0.05 (got ${dimAt60})`
					);
					assert.ok(
						dimAt60 < 0.25,
						`Custom stageDim=0.3 must start lifting at 35% card exit (at 60% got ${dimAt60}, not stuck at 0.3)`
					);

					const cardlessTable = scrollPhases.buildScrollPhaseTable(
						[
							{
								id: 'b0',
								index: 0,
								weight: 1,
								startMs: 0,
								settledMs: 500,
								endMs: 1000,
								hasCard: false,
								hasTinker: false
							},
							{
								id: 'b1',
								index: 1,
								weight: 1,
								startMs: 1000,
								settledMs: 1500,
								endMs: 2000,
								hasCard: false,
								hasTinker: true
							}
						],
						1280,
						720
					);
					assert.equal(cardlessTable.rows[0].cardEndY, 0, 'hasCard: false skips Beat 0 card span');
					assert.equal(
						cardlessTable.rows[1].cardEndY,
						cardlessTable.rows[1].cardStartY,
						'hasCard: false skips Beat 1 card span'
					);
					const midCardless = scrollPhases.evaluateScrollPhase(cardlessTable, 100, null);
					assert.equal(midCardless.phase, 'anim');
					assert.ok(midCardless.timelineMs > 0);
				}

				// Scale-to-zero recovery, non-morphable glide scale, 3-tier morph profiles, & Formula compiler edge cases:
				// (a) Scale-to-zero recovery (`2 -> 0 -> 1`, `saveState -> 0 -> restore`, `0 -> growFrom`) on leaf & moved-child Group
				{
					const zScene = new engine.Scene({ title: 'ScaleZeroRecovery' });
					const zLeaf = new engine.Rectangle(2, 1, { scale: 2 });
					const zA = new engine.Point([0, 0, 0]);
					const zB = new engine.Point([1, 0, 0]);
					const zGrp = new engine.Group(zA, zB, { scale: 2 });
					zScene.add(zLeaf, zGrp);
					zGrp.freezePivot(); // freezes localPivot at [0.5, 0, 0] so moving zB exercises scaleOffsets!
					zB.moveTo([4, 0, 0]); // zA.world = -0.5, zB.world = 4.0 -> span0 = 4.5, center0 = 1.75
					const span0 = zB.worldPoint[0] - zA.worldPoint[0];
					const initialGrpCenterX = (zA.worldPoint[0] + zB.worldPoint[0]) * 0.5;
					zLeaf.saveState();
					zGrp.saveState();
					zScene
						.beat('shrink')
						.play(
							zLeaf.animate.scaleTo(0, { runTime: 1, rateFunc: engine.linear }),
							zGrp.animate.scaleTo(0, { runTime: 1, rateFunc: engine.linear })
						);
					zScene
						.beat('regrow')
						.play(
							zLeaf.animate.scaleTo(1, { runTime: 1, rateFunc: engine.linear }),
							zGrp.animate.scaleTo(1, { runTime: 1, rateFunc: engine.linear })
						);
					zScene
						.beat('shrinkAgain')
						.play(
							zLeaf.animate.scaleTo(0, { runTime: 0.5, rateFunc: engine.linear }),
							zGrp.animate.scaleTo(0, { runTime: 0.5, rateFunc: engine.linear })
						);
					zScene
						.beat('restoreSaved')
						.play(
							engine.restore(zLeaf, { runTime: 0.5, rateFunc: engine.linear }),
							engine.restore(zGrp, { runTime: 0.5, rateFunc: engine.linear })
						);
					zScene.build();
					assert.ok(
						zGrp.scaleOffsets.length >= 3,
						'Moved-child Group must exercise non-zero scaleOffsets'
					);

					const sampleZ = (ms) => {
						zScene.seek(ms);
						return [
							zLeaf.scale,
							zLeaf.bounds().width,
							zGrp.scale,
							(zA.worldPoint[0] + zB.worldPoint[0]) * 0.5,
							zB.worldPoint[0] - zA.worldPoint[0]
						];
					};
					const zTimes = [0, 500, 1000, 1500, 2000, 2500, 2750, 3000];
					const zFwd = zTimes.map(sampleZ);
					const zBwd = [...zTimes].reverse().map(sampleZ).reverse();

					assert.ok(Math.abs(zFwd[0][0] - 2) < 1e-5, `t=0 Group scale=2, got ${zFwd[0][0]}`);
					assert.ok(Math.abs(zFwd[0][2] - 2) < 1e-5, `t=0 child scale=2, got ${zFwd[0][2]}`);
					assert.ok(
						Math.abs(zFwd[2][0] - 0) < 1e-5,
						`t=1000 scaleTo(0) Group scale=0, got ${zFwd[2][0]}`
					);
					assert.ok(
						Math.abs(zFwd[2][2] - 0) < 1e-5,
						`t=1000 scaleTo(0) worldScale=0, got ${zFwd[2][2]}`
					);
					assert.ok(
						Math.abs(zFwd[2][3] - initialGrpCenterX) < 1e-4,
						`t=1000 scaleTo(0) center=${initialGrpCenterX}, got ${zFwd[2][3]}`
					);
					assert.ok(Math.abs(zFwd[2][4] - 0) < 1e-5, `t=1000 scaleTo(0) span=0, got ${zFwd[2][4]}`);
					assert.ok(
						Math.abs(zFwd[4][0] - 1) < 1e-5,
						`t=2000 regrow Group scale=1, got ${zFwd[4][0]}`
					);
					assert.ok(
						Math.abs(zFwd[4][1] - 2) < 1e-4,
						`t=2000 regrow child scale=2, got ${zFwd[4][1]}`
					);
					assert.ok(
						Math.abs(zFwd[4][2] - 1) < 1e-5,
						`t=2000 regrow worldScale=1, got ${zFwd[4][2]}`
					);
					assert.ok(
						Math.abs(zFwd[4][3] - initialGrpCenterX) < 1e-4,
						`t=2000 regrow center=${initialGrpCenterX}, got ${zFwd[4][3]}`
					);
					assert.ok(
						Math.abs(zFwd[4][4] - span0 * 0.5) < 1e-4,
						`t=2000 regrow span=${span0 * 0.5}, got ${zFwd[4][4]}`
					);
					assert.ok(
						Math.abs(zFwd[7][0] - 2) < 1e-5,
						`t=3000 restore Group scale=2, got ${zFwd[7][0]}`
					);
					assert.ok(
						Math.abs(zFwd[7][2] - 2) < 1e-5,
						`t=3000 restore worldScale=2, got ${zFwd[7][2]}`
					);
					assert.ok(
						Math.abs(zFwd[7][3] - initialGrpCenterX) < 1e-4,
						`t=3000 restore center=${initialGrpCenterX}, got ${zFwd[7][3]}`
					);
					assert.ok(
						Math.abs(zFwd[7][4] - span0) < 1e-4,
						`t=3000 restore span=${span0}, got ${zFwd[7][4]}`
					);
					for (let idx = 0; idx < zTimes.length; idx++) {
						for (let col = 0; col < 5; col++) {
							assert.ok(
								Math.abs(zFwd[idx][col] - zBwd[idx][col]) < 1e-6,
								`scaleTo(0) forward vs backward mismatch at t=${zTimes[idx]}ms col=${col}: ${zFwd[idx][col]} vs ${zBwd[idx][col]}`
							);
						}
					}

					// scaleTo(0) -> growFrom brings shape back cleanly to full scale & presence
					const zgScene = new engine.Scene({ title: 'ScaleZeroThenGrowFrom' });
					const zgBox = new engine.Rectangle(3, 2);
					zgScene.add(zgBox);
					zgScene.beat('vanish').play(zgBox.animate.scaleTo(0, { runTime: 0.5 }));
					zgScene.beat('reappear').play(engine.growFrom(zgBox, [-2, 0, 0], { runTime: 0.5 }));
					zgScene.build();
					zgScene.seek(1000);
					assert.ok(
						Math.abs(zgBox.presence - 1) < 1e-5,
						`scaleTo(0) -> growFrom presence=1, got ${zgBox.presence}`
					);
					assert.ok(
						Math.abs(zgBox.scale - 1) < 1e-5,
						`scaleTo(0) -> growFrom scale=1, got ${zgBox.scale}`
					);
					assert.ok(
						Math.abs(zgBox.bounds().width - 3) < 1e-4,
						`scaleTo(0) -> growFrom width=3, got ${zgBox.bounds().width}`
					);
					assert.ok(
						Math.hypot(zgBox.center()[0], zgBox.center()[1]) < 1e-4,
						`scaleTo(0) -> growFrom center=[0,0], got ${zgBox.center()}`
					);

					// Moved-child Group: scaleTo(0) -> growFrom(origin) AND growFrom(grp) (omitted origin!) AND animate.set({ scale: 1 }) land at exact [0, 5] (not [2, 7])
					for (const mode of ['growFrom', 'growFromNoOrigin', 'growFromOptsOnly', 'setScale']) {
						const mgScene = new engine.Scene({ title: `MovedGroupAfterZero_${mode}` });
						const mgA = new engine.Point([0, 0, 0]);
						const mgB = new engine.Point([1, 0, 0]);
						const mgGrp = new engine.Group(mgA, mgB);
						mgScene.add(mgGrp);
						mgGrp.freezePivot(); // freezes localPivot at [0.5, 0, 0]
						mgB.moveTo([5, 0, 0]); // live points at [0, 5], rawStepPivot = [2.5, 0, 0]
						mgScene
							.beat('z')
							.play(mgGrp.animate.scaleTo(0, { runTime: 0.5, rateFunc: engine.linear }));
						mgScene
							.beat('back')
							.play(
								mode === 'growFrom'
									? engine.growFrom(mgGrp, engine.ORIGIN, { runTime: 0.5, rateFunc: engine.linear })
									: mode === 'growFromNoOrigin'
										? engine.growFrom(mgGrp)
										: mode === 'growFromOptsOnly'
											? engine.growFrom(mgGrp, { runTime: 0.5, rateFunc: engine.linear })
											: mgGrp.animate.set({ scale: 1 }, { runTime: 0.5, rateFunc: engine.linear })
							);
						mgScene.build();
						const settleMs = mgScene.durationMs;
						if (mode === 'growFromNoOrigin' || mode === 'growFromOptsOnly') {
							mgScene.seek(500 + (settleMs - 500) * 0.5);
							assert.ok(
								Math.abs(mgGrp.center()[0] - 2.5) < 1e-3,
								`In-place ${mode} after scaleTo(0) must keep Group center pinned at 2.5 mid-grow (got ${mgGrp.center()[0]})`
							);
						}
						mgScene.seek(settleMs);
						assert.ok(
							Math.abs(mgA.worldPoint[0] - 0) < 1e-4,
							`Moved-child Group scaleTo(0) -> ${mode} must land mgA at 0 (got ${mgA.worldPoint[0]})`
						);
						assert.ok(
							Math.abs(mgB.worldPoint[0] - 5) < 1e-4,
							`Moved-child Group scaleTo(0) -> ${mode} must land mgB at 5 (got ${mgB.worldPoint[0]})`
						);
						mgScene.seek(500);
						mgScene.seek(settleMs);
						assert.ok(
							Math.abs(mgA.worldPoint[0] - 0) < 1e-4,
							`Backward/forward seek on moved-child Group scaleTo(0) -> ${mode} must keep mgA at 0`
						);
						assert.ok(
							Math.abs(mgB.worldPoint[0] - 5) < 1e-4,
							`Backward/forward seek on moved-child Group scaleTo(0) -> ${mode} must keep mgB at 5`
						);
					}
					assert.throws(
						() => engine.growFrom(new engine.Circle(1), { x: 1, y: 2 }),
						/unknown key "x"/i,
						'growFrom() must reject an object that is neither a Shape/Vec3 origin nor valid MotionTiming'
					);
					const preShiftInPlace = new engine.Circle(1, { presence: 0 }).moveTo([4, 1, 0]);
					preShiftInPlace.shiftX = 3;
					const preShiftGrowScene = makeQuickScene('PreShiftedInPlaceGrowFrom', preShiftInPlace);
					preShiftGrowScene
						.beat('g')
						.play(engine.growFrom(preShiftInPlace, { runTime: 0.5, rateFunc: engine.linear }))
						.build();
					preShiftGrowScene.seek(0);
					assert.ok(
						Math.hypot(preShiftInPlace.center()[0] - 4, preShiftInPlace.center()[1] - 1) < 1e-4,
						`In-place growFrom() on pre-shifted shape must grow around resting center [4, 1], got ${preShiftInPlace.center()}`
					);
				}

				// (b) Direct scale writes (`scaleTo -> animate.set({ scale }) -> pulse` & `scaleTo -> transformMatching`) are 100% seek-order invariant
				{
					const dsScene = new engine.Scene({ title: 'DirectScaleDeterminism' });
					const dsBox = new engine.Rectangle(2, 1);
					dsScene.add(dsBox);
					dsScene
						.beat('s1')
						.play(dsBox.animate.scaleTo(2, { runTime: 1, rateFunc: engine.linear }));
					dsScene
						.beat('s2')
						.play(dsBox.animate.set({ scale: 3 }, { runTime: 1, rateFunc: engine.linear }));
					dsScene
						.beat('s3')
						.play(engine.pulse(dsBox, 1.5, { runTime: 1, rateFunc: engine.thereAndBack }));
					dsScene.build();

					const dsTimes = [0, 500, 1000, 1500, 2000, 2500, 3000];
					const dsFwd = dsTimes.map((t) => (dsScene.seek(t), dsBox.scale));
					const dsBwd = [...dsTimes]
						.reverse()
						.map((t) => (dsScene.seek(t), dsBox.scale))
						.reverse();
					assert.ok(
						Math.abs(dsFwd[2] - 2) < 1e-5,
						`After scaleTo(2), scale must be 2 (got ${dsFwd[2]})`
					);
					assert.ok(
						Math.abs(dsFwd[4] - 3) < 1e-5,
						`After set({scale:3}), scale must be 3 (got ${dsFwd[4]})`
					);
					assert.ok(
						Math.abs(dsFwd[5] - 4.5) < 1e-5,
						`At peak of pulse(1.5) from scale=3, scale must be 4.5 (got ${dsFwd[5]})`
					);
					assert.ok(
						Math.abs(dsFwd[6] - 3) < 1e-5,
						`After pulse settles, scale must return to 3 (got ${dsFwd[6]})`
					);
					for (let i = 0; i < dsTimes.length; i++) {
						assert.ok(
							Math.abs(dsFwd[i] - dsBwd[i]) < 1e-6,
							`scaleTo -> set({scale}) -> pulse forward vs backward mismatch at t=${dsTimes[i]}ms: ${dsFwd[i]} vs ${dsBwd[i]}`
						);
					}

					const tmScaleScene = new engine.Scene({ title: 'ScaleThenTransformMatching' });
					const srcPart = new engine.Circle(1, { key: 'shared' });
					const dstPart = new engine.Rectangle(1, 1, { key: 'shared' });
					const srcGrp = new engine.Group(srcPart);
					const dstGrp = new engine.Group(dstPart, { presence: 0 });
					tmScaleScene.add(srcGrp, dstGrp);
					tmScaleScene
						.beat('k')
						.play(srcPart.animate.scaleTo(2, { runTime: 1, rateFunc: engine.linear }));
					tmScaleScene
						.beat('tm')
						.play(
							engine.transformMatching(srcGrp, dstGrp, { runTime: 1, rateFunc: engine.linear })
						);
					tmScaleScene.build();

					const tmTimes = [0, 500, 1000, 1460, 1950, 2000];
					const sampleTm = (t) => {
						tmScaleScene.seek(t);
						return [srcPart.bounds().width, srcPart.effectiveOpacity, dstPart.effectiveOpacity];
					};
					const tmFwd = tmTimes.map(sampleTm);
					const tmBwd = [...tmTimes].reverse().map(sampleTm).reverse();
					// Prove sampled values genuinely change across scaleTo(2) (width 2 -> 4), mid-morph (4 -> ~2.5), and handoff!
					assert.ok(
						Math.abs(tmFwd[2][0] - 4) < 0.05,
						`transformMatching after scaleTo(2) starts at width 4 (got ${tmFwd[2][0]})`
					);
					assert.ok(
						tmFwd[3][0] < 3.2,
						`transformMatching midpoint width < 3.2 (got ${tmFwd[3][0]})`
					);
					assert.ok(
						tmFwd[3][0] > 1.8,
						`transformMatching midpoint width > 1.8 (got ${tmFwd[3][0]})`
					);
					assert.ok(
						tmFwd[5][1] < 1e-4,
						`transformMatching source retired at end (got ${tmFwd[5][1]})`
					);
					assert.ok(
						Math.abs(tmFwd[5][2] - 1) < 1e-4,
						`transformMatching target visible at end (got ${tmFwd[5][2]})`
					);
					for (let i = 0; i < tmTimes.length; i++) {
						for (let c = 0; c < 3; c++) {
							assert.ok(
								Math.abs(tmFwd[i][c] - tmBwd[i][c]) < 1e-6,
								`scaleTo -> transformMatching forward vs backward mismatch at t=${tmTimes[i]}ms col=${c}: ${tmFwd[i][c]} vs ${tmBwd[i][c]}`
							);
						}
					}
				}

				// (c) Ancestor Group growFrom + delayed child frameCamera, and moveTo + frameCamera vs Bounds3D destination framing
				{
					const ancCamScene = new engine.Scene({ title: 'AncestorGrowFromChildFrameCam' });
					const childBox = new engine.Rectangle(3, 2);
					const parentGrp = new engine.Group(childBox, { presence: 0 });
					ancCamScene
						.add(parentGrp)
						.beat('ag')
						.play(
							engine.growFrom(parentGrp, engine.ORIGIN, { runTime: 1 }),
							ancCamScene.frameCamera(childBox, { delay: 0.5, runTime: 0.5 })
						);
					ancCamScene.build();
					ancCamScene.seek(1000);
					assert.ok(
						ancCamScene.camera.zoom < 3.0,
						`Delayed frameCamera(child) while parent Group runs growFrom must frame resting child (zoom=${ancCamScene.camera.zoom}, not clamped 3.5)`
					);

					const mvCamStart = new engine.Scene({ title: 'MoveToFrameCamStart' });
					const mvDot = new engine.Point([0, 0, 0]);
					mvCamStart
						.add(mvDot)
						.beat('m')
						.play(
							mvDot.animate.moveTo([6, 4, 0], { runTime: 1 }),
							mvCamStart.frameCamera(mvDot, { runTime: 1 })
						);
					mvCamStart.build();
					mvCamStart.seek(1000);
					assert.ok(
						Math.hypot(mvCamStart.camera.x, mvCamStart.camera.y) < 1e-3,
						`play(moveTo, frameCamera(shape)) frames start-of-tween bounds [0,0], got [${mvCamStart.camera.x}, ${mvCamStart.camera.y}]`
					);

					const mvCamDest = new engine.Scene({ title: 'MoveToFrameCamBoundsDest' });
					const mvDot2 = new engine.Point([0, 0, 0]);
					const destBounds = engine.boundsFromPoints([
						[5, 3, 0],
						[7, 5, 0]
					]);
					mvCamDest
						.add(mvDot2)
						.beat('m')
						.play(
							mvDot2.animate.moveTo([6, 4, 0], { runTime: 1 }),
							mvCamDest.frameCamera(destBounds, { runTime: 1 })
						);
					mvCamDest.build();
					mvCamDest.seek(1000);
					assert.ok(
						Math.hypot(mvCamDest.camera.x - 6, mvCamDest.camera.y - 4) < 1e-3,
						`play(moveTo, frameCamera(destBounds)) frames destination [6,4], got [${mvCamDest.camera.x}, ${mvCamDest.camera.y}]`
					);
				}

				// (d) Formula \ref/\eqref, \class{x#1} ban, non-shifting x + \class{k}{x} + x numbering, \class{tk-}, and .mts transform
				{
					assert.throws(
						() => compileLatexFormula(String.raw`x = 1 \quad \ref{eq1}`),
						/cross-references.*not supported/i,
						'\\ref{...} must throw at compile time instead of rendering ???'
					);
					assert.throws(
						() => compileLatexFormula(String.raw`\eqref{eq1}`),
						/cross-references.*not supported/i,
						'\\eqref{...} must throw at compile time instead of rendering ???'
					);
					assert.throws(
						() => compileLatexFormula(String.raw`\class{x#1}{y}`),
						/must not contain "#"/i,
						'\\class key containing # must throw at compile time'
					);
					const nonShifted = compileLatexFormula(String.raw`x + \class{k}{x} + x`);
					assert.deepEqual(
						nonShifted.parts.map((p) => p.key),
						['x#1', '+#1', 'k', '+#2', 'x#3'],
						'Explicit \\class{k}{x} in middle must not renumber trailing x#3 down to x#2'
					);
					const tkKeyPayload = compileLatexFormula(
						String.raw`\class{tk-}{x} + \class{tk-a}{y} + \class{a}{z}`
					);
					const tkKeys = tkKeyPayload.parts.map((p) => p.key);
					assert.ok(
						tkKeys.includes('tk-'),
						`\\class{tk-} key preserved in ${JSON.stringify(tkKeys)}`
					);
					assert.ok(
						tkKeys.includes('tk-a'),
						`\\class{tk-a} key preserved in ${JSON.stringify(tkKeys)}`
					);
					assert.ok(tkKeys.includes('a'), `\\class{a} key preserved in ${JSON.stringify(tkKeys)}`);
					const mtsOut = formulaPluginMod.transformFormulaSource(
						'import { Formula } from "$lib/engine";\nexport const m = new Formula(String.raw`a^2 + b^2`);',
						'/repo/src/routes/tinkertales/demo/helper.mts',
						new Map(),
						(_pos, msg) => {
							throw new Error(msg);
						}
					);
					assert.ok(Boolean(mtsOut), 'transformFormulaSource returns output for .mts files');
					assert.ok(
						mtsOut.includes('__tkFormula'),
						'transformFormulaSource must transform .mts files'
					);
				}

				// (e) 3-Tier RenderTier ('mobile' | 'desktop' | 'video') + per-motion creative overrides (`tiers` & `samplesByTier`)
				{
					const tierScene = new engine.Scene({ title: 'ThreeTierMorphs' });
					const tSrc = new engine.Circle(1, { key: 'shape', fillOpacity: 0.5 });
					const tDst = new engine.Rectangle(2, 1, { key: 'shape', fillOpacity: 0.5 });
					const g1 = new engine.Group(tSrc);
					const g2 = new engine.Group(tDst, { presence: 0 });
					const customCurve = new engine.Circle(1);
					tierScene.add(g1, g2, customCurve);
					tierScene.beat('t1').play(
						engine.transformMatching(g1, g2, { runTime: 1, rateFunc: engine.linear }),
						engine.morph(customCurve, () => engine.rectanglePoints(2, 1), {
							runTime: 1,
							rateFunc: engine.linear,
							samplesByTier: { mobile: 24, desktop: 64, video: 140 },
							tiers: { desktop: 'crossfade', mobile: 'morph' }
						})
					);
					tierScene.build();
					tierScene.seek(460); // midpoint of [0, 0.92] morph window (frac = 0.5!)

					// Default transformMatching: 'mobile' crossfades (opacity dips to ~0 at midpoint), 'desktop'/'video' morphs (opacity stays 1)
					tierScene.setRenderTier('mobile');
					assert.ok(
						tSrc.effectiveOpacity < 0.05,
						`transformMatching on 'mobile' tier must default to crossfade dip at midpoint (got ${tSrc.effectiveOpacity})`
					);
					assert.equal(
						customCurve.visiblePieces()[0].length,
						24,
						`Author creative override tiers:{mobile:'morph'} + samplesByTier:{mobile:24} must render 24 vertices on mobile`
					);

					tierScene.setRenderTier('desktop');
					assert.ok(
						Math.abs(tSrc.effectiveOpacity - 1) < 1e-4,
						`transformMatching on 'desktop' tier must contour-morph at full opacity (got ${tSrc.effectiveOpacity})`
					);
					tierScene.seek(500); // midpoint of standalone morph [0, 1.0] (frac = 0.5!)
					assert.ok(
						customCurve.effectiveOpacity < 1e-4,
						`Author creative override tiers:{desktop:'crossfade'} must crossfade to 0 at midpoint on desktop (got ${customCurve.effectiveOpacity})`
					);

					tierScene.seek(460);
					tierScene.setRenderTier('video');
					assert.ok(Math.abs(tSrc.effectiveOpacity - 1) < 1e-4);
					assert.equal(
						customCurve.visiblePieces()[0].length,
						140,
						`samplesByTier:{video:140} must render 140 high-density vertices in video tier`
					);
				}

				// (f) Validation, behavioral collectVisibleMathML cache, ±1ms beat-boundary sweep, invertWarp3D fallback & zero backdrop-filter
				{
					const dupActor = engine.Actor.fromSVG('DupActor', {
						screen: { d: 'M -2 -2 L 2 -2 L 2 2 L -2 2 Z' }
					});
					assert.throws(
						() => dupActor.joint('screen', [0, 0, 0], new engine.Point([0, 0, 0])),
						/Duplicate part or joint name "screen"/i
					);

					assert.throws(() => {
						const s = new engine.Scene({ title: 'EmptySelectOpts' });
						const d = new engine.Point([0, 0, 0]);
						const p = new engine.Param(0);
						s.add(d).beat('b1').wait(0.2);
						storyLib.defineStory({
							title: 'EmptySelectStory',
							scene: s,
							beats: [
								{
									id: 'b1',
									prose: 'P',
									tinker: [{ kind: 'select', param: p, target: d, options: [] }]
								}
							]
						});
					}, /at least one option/i);

					assert.throws(() => {
						const s = new engine.Scene({ title: 'OutOfRangeSelectDefault' });
						const d = new engine.Point([0, 0, 0]);
						const p = new engine.Param(99);
						s.add(d).beat('b1').wait(0.2);
						storyLib.defineStory({
							title: 'BadSelectDefault',
							scene: s,
							beats: [
								{
									id: 'b1',
									prose: 'P',
									tinker: [
										{
											kind: 'select',
											param: p,
											target: d,
											options: [
												{ label: 'Zero', value: 0 },
												{ label: 'One', value: 1 }
											]
										}
									]
								}
							]
						});
					}, /outside its options/i);

					assert.throws(() => {
						const s = new engine.Scene({ title: 'DupParamInBeat' });
						const d = new engine.Point([0, 0, 0]);
						const p = new engine.Param(0.5);
						s.add(d).beat('b1').wait(0.2);
						storyLib.defineStory({
							title: 'DupParamStory',
							scene: s,
							beats: [
								{
									id: 'b1',
									prose: 'P',
									tinker: [
										{ kind: 'slider', param: p, target: d },
										{ kind: 'toggle', param: p, target: d }
									]
								}
							]
						});
					}, /Duplicate Param/i);

					const firstBeatId = story3.beats[0].id;
					assert.throws(
						() =>
							deckContextMod.resolveStoryUI(story3, {
								beats: { [firstBeatId]: { card: { stageDim: 1.5 } } }
							}),
						/Invalid stageDim/i
					);
					assert.throws(
						() =>
							deckContextMod.resolveStoryUI(story3, {
								beats: { [firstBeatId]: { tinker: { maxControls: 0 } } }
							}),
						/Invalid maxControls/i
					);

					// Behavioral collectVisibleMathML cache & live LiveNumber invalidation test
					const liveP = new engine.Param(1.25);
					const liveNum = new engine.LiveNumber(liveP, { decimals: 2 });
					const hiddenFormula = new engine.Formula(compileLatexFormula(String.raw`x + 1`), {
						presence: 0
					});
					const mState1 = deckContextMod.collectVisibleMathML([hiddenFormula, liveNum]);
					assert.equal(mState1.items.length, 1);
					assert.ok(mState1.items[0].mml.includes('>1.25<'));
					const mStateSame = deckContextMod.collectVisibleMathML([hiddenFormula, liveNum], mState1);
					assert.equal(
						mStateSame,
						mState1,
						'Unchanged MathML must reuse exact cached state reference'
					);
					liveP.tinker(3.75);
					const mStateUpdated = deckContextMod.collectVisibleMathML(
						[hiddenFormula, liveNum],
						mStateSame
					);
					assert.notEqual(
						mStateUpdated,
						mState1,
						'Changed LiveNumber value must invalidate MathML cache'
					);
					assert.ok(mStateUpdated.items[0].mml.includes('>3.75<'));
					hiddenFormula.presence = 1;
					const mStateBoth = deckContextMod.collectVisibleMathML(
						[hiddenFormula, liveNum],
						mStateUpdated
					);
					assert.equal(mStateBoth.items.length, 2);

					// invertWarp3D non-convergence best-effort fallback: min of (x - 3)^2 + 1 is 1 at x = 3 (target x = 0 is unreachable; returning target unchanged would leave x = 0!)
					const boundedInv = engine.invertWarp3D(
						([x, y, z]) => [(x - 3) ** 2 + 1, y, z],
						[0, 2, -1]
					);
					assert.ok(
						boundedInv.every(Number.isFinite),
						`invertWarp3D must stay finite, got ${boundedInv}`
					);
					assert.ok(
						Math.abs(boundedInv[0] - 3) < 0.25,
						`invertWarp3D on unreachable target must converge near best-effort minimizer x=3 (not return target x=0 unchanged), got ${boundedInv}`
					);
					assert.ok(
						Math.abs(boundedInv[1] - 2) < 1e-4,
						`invertWarp3D must preserve reachable y=2, got ${boundedInv}`
					);

					// ±1ms beat-boundary sweep across all 9 beats of /engine (forward === backward === direct)
					const boundaryProbes = [];
					for (const b of sc3.beats) {
						for (const cand of [
							b.startMs - 1,
							b.startMs,
							b.startMs + 1,
							b.settledMs,
							b.endMs - 1,
							b.endMs
						]) {
							const clamped = Math.max(0, Math.min(sc3.durationMs, cand));
							if (!boundaryProbes.includes(clamped)) boundaryProbes.push(clamped);
						}
					}
					boundaryProbes.sort((a, b) => a - b);
					const sampleBoundary = (ms) => {
						sc3.seek(ms);
						return [
							sc3.activeBeatIndex,
							sc3.camera.x,
							sc3.camera.y,
							sc3.camera.zoom,
							showcase3.primaryCurve.effectiveOpacity,
							showcase3.mainSurface.effectiveOpacity,
							showcase3.polySolid.effectiveOpacity
						];
					};
					const bFwd = boundaryProbes.map(sampleBoundary);
					const bBwd = [...boundaryProbes].reverse().map(sampleBoundary).reverse();
					for (let i = 0; i < boundaryProbes.length; i++) {
						sc3.seek(sc3.durationMs * 0.5);
						const bDir = sampleBoundary(boundaryProbes[i]);
						for (let c = 0; c < bDir.length; c++) {
							assert.ok(
								Math.abs(bFwd[i][c] - bBwd[i][c]) < 1e-6,
								`±1ms beat-boundary fwd vs bwd mismatch at t=${boundaryProbes[i]}ms col=${c}: fwd=${bFwd[i][c]}, bwd=${bBwd[i][c]}`
							);
							assert.ok(
								Math.abs(bFwd[i][c] - bDir[c]) < 1e-6,
								`±1ms beat-boundary fwd vs dir mismatch at t=${boundaryProbes[i]}ms col=${c}: fwd=${bFwd[i][c]}, dir=${bDir[c]}`
							);
						}
					}

					// Zero frosted-glass backdrop-filter anywhere in src/
					for (const uiFile of collectFiles(path.join(root, 'src'), ['.svelte', '.css'])) {
						const txt = stripComments(fs.readFileSync(uiFile, 'utf8'));
						assert.equal(
							/backdrop-filter\s*:/.test(txt),
							false,
							`Unexpected frosted-glass backdrop-filter in ${path.relative(root, uiFile)}`
						);
					}
				}

				// (g) Morph + scale invariance, moveAlong+morph+wait & glide[0.97] seek invariance, write() fill continuity,
				//     growFrom pre-shift origin, zero-span congruence & Surface samplesByTier, replace holdDst, & Formula \{...\}
				{
					// Scaled Curve Beat 0 center stays invariant when Beat 1 morphs and Beat 2 replaces
					const pivScene = new engine.Scene({ title: 'PivotFreezeOnFirstMorph' });
					const pCurve = new engine.Line([-2, 0, 0], [0, 0, 0]); // form[0] center [-1, 0, 0]
					pCurve.scale = 2;
					const pDst = new engine.Circle(1).moveTo([4, 2, 0]);
					pDst.presence = 0;
					pivScene.add(pCurve, pDst);
					const expectedBeat0Center = [...pCurve.center()];
					pivScene.beat('b0');
					pivScene.wait(0.2);
					pivScene.beat('b1');
					pivScene.play(
						engine.morph(pCurve, () => engine.linePoints([2, 0, 0], [6, 0, 0])),
						{ runTime: 0.6 }
					);
					pivScene.beat('b2');
					pivScene.play(engine.replace(pCurve, pDst), { runTime: 0.6 });
					pivScene.seek(100);
					assert.ok(
						Math.hypot(
							pCurve.center()[0] - expectedBeat0Center[0],
							pCurve.center()[1] - expectedBeat0Center[1]
						) < 1e-5,
						`Beat 0 scaled Curve center drifted after later morph+replace: got ${pCurve.center()}, expected ${expectedBeat0Center}`
					);

					// moveAlong + morph + wait seek invariance & screenFacing Group(Formula, LiveNumber) glide anchor
					const maScene = new engine.Scene({ title: 'MoveAlongMorphWaitInvariance' });
					const maPath = new engine.Line([0, 0, 0], [2, 0, 0]);
					const maDot = new engine.Point([0, 0, 0]);
					maScene.add(maPath, maDot);
					maScene.beat('m1');
					maScene.play(
						engine.moveAlong(maDot, maPath),
						engine.morph(maPath, () => engine.linePoints([0, 0, 0], [5, 3, 0])),
						{ runTime: 1 }
					);
					maScene.wait(0.5);
					maScene.seek(500);
					maScene.seek(1000);
					maScene.seek(1400);
					const fwdMa = [...maDot.center()];
					const maSceneDirect = new engine.Scene({ title: 'MoveAlongMorphWaitDirect' });
					const maPath2 = new engine.Line([0, 0, 0], [2, 0, 0]);
					const maDot2 = new engine.Point([0, 0, 0]);
					maSceneDirect.add(maPath2, maDot2);
					maSceneDirect.beat('m1');
					maSceneDirect.play(
						engine.moveAlong(maDot2, maPath2),
						engine.morph(maPath2, () => engine.linePoints([0, 0, 0], [5, 3, 0])),
						{ runTime: 1 }
					);
					maSceneDirect.wait(0.5);
					maSceneDirect.seek(1400);
					const dirMa = [...maDot2.center()];
					assert.ok(
						Math.hypot(fwdMa[0] - 5, fwdMa[1] - 3) < 1e-4,
						`moveAlong+morph+wait must reach morphed endpoint (5, 3), got ${fwdMa}`
					);
					assert.ok(
						Math.hypot(fwdMa[0] - dirMa[0], fwdMa[1] - dirMa[1]) < 1e-6,
						`moveAlong+morph+wait forward vs direct mismatch: fwd=${fwdMa}, dir=${dirMa}`
					);

					const sfGlideScene = new engine.Scene({ title: 'ScreenFacingGlideAnchor' });
					const sfP = new engine.Param(2.5);
					const sfLblA = new engine.Formula(compileLatexFormula(String.raw`x =`), {
						screenFacing: false
					});
					const sfNumA = new engine.LiveNumber(sfP, {
						key: 'num',
						decimals: 1,
						screenFacing: false
					});
					const sfHudA = new engine.Group(sfLblA, sfNumA, { screenFacing: true })
						.arrange(engine.RIGHT)
						.moveTo([-3, 0, 0]);
					const sfLblB = new engine.Formula(compileLatexFormula(String.raw`x =`), {
						screenFacing: false
					});
					const sfNumB = new engine.LiveNumber(sfP, {
						key: 'num',
						decimals: 1,
						screenFacing: false
					});
					const sfHudB = new engine.Group(sfLblB, sfNumB, { screenFacing: true, presence: 0 })
						.arrange(engine.RIGHT)
						.moveTo([3, 0, 0]);
					sfGlideScene.add(sfHudA, sfHudB);
					sfGlideScene.beat('g1');
					sfGlideScene.play(engine.transformMatching(sfHudA, sfHudB), {
						runTime: 1,
						rateFunc: engine.linear
					});
					sfGlideScene.seek(460); // midpoint of [0, 0.92]
					const glyphAnchor = sfLblA.part('x#1').activeScreenAnchor();
					const numAnchor = sfNumA.activeScreenAnchor();
					assert.ok(glyphAnchor, 'Formula glyph must expose screenFacing billboard anchor');
					assert.ok(numAnchor, 'LiveNumber must expose screenFacing billboard anchor');
					assert.ok(
						Math.hypot(glyphAnchor[0] - numAnchor[0], glyphAnchor[1] - numAnchor[1]) < 1e-5,
						`screenFacing Group(Formula, LiveNumber) must share billboard anchor: glyph=${glyphAnchor}, num=${numAnchor}`
					);
					assert.ok(
						Math.abs(numAnchor[0]) < 1e-4,
						`screenFacing Group billboard anchor must interpolate through x=0 at midpoint, got ${numAnchor}`
					);
					sfGlideScene.seek(910);
					sfGlideScene.seek(970); // inside [0.96, 0.98) pre-restore handoff window
					const fwdGlide970 = [...sfNumA.center()];
					sfGlideScene.seek(0);
					sfGlideScene.seek(970);
					const dirGlide970 = [...sfNumA.center()];
					assert.ok(
						Math.hypot(fwdGlide970[0] - dirGlide970[0], fwdGlide970[1] - dirGlide970[1]) < 1e-6,
						`transformMatching glide at t=0.97 forward vs direct mismatch: fwd=${fwdGlide970}, dir=${dirGlide970}`
					);

					// write() fill never pops mid-trace (fillOpacity === 0 while drawEnd < 1, then fades smoothly)
					const wPopScene = new engine.Scene({ title: 'WriteNoFillPop' });
					const wGlyph = new engine.Formula(compileLatexFormula(String.raw`A`), { presence: 0 });
					wPopScene.add(wGlyph);
					wPopScene.beat('w');
					wPopScene.play(engine.write(wGlyph, { runTime: 1, rateFunc: engine.linear }));
					wPopScene.seek(540);
					assert.ok(
						wGlyph.part('A#1').drawEnd < 1,
						`write() outline must still be tracing at 540ms (got ${wGlyph.part('A#1').drawEnd})`
					);
					assert.equal(
						wGlyph.part('A#1').fillOpacity,
						0,
						'write() fillOpacity must stay 0 while outline is still tracing'
					);
					wPopScene.seek(560);
					assert.ok(
						wGlyph.part('A#1').drawEnd >= 0.9999,
						`write() outline must close by 560ms (got ${wGlyph.part('A#1').drawEnd})`
					);
					assert.ok(
						wGlyph.part('A#1').fillOpacity > 0,
						'write() fillOpacity must rise above 0 once outline closes'
					);
					assert.ok(
						wGlyph.part('A#1').fillOpacity < 0.1,
						`write() fillOpacity must start smoothly near 0 once outline closes (got ${wGlyph.part('A#1').fillOpacity})`
					);

					// growFrom on pre-shifted shape starts at exact origin; replace holds earlier-beat visible toShape hidden
					const gfScene = new engine.Scene({ title: 'GrowFromPreShiftedAndReplaceHold' });
					const preShifted = new engine.Circle(1, { presence: 0 }).moveTo([3, 1, 0]);
					preShifted.shiftX = 2.5;
					const repSrc = new engine.Circle(1).moveTo([-2, 0, 0]);
					const repVisibleDst = new engine.Rectangle(2, 2, { presence: 0 }).moveTo([2, 0, 0]);
					gfScene.add(preShifted, repSrc, repVisibleDst);
					gfScene
						.beat('preShow')
						.play(engine.fadeIn(repVisibleDst, { runTime: 0.4, rateFunc: engine.linear }));
					gfScene
						.beat('gf')
						.play(engine.growFrom(preShifted, [-1, -2, 0]), engine.replace(repSrc, repVisibleDst), {
							runTime: 1,
							rateFunc: engine.linear
						});
					gfScene.seek(400);
					assert.ok(
						Math.hypot(preShifted.center()[0] - -1, preShifted.center()[1] - -2) < 1e-4,
						`growFrom on pre-shifted shape must start at exact origin [-1, -2, 0], got ${preShifted.center()}`
					);
					gfScene.seek(900); // midpoint of Beat 2 replace [400..1400] after Beat 1 fadeIn left repVisibleDst at presence=1!
					assert.equal(
						repVisibleDst.presence,
						0,
						'replace() must hold previously-faded-in toShape hidden during [0, 0.92]'
					);
					gfScene.seek(1400);
					assert.ok(
						Math.hypot(preShifted.center()[0] - 3, preShifted.center()[1] - 1) < 1e-4,
						`growFrom end center must land at [3, 1], got ${preShifted.center()}`
					);
					assert.ok(
						Math.abs(preShifted.shiftX) < 1e-6,
						`growFrom end shiftX must settle to 0, got ${preShifted.shiftX}`
					);
					assert.equal(repVisibleDst.presence, 1, 'replace() target presence must settle to 1');

					// Zero-span curve morphing to non-zero circle crossfades on mobile; Surface congruence & samplesByTier
					const degScene = new engine.Scene({
						title: 'ZeroSpanAndSurfaceTiers',
						renderTier: 'mobile'
					});
					const degSrc = new engine.Curve(
						() => [
							[0, 0, 0],
							[0, 0, 0],
							[0, 0, 0]
						],
						{ key: 'k' }
					);
					const degDst = new engine.Circle(2, { key: 'k' });
					const srfShiftA = new engine.Surface(() => engine.planeGrid(2, 2, 10, 10), { key: 's' });
					const srfShiftB = new engine.Surface(
						() =>
							engine.planeGrid(2, 2, 10, 10).map((row) => row.map(([x, y, z]) => [x + 3, y, z])),
						{ key: 's' }
					);
					const gDegA = new engine.Group(degSrc, srfShiftA);
					const gDegB = new engine.Group(degDst, srfShiftB, { presence: 0 });
					const srfTiered = new engine.Surface(() => engine.planeGrid(2, 2, 12, 12));
					degScene.add(gDegA, gDegB, srfTiered);
					degScene.beat('d');
					degScene.play(
						engine.transformMatching(gDegA, gDegB, { rateFunc: engine.linear }),
						engine.morph(srfTiered, () => engine.saddleGrid(2, 0.5, 12, 12), {
							rateFunc: engine.linear,
							samplesByTier: { mobile: 6, video: 20 }
						}),
						{ runTime: 1 }
					);
					degScene.seek(460);
					assert.ok(
						degSrc.effectiveOpacity < 1e-4,
						`Degenerate zero-span -> Circle must NOT be treated as congruent on mobile (got opacity=${degSrc.effectiveOpacity})`
					);
					assert.ok(
						Math.abs(srfShiftA.effectiveOpacity - 1) < 1e-4,
						`Translated congruent Surface in mobile transformMatching must glide at opacity=1 (got ${srfShiftA.effectiveOpacity})`
					);
					degScene.seek(500);
					assert.equal(
						srfTiered.currentGrid().length,
						6,
						'Surface samplesByTier.mobile must resample to 6x6'
					);
					degScene.setRenderTier('video');
					assert.equal(
						srfTiered.currentGrid().length,
						20,
						'Surface samplesByTier.video must resample to 20x20'
					);

					// Order-independent unmarked symbol#autoIndex reservation, \0virtual skip, & escaped \{...\} in stripClassMacros
					const ordA = compileLatexFormula(String.raw`\class{x}{a} + \class{x}{b} + x + x`);
					const ordB = compileLatexFormula(String.raw`x + x + \class{x}{a} + \class{x}{b}`);
					assert.deepEqual(
						ordA.parts.map((p) => p.key),
						['x', '+#1', 'x#3', '+#2', 'x#1', '+#3', 'x#2'],
						`Explicit \\class{x} must never steal pre-reserved unmarked x#1/x#2 keys (got ${ordA.parts.map((p) => p.key)})`
					);
					assert.deepEqual(
						ordB.parts.map((p) => p.key),
						['x#1', '+#1', 'x#2', '+#2', 'x', '+#3', 'x#3'],
						`Reversed order must preserve unmarked x#1/x#2 keys identically (got ${ordB.parts.map((p) => p.key)})`
					);
					assert.equal(
						formulaPluginMod.transformFormulaSource(
							'const f = new Formula("x");',
							'\0virtual:mod.ts',
							new Map(),
							() => {
								throw new Error('should skip');
							}
						),
						null,
						'transformFormulaSource must skip Rollup/Vite \\0 virtual module IDs'
					);
					const braceFormula = new engine.Formula(
						compileLatexFormula(String.raw`\class{set}{\{1, 2\}}`)
					);
					assert.equal(
						braceFormula.accessibleLabel(),
						String.raw`Formula: \{1, 2\}`,
						`stripClassMacros must preserve escaped \\{ and \\} inside \\class body (got ${braceFormula.accessibleLabel()})`
					);

					// Non-morphable scaled Point -> Point transformMatching glide (multiple consecutive forward steps inside [1000, 1920])
					const buildPtGlideScene = () => {
						const ptA = new engine.Point([-2, 0, 0], { key: 'glidePt' });
						const ptB = new engine.Point([2, 0, 0], { key: 'glidePt' });
						const ptGrpA = new engine.Group(ptA);
						const ptGrpB = new engine.Group(ptB, { presence: 0 });
						const s = makeQuickScene('ScaledPointGlide', ptGrpA, ptGrpB);
						s.beat('s').play(ptA.animate.scaleTo(3, { runTime: 1, rateFunc: engine.linear }));
						s.beat('g').play(
							engine.transformMatching(ptGrpA, ptGrpB, { runTime: 1, rateFunc: engine.linear })
						);
						s.build();
						return { s, ptA, ptB };
					};
					const ptGlideTimes = [0, 500, 1000, 1230, 1460, 1690, 1950, 2000];
					const pgFwd = buildPtGlideScene();
					const pgBwd = buildPtGlideScene();
					const samplePg = (inst, ms) => {
						inst.s.seek(ms);
						return [
							inst.ptA.scale,
							inst.ptA.worldPoint[0],
							inst.ptA.effectiveOpacity,
							inst.ptB.effectiveOpacity
						];
					};
					const ptFwd = ptGlideTimes.map((ms) => samplePg(pgFwd, ms));
					const ptBwd = [...ptGlideTimes]
						.reverse()
						.map((ms) => samplePg(pgBwd, ms))
						.reverse();
					assert.ok(
						Math.abs(ptFwd[2][0] - 3.0) < 1e-5,
						`Scaled Point glide start scale=3.0, got ${ptFwd[2][0]}`
					);
					assert.ok(
						Math.abs(ptFwd[3][0] - 2.5) < 1e-4,
						`Scaled Point glide 25% scale=2.5, got ${ptFwd[3][0]}`
					);
					assert.ok(
						Math.abs(ptFwd[4][0] - 2.0) < 1e-4,
						`Scaled Point glide 50% scale=2.0, got ${ptFwd[4][0]}`
					);
					assert.ok(
						Math.abs(ptFwd[5][0] - 1.5) < 1e-4,
						`Scaled Point glide 75% scale=1.5, got ${ptFwd[5][0]}`
					);
					assert.ok(
						Math.abs(ptFwd[4][1] - 0) < 1e-4,
						`Scaled Point glide 50% worldX=0, got ${ptFwd[4][1]}`
					);
					assert.ok(
						Math.abs(ptFwd[7][0] - 3.0) < 1e-5,
						`Scaled Point glide restored scale=3.0, got ${ptFwd[7][0]}`
					);
					assert.ok(
						ptFwd[7][2] < 1e-4,
						`Scaled Point source retired after handoff, got ${ptFwd[7][2]}`
					);
					assert.ok(
						Math.abs(ptFwd[7][3] - 1) < 1e-4,
						`Scaled Point target visible after handoff, got ${ptFwd[7][3]}`
					);
					for (let i = 0; i < ptGlideTimes.length; i++) {
						const pgDir = buildPtGlideScene();
						const ptDir = samplePg(pgDir, ptGlideTimes[i]);
						for (let c = 0; c < 4; c++) {
							assert.ok(
								Math.abs(ptFwd[i][c] - ptBwd[i][c]) < 1e-6,
								`Scaled Point glide fwd vs bwd mismatch at t=${ptGlideTimes[i]}ms col=${c}: fwd=${ptFwd[i][c]}, bwd=${ptBwd[i][c]}`
							);
							assert.ok(
								Math.abs(ptFwd[i][c] - ptDir[c]) < 1e-6,
								`Scaled Point glide fwd vs dir mismatch at t=${ptGlideTimes[i]}ms col=${c}: fwd=${ptFwd[i][c]}, dir=${ptDir[c]}`
							);
						}
					}

					// All orderings of morph + scaleTo/rotate/pulse/wiggle on Curve and Surface:
					//  1. morph -> scaleTo / rotate / pulse / wiggle
					//  2. scaleTo(2) -> morph to (4, 1)
					//  3. play(morph to (4, 1), scaleTo(2)) simultaneously
					//  4. Surface: scaleTo(2) -> morph +5 X sideways
					//  5. morph to (4, 1) -> scaleTo(2) -> morph to (-2, 5) -> scaleTo(1)
					//  6. saveState() -> scaleTo(2) + morph -> restore() -> bridge morph
					const pmCurve = new engine.Circle(1);
					const pmSurf = new engine.Surface(() => engine.planeGrid(1, 1, 6, 6));
					const pmScene = makeQuickScene('PostMorphLiveStepPivot', pmCurve, pmSurf);
					pmScene.beat('morphTo4_1').play(
						engine.morph(pmCurve, () => engine.regularPolygonPoints(3, 1, [4, 1, 0]), {
							runTime: 1,
							rateFunc: engine.linear
						}),
						engine.morph(
							pmSurf,
							() =>
								engine
									.planeGrid(1, 1, 6, 6)
									.map((row) => row.map(([x, y, z]) => [x + 4, y + 1, z])),
							{ runTime: 1, rateFunc: engine.linear }
						)
					);
					pmScene
						.beat('scaleInPlace')
						.play(
							pmCurve.animate.scaleTo(2, { runTime: 1, rateFunc: engine.linear }),
							pmSurf.animate.scaleTo(2, { runTime: 1, rateFunc: engine.linear })
						);
					pmScene
						.beat('rotateInPlace')
						.play(
							engine.rotate(pmCurve, Math.PI, { runTime: 1, rateFunc: engine.linear }),
							engine.rotate(pmSurf, Math.PI, { runTime: 1, rateFunc: engine.linear })
						);
					pmScene
						.beat('pulseInPlace')
						.play(engine.pulse(pmCurve, 1.5, { runTime: 1, rateFunc: engine.linear }));
					pmScene
						.beat('wiggleInPlace')
						.play(engine.wiggle(pmCurve, { angleRad: 0.35, runTime: 1 }));
					pmScene.build();

					pmScene.seek(1000);
					const triBaseCenter = [...pmCurve.center()];
					const triBaseWidth = pmCurve.bounds().width;
					for (const probeMs of [1500, 2000, 2500, 3000, 3500, 4000, 4250, 5000]) {
						pmScene.seek(probeMs);
						assert.ok(
							Math.hypot(
								pmCurve.center()[0] - triBaseCenter[0],
								pmCurve.center()[1] - triBaseCenter[1]
							) < 1e-4,
							`Post-morph Curve center must stay pinned at ${triBaseCenter} across scaleTo/rotate/pulse/wiggle (t=${probeMs}ms got ${pmCurve.center()})`
						);
						if (probeMs <= 3000) {
							assert.ok(
								Math.hypot(pmSurf.center()[0] - 4, pmSurf.center()[1] - 1) < 1e-4,
								`Post-morph Surface center must stay pinned at [4, 1] across scaleTo/rotate (t=${probeMs}ms got ${pmSurf.center()})`
							);
						}
					}
					pmScene.seek(2000);
					assert.ok(
						Math.abs(pmCurve.bounds().width - triBaseWidth * 2) < 1e-4,
						`Post-morph scaleTo(2) must double width around [4, 1] (${triBaseWidth} -> ${pmCurve.bounds().width})`
					);

					// Shared morph target builders & forward === backward === direct sweep helper across all scale/rotate/Group-scale + morph orderings
					const triPointsAt = (cx, cy) => () => engine.regularPolygonPoints(3, 1, [cx, cy, 0]);
					const planeGridAt = (w, h, cx, cy) => () =>
						engine.planeGrid(w, h, 6, 6).map((row) => row.map(([x, y, z]) => [x + cx, y + cy, z]));
					const assertSeekOrderInvariant = (buildFn, checkpoints, label) => {
						const fwdInst = buildFn();
						const bwdInst = buildFn();
						const fwdSnaps = checkpoints.map((ms) => fwdInst.sample(ms));
						const bwdSnaps = [...checkpoints]
							.reverse()
							.map((ms) => bwdInst.sample(ms))
							.reverse();
						for (let i = 0; i < checkpoints.length; i++) {
							const dirSnaps = buildFn().sample(checkpoints[i]);
							for (let k = 0; k < fwdSnaps[i].length; k++) {
								assert.ok(
									Math.abs(fwdSnaps[i][k] - bwdSnaps[i][k]) < 1e-5,
									`${label} fwd vs bwd mismatch at t=${checkpoints[i]}ms col=${k}: fwd=${fwdSnaps[i][k]}, bwd=${bwdSnaps[i][k]}`
								);
								assert.ok(
									Math.abs(fwdSnaps[i][k] - dirSnaps[k]) < 1e-5,
									`${label} fwd vs dir mismatch at t=${checkpoints[i]}ms col=${k}: fwd=${fwdSnaps[i][k]}, dir=${dirSnaps[k]}`
								);
							}
						}
						return fwdSnaps;
					};

					// scaleTo(2) before morphing Circle(0,0) -> Triangle(4,1) AND Surface([0..1, 0..1]) -> +5 X (mid-morph + end + fwd===bwd===dir)
					const sbSnaps = assertSeekOrderInvariant(
						() => {
							const c = new engine.Circle(1);
							const s = new engine.Surface(planeGridAt(1, 1, 0.5, 0.5));
							const sc = makeQuickScene('ScaleBeforeMorph', c, s);
							sc.beat('scaleFirst').play(
								c.animate.scaleTo(2, { runTime: 1, rateFunc: engine.linear }),
								s.animate.scaleTo(2, { runTime: 1, rateFunc: engine.linear })
							);
							sc.beat('morphWhileScaled').play(
								engine.morph(c, triPointsAt(4, 1), { runTime: 1, rateFunc: engine.linear }),
								engine.morph(s, planeGridAt(1, 1, 5.5, 0.5), {
									runTime: 1,
									rateFunc: engine.linear
								})
							);
							sc.build();
							return {
								sample: (ms) => {
									sc.seek(ms);
									return [...c.center(), c.bounds().width, ...s.center(), s.bounds().width];
								}
							};
						},
						[0, 500, 1000, 1250, 1500, 1750, 2000],
						'ScaleBeforeMorph'
					);
					assert.ok(
						Math.abs(sbSnaps[4][4] - 3.0) < 1e-3,
						`ScaleBeforeMorph mid-morph Surface X=3.0, got ${sbSnaps[4][4]}`
					);
					assert.ok(
						Math.hypot(sbSnaps[6][0] - triBaseCenter[0], sbSnaps[6][1] - triBaseCenter[1]) < 1e-4,
						`ScaleBeforeMorph end Curve center mismatch: ${sbSnaps[6]}`
					);
					assert.ok(
						Math.abs(sbSnaps[6][3] - triBaseWidth * 2) < 1e-4,
						`ScaleBeforeMorph end Curve 2x width mismatch: ${sbSnaps[6][3]}`
					);
					assert.ok(
						Math.hypot(sbSnaps[6][4] - 5.5, sbSnaps[6][5] - 0.5) < 1e-4,
						`ScaleBeforeMorph end Surface center mismatch: ${sbSnaps[6]}`
					);
					assert.ok(
						Math.abs(sbSnaps[6][7] - 2) < 1e-4,
						`ScaleBeforeMorph end Surface 2x width mismatch: ${sbSnaps[6][7]}`
					);

					// Simultaneous morph + scaleTo(2) in the same play() (mid-morph + end + fwd===bwd===dir)
					const simSnaps = assertSeekOrderInvariant(
						() => {
							const c = new engine.Circle(1);
							const s = new engine.Surface(planeGridAt(1, 1, 0, 0));
							const sc = makeQuickScene('SimultaneousMorphAndScale', c, s);
							sc.beat('both').play(
								engine.morph(c, triPointsAt(4, 1), { runTime: 1, rateFunc: engine.linear }),
								c.animate.scaleTo(2, { runTime: 1, rateFunc: engine.linear }),
								engine.morph(s, planeGridAt(1, 1, 4, 1), { runTime: 1, rateFunc: engine.linear }),
								s.animate.scaleTo(2, { runTime: 1, rateFunc: engine.linear })
							);
							sc.build();
							return {
								sample: (ms) => {
									sc.seek(ms);
									return [...c.center(), c.bounds().width, ...s.center(), s.bounds().width];
								}
							};
						},
						[0, 250, 500, 750, 1000],
						'SimultaneousMorphAndScale'
					);
					assert.ok(
						Math.hypot(simSnaps[2][4] - 2, simSnaps[2][5] - 0.5) < 1e-3,
						`SimultaneousMorphAndScale mid Surface center: ${simSnaps[2]}`
					);
					assert.ok(
						Math.hypot(simSnaps[4][0] - triBaseCenter[0], simSnaps[4][1] - triBaseCenter[1]) < 1e-4,
						`SimultaneousMorphAndScale end Curve center: ${simSnaps[4]}`
					);
					assert.ok(
						Math.abs(simSnaps[4][3] - triBaseWidth * 2) < 1e-4,
						`SimultaneousMorphAndScale end Curve 2x width: ${simSnaps[4][3]}`
					);
					assert.ok(
						Math.hypot(simSnaps[4][4] - 4, simSnaps[4][5] - 1) < 1e-4,
						`SimultaneousMorphAndScale end Surface center: ${simSnaps[4]}`
					);
					assert.ok(
						Math.abs(simSnaps[4][7] - 2) < 1e-4,
						`SimultaneousMorphAndScale end Surface 2x width: ${simSnaps[4][7]}`
					);

					// Alternating morph -> scaleTo(2) -> morph to (-2, 5) -> scaleTo(1) + saveState/restore/bridge
					const triAtNeg2_5 = new engine.Curve(triPointsAt(-2, 5), { closed: true });
					const expectedNeg2_5Center = [...triAtNeg2_5.center()];
					const expectedNeg2_5Width = triAtNeg2_5.bounds().width;
					const altSnaps = assertSeekOrderInvariant(
						() => {
							const c = new engine.Circle(1);
							const s = new engine.Surface(planeGridAt(1, 1, 0, 0));
							const sc = makeQuickScene('AlternatingMorphScaleChain', c, s);
							sc.beat('m1').play(
								engine.morph(c, triPointsAt(4, 1), { runTime: 0.5, rateFunc: engine.linear }),
								engine.morph(s, planeGridAt(1, 1, 4, 1), { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('s2').play(
								c.animate.scaleTo(2, { runTime: 0.5, rateFunc: engine.linear }),
								s.animate.scaleTo(2, { runTime: 0.5, rateFunc: engine.linear })
							);
							c.saveState();
							s.saveState();
							sc.beat('m2').play(
								engine.morph(c, triPointsAt(-2, 5), { runTime: 0.5, rateFunc: engine.linear }),
								engine.morph(s, planeGridAt(1, 1, -2, 5), { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('s1').play(
								c.animate.scaleTo(1, { runTime: 0.5, rateFunc: engine.linear }),
								s.animate.scaleTo(1, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('rest').play(
								engine.restore(c, { runTime: 0.5, rateFunc: engine.linear }),
								engine.restore(s, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('bridgeMorph').play(
								engine.morph(c, () => engine.rectanglePoints(2, 2, [1, -3, 0]), {
									runTime: 0.5,
									rateFunc: engine.linear
								}),
								engine.morph(s, planeGridAt(2, 2, 1, -3), { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.build();
							return {
								sample: (ms) => {
									sc.seek(ms);
									return [
										...c.center(),
										c.bounds().width,
										c.scale,
										...s.center(),
										s.bounds().width,
										s.scale
									];
								}
							};
						},
						[0, 250, 500, 750, 1000, 1250, 1500, 1750, 2000, 2250, 2500, 2750, 3000],
						'AlternatingMorphScaleChain'
					);
					const assertNear = (got, exp, tol, msg) =>
						assert.ok(Math.abs(got - exp) < tol, `${msg} (expected ${exp}, got ${got})`);
					const assertXYNear = (got, expX, expY, tol, msg) =>
						assert.ok(
							Math.hypot(got[0] - expX, got[1] - expY) < tol,
							`${msg} (expected [${expX}, ${expY}], got [${got[0]}, ${got[1]}])`
						);

					assertXYNear(
						altSnaps[8],
						expectedNeg2_5Center[0],
						expectedNeg2_5Center[1],
						1e-4,
						'AlternatingMorphScale Curve center at (-2,5)'
					);
					assertNear(
						altSnaps[8][3],
						expectedNeg2_5Width,
						1e-4,
						'AlternatingMorphScale Curve width at (-2,5)'
					);
					assertXYNear(
						altSnaps[8].slice(5),
						-2,
						5,
						1e-4,
						'AlternatingMorphScale Surface center at (-2,5)'
					);
					assertNear(altSnaps[8][8], 1, 1e-4, 'AlternatingMorphScale Surface width at (-2,5)');
					assertXYNear(
						altSnaps[10],
						triBaseCenter[0],
						triBaseCenter[1],
						1e-4,
						'AlternatingMorphScale restored Curve center'
					);
					assertNear(altSnaps[10][4], 2, 1e-5, 'AlternatingMorphScale restored Curve scale');
					assertXYNear(altSnaps[12], 1, -3, 1e-4, 'AlternatingMorphScale bridged Curve center');
					assertNear(altSnaps[12][3], 4, 1e-4, 'AlternatingMorphScale bridged Curve width');
					assertXYNear(
						altSnaps[12].slice(5),
						1,
						-3,
						1e-4,
						'AlternatingMorphScale bridged Surface center'
					);
					assertNear(altSnaps[12][8], 4, 1e-4, 'AlternatingMorphScale bridged Surface width');

					// Rotation before, during, and alternating with morphs on Curve, Surface, and Group:
					//  1. rotate(π/2) -> morph to (4, 1) lands at (4, 1)
					//  2. morph to (4, 1) + rotate(π) in same play() lands at (4, 1)
					//  3. morph(4,1) -> rotate(π/2) -> morph(-2,5) -> rotate(-π/2) lands at (-2, 5) with 0 net rotation drift
					//  4. child morph(4,1) -> Group scaleTo(2) -> child morph(-2,5) -> Group scaleTo(1) (+ restore) lands at (-2, 5)
					const rotBeforeSnaps = assertSeekOrderInvariant(
						() => {
							const c = new engine.Circle(1);
							const s = new engine.Surface(planeGridAt(1, 1, 0, 0));
							const sc = makeQuickScene('RotateBeforeMorph', c, s);
							sc.beat('r').play(
								engine.rotate(c, Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear }),
								engine.rotate(s, Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('m').play(
								engine.morph(c, () => engine.rectanglePoints(2, 1, [4, 1, 0]), {
									runTime: 0.5,
									rateFunc: engine.linear
								}),
								engine.morph(s, planeGridAt(2, 1, 4, 1), { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.build();
							return {
								sample: (ms) => {
									sc.seek(ms);
									return [...c.center(), c.bounds().width, c.bounds().height, ...s.center()];
								}
							};
						},
						[0, 250, 500, 750, 1000],
						'RotateBeforeMorph'
					);
					assertXYNear(rotBeforeSnaps[4], 4, 1, 1e-4, 'RotateBeforeMorph Curve center');
					assertNear(rotBeforeSnaps[4][3], 1, 1e-3, 'RotateBeforeMorph rotated 2x1 Curve width');
					assertNear(rotBeforeSnaps[4][4], 2, 1e-3, 'RotateBeforeMorph rotated 2x1 Curve height');
					assertXYNear(rotBeforeSnaps[4].slice(5), 4, 1, 1e-4, 'RotateBeforeMorph Surface center');

					const rotSimSnaps = assertSeekOrderInvariant(
						() => {
							const c = new engine.Circle(1);
							const s = new engine.Surface(planeGridAt(1, 1, 0, 0));
							const sc = makeQuickScene('SimultaneousMorphAndRotate', c, s);
							sc.beat('mr').play(
								engine.morph(c, () => engine.rectanglePoints(2, 1, [4, 1, 0]), {
									runTime: 1,
									rateFunc: engine.linear
								}),
								engine.rotate(c, Math.PI, { runTime: 1, rateFunc: engine.linear }),
								engine.morph(s, planeGridAt(2, 1, 4, 1), { runTime: 1, rateFunc: engine.linear }),
								engine.rotate(s, Math.PI, { runTime: 1, rateFunc: engine.linear })
							);
							sc.build();
							return {
								sample: (ms) => {
									sc.seek(ms);
									return [...c.center(), ...s.center()];
								}
							};
						},
						[0, 250, 500, 750, 1000],
						'SimultaneousMorphAndRotate'
					);
					assertXYNear(
						rotSimSnaps[2],
						2,
						0.5,
						1e-3,
						'SimultaneousMorphAndRotate Curve mid-step center'
					);
					assertXYNear(rotSimSnaps[4], 4, 1, 1e-4, 'SimultaneousMorphAndRotate Curve end center');
					assertXYNear(
						rotSimSnaps[4].slice(3),
						4,
						1,
						1e-4,
						'SimultaneousMorphAndRotate Surface end center'
					);

					const rotAltSnaps = assertSeekOrderInvariant(
						() => {
							const c = new engine.Circle(1);
							const s = new engine.Surface(planeGridAt(1, 1, 0, 0));
							const sc = makeQuickScene('AlternatingMorphRotateChain', c, s);
							sc.beat('m1').play(
								engine.morph(c, () => engine.rectanglePoints(2, 1, [4, 1, 0]), {
									runTime: 0.5,
									rateFunc: engine.linear
								}),
								engine.morph(s, planeGridAt(2, 1, 4, 1), { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('r1').play(
								engine.rotate(c, Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear }),
								engine.rotate(s, Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('m2').play(
								engine.morph(c, () => engine.rectanglePoints(2, 1, [-2, 5, 0]), {
									runTime: 0.5,
									rateFunc: engine.linear
								}),
								engine.morph(s, planeGridAt(2, 1, -2, 5), { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('r2').play(
								engine.rotate(c, -Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear }),
								engine.rotate(s, -Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.build();
							return {
								sample: (ms) => {
									sc.seek(ms);
									return [...c.center(), c.bounds().width, c.bounds().height, ...s.center()];
								}
							};
						},
						[0, 250, 500, 750, 1000, 1250, 1500, 1750, 2000],
						'AlternatingMorphRotateChain'
					);
					assertXYNear(rotAltSnaps[8], -2, 5, 1e-4, 'AlternatingMorphRotate Curve end center');
					assertNear(rotAltSnaps[8][3], 2, 1e-3, 'AlternatingMorphRotate Curve unrotated width');
					assertNear(rotAltSnaps[8][4], 1, 1e-3, 'AlternatingMorphRotate Curve unrotated height');
					assertXYNear(
						rotAltSnaps[8].slice(5),
						-2,
						5,
						1e-4,
						'AlternatingMorphRotate Surface end center'
					);

					const grpChildMorphSnaps = assertSeekOrderInvariant(
						() => {
							const child = new engine.Circle(1);
							const grp = new engine.Group(child);
							const sc = makeQuickScene('GroupScaleAcrossChildMorph', grp);
							sc.beat('cm1').play(
								engine.morph(child, () => engine.rectanglePoints(2, 1, [4, 1, 0]), {
									runTime: 0.5,
									rateFunc: engine.linear
								})
							);
							sc.beat('gs2').play(
								grp.animate.scaleTo(2, { runTime: 0.5, rateFunc: engine.linear })
							);
							grp.saveState();
							sc.beat('cm2').play(
								engine.morph(child, () => engine.rectanglePoints(2, 1, [-2, 5, 0]), {
									runTime: 0.5,
									rateFunc: engine.linear
								})
							);
							sc.beat('gs1').play(
								grp.animate.scaleTo(1, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('grest').play(engine.restore(grp, { runTime: 0.5, rateFunc: engine.linear }));
							sc.build();
							return {
								sample: (ms) => {
									sc.seek(ms);
									return [...grp.center(), grp.bounds().width, grp.scale];
								}
							};
						},
						[0, 500, 750, 1000, 1250, 1500, 1750, 2000, 2250, 2500],
						'GroupScaleAcrossChildMorph'
					);
					assertXYNear(
						grpChildMorphSnaps[3],
						4,
						1,
						1e-4,
						'GroupScaleAcrossChildMorph scaled center'
					);
					assertNear(grpChildMorphSnaps[3][3], 4, 1e-4, 'GroupScaleAcrossChildMorph scaled width');
					assertXYNear(
						grpChildMorphSnaps[7],
						-2,
						5,
						1e-4,
						'GroupScaleAcrossChildMorph unscaled center'
					);
					assertNear(
						grpChildMorphSnaps[7][3],
						2,
						1e-4,
						'GroupScaleAcrossChildMorph unscaled width'
					);
					assertXYNear(
						grpChildMorphSnaps[9],
						4,
						1,
						1e-4,
						'GroupScaleAcrossChildMorph restored center'
					);
					assertNear(
						grpChildMorphSnaps[9][3],
						4,
						1e-4,
						'GroupScaleAcrossChildMorph restored width'
					);

					// Exercise inverseWorldPoints on a Group with active non-zero currentScaleOffset() during replace(srcCurve, dstCurve)
					const offDstPt = new engine.Point([0, 0, 0]);
					const offSrcCurve = new engine.Circle(1);
					const offGrp = new engine.Group(offDstPt, offSrcCurve);
					const extDstCurve = new engine.Rectangle(2, 2, { presence: 0 }).moveTo([5, 2, 0]);
					const offInvScene = makeQuickScene('ScaleOffsetInverseWorldPoints', offGrp, extDstCurve);
					offInvScene
						.beat('moveAndScaleGrp')
						.play(offDstPt.animate.moveTo([6, 0, 0], { runTime: 0.5, rateFunc: engine.linear }));
					offInvScene
						.beat('scaleGrp')
						.play(offGrp.animate.scaleTo(2, { runTime: 0.5, rateFunc: engine.linear }));
					offInvScene
						.beat('repInScaledGrp')
						.play(
							engine.replace(offSrcCurve, extDstCurve, { runTime: 0.5, rateFunc: engine.linear })
						);
					offInvScene.build().seek(1459); // t = 459ms of [1000..1460ms] replace window ([0, 0.92]) while offGrp has active scaleOffset!
					assert.ok(
						Math.hypot(offSrcCurve.center()[0] - 5, offSrcCurve.center()[1] - 2) < 0.05,
						`replace() inside scaled Group with non-zero scaleOffset must land on world target [5, 2], got ${offSrcCurve.center()}`
					);

					// Unified samplesByTier across ALL 3 tiers (mobile, desktop, AND video — both mid-morph and at rest after morph)
					const sbtCurve = new engine.Circle(1);
					const sbtScene = makeQuickScene('UnifiedSamplesByTier', sbtCurve);
					sbtScene
						.beat('m')
						.play(
							engine.morph(sbtCurve, () => engine.regularPolygonPoints(5, 2), {
								runTime: 1,
								rateFunc: engine.linear,
								samplesByTier: { mobile: 32, desktop: 64, video: 160 }
							})
						)
						.build();
					for (const [tier, expectedSamples] of [
						['mobile', 32],
						['desktop', 64],
						['video', 160]
					]) {
						sbtScene.setRenderTier(tier);
						sbtScene.seek(500);
						assert.equal(
							sbtCurve.visiblePieces()[0].length,
							expectedSamples,
							`Mid-morph samplesByTier.${tier} must be ${expectedSamples}`
						);
						sbtScene.seek(1000);
						assert.equal(
							sbtCurve.visiblePieces()[0].length,
							expectedSamples,
							`Settled post-morph samplesByTier.${tier} must be ${expectedSamples}`
						);
					}

					// Default sample counts across all 3 tiers (48 mobile · 96 desktop · 128 video), non-congruent irrational-aspect mobile exact:true corner preservation,
					// WebGL sync() #withEvalPass single-closure evaluation on BOTH Curve and Surface, live tinkerWeight mid-crossfade reactivity, and tier-switch seek determinism
					const defSampleCurve = new engine.Circle(1);
					const defSampleScene = makeQuickScene('DefaultTierSamples', defSampleCurve);
					defSampleScene
						.beat('m')
						.play(
							engine.morph(defSampleCurve, () => engine.regularPolygonPoints(5, 2), {
								runTime: 1,
								rateFunc: engine.linear
							})
						)
						.build();
					defSampleScene.seek(500);
					defSampleScene.setRenderTier('mobile');
					assert.equal(
						defSampleCurve.visiblePieces()[0].length,
						48,
						'Default mobile morph sample count must be 48'
					);
					defSampleScene.setRenderTier('desktop');
					assert.equal(
						defSampleCurve.visiblePieces()[0].length,
						96,
						'Default desktop morph sample count must be 96'
					);
					defSampleScene.setRenderTier('video');
					assert.equal(
						defSampleCurve.visiblePieces()[0].length,
						128,
						'Default video morph sample count must be 128'
					);

					// Non-congruent 17.2-deg obtuse kink (< 25-deg resamplePiece snap threshold) genuinely tests subdividePieceExact(preserveCorners=true) on mobile:
					// if preserveCorners were false on mobile, resamplePiece(48) would NOT snap 17.2 deg and uniform k/47 samples would miss [PI, 0, 0] by > 0.028.
					const obtuseKinkA = new engine.Curve(
						() => [
							[0, 0, 0],
							[Math.PI, 0, 0],
							[Math.PI + 2 * Math.cos(0.3), 2 * Math.sin(0.3), 0]
						],
						{ closed: false, exact: true }
					);
					const obtuseKinkB = [
						[0, 0, 0],
						[1, 0, 0],
						[2, 0.3, 0],
						[3, 0.7, 0],
						[4, 1.2, 0]
					];
					const obtuseMobileScene = new engine.Scene({
						title: 'MobileExactObtuseVertex',
						renderTier: 'mobile'
					});
					obtuseMobileScene
						.add(obtuseKinkA)
						.beat('m')
						.play(
							engine.morph(obtuseKinkA, () => obtuseKinkB, {
								runTime: 1,
								rateFunc: engine.linear,
								tiers: { mobile: 'morph' }
							})
						)
						.build();
					obtuseMobileScene.seek(1); // frac = 0.001 > 1e-5 (active 48-sample morph!)
					const obtuseMobilePts = obtuseKinkA.visiblePieces()[0];
					assert.ok(
						obtuseMobilePts.some((pt) => Math.hypot(pt[0] - Math.PI, pt[1]) < 0.005),
						`exact:true non-congruent morph on mobile must preserve 17.2-deg vertex [PI, 0, 0] via subdividePieceExact (minDist=${Math.min(...obtuseMobilePts.map((pt) => Math.hypot(pt[0] - Math.PI, pt[1])))})`
					);

					const THREE_MOD = await import('three');
					let fnEvalsA = 0;
					let fnEvalsB = 0;
					let surfEvalsA = 0;
					let surfEvalsB = 0;
					const xfRadParam = new engine.Param(1);
					const fnCurveA = new engine.Curve(
						() => {
							fnEvalsA++;
							return engine.circlePoints(xfRadParam.value, [0, 0, 0], 0, 24);
						},
						{ key: 'fn', fillOpacity: 0.4 }
					);
					const fnCurveB = new engine.Curve(
						() => {
							fnEvalsB++;
							return engine.rectanglePoints(3, 2);
						},
						{ key: 'fn', fillOpacity: 0.4 }
					);
					const fnSurfA = new engine.Surface(
						() => {
							surfEvalsA++;
							return engine.planeGrid(2, 2, 6, 6);
						},
						{ key: 'sfn' }
					);
					const fnSurfB = new engine.Surface(
						() => {
							surfEvalsB++;
							return engine.saddleGrid(3, 0.8, 6, 6);
						},
						{ key: 'sfn' }
					);
					const fnGrpA = new engine.Group(fnCurveA, fnSurfA);
					const fnGrpB = new engine.Group(fnCurveB, fnSurfB, { presence: 0 });
					const fnXfScene = new engine.Scene({
						title: 'SinglePassWebGLSyncEval',
						renderTier: 'mobile'
					});
					fnXfScene
						.add(fnGrpA, fnGrpB)
						.beat('x')
						.play(engine.transformMatching(fnGrpA, fnGrpB, { runTime: 1, rateFunc: engine.linear }))
						.build();
					const glTestWorld = new THREE_MOD.Scene();
					const glHandle = fnCurveA.createWebGL(glTestWorld);
					const glSurfHandle = fnSurfA.createWebGL(glTestWorld);
					const glCtx = {
						camera: fnXfScene.camera,
						width: 390,
						height: 844,
						resolveRole: () => [1, 1, 1],
						resolveClipPlanes: () => []
					};
					fnXfScene.seek(230); // u = 0.25 of [0, 0.92]
					const beforeA = fnEvalsA;
					const beforeB = fnEvalsB;
					const beforeSA = surfEvalsA;
					const beforeSB = surfEvalsB;
					glHandle.sync(glCtx);
					glSurfHandle.sync(glCtx);
					glHandle.dispose();
					glSurfHandle.dispose();
					assert.equal(
						fnEvalsA - beforeA,
						1,
						'WebGL sync() #withEvalPass evaluates Curve source form once'
					);
					assert.equal(
						fnEvalsB - beforeB,
						1,
						'WebGL sync() #withEvalPass evaluates Curve target form once'
					);
					assert.equal(
						surfEvalsA - beforeSA,
						1,
						'WebGL sync() #withEvalPass evaluates Surface source form once'
					);
					assert.equal(
						surfEvalsB - beforeSB,
						1,
						'WebGL sync() #withEvalPass evaluates Surface target form once'
					);

					// Live tinkerWeight change mid-crossfade immediately reflects new geometry on the very first read (zero stale frame)
					xfRadParam.tinker(4); // spanA becomes 8 instead of 2
					const widthTinkered = fnCurveA.bounds().width;
					xfRadParam.tinkerWeight = 0; // unwind weight drops to 0 without seek() -> spanA returns to 2 immediately!
					const widthUnwound = fnCurveA.bounds().width;
					assert.ok(
						widthTinkered > 5.5,
						`tinkerWeight=1 mid-crossfade must update bounds width on first read (got ${widthTinkered})`
					);
					assert.ok(
						widthUnwound < 2.6,
						`tinkerWeight=0 mid-crossfade must unwind bounds width on first read (got ${widthUnwound})`
					);

					// Mid-timeline setRenderTier switch determinism against fresh scene
					const tierSwitchA = showcaseMod.createEngineShowcase();
					const tierSwitchB = showcaseMod.createEngineShowcase();
					tierSwitchA.scene.setRenderTier('mobile').build();
					tierSwitchB.scene.setRenderTier('desktop').build();
					tierSwitchA.scene.seek(tierSwitchA.scene.beats[2].startMs + 400);
					tierSwitchA.scene.setRenderTier('desktop');
					const tierProbeMs = tierSwitchA.scene.beats[5].startMs + 500;
					tierSwitchA.scene.seek(tierProbeMs);
					tierSwitchB.scene.seek(tierProbeMs);
					assert.deepEqual(
						snapshotScene(tierSwitchA.scene),
						snapshotScene(tierSwitchB.scene),
						'Seeking after mid-timeline setRenderTier(mobile -> desktop) must match fresh desktop scene identically'
					);

					const srfSmall = new engine.Surface(() => engine.planeGrid(2, 2, 6, 6), { key: 'sSpan' });
					const srfLarge = new engine.Surface(() => engine.planeGrid(6, 6, 6, 6), { key: 'sSpan' });
					const srfSpanGrpA = new engine.Group(srfSmall);
					const srfSpanGrpB = new engine.Group(srfLarge, { presence: 0 });
					const srfSpanScene = new engine.Scene({
						title: 'SurfaceCrossfadeSpan',
						renderTier: 'mobile'
					});
					srfSpanScene
						.add(srfSpanGrpA, srfSpanGrpB)
						.beat('x')
						.play(
							engine.transformMatching(srfSpanGrpA, srfSpanGrpB, {
								runTime: 1,
								rateFunc: engine.linear
							})
						)
						.build();
					srfSpanScene.seek(230); // u = 0.25 of [0, 0.92] -> span lerps 2 -> 6 => 3.0!
					assert.ok(
						Math.abs(srfSmall.bounds().width - 3) < 0.05,
						`Surface crossfade on mobile must scale span smoothly (expected ~3.0 at u=0.25, got ${srfSmall.bounds().width})`
					);

					// Param.isAnimated only turns true when compiled into a Scene (unused animate.set() still validates select default)
					const unusedAnimParam = new engine.Param(99);
					void unusedAnimParam.animate.set(1);
					assert.equal(
						unusedAnimParam.isAnimated,
						false,
						'Unused param.animate.set() spec must not mark Param.isAnimated'
					);
					assert.throws(() => {
						const d = new engine.Point([0, 0, 0]);
						const s = makeQuickScene('UnusedAnimSelect', d);
						s.beat('b1').wait(0.2);
						storyLib.defineStory({
							title: 'UnusedAnimSelectStory',
							scene: s,
							beats: [
								{
									id: 'b1',
									prose: 'P',
									tinker: [
										{
											kind: 'select',
											param: unusedAnimParam,
											target: d,
											options: [
												{ label: 'Zero', value: 0 },
												{ label: 'One', value: 1 }
											]
										}
									]
								}
							]
						});
					}, /outside its options/i);

					const playedAnimParam = new engine.Param(99);
					const playedDot = new engine.Point([0, 0, 0]);
					const playedAnimScene = makeQuickScene('PlayedAnimSelect', playedDot);
					playedAnimScene.beat('b1').play(playedAnimParam.animate.set(1, { runTime: 0.3 }));
					assert.equal(
						playedAnimParam.isAnimated,
						true,
						'Compiled param.animate.set() must mark Param.isAnimated = true'
					);
					assert.doesNotThrow(() =>
						storyLib.defineStory({
							title: 'PlayedAnimSelectStory',
							scene: playedAnimScene,
							beats: [
								{
									id: 'b1',
									prose: 'P',
									tinker: [
										{
											kind: 'select',
											param: playedAnimParam,
											target: playedDot,
											options: [
												{ label: 'Zero', value: 0 },
												{ label: 'One', value: 1 }
											]
										}
									]
								}
							]
						})
					);

					// stageDim lower bound (< 0), non-integer maxControls (1.5), moveTo + delayed frameCamera mid-flight vs explicit Bounds3D,
					// and scroll-stutter invariants (SignalCell batched reset+seek commit & Deck/Stage scroll gates)
					const firstId = story3.beats[0].id;
					assert.throws(
						() =>
							deckContextMod.resolveStoryUI(story3, {
								beats: { [firstId]: { card: { stageDim: -0.1 } } }
							}),
						/Invalid stageDim/i
					);
					assert.throws(
						() =>
							deckContextMod.resolveStoryUI(story3, {
								beats: { [firstId]: { tinker: { maxControls: 1.5 } } }
							}),
						/Invalid maxControls/i
					);

					const delayedDot = new engine.Point([0, 0, 0]);
					const delayedCamScene = makeQuickScene('DelayedFrameCamera', delayedDot);
					delayedCamScene.beat('m').play(
						delayedDot.animate.moveTo([4, 0, 0], { runTime: 1, rateFunc: engine.linear }),
						delayedCamScene.frameCamera(delayedDot, {
							delay: 0.5,
							runTime: 0.5,
							rateFunc: engine.linear
						})
					);
					delayedCamScene.build().seek(1000);
					assert.ok(
						Math.abs(delayedCamScene.camera.x - 2) < 1e-3,
						`Delayed frameCamera(shape) paired with moveTo([4,0,0]) must frame mid-flight position x=2 at tween start, got ${delayedCamScene.camera.x}`
					);
					const destBoxDot = new engine.Point([0, 0, 0]);
					const destBoxScene = makeQuickScene('ExplicitBoundsFrameCamera', destBoxDot);
					const destBox = {
						min: [3.9, -0.1, 0],
						max: [4.1, 0.1, 0],
						center: [4, 0, 0],
						width: 0.2,
						height: 0.2,
						depth: 0
					};
					destBoxScene
						.beat('m')
						.play(
							destBoxDot.animate.moveTo([4, 0, 0], { runTime: 1, rateFunc: engine.linear }),
							destBoxScene.frameCamera(destBox, { runTime: 1, rateFunc: engine.linear })
						);
					destBoxScene.build().seek(1000);
					assert.ok(
						Math.abs(destBoxScene.camera.x - 4) < 1e-3,
						`Explicit destination Bounds3D passed to frameCamera must frame destination x=4, got ${destBoxScene.camera.x}`
					);

					// Real Svelte 5 runes `$effect.root` SignalCell batching test (zero fields on SignalCell, and FAILS if batching is disabled!)
					const batchCell = new compileBatchMod.SignalCell(10);
					assert.deepEqual(
						Object.getOwnPropertyNames(Object.getPrototypeOf(batchCell)).sort(),
						['commit', 'constructor', 'value'],
						'SignalCell prototype must expose zero test-only getters or fields'
					);
					const batchStats = runesProbeMod.probeSignalCellBatchCommits();
					assert.equal(
						batchStats.unbatchedCommits,
						2,
						'Unbatched 10 -> 0 -> 10 fires 2 reactive commits'
					);
					assert.equal(
						batchStats.inBatchReactiveValue,
						10,
						'In-batch reactive signal stays untouched at 10'
					);
					assert.equal(
						batchStats.batchedNoOpCommits,
						0,
						'Batched 10 -> 0 -> 10 fires 0 reactive commits'
					);
					assert.equal(
						batchStats.batchedChangeCommits,
						1,
						'Batched 10 -> 0 -> 25 fires 1 reactive commit'
					);
					assert.equal(batchStats.finalValue, 25);

					// Group excursion pivot invariants:
					//  (a) Child morph -> Group rotate(π/2) -> child morph(-2,5) -> Group rotate(-π/2) returns cleanly to (-2, 5) with 0 drift
					//  (b) After Group scaleTo(2), shifting 1 child by +2 moves that child by +2 in world space and keeps its sibling 100% stationary (0 slide!)
					//  (c) After Group scaleTo(2), morphing 1 child keeps its sibling 100% stationary mid-morph and post-morph (0 slide!)
					//  (d) O(N) performance guard: 40-child rotated Group mid-pulse + mid-wiggle across 20 frames completes in < 180ms (vs 20,900ms O(N^3) bug!)
					const grpRotChildMorphSnaps = assertSeekOrderInvariant(
						() => {
							const child = new engine.Circle(1);
							const grp = new engine.Group(child);
							const sc = makeQuickScene('GroupRotateAcrossChildMorph', grp);
							sc.beat('cm1').play(
								engine.morph(child, () => engine.rectanglePoints(2, 1, [4, 1, 0]), {
									runTime: 0.5,
									rateFunc: engine.linear
								})
							);
							sc.beat('gr1').play(
								engine.rotate(grp, Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear })
							);
							grp.saveState();
							sc.beat('cm2').play(
								engine.morph(child, () => engine.rectanglePoints(2, 1, [-2, 5, 0]), {
									runTime: 0.5,
									rateFunc: engine.linear
								})
							);
							sc.beat('gr2').play(
								engine.rotate(grp, -Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('grest').play(engine.restore(grp, { runTime: 0.5, rateFunc: engine.linear }));
							// 1A: Post-restore continuation while restored mid-excursion (must restore #activeRotExcursionAbout!)
							sc.beat('cm3').play(
								engine.morph(child, () => engine.rectanglePoints(2, 1, [-2, 5, 0]), {
									runTime: 0.5,
									rateFunc: engine.linear
								})
							);
							sc.beat('gr3').play(
								engine.rotate(grp, -Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.build();
							return {
								sample: (ms) => {
									sc.seek(ms);
									return [...grp.center(), grp.bounds().width, grp.bounds().height];
								}
							};
						},
						[0, 500, 750, 1000, 1250, 1500, 1750, 2000, 2250, 2500, 3000, 3500],
						'GroupRotateAcrossChildMorph'
					);
					assertXYNear(
						grpRotChildMorphSnaps[3],
						4,
						1,
						1e-4,
						'Group rotate(π/2) after child morph to (4,1)'
					);
					assertXYNear(
						grpRotChildMorphSnaps[7],
						-2,
						5,
						1e-4,
						'Group rotate(-π/2) after child morph(-2,5)'
					);
					assertXYNear(
						grpRotChildMorphSnaps[9],
						4,
						1,
						1e-4,
						'Group restore() after rotation excursion'
					);
					assertXYNear(
						grpRotChildMorphSnaps[11],
						-2,
						5,
						1e-4,
						'Post-restore Group rotate(-π/2) after child morph(-2,5)'
					);

					// Mid-excursion 2-child Group saveState() + restore() (with a stationary sibling!):
					// verifies BOTH moved child and stationary sibling return to exact saved world coordinates on restore()
					// AND return cleanly to pre-scale/pre-rotation [4, 0] and [6, -2] on scaleTo(1) + rotate(-π/2) across all seek orders!
					let savedTwoChildPositions = null;
					const twoChildRestSnaps = assertSeekOrderInvariant(
						() => {
							const movC = new engine.Circle(0.5);
							const statSib = new engine.Circle(0.5).moveTo([6, -2, 0]);
							const grp = new engine.Group(movC, statSib);
							const sc = makeQuickScene('TwoChildGroupExcursionRestore', grp);
							sc.beat('mv1').play(
								movC.animate.moveTo([4, 0, 0], { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('ex1').play(
								grp.animate.scaleTo(2, { runTime: 0.5, rateFunc: engine.linear }),
								engine.rotate(grp, Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear })
							);
							grp.saveState();
							sc.beat('backA').play(
								grp.animate.scaleTo(1, { runTime: 0.5, rateFunc: engine.linear }),
								engine.rotate(grp, -Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('mv2').play(
								movC.animate.moveTo([20, 4, 0], { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('ex2').play(
								grp.animate.scaleTo(3, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('rest').play(engine.restore(grp, { runTime: 0.5, rateFunc: engine.linear }));
							sc.beat('backB').play(
								grp.animate.scaleTo(1, { runTime: 0.5, rateFunc: engine.linear }),
								engine.rotate(grp, -Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.build();
							if (!savedTwoChildPositions) {
								sc.seek(1000);
								savedTwoChildPositions = [[...movC.center()], [...statSib.center()]];
							}
							return {
								sample: (ms) => {
									sc.seek(ms);
									return [...movC.center(), ...statSib.center(), grp.scale];
								}
							};
						},
						[0, 500, 1000, 1500, 2000, 2500, 2750, 3000, 3250, 3500],
						'TwoChildGroupExcursionRestore'
					);
					assertXYNear(
						twoChildRestSnaps[7],
						savedTwoChildPositions[0][0],
						savedTwoChildPositions[0][1],
						1e-4,
						'2-child Group restore() returns moved child to exact saved mid-excursion position'
					);
					assertXYNear(
						twoChildRestSnaps[7].slice(3),
						savedTwoChildPositions[1][0],
						savedTwoChildPositions[1][1],
						1e-4,
						'2-child Group restore() returns stationary sibling to exact saved mid-excursion position'
					);
					assertXYNear(
						twoChildRestSnaps[9],
						4,
						0,
						1e-4,
						'Post-restore 2-child Group unwind lands moved child at [4, 0]'
					);
					assertXYNear(
						twoChildRestSnaps[9].slice(3),
						6,
						-2,
						1e-4,
						'Post-restore 2-child Group unwind lands stationary sibling at [6, -2]'
					);

					// 1B: Group initialized at { scale: 0, presence: 0 } whose child moved before growFrom(grp) lands at child's moved position
					const zeroInitChild = new engine.Circle(0.5);
					const zeroInitGrp = new engine.Group(zeroInitChild, { scale: 0, presence: 0 });
					const zeroInitScene = makeQuickScene('ZeroScaleGroupGrowFromMovedChild', zeroInitGrp);
					zeroInitScene
						.beat('mvChild')
						.play(
							zeroInitChild.animate.moveTo([4, 0, 0], { runTime: 0.5, rateFunc: engine.linear })
						);
					zeroInitScene
						.beat('grow')
						.play(
							engine.growFrom(zeroInitGrp, [10, 0, 0], { runTime: 0.5, rateFunc: engine.linear })
						);
					zeroInitScene.build().seek(1000);
					assertXYNear(
						zeroInitGrp.center(),
						4,
						0,
						1e-4,
						'growFrom() on { scale: 0 } Group with moved child lands at [4, 0]'
					);

					// 1C: Explicit rotate(Group, angle, { about }) clears any prior excursion pivot so subsequent default rotate pivots around live center
					const orbChild = new engine.Circle(0.5);
					const orbGrp = new engine.Group(orbChild);
					const orbScene = makeQuickScene('GroupExplicitAboutClearsExcursion', orbGrp);
					orbScene
						.beat('r1')
						.play(engine.rotate(orbGrp, Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear }));
					orbScene.beat('rOrb').play(
						engine.rotate(orbGrp, Math.PI / 2, {
							about: [6, 0, 0],
							runTime: 0.5,
							rateFunc: engine.linear
						})
					);
					orbScene
						.beat('r3')
						.play(engine.rotate(orbGrp, Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear }));
					orbScene.build();
					orbScene.seek(1000);
					const postOrbitalCenter = [...orbGrp.center()];
					orbScene.seek(1500);
					assertXYNear(
						orbGrp.center(),
						postOrbitalCenter[0],
						postOrbitalCenter[1],
						1e-4,
						'Default Group rotate() after explicit { about } orbital swing must pivot around post-orbital live center'
					);

					// Pre-rotated Group (initial rotAngle != 0) releases its excursion pivot when timeline rotSteps return to starting orientation
					const preRotSnaps = assertSeekOrderInvariant(
						() => {
							const child = new engine.Circle(0.5);
							const grp = new engine.Group(child);
							grp.rotAngle = Math.PI / 4;
							const sc = makeQuickScene('PreRotatedGroupExcursionRelease', grp);
							sc.beat('rOut').play(
								engine.rotate(grp, Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('rBack').play(
								engine.rotate(grp, -Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('mvChild').play(
								child.animate.moveTo([5, 2, 0], { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('rFresh').play(
								engine.rotate(grp, Math.PI / 2, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.build();
							return {
								sample: (ms) => {
									sc.seek(ms);
									return [...grp.center(), ...grp.timelineQuat];
								}
							};
						},
						[0, 500, 1000, 1500, 1750, 2000],
						'PreRotatedGroupExcursionRelease'
					);
					assertXYNear(
						preRotSnaps[5],
						5,
						2,
						1e-4,
						'Pre-rotated Group returning to starting rotAngle must release excursion pivot and rotate around moved child [5, 2]'
					);

					// Pre-rotated Group saveState() -> shift + child move (no rotate() steps) -> restore() restores exact world centers & orientation
					let savedPreRotCenters = null;
					const preRotSaveSnaps = assertSeekOrderInvariant(
						() => {
							const cA = new engine.Circle(0.5);
							const cB = new engine.Circle(0.5).moveTo([4, 0, 0]);
							const grp = new engine.Group(cA, cB);
							grp.rotAngle = Math.PI / 3;
							grp.saveState();
							const sc = makeQuickScene('PreRotatedGroupSaveRestoreNoRotSteps', grp);
							sc.beat('drift').play(
								grp.animate.shift([3, -2, 0], { runTime: 0.5, rateFunc: engine.linear }),
								cA.animate.moveTo([-2, 3, 0], { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('rest').play(engine.restore(grp, { runTime: 0.5, rateFunc: engine.linear }));
							sc.build();
							if (!savedPreRotCenters) {
								sc.seek(0);
								savedPreRotCenters = [[...cA.center()], [...cB.center()], [...grp.timelineQuat]];
							}
							return {
								sample: (ms) => {
									sc.seek(ms);
									return [...cA.center(), ...cB.center(), ...grp.timelineQuat];
								}
							};
						},
						[0, 250, 500, 750, 1000],
						'PreRotatedGroupSaveRestoreNoRotSteps'
					);
					assertXYNear(
						preRotSaveSnaps[4],
						savedPreRotCenters[0][0],
						savedPreRotCenters[0][1],
						1e-4,
						'Pre-rotated Group restore() without rotate() steps restores child A center'
					);
					assertXYNear(
						preRotSaveSnaps[4].slice(3),
						savedPreRotCenters[1][0],
						savedPreRotCenters[1][1],
						1e-4,
						'Pre-rotated Group restore() without rotate() steps restores child B center'
					);
					assertNear(
						preRotSaveSnaps[4][8],
						savedPreRotCenters[2][2],
						1e-5,
						'Pre-rotated Group restore() preserves starting rotAngle quaternion Z'
					);

					// Pre-scaled Group (s0 = 0.5 via scaleBy) world (center, width) continuity across s1 in {0.8, 0.999, 1.0}
					// AND excursion pivot release on return to rest scale s0 = 0.5 (0.5 -> 0.8 -> 0.5 -> child shifts +4 -> 0.8)
					for (const [s1, expectedWidth] of [
						[0.8, 8.8],
						[0.999, 10.989],
						[1.0, 11.0]
					]) {
						const preScaleDirectSnaps = assertSeekOrderInvariant(
							() => {
								const cA = new engine.Circle(0.5).moveTo([0, 0, 0]);
								const cB = new engine.Circle(0.5).moveTo([2, 0, 0]);
								const grp = new engine.Group(cA, cB).scaleBy(0.5);
								const sc = makeQuickScene(`PreScaledGroupDirect_${s1}`, grp);
								sc.beat('mv').play(
									cB.animate.shift([4, 0, 0], { runTime: 0.5, rateFunc: engine.linear })
								);
								sc.beat('zoom').play(
									grp.animate.scaleTo(s1, { runTime: 0.5, rateFunc: engine.linear })
								);
								sc.build();
								return {
									sample: (ms) => {
										sc.seek(ms);
										return [...grp.center(), grp.bounds().width];
									}
								};
							},
							[0, 500, 750, 1000],
							`PreScaledGroupDirect_${s1}`
						);
						assertNear(
							preScaleDirectSnaps[1][0],
							3.0,
							1e-4,
							`Pre-scaled Group (s0=0.5) center before scaleTo(${s1}) must be 3.0`
						);
						assertNear(
							preScaleDirectSnaps[3][0],
							3.0,
							1e-4,
							`Pre-scaled Group (s0=0.5) center after scaleTo(${s1}) must stay pinned at 3.0`
						);
						assertNear(
							preScaleDirectSnaps[3][3],
							expectedWidth,
							1e-3,
							`Pre-scaled Group (s0=0.5) width after scaleTo(${s1}) must be ${expectedWidth}`
						);
					}

					const preScaleReleaseSnaps = assertSeekOrderInvariant(
						() => {
							const cA = new engine.Circle(0.5).moveTo([0, 0, 0]);
							const cB = new engine.Circle(0.5).moveTo([2, 0, 0]);
							const grp = new engine.Group(cA, cB).scaleBy(0.5);
							const sc = makeQuickScene('PreScaledGroupRestScaleRelease', grp);
							sc.beat('sOut').play(
								grp.animate.scaleTo(0.8, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('sBack').play(
								grp.animate.scaleTo(0.5, { runTime: 0.5, rateFunc: engine.linear })
							);
							grp.saveState();
							sc.beat('mv').play(
								cB.animate.shift([4, 0, 0], { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('sFresh').play(
								grp.animate.scaleTo(0.8, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('rest').play(engine.restore(grp, { runTime: 0.5, rateFunc: engine.linear }));
							sc.build();
							return {
								sample: (ms) => {
									sc.seek(ms);
									return [...grp.center(), grp.bounds().width];
								}
							};
						},
						[0, 500, 1000, 1500, 1750, 2000, 2500],
						'PreScaledGroupRestScaleRelease'
					);
					assertNear(
						preScaleReleaseSnaps[3][0],
						3.0,
						1e-4,
						'Pre-scaled Group center after return to s0=0.5 + child shift(+4) must be 3.0'
					);
					assertNear(
						preScaleReleaseSnaps[5][0],
						3.0,
						1e-4,
						'Pre-scaled Group returning to s0=0.5 must release excursion pivot so next scaleTo(0.8) stays at center 3.0'
					);
					assertNear(
						preScaleReleaseSnaps[5][3],
						8.8,
						1e-3,
						'Pre-scaled Group second scaleTo(0.8) width must be 8.8'
					);
					assertNear(
						preScaleReleaseSnaps[6][0],
						1.0,
						1e-4,
						'Pre-scaled Group restore() returns to saved s0=0.5 center 1.0'
					);

					// Pre-scaled Group AND leaf Shape (s0 = 0.5): scaleTo(0) -> growFrom() restores rest scale s0 = 0.5
					// (world width = 1.5, NOT 2x = 3.0) AND releases the Group excursion pivot so a subsequent child shift + scaleTo(0.8) pivots in place
					const preScaleExitGrowSnaps = assertSeekOrderInvariant(
						() => {
							const cA = new engine.Circle(0.5).moveTo([2, 0, 0]);
							const cB = new engine.Circle(0.5).moveTo([4, 0, 0]);
							const grp = new engine.Group(cA, cB).scaleBy(0.5); // rest center = 3.0, rest width = 1.5
							const leaf = new engine.Rectangle(3, 2).moveTo([-3, 0, 0]).scaleBy(0.5); // rest center = -3.0, rest width = 1.5
							const sc = makeQuickScene('PreScaledExitThenGrowFrom', grp, leaf);
							sc.beat('exit').play(
								grp.animate.scaleTo(0, { runTime: 0.5, rateFunc: engine.linear }),
								leaf.animate.scaleTo(0, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('reenter').play(
								engine.growFrom(grp, { runTime: 0.5, rateFunc: engine.linear }),
								engine.growFrom(leaf, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('mvAfterGrow').play(
								cB.animate.shift([2, 0, 0], { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.beat('zoomFresh').play(
								grp.animate.scaleTo(0.8, { runTime: 0.5, rateFunc: engine.linear })
							);
							sc.build();
							return {
								sample: (ms) => {
									sc.seek(ms);
									return [
										...grp.center(),
										grp.bounds().width,
										...leaf.center(),
										leaf.bounds().width
									];
								}
							};
						},
						[0, 500, 750, 1000, 1500, 2000],
						'PreScaledExitThenGrowFrom'
					);
					assertNear(
						preScaleExitGrowSnaps[3][0],
						3.0,
						1e-4,
						'Pre-scaled Group scaleTo(0) -> growFrom() center must stay at 3.0'
					);
					assertNear(
						preScaleExitGrowSnaps[3][3],
						1.5,
						1e-4,
						'Pre-scaled Group (s0=0.5) scaleTo(0) -> growFrom() must restore rest width 1.5 (not 3.0)'
					);
					assertNear(
						preScaleExitGrowSnaps[3][4],
						-3.0,
						1e-4,
						'Pre-scaled leaf Shape scaleTo(0) -> growFrom() center must stay at -3.0'
					);
					assertNear(
						preScaleExitGrowSnaps[3][7],
						1.5,
						1e-4,
						'Pre-scaled leaf Shape (s0=0.5) scaleTo(0) -> growFrom() must restore rest width 1.5 (not 3.0)'
					);
					assertNear(
						preScaleExitGrowSnaps[5][0],
						4.0,
						1e-4,
						'Post-growFrom Group excursion pivot must have released so child shift(+2) + scaleTo(0.8) pivots around fresh center 4.0'
					);

					// Mid-restore (progress = 0.5) on leaf Curve after morph + default rotate(π): glides straight along y = 0 (pins hasExplicitRotAbout === false!)
					const midRestCurve = new engine.Circle(1);
					const midRestScene = makeQuickScene('LeafMidRestoreLivePivot', midRestCurve);
					midRestCurve.saveState();
					midRestScene.beat('mr').play(
						engine.morph(midRestCurve, () => engine.rectanglePoints(2, 1, [6, 0, 0]), {
							runTime: 0.5,
							rateFunc: engine.linear
						}),
						engine.rotate(midRestCurve, Math.PI, { runTime: 0.5, rateFunc: engine.linear })
					);
					midRestScene
						.beat('rest')
						.play(engine.restore(midRestCurve, { runTime: 1, rateFunc: engine.linear }));
					midRestScene.build().seek(1000); // progress = 0.5 of restore
					assertXYNear(
						midRestCurve.center(),
						3,
						0,
						1e-3,
						'Mid-restore after morph([6,0,0]) + rotate(π) glides straight through [3, 0]'
					);

					// Sibling non-sliding under Group scaleTo(2): shifting or morphing one child never slides stationary sibling,
					// and shifting the sole child of a scaled Group by [2, 0, 0] moves it by exact +2 in world space!
					const sibMoveA = new engine.Circle(0.5).moveTo([-1, 0, 0]);
					const sibStayB = new engine.Circle(0.5).moveTo([3, 0, 0]);
					const sibScaleGrp = new engine.Group(sibMoveA, sibStayB);
					const sibScaleScene = makeQuickScene('ScaledGroupSiblingNonSlide', sibScaleGrp);
					sibScaleScene
						.beat('s2')
						.play(sibScaleGrp.animate.scaleTo(2, { runTime: 0.5, rateFunc: engine.linear }));
					sibScaleScene
						.beat('shiftA')
						.play(sibMoveA.animate.shift([2, 0, 0], { runTime: 0.5, rateFunc: engine.linear }));
					sibScaleScene.beat('morphA').play(
						engine.morph(sibMoveA, () => engine.rectanglePoints(1, 1, [-5, 4, 0]), {
							runTime: 0.5,
							rateFunc: engine.linear
						})
					);
					sibScaleScene.build();
					sibScaleScene.seek(500);
					const aAt500 = [...sibMoveA.center()];
					const bAt500 = [...sibStayB.center()];
					sibScaleScene.seek(1000);
					assert.ok(
						Math.abs(sibMoveA.center()[0] - (aAt500[0] + 2)) < 1e-4,
						`Child shift([2,0,0]) inside scale=2 Group must move child by +2.0 (was ${aAt500[0]} -> ${sibMoveA.center()[0]})`
					);
					assert.ok(
						Math.hypot(sibStayB.center()[0] - bAt500[0], sibStayB.center()[1] - bAt500[1]) < 1e-6,
						`Stationary sibling must not slide when sibling shifts inside scale=2 Group (${bAt500} -> ${sibStayB.center()})`
					);
					for (const tMorph of [1250, 1500]) {
						sibScaleScene.seek(tMorph);
						assert.ok(
							Math.hypot(sibStayB.center()[0] - bAt500[0], sibStayB.center()[1] - bAt500[1]) < 1e-6,
							`Stationary sibling must not slide while sibling morphs inside scale=2 Group at t=${tMorph}ms (${bAt500} -> ${sibStayB.center()})`
						);
					}

					const soleChild = new engine.Circle(0.5).moveTo([1, 0, 0]);
					const soleGrp = new engine.Group(soleChild);
					const soleScene = makeQuickScene('ScaledGroupSoleChildShift', soleGrp);
					soleScene
						.beat('s2')
						.play(soleGrp.animate.scaleTo(2, { runTime: 0.5, rateFunc: engine.linear }));
					soleScene
						.beat('sh')
						.play(soleChild.animate.shift([2, 0, 0], { runTime: 0.5, rateFunc: engine.linear }));
					soleScene.build();
					soleScene.seek(500);
					const soleBefore = soleChild.center()[0];
					soleScene.seek(1000);
					assert.ok(
						Math.abs(soleChild.center()[0] - (soleBefore + 2)) < 1e-4,
						`Sole child shift([2,0,0]) inside scale=2 Group must move by +2.0 (${soleBefore} -> ${soleChild.center()[0]})`
					);

					// O(N) speed guard: 40-child rotated Group after child move, evaluated across 20 frames mid-(pulse + wiggle)
					const manyChildren = Array.from({ length: 40 }, (_, idx) =>
						new engine.Circle(0.25).moveTo([(idx % 8) * 0.6, Math.floor(idx / 8) * 0.6, 0])
					);
					const bigPerfGrp = new engine.Group(...manyChildren);
					const bigPerfScene = makeQuickScene('ScaledRotated40ChildPerf', bigPerfGrp);
					bigPerfScene
						.beat('moveOne')
						.play(
							manyChildren[0].animate.shift([-1.5, 0, 0], { runTime: 0.4, rateFunc: engine.linear })
						);
					bigPerfScene
						.beat('rotScale')
						.play(
							bigPerfGrp.animate.scaleTo(2, { runTime: 0.4, rateFunc: engine.linear }),
							engine.rotate(bigPerfGrp, 0.6, { runTime: 0.4, rateFunc: engine.linear })
						);
					bigPerfScene
						.beat('pulseWiggle')
						.play(
							engine.pulse(bigPerfGrp, 1.3, { runTime: 1, rateFunc: engine.linear }),
							engine.wiggle(bigPerfGrp, { angleRad: 0.25, runTime: 1 })
						);
					bigPerfScene.build();
					const perfT0 = performance.now();
					for (let f = 1; f <= 20; f++) {
						bigPerfScene.seek(800 + f * 45);
						for (const ch of manyChildren) {
							void ch.fullPoints();
						}
					}
					const perfElapsedMs = performance.now() - perfT0;
					assert.ok(
						perfElapsedMs < 180,
						`40-child rotated/scaled Group mid-(pulse + wiggle) across 20 frames must stay O(N) (<180ms, got ${perfElapsedMs.toFixed(1)}ms)`
					);

					// Surface reusing a mutable Vec3[][] buffer in place invalidates #ensureFormEntry center/span mid-crossfade on 'mobile'
					// (at frac=0.75 useA=false, Round-8's `existing.rawRef === grid` short-circuit kept stale eA.center[1]=0 and produced y=0 instead of y=1.0!)
					const mutGridBuf = engine.planeGrid(2, 2, 6, 6);
					const mutSurfZ = new engine.Param(0);
					const mutSurf = new engine.Surface(
						() => {
							for (let r = 0; r < mutGridBuf.length; r++) {
								for (let c = 0; c < mutGridBuf[r].length; c++) {
									mutGridBuf[r][c][1] = (r / (mutGridBuf.length - 1) - 0.5) * 2 + mutSurfZ.value;
								}
							}
							return mutGridBuf;
						},
						{ key: 'mutS' }
					);
					const mutSurfDst = new engine.Surface(() => engine.saddleGrid(2, 0.5, 6, 6), {
						key: 'mutS'
					});
					const mutGrpA = new engine.Group(mutSurf);
					const mutGrpB = new engine.Group(mutSurfDst, { presence: 0 });
					const mutMobileScene = new engine.Scene({
						title: 'InPlaceSurfaceBufferMobileCrossfade',
						renderTier: 'mobile'
					});
					mutMobileScene
						.add(mutGrpA, mutGrpB)
						.beat('xf')
						.play(
							engine.transformMatching(mutGrpA, mutGrpB, { runTime: 1, rateFunc: engine.linear })
						)
						.build();
					assertNear(mutSurf.center()[1], 0, 1e-5, 'In-place Surface buffer initial center y');
					mutMobileScene.seek(690); // frac = 690 / 920 = 0.75 (useA = false, glideCenter = lerp(eA.center, eB.center, 0.75))
					assertNear(
						mutSurf.center()[1],
						0,
						1e-5,
						'In-place Surface buffer mid-crossfade center y before Param change'
					);
					mutSurfZ.tinker(4.0); // mutates mutGridBuf in place (same rawRef!) -> eA.center[1] becomes 4.0 -> lerp(4.0, 0, 0.75) = 1.0!
					assertNear(
						mutSurf.center()[1],
						1.0,
						1e-5,
						'In-place mutated Surface buffer must invalidate cached eA.center mid-crossfade (lerp(4, 0, 0.75) = 1.0)'
					);

					// Symmetric 18x18 Surface mobile crossfade: planeGrid(2, 2, 18, 18) (rows=18, rows-1=17, not divisible by 8)
					// crossfading on 'mobile' must sample both boundary edges symmetrically so center stays [0, 0] and width scales
					// to exact 2.5 at frac=0.25 (fails Round-8 stride = Math.floor(17 / 8) = 2 asymmetric sampling!)
					const sym18SurfA = new engine.Surface(() => engine.planeGrid(2, 2, 18, 18), {
						key: 's18'
					});
					const sym18SurfB = new engine.Surface(
						() =>
							engine
								.planeGrid(4, 4, 8, 8)
								.map((row, r) => row.map(([x, y]) => [x, y, r === 4 ? 1 : 0])),
						{ key: 's18' }
					);
					const sym18GrpA = new engine.Group(sym18SurfA);
					const sym18GrpB = new engine.Group(sym18SurfB, { presence: 0 });
					const sym18Scene = new engine.Scene({
						title: 'Symmetric18x18MobileSurfaceCrossfade',
						renderTier: 'mobile'
					});
					sym18Scene
						.add(sym18GrpA, sym18GrpB)
						.beat('xf')
						.play(
							engine.transformMatching(sym18GrpA, sym18GrpB, {
								runTime: 1,
								rateFunc: engine.linear
							})
						)
						.build();
					sym18Scene.seek(230); // frac = 230 / 920 = 0.25
					assertXYNear(
						sym18SurfA.bounds().center,
						0,
						0,
						1e-5,
						'18x18 Surface mobile crossfade keeps symmetric center [0, 0]'
					);
					assertNear(
						sym18SurfA.bounds().width,
						2.5,
						1e-5,
						'18x18 Surface mobile crossfade scales span 2 -> 4 to exact 2.5 at frac=0.25'
					);

					// 2B: Sparse 3-point V-polyline crossfading on mobile (samples = 48) stays C^0 continuous across frac = 0.999 -> 1.0
					const sparseVA = new engine.Curve(
						() => [
							[-1, 0, 0],
							[0, 1, 0],
							[1, 0, 0]
						],
						{ closed: false, key: 'v' }
					);
					const sparseVB = new engine.Curve(
						() => [
							[3, 2, 0],
							[4, 3, 0],
							[5, 2, 0]
						],
						{ closed: false, key: 'v' }
					);
					const sparseGrpA = new engine.Group(sparseVA);
					const sparseGrpB = new engine.Group(sparseVB, { presence: 0 });
					const sparseMobileScene = new engine.Scene({
						title: 'SparseMobileCrossfadeContinuity',
						renderTier: 'mobile'
					});
					sparseMobileScene
						.add(sparseGrpA, sparseGrpB)
						.beat('xf')
						.play(
							engine.transformMatching(sparseGrpA, sparseGrpB, {
								runTime: 1,
								rateFunc: engine.linear
							})
						)
						.build();
					sparseMobileScene.seek(919.5); // frac = 919.5 / 920 = 0.999456
					const yPreSettle = sparseVA.center()[1];
					sparseMobileScene.seek(920); // frac = 1.0
					const ySettled = sparseVA.center()[1];
					assert.ok(
						Math.abs(ySettled - yPreSettle) < 2e-3,
						`Sparse polyline mobile crossfade must stay C^0 continuous across frac=0.9995 -> 1.0 (pre=${yPreSettle}, settled=${ySettled})`
					);

					// Live mid-morph setRenderTier('desktop' -> 'mobile' -> 'video' -> 'desktop') at paused t=500ms WITHOUT re-seeking
					const makeMidTierProbe = (tier) => {
						const cA = new engine.Circle(1, { key: 'k' });
						const cB = new engine.Rectangle(3, 2, { key: 'k' }).moveTo([2, 1, 0]);
						const gA = new engine.Group(cA);
						const gB = new engine.Group(cB, { presence: 0 });
						const mC = new engine.Circle(1).moveTo([-2, 0, 0]);
						const sc = new engine.Scene({ title: `MidMorphTier_${tier}`, renderTier: tier });
						sc.add(gA, gB, mC)
							.beat('b')
							.play(
								engine.transformMatching(gA, gB, { runTime: 1, rateFunc: engine.linear }),
								engine.morph(mC, () => engine.regularPolygonPoints(5, 1.5, [-2, 0, 0]), {
									runTime: 1,
									rateFunc: engine.linear
								})
							)
							.build();
						sc.seek(460); // mid-morph & mid-crossfade
						return { sc, mC };
					};
					const liveMid = makeMidTierProbe('desktop');
					for (const [tier, expPts] of [
						['mobile', 48],
						['video', 128],
						['desktop', 96]
					]) {
						liveMid.sc.setRenderTier(tier); // NO seek() after tier switch!
						const freshMid = makeMidTierProbe(tier);
						assert.equal(
							liveMid.mC.visiblePieces()[0].length,
							expPts,
							`Live mid-morph switch to ${tier} updates sample count to ${expPts}`
						);
						assert.deepEqual(
							snapshotScene(liveMid.sc),
							snapshotScene(freshMid.sc),
							`Live mid-morph setRenderTier('${tier}') without re-seeking must match fresh '${tier}' scene at t=460ms`
						);
					}

					// Pin Surface single-form cache reuse across repeated non-render reads (e.g. Callout/Attach bounds() reads on dynamic Surface)
					let dynSurfCalls = 0;
					const dynSurfAmp = new engine.Param(0.5);
					const dynSurf = new engine.Surface(() => {
						dynSurfCalls += 1;
						return engine.saddleGrid(2, dynSurfAmp.value, 8, 8);
					});
					void dynSurf.bounds();
					assert.equal(dynSurfCalls, 1);
					const bSurf1 = dynSurf.bounds().height;
					dynSurfAmp.tinker(1.5);
					const bSurf2 = dynSurf.bounds().height;
					assert.ok(
						bSurf2 > bSurf1 + 1.5,
						`Surface #ensureFormEntry must invalidate when sampled grid height changes (${bSurf1} -> ${bSurf2})`
					);

					// Behavioral screen-reader math sync test: collectVisibleMathML updates across scroll visibility, formula handoff, and LiveNumber tinker
					const srParam = new engine.Param(1.5);
					const srFormA = new engine.Formula(compileLatexFormula(String.raw`x =`), { presence: 0 });
					const srFormB = new engine.Formula(compileLatexFormula(String.raw`y =`), { presence: 0 });
					const srNum = new engine.LiveNumber(srParam, { decimals: 1, presence: 0 });
					const srScene = makeQuickScene('ScreenReaderMathSync', srFormA, srFormB, srNum);
					srScene.beat('show').play(engine.fadeIn(srFormA), engine.fadeIn(srNum), {
						runTime: 0.5,
						rateFunc: engine.linear
					});
					srScene
						.beat('swap')
						.play(engine.replace(srFormA, srFormB), { runTime: 0.5, rateFunc: engine.linear });
					srScene.build();
					const srMathNodes = srScene.shapes
						.flatMap((s) => s.family())
						.filter((n) => typeof n.accessibleMathML === 'function');
					srScene.seek(0);
					const srCache0 = deckContextMod.collectVisibleMathML(srMathNodes, undefined);
					assert.equal(
						srCache0.items.length,
						0,
						'Hidden math shapes at t=0 emit 0 visible MathML items'
					);
					srScene.seek(500);
					const srCache1 = deckContextMod.collectVisibleMathML(srMathNodes, srCache0);
					assert.equal(
						srCache1.items.length,
						2,
						'Settled Beat 0 emits Formula + LiveNumber MathML'
					);
					assert.ok(
						srCache1.key.includes('1.5'),
						`LiveNumber MathML must reflect 1.5 (got ${srCache1.key})`
					);
					const srCache1Repeat = deckContextMod.collectVisibleMathML(srMathNodes, srCache1);
					assert.equal(
						srCache1Repeat,
						srCache1,
						'Unchanged stage state must reuse cached MathML items reference'
					);
					srParam.tinker(4.2);
					const srCacheTinker = deckContextMod.collectVisibleMathML(srMathNodes, srCache1);
					assert.notEqual(
						srCacheTinker,
						srCache1,
						'Tinkering LiveNumber must refresh visible MathML'
					);
					assert.ok(
						srCacheTinker.key.includes('4.2'),
						`Tinkered LiveNumber MathML must reflect 4.2 (got ${srCacheTinker.key})`
					);
					srScene.seek(1000);
					const srCache2 = deckContextMod.collectVisibleMathML(srMathNodes, srCacheTinker);
					assert.ok(
						srCache2.items.some((it) => it.id === srFormB.id),
						'After replace(FormA, FormB), FormB is in visible MathML'
					);
					assert.ok(
						!srCache2.items.some((it) => it.id === srFormA.id),
						'After replace(FormA, FormB), FormA is removed from visible MathML'
					);

					// Palette SSR_DARK & SSR_PAPER in palette.ts stay 100% synchronized with :root tokens in app.css,
					// AND both Ocean Coral (:root) and Carbon (:root[data-theme='carbon']) paper palettes satisfy >= 5.5:1 WCAG AA contrast!
					const rawAppCss = fs.readFileSync(path.join(root, 'src/app.css'), 'utf8');
					const rootBlockMatch = rawAppCss.match(/:root\s*\{([\s\S]*?)\n\}/);
					const carbonBlockMatch = rawAppCss.match(
						/:root\[data-theme='carbon'\]\s*\{([\s\S]*?)\n\}/
					);
					assert.ok(rootBlockMatch, 'Could not locate :root block in src/app.css');
					assert.ok(carbonBlockMatch, 'Could not locate carbon theme block in src/app.css');
					const rootBlock = rootBlockMatch[1];
					const carbonBlock = carbonBlockMatch[1];
					const parseBlockHex = (block, varName) => {
						const m = block.match(new RegExp(`${varName}\\s*:\\s*#([0-9a-fA-F]{6})`));
						assert.ok(m, `Missing ${varName} hex token in src/app.css`);
						const n = Number.parseInt(m[1], 16);
						return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
					};
					const relLuminance = ([r, g, b]) => {
						const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
						return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
					};
					const contrastRatio = (rgbA, rgbB) => {
						const l1 = relLuminance(rgbA);
						const l2 = relLuminance(rgbB);
						return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
					};
					const roleVarPairs = [
						['paper', '--bg'],
						['ink', '--ink'],
						['muted', '--muted'],
						['accent', '--role-accent'],
						['secondary', '--role-secondary'],
						['tertiary', '--role-tertiary'],
						['positive', '--role-positive'],
						['danger', '--role-danger']
					];
					const coralBgPaper = parseBlockHex(rootBlock, '--bg-paper');
					const carbonBgPaper = parseBlockHex(carbonBlock, '--bg-paper');
					for (const [roleName, cssPrefix] of roleVarPairs) {
						const expectedDark = parseBlockHex(rootBlock, `${cssPrefix}-dark`);
						const expectedPaper = parseBlockHex(rootBlock, `${cssPrefix}-paper`);
						const carbonPaper = parseBlockHex(carbonBlock, `${cssPrefix}-paper`);
						const gotDark = paletteMod.DEFAULT_ENDPOINTS.dark[roleName];
						const gotPaper = paletteMod.DEFAULT_ENDPOINTS.paper[roleName];
						for (let c = 0; c < 3; c++) {
							assertNear(
								gotDark[c],
								expectedDark[c],
								0.0021,
								`palette.ts DEFAULT_ENDPOINTS.dark.${roleName}[${c}] sync`
							);
							assertNear(
								gotPaper[c],
								expectedPaper[c],
								0.0021,
								`palette.ts DEFAULT_ENDPOINTS.paper.${roleName}[${c}] sync`
							);
						}
						if (roleName !== 'paper') {
							const coralRatio = contrastRatio(expectedPaper, coralBgPaper);
							const carbonRatio = contrastRatio(carbonPaper, carbonBgPaper);
							assert.ok(
								coralRatio >= 5.8,
								`Coral paper role "${roleName}" must meet >= 5.8:1 contrast (got ${coralRatio.toFixed(2)})`
							);
							assert.ok(
								carbonRatio >= 5.8,
								`Carbon paper role "${roleName}" must meet >= 5.8:1 contrast (got ${carbonRatio.toFixed(2)})`
							);
						}
					}

					// Real mounted `Deck.svelte` + `Stage.svelte` client-runes execution test:
					// executes the actual compiled `<script>` & template bindings of `Deck.svelte` and `Stage.svelte`
					// inside `$effect.root`, killing dead-branch mutations (`if (false) onSettle()`, `if (false) onTinker()`,
					// constant `canRunIdle` options, `getMathSyncTick: () => 1`, or missing `<DockRight oninteract>`).
					const withMockBrowserEnv = (runFn) => {
						const saved = {
							window: Object.getOwnPropertyDescriptor(globalThis, 'window'),
							sessionStorage: Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage'),
							requestAnimationFrame: Object.getOwnPropertyDescriptor(
								globalThis,
								'requestAnimationFrame'
							),
							cancelAnimationFrame: Object.getOwnPropertyDescriptor(
								globalThis,
								'cancelAnimationFrame'
							),
							setTimeout: Object.getOwnPropertyDescriptor(globalThis, 'setTimeout'),
							clearTimeout: Object.getOwnPropertyDescriptor(globalThis, 'clearTimeout'),
							getComputedStyle: Object.getOwnPropertyDescriptor(globalThis, 'getComputedStyle'),
							matchMedia: Object.getOwnPropertyDescriptor(globalThis, 'matchMedia')
						};
						const listeners = new Map();
						const rafQueue = new Map();
						const timerQueue = new Map();
						const storage = new Map();
						let nextRafId = 1;
						let nextTimerId = 1;
						let reducedMotion = false;
						const win = {
							innerWidth: 1280,
							innerHeight: 720,
							scrollY: 0,
							devicePixelRatio: 1,
							location: { pathname: '/test-deck', search: '', hash: '' },
							scrollTo({ top }) {
								if (typeof top === 'number') win.scrollY = top;
							},
							addEventListener(type, cb) {
								if (!listeners.has(type)) listeners.set(type, new Set());
								listeners.get(type).add(cb);
							},
							removeEventListener(type, cb) {
								listeners.get(type)?.delete(cb);
							}
						};
						globalThis.window = win;
						globalThis.sessionStorage = {
							getItem: (k) => storage.get(k) ?? null,
							setItem: (k, v) => storage.set(k, String(v))
						};
						globalThis.requestAnimationFrame = (cb) => {
							const id = nextRafId++;
							rafQueue.set(id, cb);
							return id;
						};
						globalThis.cancelAnimationFrame = (id) => {
							rafQueue.delete(id);
						};
						globalThis.setTimeout = (cb, ms = 0) => {
							const id = nextTimerId++;
							timerQueue.set(id, { cb, ms });
							return id;
						};
						globalThis.clearTimeout = (id) => {
							timerQueue.delete(id);
						};
						globalThis.getComputedStyle = () => ({ getPropertyValue: () => '' });
						globalThis.matchMedia = () => ({ matches: reducedMotion });

						const env = {
							win,
							rafQueue,
							timerQueue,
							setReducedMotion(next) {
								reducedMotion = next;
							},
							dispatch(type, ev = {}) {
								for (const cb of [...(listeners.get(type) ?? [])]) {
									cb(ev);
								}
							},
							stepRaf(nowMs = performance.now() + 16) {
								const batch = [...rafQueue.entries()];
								rafQueue.clear();
								for (const [, cb] of batch) cb(nowMs);
							},
							flushTimers(minMs = 0) {
								for (const [id, entry] of [...timerQueue.entries()]) {
									if (entry.ms >= minMs) {
										timerQueue.delete(id);
										entry.cb();
									}
								}
							}
						};
						try {
							return runFn(env);
						} finally {
							for (const [k, desc] of Object.entries(saved)) {
								if (desc) Object.defineProperty(globalThis, k, desc);
								else delete globalThis[k];
							}
						}
					};

					withMockBrowserEnv((env) => {
						const mockDeckEl = { getBoundingClientRect: () => ({ top: 0 }) };
						const noIdleDot = new engine.Point([0, 0, 0]);
						const noIdleScene = makeQuickScene('NoIdleDeckScene', noIdleDot);
						noIdleScene.beat('b0').wait(0.3).build();
						const noIdleProbe = runesProbeMod.mountRealDeckAndStageProbe({
							scene: noIdleScene,
							mockDeckEl
						});
						try {
							env.flushTimers(300);
							noIdleProbe.flush();
							assert.equal(
								env.rafQueue.size,
								0,
								'Mounted Deck.svelte with hasIdleHandlers=false must schedule 0 idle rAF callbacks'
							);
						} finally {
							noIdleProbe.dispose();
						}

						const wiringParam = runesProbeMod.createClientParam(3.5);
						const wiringForm = new engine.Formula(compileLatexFormula(String.raw`v =`), {
							presence: 0
						});
						let liveNumMathReads = 0;
						const wiringNum = new engine.LiveNumber(
							() => {
								liveNumMathReads += 1;
								return wiringParam.value;
							},
							{ decimals: 1, presence: 0 }
						);
						const wiringScene = makeQuickScene('MountedDeckAndStageWiring', wiringForm, wiringNum);
						let idleTicks = 0;
						wiringScene.onIdle(() => {
							idleTicks += 1;
						});
						wiringScene
							.beat('b0', { params: [{ param: wiringParam }] })
							.play(engine.fadeIn(wiringForm), engine.fadeIn(wiringNum), {
								runTime: 0.5,
								rateFunc: engine.linear
							});
						wiringScene.beat('b1').wait(0.5);
						wiringScene.build().seek(0);

						const mounted = runesProbeMod.mountRealDeckAndStageProbe({
							scene: wiringScene,
							mockDeckEl
						});
						try {
							assert.equal(
								mounted.stageMathLog.at(-1).length,
								0,
								'Initial hidden Beat 0 card phase emits 0 Stage MathML items'
							);
							assert.equal(
								env.rafQueue.size,
								1,
								'Settled mounted Deck.svelte with onIdle schedules 1 idle rAF loop'
							);
							env.stepRaf();
							assert.equal(idleTicks, 1, 'Mounted Deck.svelte idle rAF ticks scene.tickIdle');

							// `idle={false}` prop cancels idle rAF; `idle={true}` resumes it
							mounted.setIdle(false);
							assert.equal(
								env.rafQueue.size,
								0,
								'Deck.svelte idle=false prop must cancel idle rAF'
							);
							mounted.setIdle(true);
							assert.equal(env.rafQueue.size, 1, 'Deck.svelte idle=true prop must resume idle rAF');

							// `prefers-reduced-motion: reduce` disables idle rAF
							env.setReducedMotion(true);
							mounted.setIdle(false);
							mounted.setIdle(true);
							assert.equal(
								env.rafQueue.size,
								0,
								'Deck.svelte prefers-reduced-motion must disable idle rAF'
							);
							env.setReducedMotion(false);
							mounted.setIdle(false);
							mounted.setIdle(true);
							assert.equal(
								env.rafQueue.size,
								1,
								'Clearing reduced-motion restores Deck.svelte idle rAF'
							);

							// `<Scrubber ontoggleplay>` (`Play`) drives auto-scroll rAF while pausing `scene.tickIdle`!
							const idleBeforePlay = idleTicks;
							mounted.flush(() => mounted.deck.scrubberTogglePlay());
							assert.equal(mounted.deck.playing, true, 'Scrubber ontoggleplay starts Deck Play');
							env.stepRaf();
							mounted.flush();
							assert.equal(
								idleTicks,
								idleBeforePlay,
								'Active Play auto-scroll must pause scene.tickIdle'
							);
							assert.ok(env.win.scrollY > 0, 'Active Play auto-scroll advances window.scrollY');
							mounted.flush(() => mounted.deck.scrubberTogglePlay());
							assert.equal(
								mounted.deck.playing,
								false,
								'Second Scrubber ontoggleplay stops Deck Play'
							);
							env.flushTimers(300);
							mounted.flush();

							// Scroll into Beat 0 Tinker phase and settle once so Stage.svelte runs collectVisibleMathML
							const pTable = scrollPhases.buildScrollPhaseTable(
								wiringScene.beats.map((b) => ({
									id: b.id,
									index: b.index,
									weight: b.weight,
									startMs: b.startMs,
									settledMs: b.settledMs,
									endMs: b.endMs,
									hasCard: true,
									hasTinker: b.params.length > 0
								})),
								1280,
								720
							);
							env.win.scrollY = pTable.rows[0].tinkerStartY + 40;
							env.dispatch('scroll');
							env.stepRaf();
							mounted.flush();
							assert.equal(
								env.rafQueue.size,
								0,
								'Manual scroll in mounted Deck.svelte must immediately pause idle rAF'
							);
							env.flushTimers(300);
							mounted.flush();
							assert.equal(
								env.rafQueue.size,
								1,
								'300ms scroll settle in Deck.svelte must resume idle rAF'
							);
							assert.equal(
								mounted.deck.stage.visibleMathML.length,
								2,
								'300ms scroll settle in Deck.svelte must refresh Stage.svelte visibleMathML'
							);
							assert.ok(
								mounted.deck.stage.visibleMathML.some((it) => it.mml.includes('3.5')),
								'Settled Stage.svelte visibleMathML must reflect LiveNumber 3.5'
							);

							// Now scroll again AND mutate the client-compiled Param mid-scroll before 300ms settle:
							// if `untrack(...)` around `collectVisibleMathML` were removed, Stage.svelte would have subscribed
							// to `wiringParam` and rebuilt MathML mid-scroll!
							const readsBeforeMidScroll = liveNumMathReads;
							env.win.scrollY = pTable.rows[0].tinkerStartY + 75;
							env.dispatch('scroll');
							env.stepRaf();
							mounted.flush(() => {
								wiringParam.baseValue = 4.9;
							});
							assert.equal(
								liveNumMathReads,
								readsBeforeMidScroll,
								'Stage.svelte inside Deck must untrack math reads so mid-scroll Param tweens never rebuild MathML before settle'
							);
							env.flushTimers(300);
							mounted.flush();
							assert.ok(
								mounted.deck.stage.visibleMathML.some((it) => it.mml.includes('4.9')),
								'After 300ms settle, Stage.svelte refreshes MathML to new baseValue 4.9'
							);

							// `<DockRight oninteract>` (`handleTinkerInteract -> scrollSync.onTinker()`) refreshes Stage MathML immediately
							mounted.flush(() => {
								wiringParam.tinker(8.4);
							});
							assert.ok(
								mounted.deck.stage.visibleMathML.some((it) => it.mml.includes('4.9')),
								'Before DockRight oninteract, Stage.svelte visibleMathML stays cached at 4.9'
							);
							mounted.flush(() => mounted.deck.dockOnInteract());
							assert.ok(
								mounted.deck.stage.visibleMathML.some((it) => it.mml.includes('8.4')),
								'DockRight oninteract in Deck.svelte must refresh Stage.svelte visibleMathML to 8.4'
							);

							// `<Scrubber onscrub>` programmatic scrub refreshes Stage MathML immediately without waiting 300ms
							mounted.flush(() => {
								wiringParam.tinker(6.2);
							});
							const tinkerMidProgress = (pTable.rows[0].tinkerStartY + 80) / pTable.totalScrollPx;
							mounted.flush(() => mounted.deck.scrubberManualScrub(tinkerMidProgress));
							assert.ok(
								mounted.deck.stage.visibleMathML.some((it) => it.mml.includes('6.2')),
								'Programmatic Scrubber scrub in Deck.svelte must refresh Stage.svelte visibleMathML immediately'
							);
						} finally {
							mounted.dispose();
						}

						// True 4Hz Stage.svelte idle MathML throttle inside Deck (5 evaluations across 60 frames spanning 0 -> 1.0s, NEVER 61!)
						// PLUS post-mount formula addition on the SAME Scene instance (kills reading `mathNodes` inside `untrack`!)
						const postMountFormula = new engine.Formula(compileLatexFormula(String.raw`k = 42`));
						const throttleRes =
							runesProbeMod.probeDeckStageIdleThrottleAndDynamicShapes(postMountFormula);
						assert.equal(
							throttleRes.evalCount,
							5,
							`Stage.svelte idleQuarterTick $derived must throttle MathML evaluations to 4Hz (expected 5 across 60 frames, got ${throttleRes.evalCount})`
						);
						assert.ok(
							throttleRes.lastMml.includes('1.00'),
							`Throttled Stage MathML reaches 1.00s (got ${throttleRes.lastMml})`
						);
						assert.equal(
							throttleRes.beforeAddCount,
							1,
							'Before post-mount shape addition, Stage has 1 MathML item'
						);
						assert.equal(
							throttleRes.afterAddHasExtra,
							true,
							'Stage.svelte must track mathNodes outside untrack so a formula added after mount reaches visibleMathML immediately'
						);

						// Standalone mounted `Stage.svelte` (outside `Deck`) tracks LiveNumber Param changes reactively
						const standaloneClientParam = runesProbeMod.createClientParam(2.5);
						const standaloneLiveNum = new engine.LiveNumber(() => standaloneClientParam.value, {
							decimals: 1
						});
						const standaloneScene = makeQuickScene(
							'StandaloneMountedStageScene',
							standaloneLiveNum
						);
						standaloneScene.beat('b0').wait(0.2).build();
						const standaloneMounted = runesProbeMod.mountStandaloneRealStageProbe({
							scene: standaloneScene
						});
						try {
							assert.ok(
								standaloneMounted.stage.visibleMathML.some((it) => it.mml.includes('2.5')),
								'Initial standalone mounted Stage.svelte renders 2.5 MathML'
							);
							standaloneMounted.flush(() => {
								standaloneClientParam.tinker(9.1);
							});
							assert.ok(
								standaloneMounted.stage.visibleMathML.some((it) => it.mml.includes('9.1')),
								'Standalone mounted Stage.svelte reactively refreshes MathML to 9.1 on Param.tinker()'
							);
						} finally {
							standaloneMounted.dispose();
						}
					});

					const { render: ssrRender } = await vite.ssrLoadModule('svelte/server');
					const StoryPlayerComp = (
						await vite.ssrLoadModule('/src/lib/ui/components/StoryPlayer.svelte')
					).default;
					const ssrMathParam = new engine.Param(7.5);
					const ssrFormula = new engine.Formula(compileLatexFormula(String.raw`E = mc^2`));
					const ssrNum = new engine.LiveNumber(ssrMathParam, { decimals: 1 });
					const ssrStageScene = makeQuickScene('SSRStageMathWiring', ssrFormula, ssrNum);
					ssrStageScene.beat('b1').wait(0.2);
					const ssrPlayerStory = storyLib.defineStory({
						title: 'SSRPlayerMathStory',
						scene: ssrStageScene,
						beats: [{ id: 'b1', prose: 'Hook' }]
					});
					const ssrPlayerOut = ssrRender(StoryPlayerComp, { props: { story: ssrPlayerStory } });
					assert.ok(
						ssrPlayerOut.body.includes('sr-mathml'),
						'Rendered StoryPlayer -> Deck -> Stage outputs .sr-mathml'
					);
					assert.ok(
						ssrPlayerOut.body.includes('7.5'),
						'Rendered StoryPlayer -> Deck -> Stage outputs LiveNumber MathML'
					);
					assert.ok(
						ssrPlayerOut.body.includes('<math'),
						'Rendered StoryPlayer -> Deck -> Stage outputs Formula MathML'
					);

					// Behavioral tests for DeckScrollSync.canRunIdle scroll-pause gate
					const deckSyncMod = await vite.ssrLoadModule('/src/lib/ui/core/deck-sync.svelte.ts');
					const syncGate = new deckSyncMod.DeckScrollSync();
					const baseIdleOpts = {
						idle: true,
						autoScrollActive: false,
						hasIdleHandlers: true,
						reducedMotion: false
					};
					assert.equal(
						syncGate.canRunIdle(baseIdleOpts),
						true,
						'Settled deck with idle handlers runs idle loop'
					);
					syncGate.onManualScrollDelta(12);
					assert.equal(
						syncGate.canRunIdle(baseIdleOpts),
						false,
						'Active manual scroll must pause Deck idle loop'
					);
					syncGate.onSettle();
					assert.equal(
						syncGate.canRunIdle(baseIdleOpts),
						true,
						'Settled scroll resumes Deck idle loop'
					);
					assert.equal(
						syncGate.canRunIdle({ ...baseIdleOpts, autoScrollActive: true }),
						false,
						'Active Play or key-step auto-scroll must pause Deck idle loop'
					);
					assert.equal(
						syncGate.canRunIdle({ ...baseIdleOpts, hasIdleHandlers: false }),
						false,
						'Scene without onIdle handlers must not spin empty rAF loop'
					);
					assert.equal(
						syncGate.canRunIdle({ ...baseIdleOpts, reducedMotion: true }),
						false,
						'prefers-reduced-motion must disable Deck idle loop'
					);
				}
			}
		}

		console.log(
			'✓ Multi-step transform pivots, 3-tier morph profiles, Formula class numbering & ±1ms boundary sweep verified'
		);
	}
} finally {
	await vite.close();
	fs.rmSync(testViteCacheDir, { recursive: true, force: true });
}
