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
import path from 'node:path';
import { createServer } from 'vite';

const root = process.cwd();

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
const engineDir = path.join(root, 'src/lib/engine');
for (const file of collectFiles(engineDir, ['.ts', '.js', '.mjs', '.css', '.svelte'])) {
	const rel = path.relative(root, file).replace(/\\/g, '/');
	assert.equal(
		file.endsWith('.svelte') || file.endsWith('.css'),
		false,
		`Engine must contain zero .svelte or .css UI files (${rel})`
	);
	const src = fs.readFileSync(file, 'utf8');
	const hexString = src.match(/['"`]\s*#[0-9a-fA-F]{3,8}\b|\b0x[0-9a-fA-F]{6}\b/);
	const cssColorFn = src.match(/\b(?:rgb|rgba|hsl|hsla)\s*\(/);
	assert.equal(hexString, null, `Unexpected hex color literal "${hexString?.[0]}" in ${rel}`);
	assert.equal(cssColorFn, null, `Unexpected CSS color function "${cssColorFn?.[0]}" in ${rel}`);
	assert.equal(
		/(?:from\s+|import\s*\(?\s*)['"`](?:\$lib(?:\/(?:ui|story))?|\.{1,2}\/(?:ui|story))(?:\/[^'"`]*)?['"`]/.test(
			src
		),
		false,
		`Engine file ${rel} must never import from $lib, $lib/ui, or $lib/story`
	);
	const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
	assert.equal(
		/@fontsource|--font-|\bisMobile\b|\bTinkerPlace\b|\bTinkerControl\b/.test(src) ||
			/(?<![.\w])(?:window|document)\./.test(codeOnly),
		false,
		`Engine file ${rel} must contain zero fonts, CSS font vars, window/document globals, isMobile checks, or UI Tinker types`
	);
}

// Verify ALL Story & Scene files (`src/lib/story/` + dynamic `**/story.svelte.ts` & `**/scene.svelte.ts`) stay 100% UI-free & Video-ready
const dynamicStoryAndSceneFiles = collectFiles(path.join(root, 'src/routes'), ['.ts']).filter(
	(f) => f.endsWith('story.svelte.ts') || f.endsWith('scene.svelte.ts')
);
for (const file of [
	...collectFiles(path.join(root, 'src/lib/story'), ['.ts', '.js', '.mjs', '.css', '.svelte']),
	...dynamicStoryAndSceneFiles
]) {
	const rel = path.relative(root, file).replace(/\\/g, '/');
	assert.equal(
		file.endsWith('.svelte') || file.endsWith('.css'),
		false,
		`Story/Scene layer must contain zero .svelte or .css files (${rel})`
	);
	const src = fs.readFileSync(file, 'utf8');
	const codeOnly = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
	assert.equal(
		/(?:from\s+|import\s*\(?\s*)(?:['"`]\$lib['"`]|['"`](?:\$lib\/ui|\.{1,2}\/ui)(?:\/[^'"`]*)?['"`])/.test(
			codeOnly
		),
		false,
		`Story/Scene file ${rel} must import explicitly from $lib/engine or $lib/story (never $lib or $lib/ui)`
	);
	assert.equal(
		/@fontsource|--font-|\btinkerPlace\b|\bcardPlace\b|\bMAX_TINKER_CONTROLS\b/.test(codeOnly) ||
			/(?<![.\w])(?:window|document)\./.test(codeOnly),
		false,
		`Story/Scene file ${rel} must have zero font, CSS, DOM, or Web UI card-placement coupling`
	);
}

// Verify all @fontsource imports and --font-* declarations live strictly in src/lib/ui/typography.css
{
	const typoPath = path.join(root, 'src/lib/ui/typography.css');
	assert.ok(fs.existsSync(typoPath), 'Missing src/lib/ui/typography.css');
	const appCss = fs.readFileSync(path.join(root, 'src/app.css'), 'utf8');
	assert.equal(
		/@fontsource|--font-(?:display|body|prose|code|mono)\s*:/.test(appCss),
		false,
		'Font imports and --font-* definitions must live strictly inside src/lib/ui/typography.css, not src/app.css'
	);
}
console.log('✓ 3-layer boundary verified ($lib/engine · $lib/story · $lib/ui, fonts isolated in $lib/ui)');

// 1a. Lesson & Tinkertale API purity guard: ALL routes must ONLY use `$lib` / `$lib/engine`
// (forbids static/dynamic `three`/`animejs` imports, `<canvas>`, `createElement('canvas')`, raw `<svg>`,
//  `@keyframes`, `requestAnimationFrame`, `setInterval`, and hardcoded colors in `.ts` scene files & stage layers)
{
	const allRouteFiles = collectFiles(path.join(root, 'src/routes'), ['.ts', '.js', '.mjs', '.svelte']);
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
		if (/\.(?:ts|js|mjs)$/.test(file)) {
			const hexString = src.match(/['"`]\s*#[0-9a-fA-F]{3,8}\b|\b0x[0-9a-fA-F]{6}\b/);
			const cssColorFn = src.match(/\b(?:rgb|rgba|hsl|hsla)\s*\(/);
			assert.equal(
				hexString,
				null,
				`Scene ${rel} must use semantic ColorRoles instead of hex color "${hexString?.[0]}".`
			);
			assert.equal(
				cssColorFn,
				null,
				`Scene ${rel} must use semantic ColorRoles instead of CSS color "${cssColorFn?.[0]}".`
			);
		}
	}

	for (const layerFile of ['WebGLLayer.svelte', 'VectorOverlay.svelte']) {
		const src = fs.readFileSync(path.join(root, 'src/lib/ui', layerFile), 'utf8');
		assert.equal(
			/['"`]\s*#[0-9a-fA-F]{3,8}\b|\b0x[0-9a-fA-F]{6}\b/.test(src),
			false,
			`${layerFile} must resolve colors strictly from Palette (zero hardcoded hex literals).`
		);
	}
}
console.log('✓ Lesson & Tinkertale routes strictly use $lib API (zero raw three/animejs/canvas/hex)');

// 1b. Static check: `/engine` showcase exercises every public class, generator, rateFunc & verb
// (strip comments and import statements so unused imports or doc mentions cannot pass)
{
	const rawShowcase = fs.readFileSync(
		path.join(root, 'src/routes/engine/scene.svelte.ts'),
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
			`Class "${cls}" must be instantiated via "new ${cls}(...)" in src/routes/engine/scene.svelte.ts`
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
			`Function/method "${fn}(...)" must be called in src/routes/engine/scene.svelte.ts`
		);
	}

	assert.ok(
		/\bPLATONIC_SOLIDS\s*\[/.test(showcaseSrc),
		'PLATONIC_SOLIDS must be indexed in src/routes/engine/scene.svelte.ts'
	);

	for (const rf of ['smooth', 'linear', 'doubleSmooth', 'rushInto', 'rushFrom', 'thereAndBack']) {
		assert.ok(
			new RegExp(`(?:rateFunc|ease)\\s*:\\s*${rf}\\b|\\b${rf}\\s*\\(`).test(showcaseSrc),
			`Rate function "${rf}" must be used as a rateFunc/ease or called in src/routes/engine/scene.svelte.ts`
		);
	}

	const pageSrc = fs.readFileSync(
		path.join(root, 'src/routes/engine/+page.svelte'),
		'utf8'
	);
	assert.ok(
		/<StoryPlayer\b/.test(pageSrc),
		'Missing <StoryPlayer> in src/routes/engine/+page.svelte'
	);
	const playerSrc = fs.readFileSync(
		path.join(root, 'src/lib/ui/StoryPlayer.svelte'),
		'utf8'
	);
	for (const comp of ['Deck', 'Beat', 'StageAttach', 'Callout']) {
		assert.ok(
			new RegExp(`<${comp}\\b`).test(playerSrc),
			`Missing UI component <${comp}> in src/lib/ui/StoryPlayer.svelte`
		);
	}
}

const vite = await createServer({
	root,
	cacheDir: 'node_modules/.vite-test',
	logLevel: 'error',
	server: { middlewareMode: true },
	appType: 'custom'
});

try {
	const engine = await vite.ssrLoadModule('/src/lib/engine/index.ts');
	const storyLib = await vite.ssrLoadModule('/src/lib/story/index.ts');
	const glyphPathMod = await vite.ssrLoadModule('/src/lib/engine/glyph-path.ts');
	const paletteMod = await vite.ssrLoadModule('/src/lib/ui/palette.ts');
	const formulaPluginMod = await vite.ssrLoadModule('/src/lib/vite-formula-plugin.ts');
	const showcaseMod = await vite.ssrLoadModule('/src/routes/engine/scene.svelte.ts');
	const engineStoryMod = await vite.ssrLoadModule('/src/routes/engine/story.svelte.ts');
	const engineUIMod = await vite.ssrLoadModule('/src/routes/engine/ui-config.ts');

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
	console.log('✓ 100% of public Engine classes, generators, rate functions & motion verbs verified (call-site + live scene graph)');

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
		assert.ok(Math.hypot(endPt[0] - 6, endPt[1], endPt[2]) < 1e-5, `pointAt(1) reached second piece`);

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
		assert.ok(Math.abs(sad[4][8][1] - 0.5) < 1e-6 && Math.abs(sad[8][4][1] + 0.5) < 1e-6, 'saddleGrid opposite axes');
		const sph = engine.sphereGrid(2, 9, 17);
		assert.ok(Math.abs(sph[0][0][1] - 2) < 1e-6 && Math.abs(sph[8][0][1] + 2) < 1e-6, 'sphereGrid poles');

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
	console.log('✓ Multi-piece path split/merge, sharp corners, narrow-bump cache & 5-solid origami net');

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
			Math.abs(midBisector[0] - midBisector[1]) < 1e-5 && midBisector[0] > 0.4,
			`AngleArc mid bisector along 45°: ${midBisector}`
		);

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
			Math.hypot(svgBox.center[0], svgBox.center[1]) < 1e-5 &&
				Math.abs(svgBox.max[0] - svgBox.min[0] - 3.0) < 1e-4,
			`svgPathPoints centers at origin and normalizes max span to size=3: center=${svgBox.center}`
		);

		// SVG elliptical arcs `A/a` (including minified `10` concatenated flags) + smooth `S` & `T` + strict error
		const arcCircle = engine.svgPathPoints(
			'M -10 0 A 10 10 0 1 0 10 0 A 10 10 0 10 -10 0 Z',
			{ size: 2.0 }
		);
		assert.equal(arcCircle.length, 1);
		assert.ok(arcCircle[0].points.length >= 24, `Arc circle sampled densely: ${arcCircle[0].points.length}`);
		for (const pt of arcCircle[0].points) {
			const rad = Math.hypot(pt[0], pt[1]);
			assert.ok(Math.abs(rad - 1.0) < 2e-3, `SVG arc circle point lies on unit circle: r=${rad}`);
		}
		const smoothWave = engine.svgPathPoints(
			'M 0 0 C 2 4 4 4 6 0 S 10 -4 12 0 Q 14 4 16 0 T 20 0',
			{ size: 4.0 }
		);
		assert.equal(smoothWave.length, 1);
		assert.ok(smoothWave[0].points.length >= 40, 'SVG S and T smooth continuations sampled');
		assert.throws(
			() => engine.svgPathPoints('M 0 0 X 5 5'),
			/Unsupported SVG path command "X"/
		);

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
		assert.ok(a.effectiveOpacity < 1e-5 && b.effectiveOpacity < 1e-5, 'Group fadeOut carries children');
		// After moving center to [3, 2, 0] and rotating +90° around Z: a ([-1,0,0]) -> [3, 1, 0], b ([1,0,0]) -> [3, 3, 0]
		assert.ok(Math.hypot(a.worldPoint[0] - 3, a.worldPoint[1] - 1) < 1e-4, `Child A rotated/moved with Group: ${a.worldPoint}`);
		assert.ok(Math.hypot(b.worldPoint[0] - 3, b.worldPoint[1] - 3) < 1e-4, `Child B rotated/moved with Group: ${b.worldPoint}`);

		s.seek(0);
		assert.ok(Math.hypot(a.worldPoint[0] + 1, a.worldPoint[1]) < 1e-4, 'Scrub back restores Group children');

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
			Math.hypot(offA.worldPoint[0] - 3, offA.worldPoint[1] + 1) < 1e-4 &&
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
			Math.hypot(linkStart[0] - p1.worldPoint[0], linkStart[1] - p1.worldPoint[1]) < 1e-4 &&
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
			Math.hypot(mp1.worldPoint[0] - directMp1[0], mp1.worldPoint[1] - directMp1[1]) < 1e-4 &&
				Math.hypot(mp2.worldPoint[0] - directMp2[0], mp2.worldPoint[1] - directMp2[1]) < 1e-4 &&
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
	console.log('✓ Group read-time inheritance, cached non-sliding pivot, sibling Line & scoped rotate({ about })');

	// 5. Start-time compile reads (chained `moveTo` + multi-axis `rotate`), `stagger` fit, scoped `moveAlong`, typo guard
	{
		const s = new engine.Scene({ title: 'ChainAndScopeTest' });
		const dot = new engine.Point([0, 0, 0]);
		const cube = new engine.Solid('Cube');
		const track = new engine.Line([0, 2, 0], [4, 2, 0]);
		const items = [new engine.Point([0, 0, 0]), new engine.Point([1, 0, 0]), new engine.Point([2, 0, 0])];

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
		assert.ok(Math.hypot(dot.worldPoint[0] + 1, dot.worldPoint[1] - 1) < 1e-3, `Chained moveTo midpoint: ${dot.worldPoint}`);

		// End of Step 2 (1000ms): [0, 0, 1] rotated +90° around X -> [0, -1, 0], then +90° around Y -> [0, -1, 0]
		// while [0, 1, 0] rotated +90° around X -> [0, 0, 1], then +90° around Y -> [1, 0, 0]
		s.seek(1000);
		const testVec = cube.transformPoint([0, 1, 0]);
		assert.ok(Math.hypot(testVec[0] - 1, testVec[1], testVec[2]) < 1e-4, `Multi-axis quaternion rotation exact: ${testVec}`);
		assert.ok(
			items.every((it) => it.presence === 0),
			`Staggered fadeIn on new shapes must start hidden (presence=0) at 1000ms: ${items.map((it) => it.presence)}`
		);

		// Midpoint of moveAlong & stagger (1500ms): dot is on track at [2, 2, 0]; items[0]=1, items[1] mid-fade, items[2]=0
		s.seek(1500);
		assert.ok(Math.hypot(dot.worldPoint[0] - 2, dot.worldPoint[1] - 2) < 1e-2, `Scoped moveAlong mid: ${dot.worldPoint}`);
		assert.ok(
			Math.abs(items[0].presence - 1) < 1e-5 &&
				items[1].presence > 0.1 &&
				items[1].presence < 0.9 &&
				Math.abs(items[2].presence) < 1e-5,
			`Staggered fadeIn progresses 1 / mid / 0 at 1500ms: ${items.map((it) => it.presence)}`
		);

		// End of Step 4 (2500ms): dot moved freely away from track to [4, 5, 0], all staggered items visible!
		s.seek(2500);
		assert.ok(Math.hypot(dot.worldPoint[0] - 4, dot.worldPoint[1] - 5) < 1e-3, `Dot unpinned after moveAlong: ${dot.worldPoint}`);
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
			eraseLine.drawEnd > 0.35 && eraseLine.drawEnd < 0.65 && eraseLine.presence === 1,
			`Erase scaled smoothly across 2.0s: drawEnd=${eraseLine.drawEnd}`
		);
		// Shrunk sequence [2000..2500ms]: at 2200ms p1 is 0.8 and p2 has NOT overlapped (p2 === 0); at 2300ms p1 === 1 and p2 === 0.2
		fitScene.seek(2200);
		assert.ok(Math.abs(p1.value - 0.8) < 1e-3 && Math.abs(p2.value) < 1e-5, `Shrunk sequence no overlap at 2200ms: p1=${p1.value}, p2=${p2.value}`);
		fitScene.seek(2300);
		assert.ok(Math.abs(p1.value - 1) < 1e-3 && Math.abs(p2.value - 0.2) < 1e-3, `Shrunk sequence handoff at 2300ms: p1=${p1.value}, p2=${p2.value}`);

		// Unknown property typo in animate.set() AND custom TweenSpec throws tagged scene/beat error
		const badScene = new engine.Scene({ title: 'TypoScene' });
		const p = new engine.Point();
		badScene.add(p);
		badScene.beat('oops');
		assert.throws(
			() => {
				badScene.play(p.animate.set({ nonExistentProp: 1 }));
				badScene.build();
			},
			/beat "oops".*Unknown property "nonExistentProp"/
		);

		const badCustomScene = new engine.Scene({ title: 'CustomTweenTypoScene' });
		const cp = new engine.Point();
		badCustomScene.add(cp);
		badCustomScene.beat('custom-oops');
		assert.throws(
			() => {
				badCustomScene.play({
					kind: 'tween',
					label: 'customVerb',
					target: cp,
					props: { bogusProp: 42 }
				});
				badCustomScene.build();
			},
			/beat "custom-oops".*Unknown property "bogusProp"/
		);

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
			Math.abs(midDark[0] - 1) < 1e-4 && Math.abs(midDark[1] - 0.4) < 1e-4,
			`Mid recolor dark RGB expected [1, 0.4, 0.1], got ${midDark}`
		);
		assert.ok(
			Math.abs(midLight[0] - 0.7) < 1e-4 && Math.abs(midLight[1] - 0.2) < 1e-4,
			`Mid recolor stays reactive to alternate Palette: got ${midLight}`
		);
		colorScene.seek(1500); // 50% danger -> positive
		const step2Mid = cBox.resolveColor((r) => mockDark[r]);
		colorScene.seek(500); // backward seek back into step 1!
		const backMid = cBox.resolveColor((r) => mockDark[r]);
		assert.ok(
			Math.hypot(backMid[0] - midDark[0], backMid[1] - midDark[1], backMid[2] - midDark[2]) < 1e-5 &&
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
			Math.abs(h3MidPalette.harmonic3[0] - 0.6) < 1e-4 &&
				Math.abs(h3MidPalette.harmonic3[1] - 0.25) < 1e-4 &&
				h3Css.includes('--role-harmonic3:'),
			`Custom role mixed across paperMix=0.5 and emitted CSS var: ${h3Css}`
		);
		const h3Circle = new engine.Circle(1, { role: 'accent' });
		customRoleScene.add(h3Circle);
		customRoleScene.beat('h3');
		customRoleScene.play(engine.recolor(h3Circle, 'harmonic3', { runTime: 1, rateFunc: engine.linear }));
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
			Math.hypot(restoredCenter[0] - 2, restoredCenter[1] - 1) < 1e-3 &&
				Math.abs(rCurve.scale - 1) < 1e-4 &&
				Math.abs(rCurve.morphCursor) < 1e-4 &&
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
			midTmCenter[0] > 0.8 && midTmCenter[0] < 2.2 && midTmCenter[1] > 0.2 && midTmCenter[1] < 0.8,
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

		// C2. Round-trip `replace(A, B)` -> `replace(B, A)` AND `transformMatching(G1, G2)` -> `transformMatching(G2, G1)`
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
		assert.ok(midReturn[0] > 0.5 && midReturn[0] < 2.5, `Mid return-trip glides back: ${midReturn}`);
		rtReplaceScene.seek(2000);
		assert.equal(circB.effectiveOpacity, 0);
		assert.equal(sqA.effectiveOpacity, 1);
		// Verify sqA is still a 2x2 square at [0,0,0] (corner [1, 1, 0] present, NOT stuck as a radius-1 circle!)
		const sqMaxCorner = Math.max(...sqA.fullPoints().map((pt) => Math.hypot(pt[0], pt[1])));
		assert.ok(
			Math.abs(sqA.center()[0]) < 1e-3 && sqMaxCorner > 1.35,
			`After round-trip replace(B, A), sqA restored its true square corners (maxR=${sqMaxCorner})`
		);

		const rtTmScene = new engine.Scene({ title: 'RoundTripTransformMatching' });
		const g1Curve = new engine.Rectangle(1.4, 1.4, { key: 'kCurve', role: 'accent' });
		const g1Solid = new engine.Solid('Cube', { key: 'kSolid', role: 'secondary' }).moveTo([-2, 0, 0]);
		const g1Only = new engine.Circle(0.3, { key: 'g1Extra', role: 'muted' }).moveTo([0, -1.5, 0]);
		const g1 = new engine.Group(g1Curve, g1Solid, g1Only);

		const g2Curve = new engine.Circle(0.7, { key: 'kCurve', role: 'positive' }).moveTo([2, 1, 0]);
		const g2Solid = new engine.Solid('Cube', { key: 'kSolid', role: 'danger' }).moveTo([-2, 2, 0]);
		g2Solid.rotAngle = engine.PI * 0.5;
		const g2 = new engine.Group(g2Curve, g2Solid).setPresence(0);

		// Verify constructing `transformMatching` before `play()`/`build()` does NOT mutate `pivotSpec` eagerly!
		const tmSpec1 = engine.transformMatching(g1, g2, { runTime: 1 });
		assert.equal(g1Curve.pivotSpec, undefined, 'transformMatching must not mutate pivotSpec at construction time');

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
		assert.ok(midG2Back[0] > 0.3 && midG2Back[0] < 1.8, `Round-trip G2->G1 midpoint: ${midG2Back}`);
		rtTmScene.seek(2000);
		assert.equal(g2.effectiveOpacity, 0);
		assert.equal(g1Curve.effectiveOpacity, 1);
		assert.equal(g1Only.effectiveOpacity, 1, 'Unmatched g1Only faded back in on G2 -> G1');
		const finalG1Rgb = g1Curve.resolveColor((r) => mockDark[r]);
		assert.ok(
			Math.hypot(g1Curve.center()[0], g1Curve.center()[1]) < 1e-3 &&
				Math.abs(finalG1Rgb[0] - mockDark.accent[0]) < 1e-4,
			`Round-trip G2->G1 restored g1Curve center=${g1Curve.center()} & accent color=${finalG1Rgb}`
		);

		// C3. Live morph targets: (1) reader-tinkered target `Param` and (2) target `Group` moving in the same step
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
			Math.abs(preHandoffWidth - 6) < 0.05 && Math.abs(postHandoffWidth - 6) < 0.05,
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
			Math.abs(mvSrcCurve.center()[0] - mvDstCurve.center()[0]) < 0.02 &&
				mvSrcCurve.center()[0] > 3.5,
			`Matched curve tracks moving target group live: src=${mvSrcCurve.center()[0]}, dst=${mvDstCurve.center()[0]}`
		);
		assert.ok(
			Math.abs(mvSrcDot.center()[0] - mvDstDot.center()[0]) < 1e-4 &&
				mvSrcDot.center()[0] > 3.6,
			`Matched point tracks moving target group live: src=${mvSrcDot.center()[0]}, dst=${mvDstDot.center()[0]}`
		);
		// End of step (1500ms): target group arrives at x = 4
		movingTargetScene.seek(1500);
		assert.ok(Math.abs(mvDstCurve.center()[0] - 4) < 1e-3 && Math.abs(mvDstDot.center()[0] - 4) < 1e-3);
		// Backward seek before the step (200ms): mvSrcDot & mvSrcCurve cleanly back at x = 0!
		movingTargetScene.seek(200);
		assert.ok(
			Math.abs(mvSrcDot.center()[0]) < 1e-4 && Math.abs(mvSrcCurve.center()[0]) < 1e-4,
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
			Math.abs(eBox.scale - 1.3) < 1e-3 && Math.abs(indRgb[0] - 1) < 1e-3,
			`indicate() peaks at scale=1.3 & danger color: scale=${eBox.scale}, rgb=${indRgb}`
		);
		emphScene.seek(600); // end of indicate -> back to scale=1 and secondary color!
		const endIndRgb = eBox.resolveColor((r) => mockDark[r]);
		assert.ok(
			Math.abs(eBox.scale - 1) < 1e-4 && Math.abs(endIndRgb[0] - mockDark.secondary[0]) < 1e-4,
			`indicate() returns cleanly to baseline: scale=${eBox.scale}, rgb=${endIndRgb}`
		);
		emphScene.seek(700); // inside wiggle -> non-zero rotation!
		assert.ok(
			Math.hypot(eBox.localQuat[0], eBox.localQuat[1], eBox.localQuat[2]) > 0.01,
			`wiggle() oscillates mid-step: quat=${eBox.localQuat}`
		);
		emphScene.seek(1400); // end of wiggle -> exact zero rotation & scale=1!
		assert.ok(
			Math.hypot(eBox.localQuat[0], eBox.localQuat[1], eBox.localQuat[2]) < 1e-5 &&
				Math.abs(eBox.scale - 1) < 1e-4,
			`wiggle() settles cleanly at end: quat=${eBox.localQuat}, scale=${eBox.scale}`
		);
	}
	console.log('✓ Start-time chaining, multi-axis rotate, stagger fit, scoped moveAlong & typo guard');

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
			Math.abs(ptA.worldPoint[0] - -1.9) < 1e-4 && Math.abs(ptB.worldPoint[0] - 1.9) < 1e-4,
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
		assert.equal(solid.idleRotAngle, spinInEuler, 'Zero-delta seek at frozen Tinker endMs preserves idle spin');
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
		const shapes = scene.shapes.flatMap((s) => s.family()).map((s) => {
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
		assert.ok(fracF.part('A#1').center()[1] > fracF.part('fracbar#1').center()[1], 'Numerator A sits above fraction bar');
		assert.ok(fracF.part('fracbar#1').center()[1] > fracF.part('r#1').center()[1], 'Fraction bar sits above denominator r');

		const rootF = new engine.Formula(compileLatexFormula(String.raw`\sqrt[3]{x + 1}`));
		assert.ok(rootF.part('vinculum#1').center()[1] > rootF.part('x#1').center()[1], 'Root vinculum spans above radicand');
		assert.ok(rootF.part('3#1').center()[0] < rootF.part('x#1').center()[0], 'Cube-root index 3 sits left of radicand');

		const intSumF = new engine.Formula(
			compileLatexFormula(String.raw`\int_0^\infty f(x)\,dx = \sum_{k=1}^n k^2`)
		);
		assert.ok(
			intSumF.part('∞#1').center()[1] > intSumF.part('∫#1').center()[1] &&
				intSumF.part('∫#1').center()[1] > intSumF.part('0#1').center()[1],
			'Integral limits stacked above and below ∫'
		);
		assert.ok(
			intSumF.part('n#1').center()[1] > intSumF.part('∑#1').center()[1] &&
				intSumF.part('∑#1').center()[1] > intSumF.part('k#1').center()[1],
			'Sum limits stacked above and below ∑'
		);

		const matF = new engine.Formula(
			compileLatexFormula(String.raw`\begin{pmatrix} a & b & c \\ d & e & f \\ g & h & i \end{pmatrix}`)
		);
		assert.ok(
			matF.part('a#1').center()[1] > matF.part('e#1').center()[1] &&
				matF.part('e#1').center()[1] > matF.part('i#1').center()[1],
			'Matrix rows ordered top to bottom'
		);
		assert.ok(
			matF.part('(#1').center()[0] < matF.part('a#1').center()[0] &&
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
			Math.abs(soloH - exprH) < 2e-4 && soloH > 0.14,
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
		const deepFormula = new engine.Formula(compileLatexFormula(String.raw`\int_0^r 2\pi u\,du`)).moveTo(
			deepAnchor
		);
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
			Math.abs(sizeBase.w - sizeRotatedZoomed.w) < 1e-3 &&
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
			assert.throws(
				() => {
					transformFormulaSource(snippet, '/virtual/lesson.ts', new Map(), (_pos, msg) => {
						throw new Error(msg);
					});
				},
				pattern
			);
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
		assert.throws(
			() => {
				const rawStr = 'x^2 + y^2';
				return new engine.Formula(rawStr);
			},
			/not precompiled by the Vite formula plugin/
		);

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
			benchScene.moveCamera({ yaw: 1.4, pitch: 0.55, zoom: 1.45 }, { runTime: 2.0, rateFunc: engine.linear })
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
			Number.isFinite(medianMs) && medianMs < 50.0,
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
		assert.equal(fZero.part('x').fillOpacity, 0, 'write(..., { fillOpacity: 0 }) ends at 0 (outline-only)');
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
			boxPart && boxPart.contours.length === 2,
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
		assert.ok(
			trickyOut && trickyOut.includes('"__tkFormula":1'),
			'AST scanner must compile Formula after regex & nested template literals'
		);
		// G7. Cache key includes version + em + flatness metadata (not raw latex alone)
		const astCacheKeys = [...astCache.keys()];
		assert.ok(
			astCacheKeys.length === 1 &&
				astCacheKeys[0].includes('em=0.38') &&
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
			handoffAnchor &&
				Math.abs(handoffAnchor[0] - fAnchorB.worldPosition[0]) < 1e-4 &&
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
			wholeAnchor &&
				Math.abs(wholeAnchor[0] - fAnchorB.worldPosition[0]) < 1e-4 &&
				Math.abs(wholeAnchor[1] - fAnchorB.worldPosition[1]) < 1e-4,
			`Whole Formula activeScreenAnchor must track morphed children: got=${wholeAnchor}`
		);
		// Partial morph: when a child morphs from x=0 to x=6, Group anchor follows the morph target cleanly (0 -> 6)
		const partialScene = new engine.Scene({ title: 'PartialMorphGroupAnchor' });
		const fPartSrc = new engine.Formula(compileLatexFormula(String.raw`\class{a}{x} + \class{b}{y}`));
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
			startAnchor && Math.abs(startAnchor[0] - fPartSrc.worldPosition[0]) < 1e-4,
			`Partial morph Group anchor starts cleanly at source: got=${startAnchor}`
		);
		partialScene.seek(940);
		const partialAnchor = fPartSrc.activeScreenAnchor();
		assert.ok(
			partialAnchor && Math.abs(partialAnchor[0] - fPartDst.worldPosition[0]) < 1e-4,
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
		chainedScene.play(engine.morph(fChainA.part('a'), () => engine.circlePoints(0.4), { runTime: 1 }));
		chainedScene.build();
		chainedScene.seek(1500); // mid second morph
		const midChainAnchor = fChainA.part('a').activeScreenAnchor();
		assert.ok(
			midChainAnchor &&
				Math.abs(midChainAnchor[0] - fChainB.worldPosition[0]) < 1e-4 &&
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
			endChainAnchor &&
				Math.abs(endChainAnchor[0] - fChainB.worldPosition[0]) < 1e-4 &&
				Math.hypot(
					endChainAttach[0] - expectedChainAttach[0],
					endChainAttach[1] - expectedChainAttach[1]
				) < 1e-4,
			`End of chained morph must keep glyph & label anchored at (4,1): anchor=${endChainAnchor}`
		);

		// G5. Shared screenFacing Group keeps Formula + LiveNumber spacing constant across zoom 0.5 & 2,
		//     and resolveRenderedAttach matches projected edge
		const rowLabel = new engine.Formula(compileLatexFormula(String.raw`t = `));
		const rowVal = new engine.LiveNumber(12.34, { decimals: 2 }).nextTo(rowLabel, engine.RIGHT, 0.08);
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
			gapHalf > 0 && Math.abs(gapHalf - gapDouble) < 1e-3,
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
		assert.ok(Math.abs(immCurve.bounds().max[0] - 2) < 1e-4, 'Morphed immutable curve starts at maxX=2');
		mutMorphTarget[1] = [7, 0, 0];
		assert.ok(
			Math.abs(immCurve.bounds().max[0] - 7) < 1e-4,
			`Immutable curve morphed to mutating array (idx > 0) must update bounds (got maxX=${immCurve.bounds().max[0]})`
		);

		// G5b. Verify all HTML overlay components use resolveRenderedAttach (not raw resolveAttach)
		for (const comp of ['StageAttach.svelte', 'Callout.svelte']) {
			const src = fs.readFileSync(path.join(root, 'src/lib/ui', comp), 'utf8');
			assert.ok(
				src.includes('resolveRenderedAttach(') && !src.includes('.resolveAttach('),
				`${comp} must use resolveRenderedAttach(at, scene.camera), not raw resolveAttach`
			);
		}
		// G5c. Direct Actor custom object test (fromSVG + joint + defineAnchor + part lookup)
		{
			const bot = engine.Actor.fromSVG(
				'MiniComputer',
				{
					screen: { d: 'M -1 -0.6 L 1 -0.6 L 1 0.6 L -1 0.6 Z', role: 'secondary', fillOpacity: 0.2 },
					stand: { d: 'M -0.4 -1 L 0.4 -1 L 0.2 -0.6 L -0.2 -0.6 Z', role: 'muted' }
				},
				{ anchors: { port: [1, 0, 0] } }
			);
			const arm = bot.joint('antenna', [0, 0.6, 0], new engine.Line([0, 0.6, 0], [0, 1.1, 0]));
			assert.ok(bot.part('screen') instanceof engine.Curve && arm instanceof engine.Group);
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
			!/[eE]/.test(hugeNum.formattedText) && hugeNum.bounds().max[0] > hugeNum.bounds().min[0],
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
		assert.equal(refreshScene.activeCue?.caption, 'Cue B', 'Exact cue boundary must select incoming Cue B');
		refreshScene.applyBeatParams(0, 1);
		bParam.tinker(3);
		refreshScene.refresh();
		assert.equal(updDot.x, 6, 'scene.refresh() must re-run addUpdater shapes immediately while paused');
		refreshScene.seek(1500);
		refreshScene.applyBeatParams(null, 0); // leaving beat param phase resets override cleanly
		assert.ok(
			!bParam.isTinkered && Math.abs(updDot.x - bParam.value * 2) < 1e-4,
			`Leaving beat Tinker phase must reset tinker override: isTinkered=${bParam.isTinkered}, val=${bParam.value}`
		);

		const genericsSvelte = [
			`<!-- don't put <script> inside comments -->`,
			`<script lang="ts" generics="T extends Map<string, number>">`,
			'const f = new Formula(String.raw`x^2`);',
			`</script>`,
			`<p>Prose mentioning &lt;script&gt; stays untouched</p>`
		].join('\n');
		const genericsOut = transformFormulaSource(genericsSvelte, '/virtual/Comp.svelte', new Map(), (_p, m) => {
			throw new Error(m);
		});
		assert.ok(
			genericsOut &&
				genericsOut.includes('"__tkFormula":1') &&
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
		assert.ok(workerOut && workerOut.includes('"__tkFormula":1'), '?worker modules must still compile Formula');
		// Real Svelte syntax error must surface instead of being swallowed silently
		assert.throws(
			() => {
				transformFormulaSource(
					'<script>const f = new Formula(String.raw`x`);</script><div>{#if}</div>',
					'/virtual/Broken.svelte',
					new Map(),
					(_p, m) => {
						throw new Error(m);
					}
				);
			},
			/Svelte parse error/i
		);

		// Zero-length cue (duration: 0) matches at its exact timestamp
		const zeroCueScene = new engine.Scene({ title: 'ZeroCue' });
		zeroCueScene.beat('z', { cues: [{ at: 0.5, duration: 0, caption: 'Instant' }] });
		zeroCueScene.wait(1.0);
		zeroCueScene.build();
		zeroCueScene.seek(500);
		assert.equal(zeroCueScene.activeCue?.caption, 'Instant', 'Zero-length cue must match at exact timestamp');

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
		assert.equal(winDot.presence, 0, `window:[0.5,1] against 3s sibling must still be 0 at 1.0s (got ${winDot.presence})`);
		winScene.seek(2250); // 2.25s = midpoint of [1.5s, 3.0s] -> ~0.5
		assert.ok(winDot.presence > 0.35 && winDot.presence < 0.65, `window:[0.5,1] midpoint at 2.25s (got ${winDot.presence})`);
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
		const scrollPhases = await vite.ssrLoadModule('/src/lib/ui/scroll-phases.ts');
		const deckContextMod = await vite.ssrLoadModule('/src/lib/ui/deck-context.ts');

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

		// 11A. Beat 0 starts centered on its hook card at scrollY = 0, veiled, timeline frozen at 0
		const st0 = scrollPhases.evaluateScrollPhase(desktopTable, 0, null);
		assert.equal(st0.beatIndex, 0);
		assert.equal(st0.phase, 'card');
		assert.equal(st0.timelineMs, 0);
		assert.equal(st0.cardOffsetVh, 0);
		assert.ok(st0.stageDim > 0.4, `Beat 0 hook card dims stage via veil: ${st0.stageDim}`);

		// 11B. Card-clear freeze: timeline stays strictly at beat.startMs until cardEndY on every beat;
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

		// 11C. Forward animation before visiting Tinker does NOT activate tinkerWeight early
		const row1 = desktopTable.rows[1]; // 'segment' (has tinker)
		const preTinkerY = row1.animEndY - 60;
		const preEv = scrollPhases.evaluateScrollPhase(desktopTable, preTinkerY, null);
		assert.equal(preEv.tinkerBeatIndex, null, 'Forward animation before Tinker keeps tinkerBeatIndex null');
		assert.equal(preEv.tinkerWeight, 0, 'Forward animation before Tinker keeps tinkerWeight 0');

		// 11D. Inside Tinker: timeline frozen at endMs, stage undimmed (stageDim = 0), tinkerWeight = 1
		const inTinkerY = (row1.tinkerStartY + row1.tinkerEndY) * 0.5;
		const inTinkerEv = scrollPhases.evaluateScrollPhase(desktopTable, inTinkerY, 1);
		assert.equal(inTinkerEv.phase, 'tinker');
		assert.equal(inTinkerEv.timelineMs, row1.endMs);
		assert.equal(inTinkerEv.stageDim, 0, 'Stage must stay undimmed during Tinker');
		assert.equal(inTinkerEv.tinkerWeight, 1);

		// 11E. Overlapping 150px unwind (BOTH downward into next card AND upward into animation):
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
			downMidEv.tinkerWeight > 0.2 &&
				downMidEv.tinkerWeight < 0.8 &&
				segParam.value > authoredSeg + 0.05 &&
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
			upMidEv.tinkerWeight > 0.2 && upMidEv.tinkerWeight < 0.8 && segParam.hasRawOverride,
			`Upward 75px mid-fade blends param & keeps override reversible: w=${upMidEv.tinkerWeight}`
		);
		const upClearEv = scrollPhases.evaluateScrollPhase(desktopTable, row1.animEndY - 165, 1);
		sc2.seek(upClearEv.timelineMs);
		sc2.applyBeatParams(upClearEv.tinkerBeatIndex, upClearEv.tinkerWeight);
		assert.equal(segParam.hasRawOverride, false, 'Passing 150px upward unwind clears override');

		// 11F. Resizing across 920px (1280x720 <-> 390x844) preserves exact (beatIndex, phase, subProgress)
		for (const sampleY of [
			desktopTable.rows[3].cardCenterY,
			desktopTable.rows[4].animStartY + (desktopTable.rows[4].animEndY - desktopTable.rows[4].animStartY) * 0.6,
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

		// 11G. Play stops at next Beat's cardCenterY, dwells 1.5s on Tinker, & #beat-id lands on cardCenterY
		assert.equal(
			scrollPhases.nextPlayStopScrollY(desktopTable, 0),
			desktopTable.rows[1].cardCenterY,
			'Play from Beat 0 stops dead-center on Beat 1 card'
		);
		const tinkerSpeed = scrollPhases.autoScrollSpeedPxPerSec(desktopTable, inTinkerY);
		const expectedTinkerSpeed = (row1.tinkerEndY - row1.tinkerStartY) / scrollPhases.TINKER_PLAY_DWELL_SEC;
		assert.ok(
			Math.abs(tinkerSpeed - expectedTinkerSpeed) < 1e-4,
			`Play speed inside Tinker must dwell ${scrollPhases.TINKER_PLAY_DWELL_SEC}s`
		);
		for (let i = 0; i < desktopTable.rows.length; i++) {
			const deepY = scrollPhases.scrollYForBeatCard(desktopTable, i);
			const deepEv = scrollPhases.evaluateScrollPhase(desktopTable, deepY, null);
			assert.equal(deepEv.beatIndex, i);
			assert.equal(deepEv.phase, 'card');
			assert.ok(Math.abs(deepEv.cardOffsetVh ?? 99) < 1e-3, `#beat deep-link centers Beat ${i} card`);
		}

		// 11H. Missing target on TinkerControl throws at Story authoring time (`defineStory`)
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

		// 11I. Tinker Scope + Visibility + Dual Reference Viewports (1280x720 Desktop & 390x844 Mobile)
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

		for (const beat of sc3.beats) {
			sc3.seek(beat.endMs);

			// Every visible Formula / LiveNumber on this beat exposes non-empty accessibleLabel & MathML
			for (const node of allInScene) {
				if (node.effectiveOpacity > 0.05 && typeof node.accessibleLabel === 'function') {
					const lbl = node.accessibleLabel();
					const mml = node.accessibleMathML?.();
					assert.ok(
						lbl && lbl.trim().length > 0 && mml && mml.includes('<math'),
						`Beat "${beat.id}" visible formula/number "${node.name}" must expose accessibleLabel & MathML`
					);
				}
			}

			const storyBeat = story3.beatAt(beat.index);
			if (!storyBeat?.tinker?.length) continue;
			const beatUi = engineUIMod.engineUI.beats?.[beat.id];
			const place = beatUi?.tinker?.place ?? 'bottom-right';
			const maxControls = beatUi?.tinker?.maxControls ?? deckContextMod.MAX_TINKER_CONTROLS;
			assert.ok(
				storyBeat.tinker.length <= maxControls,
				`Beat "${beat.id}" must have at most ${maxControls} tinker controls (got ${storyBeat.tinker.length})`
			);

			for (const ctrl of storyBeat.tinker) {
				const meta = storyLib.resolveTinkerControlMeta(ctrl);
				assert.ok(meta.label.trim().length > 0 && meta.role, 'TinkerControl inherits label & role');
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
							box.right > 0 && box.left < vw && box.bottom > 0 && box.top < vh,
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
							hasWideSelect
						);
						const centerCovered =
							box.cx >= reserved.left &&
							box.cx <= reserved.right &&
							box.cy >= reserved.top &&
							box.cy <= reserved.bottom;
						const overlapW = Math.max(0, Math.min(box.right, reserved.right) - Math.max(box.left, reserved.left));
						const overlapH = Math.max(0, Math.min(box.bottom, reserved.bottom) - Math.max(box.top, reserved.top));
						const targetArea = Math.max(1, (box.right - box.left) * (box.bottom - box.top));
						const coveredFrac = (overlapW * overlapH) / targetArea;
						assert.ok(
							!centerCovered && coveredFrac < 0.25,
							`Beat "${beat.id}" target "${target.name}" covered by bottom Tinker strip at ${vw}x${vh}: box=${JSON.stringify(box)}, reserved=${JSON.stringify(reserved)}, coveredFrac=${coveredFrac.toFixed(2)}`
						);
					}
				}
			}
		}

		// 11J. Static & runtime check: Story callouts have non-empty title & Story beat prose never uses deictic shape-pointing
		for (const c of story3.callouts ?? []) {
			assert.ok(
				c.title && c.title.trim().length > 0,
				`Story callout must have a non-empty accessible title`
			);
		}
		for (const sb of story3.beats) {
			const prose = Array.isArray(sb.prose) ? sb.prose.join(' ') : sb.prose;
			assert.ok(
				!/\b(?:this|that)\s+(?:circle|line|curve|box|dot|arrow|slider|surface|solid)\b/i.test(prose) &&
					!/\bthe\s+(?:red|blue|green|amber|yellow)\s+/i.test(prose),
				`Beat hook prose must not point at shapes or colors on screen: "${prose.trim()}"`
			);
		}

		// 11K. Shared Params across multiple beats (`minorRadius` shared on blueprint & torus)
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
		// 11L. During blueprint Tinker (`timelineMs === blueprintRow.endMs`), `activeBeatIndex` stays `blueprintIdx` (NOT `torusIdx`!)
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
		const bpUnwindEv = scrollPhases.evaluateScrollPhase(desktopTable, torusRow.cardStartY + 75, blueprintIdx);
		sc2.seek(bpUnwindEv.timelineMs, { beatIndex: bpUnwindEv.beatIndex, skipRefresh: true });
		sc2.applyBeatParams(bpUnwindEv.tinkerBeatIndex, bpUnwindEv.tinkerWeight);
		assert.ok(
			sharedMinor.value > 0.52 && sharedMinor.value < 0.78,
			`Shared Param smoothly unwinds over 150px into next beat (got ${sharedMinor.value})`
		);
		// Past 150px: clears cleanly
		const bpClearedEv = scrollPhases.evaluateScrollPhase(desktopTable, torusRow.cardStartY + 165, blueprintIdx);
		sc2.seek(bpClearedEv.timelineMs, { beatIndex: bpClearedEv.beatIndex, skipRefresh: true });
		sc2.applyBeatParams(bpClearedEv.tinkerBeatIndex, bpClearedEv.tinkerWeight);
		assert.equal(sharedMinor.hasRawOverride, false, 'Shared Param clears after passing 150px unwind');

		// 11M. Final beat (`euler`) has full built animation span (> 600px) and preserves cursor across height+width resize
		const eulerRow = desktopTable.rows[eulerIdx];
		assert.ok(
			eulerRow.animEndY - eulerRow.animStartY > 600,
			`Final beat ("euler") must be closed before building phaseTable (span=${eulerRow.animEndY - eulerRow.animStartY}px)`
		);
		const eulerTinkerMidY = (eulerRow.tinkerStartY + eulerRow.tinkerEndY) * 0.5;
		const eulerBefore = scrollPhases.evaluateScrollPhase(desktopTable, eulerTinkerMidY, eulerIdx);
		const shortDesktopTable = scrollPhases.buildScrollPhaseTable(beatInputs, 1280, 500);
		const eulerRemappedY = scrollPhases.scrollYForPhaseCursor(shortDesktopTable, eulerBefore.cursor);
		const eulerAfter = scrollPhases.evaluateScrollPhase(shortDesktopTable, eulerRemappedY, eulerIdx);
		assert.equal(eulerAfter.beatIndex, eulerIdx);
		assert.equal(eulerAfter.phase, 'tinker');
		assert.ok(Math.abs(eulerAfter.cursor.subProgress - 0.5) < 1e-3);

		// 11N. Real client dev-server `vite.transformRequest(...)` on `.svelte`, `?svelte&type=style`,
		//      and idempotent double-transform of precompiled `{ __tkFormula: 1 }` payloads
		for (const clientUrl of [
			'/src/routes/+page.svelte',
			'/src/routes/engine/+page.svelte',
			'/src/routes/engine/scene.svelte.ts'
		]) {
			const res = await vite.transformRequest(clientUrl);
			assert.ok(res && res.code.length > 0, `Client dev transformRequest("${clientUrl}") must succeed`);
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
		assert.equal(precompiledTwice, null, 'Second transform on already-precompiled Formula must be a clean no-op');

		// 11O. Guard checks: >4 tinker controls throws in UI by default (overridable via maxControls) & reusing a wiggle() spec throws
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

		// 11P. Regression tests for delayed sequence(), per-beat discrete Param scoping,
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
			assert.equal(seqScene.durationMs, 2500, `Delayed sequence total must be 2500ms, got ${seqScene.durationMs}`);
			seqScene.seek(1200);
			assert.ok(dotA.presence > 0.5, `dotA must be fading in at t=1200ms (got ${dotA.presence})`);
			assert.equal(dotB.presence, 0, `dotB must NOT overlap dotA at t=1200ms (got ${dotB.presence})`);
			seqScene.seek(2000);
			assert.ok(dotB.presence > 0.2 && dotB.presence < 0.8, `dotB fades in across [1500, 2500]ms (got ${dotB.presence})`);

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
						carryOver: true,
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
			assert.equal(sharedP.value, 0, `Select Beat B must snap discretely below 0.5 (got ${sharedP.value})`);

			// 3. moveCamera({ zoom: 2, yaw: undefined }) preserves existing yaw cleanly
			const camScene = new engine.Scene({ title: 'CamUndef', camera: { yaw: 0.75, pitch: 0.3, zoom: 1 } });
			camScene.beat('c1');
			camScene.play(camScene.moveCamera({ zoom: 2, yaw: undefined }, { runTime: 1.0 }));
			camScene.build();
			camScene.seek(500);
			assert.ok(
				Number.isFinite(camScene.camera.yaw) && Math.abs(camScene.camera.yaw - 0.75) < 1e-5,
				`moveCamera with undefined yaw must preserve yaw=0.75, got ${camScene.camera.yaw}`
			);
			assert.ok(camScene.camera.zoom > 1.2 && camScene.camera.zoom < 1.8);

			// 4. drawThenFill honors explicit opts.rateFunc
			const dtfSceneA = new engine.Scene({ title: 'DTFLinear' });
			const dtfSceneB = new engine.Scene({ title: 'DTFSmooth' });
			const cLin = new engine.Circle(1, { presence: 0 });
			const cSmo = new engine.Circle(1, { presence: 0 });
			dtfSceneA.add(cLin).beat('b1').play(engine.drawThenFill(cLin, 0.5, { runTime: 1.0, rateFunc: engine.linear }));
			dtfSceneB.add(cSmo).beat('b1').play(engine.drawThenFill(cSmo, 0.5, { runTime: 1.0, rateFunc: engine.smooth }));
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
			assert.ok(entryEv.tinkerOffsetVh > 15, `Tinker enters from below (+vh), got ${entryEv.tinkerOffsetVh}`);
			assert.equal(settledEv.tinkerOffsetVh, 0, `Tinker settles at 0vh, got ${settledEv.tinkerOffsetVh}`);
			assert.ok(downMidEv.tinkerOffsetVh < -8, `Tinker scrolls upward (-vh) during downward unwind, got ${downMidEv.tinkerOffsetVh}`);
		}

		// 11Q. Regression tests for scaled/rotated Group.arrange(), scale=0 emphasis/growFrom,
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
				Math.abs(gb.center()[0] - ga.center()[0] - 0.7) < 1e-5 &&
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
				Math.abs(gridItems[1].center()[0] - gridItems[0].center()[0]) < 1e-5 &&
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
				Math.abs(w1.x - -1.4) < 1e-5 &&
					Math.abs(w2.x) < 1e-5 &&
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
				assert.equal(zPulse.scale, 0, `pulse() on scale=0 shape must stay 0 at t=${tMs}ms (got ${zPulse.scale})`);
				assert.equal(zInd.scale, 0, `indicate() on scale=0 shape must stay 0 at t=${tMs}ms (got ${zInd.scale})`);
				assert.equal(zWig.scale, 0, `wiggle() on scale=0 shape must stay 0 at t=${tMs}ms (got ${zWig.scale})`);
			}
			assert.ok(
				Math.abs(zGrow.scale - 1) < 1e-5 && Math.abs(zGrow.center()[0] - -1) < 1e-5,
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
				fNew.presence < 0.05 && fNew.shiftY > 0.95,
				`fadeIn(newPoint, { shift: DOWN }) must start at presence~0, shiftY~+1 (got presence=${fNew.presence}, shiftY=${fNew.shiftY})`
			);
			assert.ok(
				fPreShifted.shiftX > 0.39 && fPreShifted.shiftX < 0.43,
				`fadeOut with shift must start from current shiftX (0.4), got ${fPreShifted.shiftX}`
			);
			assert.ok(
				fNoShiftArg.shiftX > 0.55 && fNoShiftArg.shiftX < 0.61,
				`fadeIn without shift on pre-shifted shape starts from 0.6, got ${fNoShiftArg.shiftX}`
			);
			// After step 1 settles (1100ms, during wait): fNew & fNoShiftArg visible at shift=0; fCirc & fPreShifted hidden with shift reset to 0!
			fadeShiftScene.seek(1100);
			assert.ok(Math.abs(fNew.presence - 1) < 1e-5 && Math.abs(fNew.shiftY) < 1e-5, `fNew settled at presence=1, shiftY=0`);
			assert.ok(Math.abs(fNoShiftArg.presence - 1) < 1e-5 && Math.abs(fNoShiftArg.shiftX) < 1e-5, `fNoShiftArg settled at shiftX=0 (got ${fNoShiftArg.shiftX})`);
			assert.equal(fCirc.presence, 0);
			assert.ok(Math.abs(fCirc.shiftX) < 1e-5, `Hidden fCirc resting shiftX must be 0, got ${fCirc.shiftX}`);
			assert.ok(Math.abs(fPreShifted.shiftX) < 1e-5, `Hidden fPreShifted resting shiftX must reset to 0, got ${fPreShifted.shiftX}`);
			// Start of fadeIn (1260ms, 10ms into 1250..2250ms): fCirc enters from -1 -> 0, fPreShifted from 0.4 - 1 = -0.6 -> 0!
			fadeShiftScene.seek(1260);
			assert.ok(
				fCirc.center()[0] < -0.95 && fCirc.center()[0] > -1.01,
				`fCirc fadeIn from left must start near -1, got ${fCirc.center()[0]}`
			);
			assert.ok(
				fPreShifted.shiftX > -0.61 && fPreShifted.shiftX < -0.55,
				`fPreShifted fadeIn must start near 0.4 - 1 = -0.6, got ${fPreShifted.shiftX}`
			);
			// End of fadeIn (2250ms): BOTH settle at transient shift = 0!
			fadeShiftScene.seek(2250);
			assert.ok(Math.abs(fCirc.shiftX) < 1e-5, `fCirc must settle at shiftX=0 (got ${fCirc.shiftX})`);
			assert.ok(Math.abs(fPreShifted.shiftX) < 1e-5, `fPreShifted must settle at shiftX=0 (got ${fPreShifted.shiftX})`);

			// Verify forward === backward === direct across fadeOut/wait/fadeIn boundary
			const probeTimes = [0, 250, 500, 940, 960, 985, 1100, 1260, 1650, 2250];
			const fwdStates = [];
			for (const t of probeTimes) {
				fadeShiftScene.seek(t);
				fwdStates.push([fCirc.presence, fCirc.center()[0], fPreShifted.presence, fPreShifted.shiftX, fNoShiftArg.shiftX]);
			}
			for (let i = probeTimes.length - 1; i >= 0; i--) {
				fadeShiftScene.seek(probeTimes[i]);
				const cur = [fCirc.presence, fCirc.center()[0], fPreShifted.presence, fPreShifted.shiftX, fNoShiftArg.shiftX];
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
			const sfF2 = new engine.Formula(compileLatexFormula(String.raw`x^2`), { presence: 0 }).moveTo([2, 0, 0]);
			sfMatchScene.add(sfF1, sfF2).beat('sfm');
			sfMatchScene.play(engine.transformMatching(sfF1, sfF2, { runTime: 1.0, rateFunc: engine.linear }));
			sfMatchScene.build();
			sfMatchScene.seek(460); // midpoint of [0, 0.92] morph window -> u = 0.5 -> anchor X = 0!
			const grpAnchor = sfF1.activeScreenAnchor();
			const partAnchor = sfF1.parts[0].activeScreenAnchor();
			assert.ok(
				grpAnchor &&
					partAnchor &&
					Math.abs(grpAnchor[0]) < 1e-2 &&
					Math.abs(grpAnchor[0] - partAnchor[0]) < 1e-5,
				`Formula and glyph Curve must share interpolated screenFacing anchor at u=0.5 (formula=${grpAnchor}, part=${partAnchor})`
			);

			// 5. parseGlyphPath2D with trailing number after Z terminates cleanly instead of hanging
			const { parseGlyphPath2D } = await vite.ssrLoadModule('/src/lib/vite-formula-plugin.ts');
			const zContours = parseGlyphPath2D('M 0 0 L 10 0 L 10 10 Z 5 5');
			assert.equal(zContours.length, 1, 'parseGlyphPath2D must terminate on trailing numbers after Z');

			// 6. tinkerReservedRectPx on place: 'bottom' reserves 2 rows for 4 standard controls and 3 rows only with wide select
			const rect4Std = scrollPhases.tinkerReservedRectPx(1280, 720, 'bottom', 4, true, false);
			const rect4Wide = scrollPhases.tinkerReservedRectPx(1280, 720, 'bottom', 4, true, true);
			assert.equal(
				rect4Wide.bottom - rect4Wide.top - (rect4Std.bottom - rect4Std.top),
				32,
				`4 standard controls on bottom place must reserve 2 rows (32px shorter than wide-select 3 rows): std=${rect4Std.bottom - rect4Std.top}, wide=${rect4Wide.bottom - rect4Wide.top}`
			);
		}

		// 11R. Full 52-file review regression suite (#1–#11 + smaller bugs)
		{
			// #1. `.deck` redeclares all `--role-*` CSS custom properties so paperMix > 0 updates HTML/SVG roles
			const deckSrc = fs.readFileSync(path.join(root, 'src/lib/ui/Deck.svelte'), 'utf8');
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
				assert.ok(deckSrc.includes(roleVar), `Deck.svelte .deck must redeclare ${roleVar} for paperMix inheritance`);
			}

			// #3. Window ending before 1 inside play(..., { runTime }) preserves full step duration
			const winScene = new engine.Scene({ title: 'WindowStepDuration' });
			const winPt = new engine.Point([0, 0, 0]);
			const winPt2 = new engine.Point([1, 0, 0]);
			winScene.add(winPt, winPt2).beat('w1');
			winScene.play(engine.fadeIn(winPt, { window: [0, 0.5] }), { runTime: 2 });
			winScene.play(engine.fadeIn(winPt2, { runTime: 0.5 }));
			winScene.build();
			assert.equal(winScene.durationMs, 2500, 'window:[0,0.5] inside { runTime: 2 } must advance cursor by 2000ms');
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
			assert.ok(rfCurve.drawEnd < 0.35, `play(draw, { rateFunc: rushInto }) must override default smooth (got ${rfCurve.drawEnd})`);
			rfScene.seek(1460); // midpoint of erase.stroke (0.92s) -> rushInto(0.5) = 0.25 -> drawEnd = 0.75
			assert.ok(rfErase.drawEnd > 0.65, `play(erase, { rateFunc: rushInto }) must override default smooth (got ${rfErase.drawEnd})`);
			rfScene.seek(2360); // midpoint of write.trace ([0, 0.72]) -> rushInto(0.5) = 0.25
			assert.ok(rfFormula.parts[0].drawEnd < 0.35, `play(write, { rateFunc: rushInto }) must override default smooth (got ${rfFormula.parts[0].drawEnd})`);
			rfScene.seek(3125); // t = 0.125 of return-wave(linear): wave = 0.25 -> scale = 1.25 (vs smooth(0.25)=0.076)
			assert.ok(Math.abs(rfPulse.scale - 1.25) < 1e-3, `play(pulse, { rateFunc: linear }) must shape return wave with linear (got ${rfPulse.scale})`);
			rfScene.seek(3500); // peak t = 0.5 -> scale = 2.0
			assert.ok(Math.abs(rfPulse.scale - 2.0) < 1e-3, `play(pulse, { rateFunc: linear }) must peak at 2.0 (got ${rfPulse.scale})`);
			rfScene.seek(4000); // end t = 1.0 -> must return to base scale 1.0!
			assert.ok(Math.abs(rfPulse.scale - 1.0) < 1e-5, `play(pulse, { rateFunc: linear }) must return to base scale 1.0 (got ${rfPulse.scale})`);
			rfScene.seek(4500); // midpoint of rushInto flash: 0.25 != linear 0.5
			assert.ok(rfFlash.flashProgress < 0.35, `play(flash, { rateFunc: rushInto }) must override default linear (got ${rfFlash.flashProgress})`);

			// #5. svgPathPoints('M0 0 10 10 20 0Z') handles implicit linetos after M
			const implicitTri = engine.svgPathPoints('M0 0 10 10 20 0Z');
			assert.ok(
				Array.isArray(implicitTri) && implicitTri.length === 1 && implicitTri[0].points.length >= 4 && implicitTri[0].closed,
				`svgPathPoints('M0 0 10 10 20 0Z') must return a closed triangle PathPiece, got ${JSON.stringify(implicitTri)}`
			);

			// #6 & #7. Brace respects Group transforms & moveTo, exposes 'tip'/'cusp', Arrow exposes 'start'/'base', unknown attach throws
			const br = new engine.Brace([-1, 0, 0], [1, 0, 0], engine.DOWN, { presence: 1 });
			const brGrp = new engine.Group(br).shift([3, 2, 0]);
			assert.ok(Math.abs(br.center()[0] - 3) < 1e-5 && Math.abs(br.center()[1] - 2) < 1e-5, `Brace inside shifted Group must move to (3,2), got ${br.center()}`);
			const tipPt = br.resolveAttach('tip');
			const cuspPt = br.resolveAttach('cusp');
			assert.deepEqual(tipPt, cuspPt, `Brace 'tip' and 'cusp' attach points must match`);
			assert.ok(Math.abs(tipPt[0] - 3) < 1e-5 && tipPt[1] < 1.75, `Brace 'tip' inside shifted Group must sit below (3,2), got ${tipPt}`);
			brGrp.moveTo([0, 0, 0]);
			br.moveTo([-2, -1, 0]);
			assert.ok(Math.abs(br.center()[0] - -2) < 1e-5 && Math.abs(br.center()[1] - -1) < 1e-5, `Brace.moveTo([-2,-1,0]) must work, got ${br.center()}`);

			const arr = new engine.Arrow([-1, 0, 0], [2, 0, 0]);
			assert.deepEqual(arr.resolveAttach('start'), [-1, 0, 0]);
			assert.deepEqual(arr.resolveAttach('base'), [-1, 0, 0]);
			assert.throws(() => br.resolveAttach('nonexistent-anchor'), /Unknown attach point "nonexistent-anchor"/);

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
				sliced.length === 2 && Math.abs(sliced[0][0]) < 1e-5 && Math.abs(sliced[1][0] - 5) < 1e-4,
				`visiblePieces() at drawEnd=0.25 on uneven polyline must end cleanly at x=5 without overshooting to x=10: got ${JSON.stringify(sliced)}`
			);

			// #10. Warped Curve morph bridge after restore() does not double-apply warpFn
			const warpBridgeScene = new engine.Scene({ title: 'WarpBridgeNoDouble' });
			const wCurve = new engine.Line([-1, 1, 0], [1, 1, 0]).warp(([x, y, z]) => [x, y * 2, z]);
			warpBridgeScene.add(wCurve).beat('wb');
			wCurve.saveState();
			warpBridgeScene.play(engine.morph(wCurve, () => engine.linePoints([-1, 2, 0], [1, 2, 0]), { runTime: 0.5 }));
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
			arcSurfScene.play(engine.morph(arcSurf, () => engine.sphereGrid(1, 6, 6), { arcAngle: 0.8, runTime: 1, rateFunc: engine.linear }));
			arcSurfScene.build();
			arcSurfScene.seek(990);
			const preJumpZ = arcSurf.currentGrid()[0][0][2];
			arcSurfScene.seek(1000);
			const endZ = arcSurf.currentGrid()[0][0][2];
			assert.ok(Math.abs(endZ - preJumpZ) < 0.05, `Surface arc morph with depth must not jump at end: 990ms=${preJumpZ}, 1000ms=${endZ}`);

			// Smaller bugs: weight: 0 gets minimum span, resolveScrollStep state machine, post-build guard,
			// memoized dualPolyhedron, reparented Group pivot invalidation, Axes yMax <= 0, combined activeClipPlanes
			const wZeroTable = scrollPhases.buildScrollPhaseTable(
				[
					{ id: 'z', index: 0, weight: 0, startMs: 0, settledMs: 2000, endMs: 2000, hasTinker: false },
					{ id: 'd', index: 1, weight: 1, startMs: 2000, settledMs: 4000, endMs: 4000, hasTinker: false }
				],
				1280,
				720
			);
			assert.ok(
				wZeroTable.rows[0].animEndY - wZeroTable.rows[0].animStartY <
					wZeroTable.rows[1].animEndY - wZeroTable.rows[1].animStartY,
				`weight: 0 must produce shorter animSpanPx than weight: 1`
			);

			// resolveScrollStep Tinker enter -> unwind -> clear state machine
			let tkBeat = null;
			let stepRes = scrollPhases.resolveScrollStep(desktopTable, (row1.animStartY + row1.animEndY) * 0.5, tkBeat);
			assert.equal(stepRes.activeTinkerBeat, null, 'Before entering Tinker, activeTinkerBeat stays null');
			stepRes = scrollPhases.resolveScrollStep(desktopTable, (row1.tinkerStartY + row1.tinkerEndY) * 0.5, stepRes.activeTinkerBeat);
			assert.equal(stepRes.activeTinkerBeat, 1, 'Entering Tinker sets activeTinkerBeat = 1');
			stepRes = scrollPhases.resolveScrollStep(desktopTable, desktopTable.rows[2].cardStartY + 60, stepRes.activeTinkerBeat);
			assert.equal(stepRes.activeTinkerBeat, 1, 'Inside 150px unwind, activeTinkerBeat stays 1');
			stepRes = scrollPhases.resolveScrollStep(desktopTable, desktopTable.rows[2].cardStartY + 180, stepRes.activeTinkerBeat);
			assert.equal(stepRes.activeTinkerBeat, null, 'Past 150px unwind, activeTinkerBeat clears to null');

			// Post-build mutation guard
			const builtScene = new engine.Scene({ title: 'BuiltGuard' });
			builtScene.beat('b1').wait(0.2).build();
			assert.throws(() => builtScene.add(new engine.Point()), /after scene\.build\(\)/);
			assert.throws(() => builtScene.beat('b2'), /after scene\.build\(\)/);
			assert.throws(() => builtScene.play(engine.fadeIn(new engine.Point())), /after scene\.build\(\)/);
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
			assert.equal(oldGrp.localPivot[0], -2, 'Reparenting child must invalidate old Group cached pivot');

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
			assert.equal(innerClipCirc.activeClipPlanes.length, 2, 'Child and Group clipPlanes must combine');

			// 11S. Round-2 regression guards (New Bugs #1-#8 + carry-over items)
			{
				const compileLatexFormula = formulaPluginMod.compileLatexFormula;

				// New #1: pulse(), indicate(), and wiggle() return to exact baseline even with monotonic rateFunc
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
				assert.ok(Math.abs(pCirc.scale - 1.5) < 1e-4, `pulse(1.5) with rushInto must peak at 1.5, got ${pCirc.scale}`);
				assert.ok(Math.abs(iCirc.scale - 1.4) < 1e-4, `indicate(1.4) with rushInto must peak at 1.4, got ${iCirc.scale}`);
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
				assert.ok(Math.abs(pCirc.scale - 1) < 1e-6, `pulse with smooth/rushInto must return to scale 1, got ${pCirc.scale}`);
				assert.ok(Math.abs(iCirc.scale - 1) < 1e-6, `indicate with rushInto must return to scale 1, got ${iCirc.scale}`);
				assert.deepEqual(
					iCirc.resolveColor((r) => detPalette[r]),
					detPalette.secondary,
					'indicate must restore secondary RGB at end'
				);
				assert.ok(
					Math.hypot(wCirc.localQuat[0], wCirc.localQuat[1], wCirc.localQuat[2]) < 1e-6,
					`wiggle with rushInto must return to identity rotation, got ${wCirc.localQuat}`
				);

				// New #2: Point supports orbital rotate(), wiggle(), setIdleRotation(), and reactive `at` rotation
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
					Math.hypot(orbitPt.worldPoint[0] - 0, orbitPt.worldPoint[1] - 2, orbitPt.worldPoint[2]) < 1e-4,
					`rotate(Point([2,0,0]), PI/2, { about: ORIGIN }) must land at [0,2,0], got ${orbitPt.worldPoint}`
				);
				assert.ok(
					Math.hypot(atPt.worldPoint[0] - -3, atPt.worldPoint[1] - 0, atPt.worldPoint[2]) < 1e-4,
					`rotate(Point({ at: () => [0,3,0] }), PI/2, { about: ORIGIN }) must land at [-3,0,0], got ${atPt.worldPoint}`
				);

				// New #3: seek() resets general onIdle mutations (e.g. opacity) AND lets timeline tweens win (even past completed tweens!)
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
				assert.ok(idleShape.opacity < 0.8, `onIdle must mutate opacity during idle, got ${idleShape.opacity}`);
				idleScene.seek(50); // intra-beat timeline seek clears onIdle and applies tween at 50ms
				idleScene.seek(0);
				assert.ok(Math.abs(idleShape.opacity - 1) < 1e-6, `seek(0) must clear general onIdle opacity mutation, got ${idleShape.opacity}`);
				idleScene.seek(1000);
				for (let k = 0; k <= 10; k++) idleScene.tickIdle(k * 0.15);
				idleScene.seek(1200); // forward seek past already-completed opacity tween [0..1000]!
				assert.ok(Math.abs(idleShape.opacity - 0.4) < 1e-5, `Forward seek past completed tween after onIdle must preserve 0.4, got ${idleShape.opacity}`);

				// New #4: Shape-bound Line, Arrow, Brace, and AngleArc inside a warped Group are warped ONCE, not twice
				const warpPtA = new engine.Point([0, 0, 0]);
				const warpPtB = new engine.Point([1, 0, 0]);
				const warpPtC = new engine.Point([0, 1, 0]);
				const warpLine = new engine.Line(warpPtA, warpPtB);
				const warpArrow = new engine.Arrow(warpPtA, warpPtB);
				const warpBrace = new engine.Brace(warpPtA, warpPtB, engine.DOWN);
				const warpAngle = new engine.AngleArc(warpPtA, warpPtB, warpPtC, { radius: 0.4 });
				const warpedGrp = new engine.Group(warpPtA, warpPtB, warpPtC, warpLine, warpArrow, warpBrace, warpAngle);
				warpedGrp.warp(([x, y, z]) => [x * 2, y, z]);
				assert.ok(Math.abs(warpPtB.worldPoint[0] - 2) < 1e-5, `Warped Point x must be 2, got ${warpPtB.worldPoint[0]}`);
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
				const warpAxes = new engine.Axes({ xRange: [0, 4], yRange: [0, 2], origin: [0, 0, 0], xLength: 4, yLength: 2 });
				const warpNL = new engine.NumberLine({ range: [-2, 2], length: 4 });
				const warpCoordGrp = new engine.Group(warpAxes, warpNL).warp(([x, y, z]) => [
					x * 2 + 0.15 * Math.sin(y),
					y * 1.5,
					z
				]);
				const axStagePt = warpAxes.toStage([2.5, 1.2, 0]);
				const axRoundTrip = warpAxes.fromStage(axStagePt);
				assert.ok(
					Math.hypot(axRoundTrip[0] - 2.5, axRoundTrip[1] - 1.2) < 1e-6 && warpCoordGrp.children.length === 2,
					`Axes.fromStage(toStage([2.5, 1.2])) inside nonlinearly warped Group must round-trip cleanly, got ${axRoundTrip}`
				);
				const nlStagePt = warpNL.toStage([1.25, 0, 0]);
				const nlRoundTrip = warpNL.fromStage(nlStagePt);
				assert.ok(
					Math.abs(nlRoundTrip[0] - 1.25) < 1e-6,
					`NumberLine.fromStage(toStage([1.25])) inside warped Group must round-trip cleanly, got ${nlRoundTrip}`
				);

				// New #5: Compile-time state cache sees moveAlong's start-point snap AND seeking before step restores pre-step position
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

				// New #7 & Carry-over #7: write() reuse throws; undocumented {{...}} shorthand no longer mangles nested braces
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

				// New #8: Zero-length rotation axis throws across math & motion verbs
				assert.throws(() => engine.rotatePoint3D([1, 0, 0], [0, 0, 0], 1), /non-zero/i);
				assert.throws(() => engine.quatFromAxisAngle([0, 0, 0], 1), /non-zero/i);
				assert.throws(() => engine.rotate(new engine.Circle(1), 1, { axis: [0, 0, 0] }), /non-zero/i);
				assert.throws(() => engine.wiggle(new engine.Circle(1), { axis: [0, 0, 0] }), /non-zero/i);

				// Carry-over #22: Non-linear FNV-1a Curve cache invalidates when opposing vertex shifts sum to 0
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

				// Carry-over #24: Curve triangulation handles >20 inner holes without dropping triangles
				const bigOuter = engine.circlePoints(5, [0, 0, 0], 0, 48).points;
				const manyHoles = Array.from({ length: 22 }, (_, idx) => {
					const r = idx < 8 ? 1.5 : 3.2;
					const a = ((idx < 8 ? idx : idx - 8) * engine.TAU) / (idx < 8 ? 8 : 14);
					const cx = Math.cos(a) * r;
					const cy = Math.sin(a) * r;
					return engine.circlePoints(0.22, [cx, cy, 0], 0, 16).points;
				});
				const multiHoleTris = engine.triangulateCurvePieces([bigOuter, ...manyHoles]);
				assert.ok(multiHoleTris.length > 200, `triangulateCurvePieces with 22 holes must return full mesh (${multiHoleTris.length} tris)`);

				// Carry-over #26: Curve morph preserves mixed [closed, open] per-piece flags across an actual restore() -> morph() bridge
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
					mixedCurve.forms.length === 4 &&
						Math.hypot(openPiece[0][0] - openPiece.at(-1)[0], openPiece[0][1] - openPiece.at(-1)[1]) > 1.5,
					`Open piece in mixed [closed, open] bridge morph must stay open: forms=${mixedCurve.forms.length}, start=${openPiece[0]}, end=${openPiece.at(-1)}`
				);

				// Carry-over #14 & #17: SpaceGrid scales x-tip with span & shift; VectorField transforms cleanly inside Group
				const sg2 = new engine.SpaceGrid({ span: 2 }).shift([5, 0, 0]);
				const xTip = sg2.resolveAttach('x-tip');
				const expectedXTip = 5 + 2 * 0.95 + 0.105 * (2 / 3.8);
				assert.ok(
					Math.abs(xTip[0] - expectedXTip) < 1e-5 && Math.abs(xTip[1]) < 1e-6,
					`SpaceGrid({ span: 2 }).shift([5,0,0]) x-tip must equal ${expectedXTip}, got ${xTip}`
				);
				const vf = new engine.VectorField(([x, y]) => [1, 0, 0 * (x + y)], {
					xRange: [-1, 1],
					yRange: [0, 0],
					step: 2
				});
				const vfGrp = new engine.Group(vf).shift([10, 0, 0]);
				assert.ok(
					vfGrp.children.length === 1 && Math.abs(vf.center()[0] - 10) < 1e-3,
					`VectorField inside shifted Group must shift arrows cleanly to x=10, got ${vf.center()}`
				);

				// Carry-over #40: Param.tinker preserves fractional unwind weight (0 < tinkerWeight < 1)
				const unwParam = new engine.Param(1, { min: 0, max: 10 });
				unwParam.tinker(5);
				unwParam.tinkerWeight = 0.4;
				unwParam.tinker(6);
				assert.ok(Math.abs(unwParam.tinkerWeight - 0.4) < 1e-6, `Param.tinker during fractional unwind must preserve tinkerWeight=0.4, got ${unwParam.tinkerWeight}`);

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
					Math.hypot(sgOriginAfter[0] - 2, sgOriginAfter[1] - -2) < 1e-5 &&
						Math.abs(sgXTipAfter[0] - 2) < 1e-5 &&
						Math.abs(sgXTipAfter[1] - (-2 + 2 * 0.95 + 0.105 * (2 / 3.8))) < 1e-5,
					`SpaceGrid orbital rotate({ about: [2,0,0] }) must keep transformPoint(ORIGIN)=${sgOriginAfter} & x-tip=${sgXTipAfter} aligned`
				);

				// glyph-path parser: uppercase E exponents, non-M command after Z, and SVG A elliptical arcs (spaced & compressed flags)
				const expContours = glyphPathMod.parseGlyphPath2D('M0 0L1E2 1E-3L100 50Z');
				assert.equal(expContours.length, 1);
				assert.ok(Math.abs(expContours[0][1][0] - 100) < 1e-4, `Uppercase 1E2 must parse as 100, got ${expContours[0][1][0]}`);
				const postZContours = glyphPathMod.parseGlyphPath2D('M0 0L10 0L10 10Z L20 20L30 20Z');
				assert.equal(postZContours.length, 2, `L command directly after Z must start a second contour, got ${postZContours.length}`);
				const arcContours = glyphPathMod.parseGlyphPath2D('M10 0A10 10 0 1 1 -10 0A10 10 0 1110 0Z');
				assert.ok(arcContours.length === 1 && arcContours[0].length >= 12, `SVG A elliptical arcs (including compressed 1110 flags) must subdivide into smooth circle points, got ${arcContours[0]?.length}`);

				// 11T. Round-3 + Adversarial Diff Auditor regression guards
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
					Math.abs(wpDot.worldPoint[0] - 4) < 1e-4 && wpGrp.children.length === 1,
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
					Math.abs(inLine.pointAt(1)[0] - 2) < 1e-4 && crossWarpGrp.children.length === 1,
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
					Math.abs(repSrc.center()[0] - 3) < 0.05 && Math.abs(repSrc.bounds().width - 2) < 0.08,
					`replace(warpedSrc, unwarpedDst) at 910ms must approach [3,0,0] width 2 cleanly without double-warp, got center=${repSrc.center()}, w=${repSrc.bounds().width}`
				);

				// Cubic warp inversion accuracy (`x + x^3 = 10`)
				const cubicAxes = new engine.Axes({ xRange: [0, 5], yRange: [0, 2], origin: [0, 0, 0], xLength: 5, yLength: 2 }).warp(
					([x, y, z]) => [x + x * x * x, y, z]
				);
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
				assert.equal(dlyScene.durationMs, 1000, `play(..., { delay: 0.5 }, { runTime: 1 }) must scale into 1000ms total, got ${dlyScene.durationMs}`);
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
					Math.hypot(riderPt.worldPoint[0] - 4, riderPt.worldPoint[1] - 2) < 1e-5 && riderGrp.children.length === 1,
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
					Math.hypot(restBox.center()[0], restBox.center()[1]) < 1e-4 && Math.abs(restBox.scale - 1) < 1e-5,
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

				// 7. Scene.seek() runs onIdle(0, 0) AFTER updating Params at ms & resets wallTimeSec = 0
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
				assert.ok(idleParamScene.wallTimeSec > 0);
				idleParamScene.seek(1000);
				assert.equal(idleParamScene.wallTimeSec, 0, 'seek() must reset wallTimeSec to 0');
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
				fcSceneA.add(fcDotA).beat('fc').play(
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
					return sum + 0.5 * Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]));
				}, 0);
				assert.ok(
					triArea2D > Math.PI * 4 + Math.PI * 1.44 - 0.8,
					`Partially overlapping loops must both triangulate as filled exteriors (sum area ~17.0), got ${triArea2D}`
				);

				const teardropContours = glyphPathMod.parseGlyphPath2D('M 0 0 C 0 500 500 500 0 0 Z');
				assert.ok(
					teardropContours.length === 1 && teardropContours[0].length >= 8,
					`Closed single-cubic loop (p0 === p3) must subdivide instead of collapsing, got ${JSON.stringify(teardropContours)}`
				);
				assert.throws(
					() => compileLatexFormula(String.raw`\text{Poincaré}`),
					/unvectorized <text> glyph/i
				);

				// 11U. First-time review verified fixes:
				// (a) #1: Earlier Group pulse() steps keep their own step-start pivot after later child moves + pulses
				{
					const gpScene = new engine.Scene({ title: 'GroupMultiPulsePivot' });
					const pLeft = new engine.Point([0, 0, 0]);
					const pRight = new engine.Point([1, 0, 0]);
					const grp = new engine.Group(pLeft, pRight);
					gpScene.add(grp);
					gpScene.beat('b1').play(engine.pulse(grp, 2, { runTime: 1, rateFunc: engine.thereAndBack }));
					gpScene.beat('b2').play(pRight.animate.moveTo([5, 0, 0], { runTime: 1 }));
					gpScene.beat('b3').play(engine.pulse(grp, 2, { runTime: 1, rateFunc: engine.thereAndBack }));
					gpScene.build();
					gpScene.seek(2500); // peak of Beat 3 pulse (live center [2.5, 0, 0])
					assert.ok(
						Math.abs((pLeft.worldPoint[0] + pRight.worldPoint[0]) * 0.5 - 2.5) < 1e-4,
						`Beat 3 pulse must scale around [2.5,0,0], got [${pLeft.worldPoint[0]}, ${pRight.worldPoint[0]}]`
					);
					gpScene.seek(500); // scrub back to peak of Beat 1 pulse (original center [0.5, 0, 0]!)
					assert.ok(
						Math.abs(pLeft.worldPoint[0] - -0.5) < 1e-4 && Math.abs(pRight.worldPoint[0] - 1.5) < 1e-4,
						`Scrubbing back to Beat 1 pulse must still scale around [0.5,0,0] ([-0.5, +1.5]), got [${pLeft.worldPoint[0]}, ${pRight.worldPoint[0]}]`
					);
				}

				// (b) #2: Shared Param resets on direct beat jump by default, and carries over when carryOver: true
				{
					const coScene = new engine.Scene({ title: 'CarryOverChoice' });
					const pClean = new engine.Param(0.2, { min: 0, max: 1 });
					const pCarry = new engine.Param(0.2, { min: 0, max: 1 });
					const d = new engine.Point([0, 0, 0]);
					coScene.add(d);
					coScene.beat('a').wait(0.5);
					coScene.beat('b').wait(0.5);
					storyLib.defineStory({
						title: 'CarryStory',
						scene: coScene,
						beats: [
							{
								id: 'a',
								prose: 'A',
								tinker: [
									{ kind: 'slider', param: pClean, target: d },
									{ kind: 'slider', param: pCarry, target: d }
								]
							},
							{
								id: 'b',
								prose: 'B',
								tinker: [
									{ kind: 'slider', param: pClean, target: d },
									{ kind: 'slider', param: pCarry, target: d, carryOver: true }
								]
							}
						]
					});
					coScene.build();
					coScene.applyBeatParams(0, 1);
					pClean.tinker(0.9);
					pCarry.tinker(0.9);
					coScene.applyBeatParams(1, 1); // direct jump Beat 0 -> Beat 1
					assert.ok(Math.abs(pClean.value - 0.2) < 1e-5, `Default carryOver=false must reset on direct jump, got ${pClean.value}`);
					assert.ok(Math.abs(pCarry.value - 0.9) < 1e-5, `Explicit carryOver=true must preserve override, got ${pCarry.value}`);
				}

				// (c) #3: frameCamera + growFrom inside play() is 100% argument-order independent
				{
					const ordA = new engine.Scene({ title: 'OrderA' });
					const boxA = new engine.Rectangle(3, 2, { presence: 0 });
					ordA.add(boxA).beat('a').play(
						ordA.frameCamera(boxA, { runTime: 1 }),
						engine.growFrom(boxA, engine.ORIGIN, { runTime: 1 })
					);
					ordA.build();
					ordA.seek(1000);

					const ordB = new engine.Scene({ title: 'OrderB' });
					const boxB = new engine.Rectangle(3, 2, { presence: 0 });
					ordB.add(boxB).beat('b').play(
						engine.growFrom(boxB, engine.ORIGIN, { runTime: 1 }),
						ordB.frameCamera(boxB, { runTime: 1 })
					);
					ordB.build();
					ordB.seek(1000);
					assert.ok(
						Math.abs(ordA.camera.zoom - ordB.camera.zoom) < 1e-5 && ordB.camera.zoom < 3.0,
						`frameCamera zoom must be identical regardless of play() arg order: A=${ordA.camera.zoom}, B=${ordB.camera.zoom}`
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
						Math.abs(maRev.camera.x - 4) < 0.05 && Math.abs(maRev.camera.y - 3) < 0.05,
						`frameCamera before moveAlong must still frame moveAlong start [4,3]: got [${maRev.camera.x}, ${maRev.camera.y}]`
					);
				}

				// (d) #4 & #7: Actor.fromSVG preserves relative part sizes/positions & Actor.joint supports nested parent
				{
					const pc = engine.Actor.fromSVG('DesktopPC', {
						screen: { d: 'M -10 -12 L 10 -12 L 10 0 L -10 0 Z', role: 'secondary' },
						stand: { d: 'M -3 0 L 3 0 L 5 4 L -5 4 Z', role: 'muted' }
					});
					const scrB = pc.part('screen').bounds();
					const stdB = pc.part('stand').bounds();
					assert.ok(
						scrB.width > stdB.width * 1.8 && scrB.center[1] > stdB.center[1],
						`Actor.fromSVG must preserve shared proportions & vertical layout: screen=${JSON.stringify(scrB)}, stand=${JSON.stringify(stdB)}`
					);

					const armRig = new engine.Actor({ name: 'ArmRig' });
					const upper = new engine.Line([0, 0, 0], [1, 0, 0]);
					const fore = new engine.Line([1, 0, 0], [2, 0, 0]);
					const shoulder = armRig.joint('shoulder', [0, 0, 0], upper);
					const elbow = armRig.joint('elbow', [1, 0, 0], fore, { parent: shoulder });
					const rigScene = new engine.Scene({ title: 'NestedJoints' });
					rigScene.add(armRig).beat('j').play(engine.rotate(shoulder, engine.PI / 2, { runTime: 1 }));
					rigScene.build();
					rigScene.seek(1000);
					assert.equal(elbow.parent, shoulder);
					assert.ok(
						Math.hypot(armRig.resolveAttach('elbow')[0] - 0, armRig.resolveAttach('elbow')[1] - 1) < 1e-4 &&
							Math.abs(fore.bounds().max[1] - 2) < 1e-3,
						`Rotating shoulder by PI/2 must carry nested elbow to [0,1,0] and forearm tip to y=2, got elbow=${armRig.resolveAttach('elbow')}, foreMaxY=${fore.bounds().max[1]}`
					);
				}

				// (e) #5 & #6: MathJax macro isolation across formulas & \tag{} empty-glyph error
				{
					const withMacro = compileLatexFormula(String.raw`\newcommand{\tkLeakTest}{x^2}\tkLeakTest`);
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

				// (f) #11 & settable cardless beat: seek(NaN), frameCamera([]), samples=1, hasCard: false
				{
					const gScene = new engine.Scene({ title: 'EdgeGuards' });
					gScene.beat('g').wait(0.5);
					gScene.build();
					assert.throws(() => gScene.seek(Number.NaN), /finite timestamp/i);
					assert.throws(() => gScene.frameCamera([]), /at least one target/i);
					const minCirc = engine.circlePoints(1, engine.ORIGIN, 0, 1);
					assert.ok(minCirc.points.length === 2 && minCirc.points.every((p) => p.every(Number.isFinite)));

					const cardlessTable = scrollPhases.buildScrollPhaseTable(
						[
							{ id: 'b0', index: 0, weight: 1, startMs: 0, settledMs: 500, endMs: 1000, hasCard: false, hasTinker: false },
							{ id: 'b1', index: 1, weight: 1, startMs: 1000, settledMs: 1500, endMs: 2000, hasCard: false, hasTinker: true }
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
			}
		}

		console.log(
			'✓ NYT scroll-phase table, overlapping 150px unwind, 920px resize, Tinker scope (1280x720 & 390x844) & a11y verified'
		);
	}
} finally {
	await vite.close();
}
