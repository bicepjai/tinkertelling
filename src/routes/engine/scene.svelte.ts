/**
 * Tinkertelling Engine Showcase (`/engine`):
 *
 * Exercises 100% of exported Engine classes, pure geometry generators, placement methods,
 * rate functions, `Param` controls, and Anime.js v4 motion verbs along one unbroken
 * `role: 'accent'` protagonist:
 *   Point -> Line -> Box -> Axis Plot -> Flat Sheet -> Saddle -> Rolled Cylinder
 *         -> Closed Torus -> Unwind to Flat Sheet -> Hinged Fold into Platonic Polyhedron.
 */
import {
	Actor,
	AngleArc,
	Arrow,
	Axes,
	BendingArc,
	Brace,
	Circle,
	Curve,
	DOWN,
	Formula,
	Group,
	Line,
	LiveNumber,
	NumberLine,
	PI,
	PLATONIC_SOLIDS,
	Param,
	Point,
	Polygon,
	RIGHT,
	ROLE_PRESETS,
	Rectangle,
	RegularPolygon,
	Scene,
	Solid,
	SpaceGrid,
	Surface,
	Trail,
	UP,
	VectorField,
	boundsFromPoints,
	circlePoints,
	clamp,
	doubleSmooth,
	draw,
	drawThenFill,
	dualPolyhedron,
	erase,
	fadeIn,
	fadeOut,
	flash,
	growFrom,
	indicate,
	lerp,
	linear,
	morph,
	moveAlong,
	parallel,
	planeGrid,
	polygonPoints,
	pulse,
	rectanglePoints,
	regularPolygonPoints,
	recolor,
	replace,
	restore,
	rotate,
	rushFrom,
	rushInto,
	sequence,
	setWireframe,
	smooth,
	stagger,
	svgPathPoints,
	sweptTubeGrid,
	thereAndBack,
	transformMatching,
	wiggle,
	write,
	type PathPiece,
	type PlatonicName,
	type Vec3
} from '$lib/engine';

const TUBE_LEN = 6.2;
export const MAJOR_R = TUBE_LEN / (Math.PI * 2);
const GRID_N = 36;

const SOLID_NAMES: readonly PlatonicName[] = [
	'Tetrahedron',
	'Cube',
	'Octahedron',
	'Dodecahedron',
	'Icosahedron'
];

