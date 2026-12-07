/**
 * Pure TypeScript Story definition for the `/engine` API walkthrough.
 *
 * Zero Svelte, zero DOM, zero CSS, zero fonts, zero pixel offsets, and zero UI card zones —
 * playable identically in `$lib/ui` (Desktop or Mobile) today or in a 60fps Video Renderer later.
 */
import { clamp, smooth } from '$lib/engine';
import { defineStory, type Story } from '$lib/story';
import { createEngineShowcase } from './scene.svelte.ts';

export function createEngineStory(): { story: Story; showcase: ReturnType<typeof createEngineShowcase> } {
	const showcase = createEngineShowcase();
	const {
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
	} = showcase;

	const story = defineStory({
		title: 'From a point to a polyhedron',
		kicker: 'Tinkertelling Engine · API Walkthrough',
		scene,
		paperMix: () => paperMix.value,
		idle: true,
		attaches: [
			{
				id: 'span-brace',
				of: spanBrace,
				at: 'cusp',
				role: 'accent',
				pill: true,
				opacity: () => (scene.activeBeatId === 'segment' ? spanBrace.effectiveOpacity : 0),
				text: 'total span'
			},
			{
				id: 'slope-rider',
				of: riderDot,
				at: 'top',
				role: 'positive',
				pill: true,
				opacity: () => (scene.activeBeatId === 'calculus' ? riderDot.effectiveOpacity : 0),
				text: "A'(r) = 2πr"
			},
			{
				id: 'euler-counts',
				of: eulerFormula,
				at: 'bottom',
				role: 'accent',
				pill: true,
				opacity: () =>
					scene.activeBeatId === 'euler' && polySolid.effectiveOpacity > 0.5 ? 1 : 0,
				text: () => {
					const active = showDual.value > 0.5 ? dualSolid : polySolid;
					const prefix = showDual.value > 0.5 ? 'Dual: ' : '';
					const chi = active.vertexCount - active.edgeCount + active.faceCount;
					return `${prefix}${active.vertexCount} − ${active.edgeCount} + ${active.faceCount} = ${chi}`;
				}
			}
		],
		callouts: [
			{
				id: 'meridian',
				of: meridianAnchor,
				title: 'Circular meridian',
				detail: 'Closed loop (u)',
				role: 'secondary',
				opacity: () =>
					scene.activeBeatId === 'blueprint' ? boundaryRims.effectiveOpacity : 0
			},
			{
				id: 'ruling',
				of: rulingAnchor,
				title: 'Straight ruling',
				detail: 'Zero-curvature generator (v)',
				role: 'accent',
				opacity: () =>
					scene.activeBeatId === 'blueprint' ? mainSurface.effectiveOpacity : 0
			},
			{
				id: 'hole',
				of: holeAnchor,
				title: 'Central hole (g = 1)',
				detail: 'Glued rims close the tube',
				role: 'positive',
				opacity: () =>
					scene.activeBeatId === 'torus'
						? smooth(clamp((ringCurl.value - 0.72) / 0.25, 0, 1))
						: 0
			},
			{
				id: 'dual-vertex',
				of: dualTopVertexAnchor,
				title: 'Face center → Dual vertex',
				detail: () =>
					`${polySolid.faceCount} outer faces → ${dualSolid.vertexCount} dual corners`,
				role: 'secondary',
				opacity: () =>
					scene.activeBeatId === 'euler' && polySolid.effectiveOpacity > 0.5
						? showDual.value
						: 0
			}
		],
		beats: [
			{
				id: 'point',
				section: 'Scene · Point · Formula',
				title: 'Starting from a single point',
				prose:
					'Every geometric construction begins with location alone: a zero-dimensional point fixed at the origin of three-dimensional space, carrying position without length, area, or volume. Giving that single mark a brief pulse establishes an anchor that will stretch, fold, and curve across dimensions without ever leaving the stage.',
				code: "indicate(origin, 'accent') + sequence(pulse(origin), wiggle(origin))"
			},
			{
				id: 'segment',
				section: 'Param · BendingArc · LiveNumber',
				title: 'Pulling the point into a 1D segment',
				prose:
					'Dragging two endpoints apart in opposite directions opens the first dimension and creates measurable length along a coordinate line. Live span readouts track the half-length L and full distance 2L as the segment stretches or bends into a circular arc.',
				code: 'NumberLine + growFrom(arc, ORIGIN) + Brace(left, right) + write(span)',
				tinkerPrompt: 'Stretch Half-span L: watch total length 2L update in lockstep.',
				tinker: [
					{
						kind: 'slider',
						param: halfSpan,
						target: [primaryCurve, spanArrow, spanLiveNumber]
					}
				]
			},
			{
				id: 'polygons',
				section: 'morph · Polygon · AngleArc · Actor',
				title: 'Folding the segment into closed polygons',
				prose:
					'Bringing the two free endpoints together eliminates the boundary and encloses a two-dimensional region, forcing the exterior turns around the perimeter to sum to 2π. Adding vertices smooths sharp polygonal corners step by step toward a circle of constant curvature.',
				code: 'stagger(actor) + saveState() / restore() + transformMatching(rowA, rowB)',
				tinkerPrompt: 'Switch closed n-gon forms: notice when the right-angle corner appears.',
				tinker: [
					{
						kind: 'select',
						param: polySides,
						target: primaryCurve,
						label: 'Closed n-gon',
						options: [
							{ label: '3-gon', value: 3 },
							{ label: 'Box (4)', value: 4 },
							{ label: '6-gon', value: 6 },
							{ label: 'Circle', value: 28 }
						]
					}
				]
			},
			{
				id: 'calculus',
				section: 'replace · Axes · moveAlong · Trail',
				title: 'Unwrapping onto coordinate axes',
				prose:
					"Archimedes related a circle's area to a right triangle by slicing concentric rings of circumference 2πu and laying them out by radius from 0 to r. Sweeping a vertical probe across the graph accumulates those thin strips into the parabolic area curve A(r) = πr².",
				code: 'areaUnder(fn, [0, r]) + tangentLine(fn, r) + dropLine(fn, r) + flash(curve)',
				tinkerPrompt: 'Sweep radius r: compare shaded area πr² with its instantaneous slope 2πr.',
				tinker: [
					{
						kind: 'slider',
						param: probeX,
						target: [riderDot, areaFill, tangent]
					}
				]
			},
			{
				id: 'sheet',
				section: 'Surface · planeGrid · parallel',
				title: 'Sweeping the curve into a 2D sheet',
				prose:
					'Rotating the camera off the flat plane reveals the third spatial axis as the graph opens into a square sheet of side W = √A and area W². Two independent surface coordinates now span a flat patch ready to bend in space.',
				code: 'scene.frameCamera(bounds, { yaw: 0.62, pitch: 0.46, padding: 1.36 })',
				tinkerPrompt: 'Scale sheet width W: how fast does surface area W² grow?',
				tinker: [{ kind: 'slider', param: sheetWidth, target: mainSurface }]
			},
			{
				id: 'warp',
				section: 'warp · VectorField · moveCamera',
				title: 'Warping the sheet into a hyperbolic saddle',
				prose:
					'Carl Friedrich Gauss showed in 1827 that a surface curving upward along one principal axis and downward along the perpendicular axis carries negative Gaussian curvature. Beneath the saddle, planar gradient vectors trace how slope grows outward along the rising ridges and plunges into the valleys.',
				code: 'surface.warp(([x, y, z]) => [x, y + k * (x² − z²), z])',
				tinkerPrompt:
					'Pass Gaussian warp k through zero to invert the saddle and reverse the flow.',
				tinker: [{ kind: 'slider', param: curvatureK, target: [mainSurface, saddleFlow] }]
			},
			{
				id: 'blueprint',
				section: 'Curve · sweptTubeGrid · linear',
				title: 'Rolling opposite edges into a blueprint cylinder',
				prose:
					'Relaxing the saddle back to zero curvature allows two opposite edges of the flat sheet to roll together along a single seam, forming a circular cylinder with two separate rim loops. Because rolling bends the sheet in space without stretching distances inside it, the cylinder remains intrinsically flat.',
				code: 'sweptTubeGrid(profile, extrusion, ringCurl, GRID_N)',
				tinkerPrompt: 'Vary meridian radius, extrusion length, or switch into drafting paper mode.',
				tinker: [
					{ kind: 'slider', param: minorRadius, target: boundaryRims },
					{ kind: 'slider', param: extrusion, target: mainSurface },
					{ kind: 'toggle', param: paperMix, target: mainSurface, label: 'Drafting paper theme' }
				]
			},
			{
				id: 'torus',
				section: 'clipPlane',
				title: 'Gluing the cylinder rims into a closed torus',
				prose:
					'Curling the cylinder until its two circular rims fuse eliminates the remaining boundary and closes the surface into a ring torus with one central hole. A sliding clipping plane slices open the hollow interior while the Euler characteristic drops to zero for genus one.',
				code: 'setClipPlane({ normal: [-1, 0, 0], constant: sliceOffset })',
				tinkerPrompt: 'Unroll torus closure, slice the interior with x, or inspect wireframe.',
				tinker: [
					{ kind: 'slider', param: minorRadius, target: mainSurface },
					{ kind: 'slider', param: ringCurl, target: mainSurface },
					{ kind: 'slider', param: sliceOffset, target: mainSurface },
					{ kind: 'toggle', param: paperMix, target: mainSurface, label: 'Drafting paper theme' }
				]
			},
			{
				id: 'euler',
				section: 'Solid · dualPolyhedron · SpaceGrid',
				title: 'Unwinding flat, then folding into a Platonic solid',
				prose:
					'Cutting the seams back open returns the torus to a flat net that hinges upward into the convex Platonic solids studied by Euclid and Leonhard Euler. Placing a new vertex at the center of every outer face inscribes the dual polyhedron, trading vertices and faces while keeping V − E + F = 2 invariant.',
				code: 'fold: -1 → 0 → 1 · explode · setWireframe · scene.onIdle(...)',
				tinkerPrompt:
					'Switch all 5 Platonic solids, take the dual, or explode faces — why does V − E + F stay 2?',
				tinker: [
					{
						kind: 'select',
						param: solidChoice,
						target: polySolid,
						label: 'Platonic solid',
						options: [
							{ label: 'Tetra', value: 0 },
							{ label: 'Cube', value: 1 },
							{ label: 'Octa', value: 2 },
							{ label: 'Dodeca', value: 3 },
							{ label: 'Icosa', value: 4 }
						]
					},
					{ kind: 'toggle', param: showDual, target: polySolid, label: 'Inscribe dual solid' },
					{ kind: 'toggle', param: axesGrid, target: spaceGrid, label: '3D reference axes' },
					{ kind: 'slider', param: faceExplode, target: polySolid }
				]
			}
		]
	});

	return { story, showcase };
}