export function createEngineShowcase() {
	const scene = new Scene({
		title: 'Tinkertelling Engine Walkthrough',
		frameWidth: 7.6,
		frameHeight: 7.2,
		camera: { yaw: 0, pitch: 0, zoom: 1 },
		defaults: { runTime: 0.9, ease: smooth },
		roles: {
			violet: ROLE_PRESETS.violet
		}
	});

	// ---- First-Class Parameters (`Param`) ----

	const paperMix = new Param(0, { label: 'Drafting paper theme', min: 0, max: 1, step: 1 });
	const axesGrid = new Param(1, { label: '3D reference axes', min: 0, max: 1, step: 1 });

	const halfSpan = new Param(1.9, {
		label: 'Half-span L',
		min: 0.8,
		max: 2.5,
		step: 0.05
	});
	const bend = new Param(0, { label: 'Curvature bend', min: 0, max: 1, step: 0.01 });
	const polySides = new Param(4, { label: 'Closed loop form', min: 3, max: 28, step: 1 });
	const probeX = new Param(1.2, { label: 'Sample radius r', min: 0.35, max: 2.2, step: 0.05 });
	const sheetWidth = new Param(3.1, {
		label: 'Sheet width W',
		min: 1.4,
		max: 3.8,
		step: 0.05
	});
	const curvatureK = new Param(0.42, {
		label: 'Gaussian warp k',
		min: -0.65,
		max: 0.65,
		step: 0.02
	});
	const minorRadius = new Param(0.62, {
		label: 'Meridian radius r',
		min: 0.28,
		max: 0.9,
		step: 0.01
	});
	const extrusion = new Param(TUBE_LEN, {
		label: 'Extrusion length',
		min: 2.0,
		max: TUBE_LEN,
		step: 0.1
	});
	const ringCurl = new Param(0, { label: 'Torus closure', min: 0, max: 1, step: 0.01 });
	const sliceOffset = new Param(2.8, {
		label: 'Section plane x',
		min: -1.4,
		max: 2.8,
		step: 0.05
	});
	const solidChoice = new Param(1, { label: 'Platonic solid', min: 0, max: 4, step: 1 });
	const showDual = new Param(0, { label: 'Dual polyhedron', min: 0, max: 1, step: 1 });
	const faceExplode = new Param(0, { label: 'Explode faces', min: 0, max: 0.9, step: 0.02 });
	const solidFold = new Param(-1, { label: 'Polyhedron fold', min: -1, max: 1, step: 0.01 });

	// ---- Stage Objects (Protagonist stays `role: 'accent'` from Beat 1 through Beat 9) ----

	const spaceGrid = new SpaceGrid({
		span: 1.08,
		presence: 0,
		fade: () => axesGrid.value
	});

	const leftEnd: Point = new Point([0, 0, 0], {
		name: 'PointA',
		role: 'accent',
		radius: 8,
		ring: true,
		at: (): Vec3 => [(leftEnd.x + leftEnd.shiftX) * (halfSpan.value / 1.9 - 1), 0, 0]
	});
	const rightEnd = new Point([0, 0, 0], {
		name: 'PointB',
		role: 'accent',
		radius: 7.5,
		presence: 0,
		at: () => [halfSpan.value, 0, 0]
	});
	const leftPos = (): Vec3 => leftEnd.worldPoint;
	const rightPos = (): Vec3 => rightEnd.worldPoint;

	const primaryCurve = new BendingArc(leftPos, rightPos, () => bend.value, {
		name: 'PrimaryCurve',
		role: 'accent',
		strokeWidth: 4,
		presence: 0
	});

	const baselineGuide = new Line(
		() => [-halfSpan.value, -0.22, 0],
		() => [halfSpan.value, -0.22, 0],
		{
			name: 'BaselineGuide',
			role: 'muted',
			strokeWidth: 1.4,
			dashed: true,
			opacity: 0.45,
			presence: 0
		}
	);

	const spanRuler = new NumberLine({
		range: [-2, 2],
		length: 3.8,
		step: 1,
		tickSize: 0.13,
		origin: [0, -0.44, 0],
		arrows: false,
		role: 'muted',
		opacity: 0.55,
		presence: 0
	});

	const spanArrow = new Arrow(
		() => [0, 0.52, 0],
		() => [rightPos()[0], 0.52, 0],
		{
			name: 'HalfSpanArrow',
			role: 'secondary',
			strokeWidth: 2.8,
			presence: 0
		}
	);

	const spanBrace = new Brace(leftPos, rightPos, DOWN, {
		name: 'SpanBrace',
		role: 'ink',
		buffPx: 16
	});

	// Beat 3: Comparison row (`RegularPolygon`, `Rectangle`, `Polygon`, `Circle`, `Group.arrange`, `wrapAround`)
	const miniTri = new RegularPolygon(3, 0.42, {
		key: 'tri',
		role: 'positive',
		strokeWidth: 2.4,
		presence: 0
	}).fitTo({ height: 0.52 });
	const miniRect = new Rectangle(0.82, 0.52, {
		key: 'quad',
		role: 'secondary',
		strokeWidth: 2.4,
		presence: 0
	});
	const miniDiamond = new Polygon(
		[
			[0, -0.26, 0],
			[0.32, 0, 0],
			[0, 0.26, 0],
			[-0.32, 0, 0]
		],
		{
			key: 'diamond',
			role: 'tertiary',
			strokeWidth: 2.4,
			presence: 0
		}
	);
	const miniCircle = new Circle(0.26, {
		key: 'disc',
		role: 'muted',
		strokeWidth: 2.2,
		presence: 0
	});

	const comparisonRow = new Actor({
		name: 'PolygonComparisonActor',
		parts: { tri: miniTri, quad: miniRect, diamond: miniDiamond, disc: miniCircle }
	})
		.arrange(RIGHT, { buff: 0.34 })
		.nextTo([0, 1.22, 0], UP, 0.16);
	miniTri.alignTo(miniRect, DOWN);
	miniDiamond.alignTo(miniRect, DOWN);
	miniCircle.alignTo(miniRect, DOWN);

	// Keyed target row (`3-gon`, `Box (4)`, `6-gon`, `Circle`) for `transformMatching(comparisonRow, matchedRow)`
	const matchedTri = new RegularPolygon(3, 0.42, {
		key: 'tri',
		role: 'secondary',
		strokeWidth: 2.4
	}).fitTo({ height: 0.5 });
	const matchedQuad = new Rectangle(0.52, 0.52, {
		key: 'quad',
		role: 'accent',
		strokeWidth: 2.6
	});
	const matchedHex = new RegularPolygon(6, 0.27, {
		key: 'hex',
		role: 'violet',
		strokeWidth: 2.4
	});
	const matchedDisc = new Circle(0.26, {
		key: 'disc',
		role: 'positive',
		strokeWidth: 2.3
	});
	const matchedRow = new Group(matchedTri, matchedQuad, matchedHex, matchedDisc)
		.arrange(RIGHT, { buff: 0.34 })
		.nextTo([0, 1.26, 0], UP, 0.16)
		.setPresence(0);
	matchedTri.alignTo(matchedQuad, DOWN);
	matchedHex.alignTo(matchedQuad, DOWN);
	matchedDisc.alignTo(matchedQuad, DOWN);

	const highlightFrame = new Rectangle(1, 1, {
		name: 'WrapFrame',
		role: 'secondary',
		strokeWidth: 1.5,
		dashed: true,
		opacity: 0.65,
		presence: 0
	}).wrapAround(miniRect, 0.12);

	// Right-angle corner marker (`AngleArc` with `elbow: true`) on the folded 4-gon box
	const boxCornerAngle = new AngleArc([0.78, -1.1, 0], [0.78, 0.46, 0], [-0.78, -1.1, 0], {
		name: 'BoxRightAngle',
		radius: 0.24,
		elbow: true,
		role: 'positive',
		strokeWidth: 2.2,
		fade: () => (Math.round(polySides.value) === 4 ? 1 : 0),
		presence: 0
	});

	// Beat 4: `Axes` (`yRange: [0, 20]` so π·2.5² = 19.63 never clamps flat!), `areaUnder`, `tangentLine`, `dropLine`, `Trail`
	const axes = new Axes({
		xRange: [0, 2.5],
		yRange: [0, 20],
		xLength: 4.2,
		yLength: 2.9,
		origin: [-2.1, -1.45, 0],
		presence: 0
	});
	const growthFn = (r: number) => Math.PI * r * r;
	const areaFill = axes.areaUnder(growthFn, () => [0, probeX.value], {
		role: 'secondary',
		presence: 0
	});
	const areaPlot = axes.plot(growthFn, { role: 'accent', strokeWidth: 4, presence: 0 });
	const tangent = axes.tangentLine(growthFn, () => probeX.value, {
		role: 'positive',
		presence: 0
	});
	const drop = axes.dropLine(growthFn, () => probeX.value, { presence: 0 });

	const riderDot = new Point([0, 0, 0], {
		name: 'GraphRider',
		role: 'positive',
		radius: 6.5,
		presence: 0,
		at: () => axes.toStage([probeX.value, growthFn(probeX.value), 0])
	});
	const sweepTracer = new Point(axes.toStage([0, 0, 0]), {
		name: 'PlotSweepDot',
		role: 'accent',
		radius: 4.5,
		presence: 0
	});
	const stageProbeCoords = (): Vec3 => axes.fromStage(riderDot.worldPoint);

	// Scrub-safe `Trail` smoothly trailing behind the moving sweep along the parabola itself
	let beat4SweepStartSec = 4.5;
	const sweepTrail = new Trail(
		(tSec: number) => {
			const u = clamp((tSec - beat4SweepStartSec) / 0.95, 0, 1);
			const x = lerp(0, 2.5, smooth(u));
			return axes.toStage([x, growthFn(x), 0]);
		},
		{
			startSec: 0,
			windowSec: 0.35,
			role: 'tertiary',
			strokeWidth: 2.4,
			opacity: 0.75,
			presence: 0
		}
	);

	// Beats 5–9: Uniform `36 × 36` `Surface` across EVERY morph stage (zero grid-spacing jumps!)
	const warpWeight = new Param(0, { min: 0, max: 1 });
	const plotLineRibbonGrid = (rows = GRID_N, cols = GRID_N): Vec3[][] =>
		Array.from({ length: rows }, (_, r) => {
			const vOff = (r / (rows - 1) - 0.5) * 0.025;
			return Array.from({ length: cols }, (_, c) => {
				const x = lerp(0, 2.5, c / (cols - 1));
				const stagePt = axes.toStage([x, growthFn(x), 0]);
				return [stagePt[0], stagePt[1] + vOff, stagePt[2]];
			});
		});

	const mainSurface = new Surface(() => plotLineRibbonGrid(GRID_N, GRID_N), {
		name: 'MainSurface',
		role: 'accent',
		presence: 0,
		wireframe: () => paperMix.value,
		clipPlane: () =>
			sliceOffset.value < 2.65
				? { normal: [-1, 0, 0], constant: sliceOffset.value }
				: null
	}).warp((p: Vec3): Vec3 => {
		const w = warpWeight.value;
		if (w < 1e-4) return p;
		return [p[0], p[1] + w * curvatureK.value * (p[0] * p[0] - p[2] * p[2]) * 0.45, p[2]];
	});

	// Saddle gradient flow `VectorField` on the horizontal base plane `y = -1.12` during Beat 6 (`#warp`)
	const saddleFlow = new VectorField(
		(p: Vec3) => [curvatureK.value * p[0], 0, -curvatureK.value * p[2]],
		{
			xRange: [-1.4, 1.4],
			yRange: [-1.12, -1.12],
			zRange: [-1.4, 1.4],
			step: 0.7,
			scale: 0.3,
			maxLength: 0.42,
			role: 'secondary',
			opacity: 0.62,
			presence: 0
		}
	);

	// Exact open-end rims of `sweptTubeGrid`: rides the bending cylinder ends with zero drift for all `ringCurl ∈ [0, 1]`
	const tubeEndRims = (): PathPiece[] => {
		const ends = sweptTubeGrid(
			regularPolygonPoints(28, minorRadius.value, [0, 0, 0], GRID_N),
			Math.max(0.2, extrusion.value),
			ringCurl.value,
			2
		);
		return [
			{ points: ends[0], closed: true },
			{ points: ends[1], closed: true }
		];
	};

	// Multi-piece boundary curve: 1 loop -> 2 cylinder rims -> 1 torus seam
	const boundaryRims = new Curve(
		() => circlePoints(minorRadius.value, [0, 0, 0], 0),
		{
			name: 'BoundaryRims',
			role: 'secondary',
			strokeWidth: 3.6,
			closed: true,
			presence: 0
		}
	);

	// Anchor proxies for outer-silhouette HTML `<Callout>` plates
	const meridianAnchor = new Point([0, 0, 0], {
		presence: 0,
		at: () => [0, -minorRadius.value, -extrusion.value * 0.5]
	});
	const rulingAnchor = new Point([0, 0, 0], {
		presence: 0,
		at: () => [0, minorRadius.value, extrusion.value * 0.15]
	});
	const holeAnchor = new Point([0, 0, 0], { presence: 0, at: () => [0, 0, 0] });

	// Beat 9: Final `Solid` with reactive `fold` (`0 = flat sheet net -> 1 = closed 3D polyhedron`),
	// reactive `explode`, all 5 `PLATONIC_SOLIDS`, and live inscribed `dualPolyhedron()` visualization!
	const currentPlatonicMesh = () => {
		const idx = clamp(Math.round(solidChoice.value), 0, SOLID_NAMES.length - 1);
		return PLATONIC_SOLIDS[SOLID_NAMES[idx]];
	};
	const activeClipPlane = () =>
		sliceOffset.value < 2.65 ? { normal: [-1, 0, 0] as Vec3, constant: sliceOffset.value } : null;

	const polySolid: Solid = new Solid(currentPlatonicMesh, {
		name: 'PlatonicSolid',
		role: 'accent',
		presence: 0,
		wireframe: () => Math.max(polySolid.wireframe, showDual.value),
		fade: () => 1 - 0.22 * showDual.value,
		explode: () => faceExplode.value * (1 - showDual.value),
		fold: () => solidFold.value,
		clipPlane: activeClipPlane
	});

	// Inscribed dual polyhedron: vertices sit at the exact centroids of `polySolid`'s outer faces (`V <-> F`)
	const dualSolid = new Solid(() => dualPolyhedron(currentPlatonicMesh()), {
		name: 'DualSolid',
		role: 'secondary',
		presence: 0,
		fade: () => showDual.value,
		explode: () => faceExplode.value,
		fold: () => solidFold.value,
		clipPlane: activeClipPlane
	});

	// 20 reactive face-center vertex markers showing each outer face spawning 1 corner of the dual solid
	const MAX_PLATONIC_FACES = 20;
	const dualFaceCenters = new Group(
		...Array.from({ length: MAX_PLATONIC_FACES }, (_, faceIdx) =>
			new Point([0, 0, 0], {
				name: `DualFaceCenter_${faceIdx}`,
				role: 'secondary',
				radius: 5.0,
				ring: true,
				at: () => {
					const dualVerts = dualPolyhedron(currentPlatonicMesh()).vertices;
					const localPt = dualVerts[Math.min(faceIdx, dualVerts.length - 1)] ?? [0, 0, 0];
					return polySolid.transformPoint(localPt);
				},
				fade: () =>
					faceIdx < currentPlatonicMesh().faces.length &&
					solidFold.value > 0.95 &&
					faceExplode.value < 0.03
						? showDual.value
						: 0
			})
		)
	);
	dualFaceCenters.presence = 0;

	const dualTopVertexAnchor = new Point([0, 0, 0], {
		presence: 0,
		at: () => {
			const dualVerts = dualPolyhedron(currentPlatonicMesh()).vertices;
			let best: Vec3 = [0, 0, 0];
			let bestY = -Infinity;
			for (const v of dualVerts) {
				const w = polySolid.transformPoint(v);
				if (w[1] > bestY) {
					bestY = w[1];
					best = w;
				}
			}
			return best;
		}
	});

	scene.onIdle((beatIdleSec) => {
		if (scene.activeBeatId === 'euler' && solidFold.value > 0.98) {
			const easeIn = smooth(clamp(beatIdleSec / 0.5, 0, 1));
			const angle = beatIdleSec * 0.35 * easeIn;
			polySolid.setIdleRotation([0.25, 1, 0.15], angle);
			dualSolid.setIdleRotation([0.25, 1, 0.15], angle);
		} else {
			polySolid.setIdleRotation([0.25, 1, 0.15], 0);
			dualSolid.setIdleRotation([0.25, 1, 0.15], 0);
		}
	});

	// ---- LaTeX `Formula` & Tabular `LiveNumber` Stage Shapes (All 9 Beats in Open `stageSpace` Margins) ----

	// Beat 1: Point coordinates in ℝ³ (visible immediately at 0.0s right below the origin point)
	const pointFormula = new Formula(String.raw`P = (0, 0, 0) \in \mathbb{R}^3`, {
		name: 'PointOriginFormula',
		role: 'muted',
		scale: 0.96,
		position: [0, -0.95, 0],
		stageSpace: true,
		presence: 1
	});

	// Beat 2: Half-span `+L = ...` & total span `2L = ...` in the wide-open upper sky above the segment
	const halfLabelFormula = new Formula(String.raw`+L = `, {
		name: 'HalfSpanFormula',
		role: 'secondary',
		scale: 0.86,
		position: [0.58, 1.32, 0],
		stageSpace: true,
		presence: 0
	});
	const halfLiveNumber = new LiveNumber(halfSpan, {
		name: 'HalfSpanLiveNumber',
		decimals: 2,
		role: 'secondary',
		scale: 0.86,
		stageSpace: true,
		presence: 0
	}).nextTo(halfLabelFormula, RIGHT, 0.09);
	halfLiveNumber.shift([0, (halfLabelFormula.baselineY - halfLiveNumber.baselineY) * 0.86, 0]);

	const spanLabelFormula = new Formula(String.raw`2L = `, {
		name: 'SpanLabelFormula',
		role: 'muted',
		scale: 0.98,
		position: [-0.36, 2.32, 0],
		stageSpace: true,
		presence: 0
	});
	const spanLiveNumber = new LiveNumber(() => halfSpan.value * 2, {
		name: 'SpanLiveNumber',
		decimals: 2,
		role: 'accent',
		scale: 0.98,
		stageSpace: true,
		presence: 0
	}).nextTo(spanLabelFormula, RIGHT, 0.12);
	spanLiveNumber.shift([0, (spanLabelFormula.baselineY - spanLiveNumber.baselineY) * 0.98, 0]);

	// Beat 3 -> Beat 9: Dedicated top safe-stage header band (`y = +2.68` in `stageSpace`) so formulas
	// use the wide-open upper margin and never overlap any 2D/3D diagram, card, or callout!
	const polygonFormula = new Formula(
		String.raw`\partial \Omega = \emptyset, \quad \sum_{k=1}^n \theta_k = 2\pi`,
		{
			name: 'PolygonClosureFormula',
			role: 'ink',
			scale: 0.92,
			position: [0, 2.72, 0],
			stageSpace: true,
			presence: 0
		}
	);

	const calcRatioFormula = new Formula(
		String.raw`\frac{\class{lhs}{A}}{\class{sq}{r^2}} = \class{pi}{\pi}`,
		{
			name: 'CalcRatioFormula',
			role: 'ink',
			partRoles: { lhs: 'ink', sq: 'accent', pi: 'secondary' },
			scale: 0.98,
			position: [0, 2.74, 0],
			stageSpace: true,
			presence: 0
		}
	);
	const calcIntegralFormula = new Formula(
		String.raw`\class{lhs}{A} = \int_0^r 2\pi u\,du = \class{pi}{\pi}\,\class{sq}{r^2}`,
		{
			name: 'CalcIntegralFormula',
			role: 'ink',
			partRoles: { lhs: 'ink', pi: 'secondary', sq: 'accent' },
			scale: 0.9,
			position: [0, 2.82, 0],
			stageSpace: true,
			presence: 0
		}
	);
	const probeLabelFormula = new Formula(String.raw`r = `, {
		name: 'ProbeLabelFormula',
		role: 'muted',
		scale: 0.86,
		position: [-1.52, 1.98, 0],
		stageSpace: true,
		presence: 0
	});
	const probeLiveNumber = new LiveNumber(probeX, {
		name: 'ProbeLiveNumber',
		decimals: 2,
		role: 'positive',
		scale: 0.86,
		stageSpace: true,
		presence: 0
	}).nextTo(probeLabelFormula, RIGHT, 0.09);
	probeLiveNumber.shift([0, (probeLabelFormula.baselineY - probeLiveNumber.baselineY) * 0.86, 0]);

	const areaLabelFormula = new Formula(String.raw`A(r) = `, {
		name: 'AreaLabelFormula',
		role: 'muted',
		scale: 0.86,
		position: [0.52, 1.98, 0],
		stageSpace: true,
		presence: 0
	});
	const areaLiveNumber = new LiveNumber(() => Math.PI * probeX.value * probeX.value, {
		name: 'AreaLiveNumber',
		decimals: 2,
		minIntegerDigits: 2,
		role: 'accent',
		scale: 0.86,
		stageSpace: true,
		presence: 0
	}).nextTo(areaLabelFormula, RIGHT, 0.09);
	areaLiveNumber.shift([0, (areaLabelFormula.baselineY - areaLiveNumber.baselineY) * 0.86, 0]);

	const sheetRadicalFormula = new Formula(
		String.raw`\sqrt{\class{lhs}{A}} = W \implies A(W) = \class{sq}{W^2}`,
		{
			name: 'SheetRadicalFormula',
			role: 'ink',
			partRoles: { lhs: 'accent', sq: 'accent' },
			scale: 0.94,
			position: [0, 2.68, 0],
			stageSpace: true,
			presence: 0
		}
	);
	const saddleMatrixFormula = new Formula(
		String.raw`\frac{\class{lhs}{y}}{k} = \sum_{i=1}^2 \lambda_i x_i^2 = \begin{pmatrix} x & z \end{pmatrix}\begin{pmatrix} 1 & 0 \\ 0 & -1 \end{pmatrix}\begin{pmatrix} x \\ z \end{pmatrix}`,
		{
			name: 'SaddleMatrixFormula',
			role: 'ink',
			partRoles: { lhs: 'accent' },
			scale: 0.82,
			position: [0, 2.68, 0],
			stageSpace: true,
			presence: 0
		}
	);
	const cylinderFormula = new Formula(
		String.raw`M \cong S^1 \times [0, L], \quad \partial M = S^1 \sqcup S^1`,
		{
			name: 'CylinderBlueprintFormula',
			role: 'ink',
			scale: 0.9,
			position: [0, 2.68, 0],
			stageSpace: true,
			presence: 0
		}
	);
	const torusFormula = new Formula(
		String.raw`\class{chi}{\chi}(\mathbb{T}^2) = 2 - 2g = \class{res}{0}`,
		{
			name: 'TorusEulerFormula',
			role: 'ink',
			partRoles: { chi: 'secondary', res: 'positive' },
			scale: 0.96,
			position: [0, 2.68, 0],
			stageSpace: true,
			presence: 0
		}
	);
	const eulerFormula = new Formula(
		String.raw`\class{chi}{\chi}(S^2) = \boxed{V - E + F = \class{res}{2}}`,
		{
			name: 'EulerFormula',
			role: 'ink',
			partRoles: { chi: 'secondary', res: 'accent' },
			scale: 0.9,
			position: [0, 2.86, 0],
			stageSpace: true,
			presence: 0
		}
	);

	scene.add(
		spaceGrid,
		saddleFlow,
		mainSurface,
		dualSolid,
		polySolid,
		dualFaceCenters,
		areaFill,
		axes,
		areaPlot,
		sweepTrail,
		tangent,
		drop,
		sweepTracer,
		riderDot,
		comparisonRow,
		matchedRow,
		highlightFrame,
		boxCornerAngle,
		boundaryRims,
		spanRuler,
		baselineGuide,
		primaryCurve,
		spanArrow,
		spanBrace,
		leftEnd,
		rightEnd,
		pointFormula,
		halfLabelFormula,
		halfLiveNumber,
		spanLabelFormula,
		spanLiveNumber,
		polygonFormula,
		calcRatioFormula,
		calcIntegralFormula,
		probeLabelFormula,
		probeLiveNumber,
		areaLabelFormula,
		areaLiveNumber,
		sheetRadicalFormula,
		saddleMatrixFormula,
		cylinderFormula,
		torusFormula,
		eulerFormula
	);

	// ---- Timeline Choreography (9 Named Beats) ----

	// Beat 1: Point
	scene.beat('point', {
		label: 'Zero dimensions',
		weight: 0.72,
		cues: [{ at: 0.05, duration: 0.85, caption: 'A single point begins the transformation.' }]
	});
	scene.play(
		indicate(pointFormula, 'accent', 1.06, { runTime: 0.72 }),
		sequence(
			pulse(leftEnd, 1.32, { runTime: 0.36, rateFunc: thereAndBack }),
			wiggle(leftEnd, { angleRad: 0.16, nWiggles: 3, scaleFactor: 1.15, runTime: 0.38 })
		)
	);
	scene.wait(0.2);

	// Beat 2: Point -> Line
	scene.beat('segment', { label: 'Point to line' });
	scene.play(
		fadeOut(pointFormula, { window: [0, 0.24] }),
		fadeIn(primaryCurve, { window: [0, 0.08] }),
		fadeIn(baselineGuide, { window: [0.2, 0.8] }),
		fadeIn(spanRuler, { window: [0.25, 0.85] }),
		leftEnd.animate.moveTo([-1.9, 0, 0], { rateFunc: doubleSmooth }),
		growFrom(rightEnd, [0, 0, 0], { rateFunc: doubleSmooth }),
		draw(spanArrow, { window: [0.35, 1.0] }),
		fadeIn(spanBrace, { shift: UP, window: [0.45, 1.0] }),
		write(spanLabelFormula, { window: [0.3, 0.82] }),
		fadeIn(spanLiveNumber, { window: [0.48, 0.92] }),
		write(halfLabelFormula, { window: [0.4, 0.88] }),
		fadeIn(halfLiveNumber, { window: [0.55, 0.96] }),
		{ runTime: 1.05 }
	);
	scene.wait(0.25);

	// Beat 3: Line -> Box
	scene.beat('polygons', { label: 'Line to box' });
	scene.play(
		erase(spanArrow, { runTime: 0.32 }),
		fadeOut(spanLabelFormula, { runTime: 0.2 }),
		fadeOut(spanLiveNumber, { runTime: 0.2 }),
		fadeOut(halfLabelFormula, { runTime: 0.2 }),
		fadeOut(halfLiveNumber, { runTime: 0.2 }),
		fadeOut(baselineGuide, { runTime: 0.2 }),
		fadeOut(spanRuler, { runTime: 0.2 }),
		fadeOut(spanBrace, { runTime: 0.2 }),
		fadeOut(leftEnd, { runTime: 0.22 }),
		fadeOut(rightEnd, { runTime: 0.22 }),
		bend.animate.set(0.75, { runTime: 0.5, rateFunc: rushInto })
	);
	scene.play(
		morph(
			primaryCurve,
			() => {
				const n = Math.round(polySides.value);
				if (n === 4) return rectanglePoints(1.56, 1.56, [0, -0.32, 0]);
				if (n === 3) return polygonPoints(regularPolygonPoints(3, 1.06, [0, -0.32, 0]).points, true);
				return regularPolygonPoints(n, 1.04, [0, -0.32, 0]);
			},
			{ runTime: 0.8, arcAngle: 0.35, rateFunc: rushFrom }
		),
		draw(boxCornerAngle, { window: [0.55, 1.0] }),
		write(polygonFormula, { window: [0.35, 1.0] }),
		stagger(comparisonRow, (item) => fadeIn(item, { shift: DOWN, runTime: 0.42 }), 0.12, {
			runTime: 0.72
		}),
		fadeIn(highlightFrame, { window: [0.4, 1.0] }),
		highlightFrame.animate.setOpacity(0.72, { window: [0.4, 1.0] }),
		comparisonRow.animate.shift([0, 0.04, 0], { runTime: 0.75 }),
		miniCircle.animate.scaleTo(1.06, { runTime: 0.75 })
	);
	// Snapshot `miniRect`, inspect with `rotate` + `recolor` + `svgPathPoints`, `restore`, then `transformMatching` + `indicate`
	miniRect.saveState();
	scene.play(
		rotate(miniRect, PI * 0.5, { runTime: 0.36 }),
		recolor(miniRect, 'danger', { runTime: 0.36 }),
		morph(
			miniDiamond,
			() =>
				svgPathPoints('M 0 -10 L 3 -3 L 10 0 L 3 3 L 0 10 L -3 3 L -10 0 L -3 -3 Z', {
					size: 0.52
				}),
			{ runTime: 0.36 }
		)
	);
	scene.play(
		restore(miniRect, { runTime: 0.34 }),
		fadeOut(highlightFrame, { runTime: 0.3 })
	);
	scene.play(transformMatching(comparisonRow, matchedRow, { runTime: 0.5 }));
	scene.play(indicate(matchedQuad, 'positive', 1.2, { runTime: 0.34 }));
	scene.wait(0.2);

	// Beat 4: Box -> Axis Plot
	scene.beat('calculus', { label: 'Box to axis plot' });
	scene.play(
		fadeOut(boxCornerAngle, { runTime: 0.2 }),
		stagger(matchedRow, (item) => fadeOut(item, { runTime: 0.22 }), 0.06, { runTime: 0.3 }),
		replace(primaryCurve, areaPlot, { runTime: 0.8 }),
		fadeIn(axes, { runTime: 0.55 }),
		drawThenFill(areaFill, 0.24, { runTime: 0.85 }),
		transformMatching(polygonFormula, calcRatioFormula, { runTime: 0.82 })
	);
	beat4SweepStartSec = scene.beats[scene.beats.length - 1].settledMs / 1000;
	scene.play(
		fadeIn(tangent, { runTime: 0.35 }),
		fadeIn(drop, { runTime: 0.35 }),
		fadeIn(riderDot, { runTime: 0.3 }),
		fadeIn(sweepTracer, { window: [0, 0.12] }),
		fadeOut(sweepTracer, { window: [0.88, 1.0] }),
		fadeIn(sweepTrail, { window: [0, 0.12] }),
		fadeOut(sweepTrail, { window: [0.85, 1.0] }),
		moveAlong(sweepTracer, areaPlot, { runTime: 0.95 }),
		probeX.animate.set(1.85, { runTime: 0.95 }),
		transformMatching(calcRatioFormula, calcIntegralFormula, { runTime: 0.92 }),
		write(probeLabelFormula, { window: [0, 0.34] }),
		fadeIn(probeLiveNumber, { window: [0.14, 0.44] }),
		write(areaLabelFormula, { window: [0.1, 0.46] }),
		fadeIn(areaLiveNumber, { window: [0.24, 0.56] }),
		flash(areaPlot, { runTime: 0.95 }),
		{ runTime: 0.95 }
	);
	scene.wait(0.25);

	// Beat 5: Axis Plot Line -> Flat 2D Sheet (frames final saddle bounds up front so Beat 6 zoom stays silky!)
	const sheetAndSaddleBounds = boundsFromPoints([
		[-1.65, -0.85, -1.65],
		[1.65, 0.85, 1.65]
	]);
	scene.beat('sheet', { label: 'Line to flat sheet' });
	scene.play(
		fadeOut(axes, { runTime: 0.28 }),
		fadeOut(areaFill, { runTime: 0.24 }),
		fadeOut(tangent, { runTime: 0.22 }),
		fadeOut(drop, { runTime: 0.22 }),
		fadeOut(riderDot, { runTime: 0.22 }),
		fadeOut(probeLabelFormula, { runTime: 0.2 }),
		fadeOut(probeLiveNumber, { runTime: 0.2 }),
		fadeOut(areaLabelFormula, { runTime: 0.2 }),
		fadeOut(areaLiveNumber, { runTime: 0.2 }),
		parallel(
			fadeIn(mainSurface, { window: [0, 0.08] }),
			fadeOut(areaPlot, { window: [0.04, 0.14] }),
			transformMatching(calcIntegralFormula, sheetRadicalFormula, { runTime: 0.95 }),
			morph(mainSurface, () => planeGrid(sheetWidth.value, sheetWidth.value, GRID_N, GRID_N), {
				runTime: 1.0
			}),
			scene.frameCamera(sheetAndSaddleBounds, {
				yaw: 0.62,
				pitch: 0.46,
				padding: 1.36,
				runTime: 1.0
			})
		),
		{ runTime: 1.0 }
	);
	scene.wait(0.25);

	// Beat 6: Flat Sheet -> Hyperbolic Saddle (same `36 × 36` grid, steady zoom, gentle orbit!)
	scene.beat('warp', { label: 'Sheet to saddle' });
	scene.play(
		warpWeight.animate.set(1, { runTime: 0.95 }),
		fadeIn(saddleFlow, { window: [0.2, 0.9] }),
		transformMatching(sheetRadicalFormula, saddleMatrixFormula, { runTime: 0.92 }),
		scene.moveCamera({ yaw: 0.82, pitch: 0.44 }, { runTime: 0.95 })
	);
	scene.wait(0.25);

	// Beat 7: Saddle -> Rolled Cylinder Blueprint (exact `36 × 36` tube grid so grid lines never jump!)
	scene.beat('blueprint', {
		label: 'Rolled cylinder',
		cues: [
			{
				at: 0.2,
				duration: 1.1,
				caption: 'Rolling opposite edges turns the sheet into circular meridians × straight rulings.'
			}
		]
	});
	scene.play(
		fadeOut(saddleFlow, { runTime: 0.28 }),
		transformMatching(saddleMatrixFormula, cylinderFormula, { runTime: 0.95 }),
		warpWeight.animate.set(0, { runTime: 0.6 }),
		morph(
			mainSurface,
			() =>
				sweptTubeGrid(
					regularPolygonPoints(28, minorRadius.value, [0, 0, 0], GRID_N),
					Math.max(0.2, extrusion.value),
					ringCurl.value,
					GRID_N
				),
			{ runTime: 1.15 }
		),
		fadeIn(boundaryRims, { window: [0.45, 0.95] }),
		morph(boundaryRims, tubeEndRims, { window: [0.35, 1.0] }),
		paperMix.animate.set(1, { window: [0.3, 1.0], rateFunc: linear }),
		scene.moveCamera({ x: 0, y: 0, z: 0, yaw: 2.1, pitch: 0.5, zoom: 0.95 }, { runTime: 1.15 }),
		{ runTime: 1.15 }
	);
	scene.wait(0.3);

	// Beat 8: Cylinder -> Closed Torus + GPU `clipPlane`
	scene.beat('torus', { label: 'Closed torus' });
	scene.play(
		paperMix.animate.set(0, { runTime: 0.75 }),
		ringCurl.animate.set(1, { runTime: 1.25 }),
		transformMatching(cylinderFormula, torusFormula, { runTime: 1.0 }),
		// Collapse the two coincident end-rims into one seam right as they kiss (`ringCurl -> 1`)
		morph(boundaryRims, () => tubeEndRims()[0], { window: [0.92, 1.0] }),
		scene.moveCamera({ yaw: 3.85, pitch: 0.68, zoom: 1.02 }, { runTime: 1.25 }),
		{ runTime: 1.25 }
	);
	scene.play(fadeOut(boundaryRims, { runTime: 0.3 }));
	scene.wait(0.25);

	// Beat 9: Torus unwinds onto flat `y = 0` sheet, then hinges flat faces (`solidFold: 0 -> 1`)
	// cleanly into the selected Platonic Polyhedron (so `PLATONIC_SOLIDS` works immediately!)
	const solidTargetBounds = boundsFromPoints([
		[-1.55, -1.9, -1.55],
		[1.55, 2.1, 1.55]
	]);
	scene.beat('euler', { label: 'Unwind to polyhedron' });
	const cubeHalf = Math.abs(PLATONIC_SOLIDS.Cube.vertices[0][0]);
	const bottomFaceGrid = () =>
		planeGrid(cubeHalf * 2, cubeHalf * 2, GRID_N, GRID_N).map((row) =>
			row.map(([x, _y, z]): Vec3 => [x, -cubeHalf - 0.003, z])
		);

	scene.play(
		// 0.00 -> 0.30: Torus unwinds (`ringCurl: 1 -> 0`) onto the single bottom square
		ringCurl.animate.set(0, { window: [0, 0.26] }),
		morph(mainSurface, bottomFaceGrid, { window: [0, 0.3] }),
		// 0.30 -> 0.31: Clean non-overlapping handoff (`mainSurface` hides before `polySolid` appears)
		fadeOut(mainSurface, { window: [0.29, 0.3] }),
		fadeIn(polySolid, { window: [0.3, 0.31] }),
		fadeIn(dualSolid, { window: [0.3, 0.31] }),
		fadeIn(dualFaceCenters, { window: [0.85, 1.0] }),
		fadeIn(spaceGrid, { window: [0.35, 0.85] }),
		// 0.31 -> 0.68: Pages peel open 180° like opening a book (`fold: -1 -> 0`) into the flat cross-net
		solidFold.animate.set(0, { window: [0.31, 0.68] }),
		// 0.68 -> 1.00: Opened sheets hinge up 90° (`fold: 0 -> 1`) and lock into the 3D Cube!
		solidFold.animate.set(1, { window: [0.68, 1.0] }),
		setWireframe(polySolid, 0.14, { window: [0.34, 0.72] }),
		transformMatching(torusFormula, eulerFormula, { window: [0.36, 0.92] }),
		recolor(eulerFormula.part('res'), 'positive', { window: [0.88, 1.0] }),
		scene.frameCamera(solidTargetBounds, {
			yaw: 0.72,
			pitch: 0.48,
			padding: 1.62,
			runTime: 1.55
		}),
		{ runTime: 1.55 }
	);
	scene.wait(0.45);

	return {
		scene,
		paperMix,
		axesGrid,
		halfSpan,
		polySides,
		probeX,
		sheetWidth,
		curvatureK,
		minorRadius,
		extrusion,
		ringCurl,
		sliceOffset,
		solidChoice,
		showDual,
		faceExplode,
		leftEnd,
		primaryCurve,
		spanArrow,
		spanBrace,
		spanLiveNumber,
		riderDot,
		areaFill,
		tangent,
		mainSurface,
		saddleFlow,
		boundaryRims,
		meridianAnchor,
		rulingAnchor,
		holeAnchor,
		dualTopVertexAnchor,
		polySolid,
		dualSolid,
		spaceGrid,
		eulerFormula
	};
}
