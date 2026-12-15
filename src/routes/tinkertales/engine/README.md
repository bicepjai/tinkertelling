# From a Point to a Polyhedron (`/tinkertales/engine`)

> Visual block-diagram blueprint: [`./DESIGN.md`](./DESIGN.md)

## Story Intent & Dual Purpose

**From a Point to a Polyhedron** serves two roles simultaneously:

1. **A Continuous Dimensional Story (`0D → 1D → 2D → 3D`):** Starting from a single dimensionless point at the origin of three-dimensional space, one continuous cast of geometric objects stretches into a 1D line segment, closes into 2D polygons and a circle, unwraps onto coordinate axes to measure area via Archimedes' concentric rings, extrudes into a 3D flat sheet, bends into Gauss's negatively curved hyperbolic saddle, rolls into an intrinsically flat blueprint cylinder, fuses its circular rims into a genus-1 torus sliced open by a clipping plane, and finally unfolds into origami nets for all five convex Platonic solids and their inscribed duals to demonstrate Euler's invariant $V - E + F = 2$.
2. **The Living `$lib` API Showcase:** `tests/verify-engine.mjs` statically and dynamically verifies that [`scene.svelte.ts`](./scene.svelte.ts), [`story.svelte.ts`](./story.svelte.ts), [`ui-config.ts`](./ui-config.ts), and [`+page.svelte`](./+page.svelte) exercise **100% of public `$lib/engine`, `$lib/story`, and `$lib/ui` primitives**, rate functions, motion verbs, and responsive Desktop/Mobile preview modes. *(Note: real historical Tinkertales omit `/tinkertales/engine`'s API `code` pills and API-list `section` headers, typesetting equations directly on the stage via `Formula`.)*

---

## Files in This Story Folder

| File | Layer | Role |
| :--- | :--- | :--- |
| [`DESIGN.md`](./DESIGN.md) | Blueprint | Pure ASCII block diagrams of the 9-beat progression, object lifelines, and card/overlay layout |
| [`README.md`](./README.md) | Spec | Full narrative, mathematical, parameter, and API breakdown (this document) |
| [`scene.svelte.ts`](./scene.svelte.ts) | `$lib/engine` | Builds `Scene`, reactive `Param`s, `Shape`s, `Actor`, `Formula`s, `Surface`s, `Solid`s, and 9 beats of deterministic `scene.play(...)` choreography (zero DOM/CSS/UI) |
| [`story.svelte.ts`](./story.svelte.ts) | `$lib/story` | Binds Beat narrative hooks, `TinkerControl`s (`slider`, `toggle`, `select`), `attaches`, and `callouts` via `defineStory(...)` (zero DOM/Svelte/screen zones) |
| [`ui-config.ts`](./ui-config.ts) | `$lib/ui` | Configures per-beat Desktop (`place`) & Mobile (`mobilePlace`) Beat/Tinker card placement, `stageDim`, and attach/callout pixel `offset`s |
| [`+page.svelte`](./+page.svelte) | `$lib/ui` | Thin route wrapper mounting `<StoryPlayer {story} ui={engineUI} />` (inherits site-wide responsive layout & dev-mode `[ Desktop \| Mobile ]` preview from `+layout.svelte`) |

---

## Beat-by-Beat Narrative, Math & Tinker Design

### Beat 01 — `point` · *Starting from a single point*
- **Narrative & Math:** Establishes zero-dimensional location $P_0 = (0, 0, 0)$ at the stage origin before length, area, or volume exist.
- **Choreography:** Draws the origin disc (`Point`), writes the `stageSpace` coordinate formula (`Formula`), and highlights the anchor with `indicate`, `pulse`, and `wiggle`.
- **Tinker Controls:** None (pure visual hook).

### Beat 02 — `segment` · *Pulling the point into a 1D segment*
- **Narrative & Math:** Splitting two endpoints apart along a `NumberLine` opens 1D span $[-L, +L]$ of total length $2L$.
- **Choreography:** `growFrom` sweeps a `BendingArc` outward from `ORIGIN`, paired with a `Brace`, directional `Arrow`s, a `LiveNumber` tracking $2L$, and a `'total span'` `StageAttach` at the brace cusp.
- **Tinker Controls:** `halfSpan` slider ($L$, stretching and bending the live segment, arrow, and tabular `LiveNumber`).

### Beat 03 — `polygons` · *Folding the segment into closed polygons*
- **Narrative & Math:** Joining the free endpoints closes a 2D region whose exterior turn angles (`AngleArc`) sum to $\sum \theta_{\text{ext}} = 2\pi$ as vertex count increases toward a circle.
- **Choreography:** `morph` folds the segment into `RegularPolygon`s, `Rectangle`, `Polygon`, and `Circle`; demonstrates `Actor.fromSVG` + articulated `.joint(...)` animation with `stagger`, `saveState()` / `restore()`, and `transformMatching` across polygon rows.
- **Tinker Controls:** `polySides` segmented selector (`3-gon`, `Box (4)`, `6-gon`, `Circle`).

### Beat 04 — `calculus` · *Unwrapping onto coordinate axes*
- **Narrative & Math:** Archimedes' ring-slicing argument: concentric circumference rings $2\pi u$ laid onto 2D `Axes` accumulate into disk area $A(r) = \pi r^2$, where tangent slope equals $A'(r) = 2\pi r$.
- **Choreography:** `replace` transitions the closed loop onto `Axes` with `.plot(...)`, `.areaUnder(...)`, `.tangentLine(...)`, `.dropLine(...)`, `moveAlong` + fading `Trail` on `riderDot`, `flash`, and a `StageAttach` badge `"A'(r) = 2πr"`.
- **Tinker Controls:** `probeX` slider ($r$, sweeping the integral fill, tangent line, drop line, and rider dot).

### Beat 05 — `sheet` · *Sweeping the curve into a 2D sheet*
- **Narrative & Math:** Pitching the camera into 3D reveals the third spatial axis as accumulated area opens into a flat $U \times V$ square `Surface` (`planeGrid`) of side $W = \sqrt{A}$ and area $W^2$.
- **Choreography:** `parallel` combines `scene.frameCamera` (`yaw: 0.62, pitch: 0.46`) with `Surface` creation and `stageSpace` area typesetting.
- **Tinker Controls:** `sheetWidth` slider ($W$).

### Beat 06 — `warp` · *Warping the sheet into a hyperbolic saddle*
- **Narrative & Math:** Gauss's 1827 *Theorema Egregium* intuition: principal curvatures of opposite sign ($y \mapsto y + k(x^2 - z^2)$) produce negative Gaussian curvature $K < 0$, visualized with a planar gradient `VectorField` underneath.
- **Choreography:** Point-wise `.warp(...)` deforms `mainSurface` into a hyperbolic paraboloid (`saddleGrid`) while `moveCamera` frames both the saddle and `saddleFlow` vectors.
- **Tinker Controls:** `curvatureK` slider ($k$, passing through $0$ to invert ridges and valleys and reverse the vector field).

### Beat 07 — `blueprint` · *Rolling opposite edges into a blueprint cylinder*
- **Narrative & Math:** Relaxing $k \to 0$ and rolling two opposite edges together via `sweptTubeGrid` creates a circular cylinder with two boundary rim loops (`1 → 2` multi-piece `Curve`). Because rolling is an isometry, intrinsic Gaussian curvature remains zero.
- **Choreography:** `morph` rolls the flat grid into a tube; two on-stage `Callout` leader lines label the **Circular meridian** ($u$) and **Straight ruling** ($v$); introduces live `paperMix` drafting-paper theme interpolation.
- **Tinker Controls:** `minorRadius` slider, `extrusion` slider, and `paperMix` toggle (`Drafting paper theme`).

### Beat 08 — `torus` · *Gluing the cylinder rims into a closed torus*
- **Narrative & Math:** Curling the cylinder axis (`ringCurl` $\to 1$) fuses the two boundary rims (`2 → 1` multi-piece `Curve` merge) into a closed genus-1 ring torus ($\chi = 0$), sliced open by a GPU `clipPlane` to inspect the hollow tube cross-section.
- **Choreography:** Animates `ringCurl` to closure, activates `setClipPlane({ normal: [-1, 0, 0], constant: sliceOffset })`, and reveals the `'Central hole (g = 1)'` `Callout`.
- **Tinker Controls:** `minorRadius` slider, `ringCurl` slider, `sliceOffset` clipping slider, and `paperMix` toggle.

### Beat 09 — `euler` · *Unwinding flat, then folding into a Platonic solid*
- **Narrative & Math:** Cutting the seams unfolds back into hinged polygonal nets (`fold: -1 → 0 → +1`) for all five convex `PLATONIC_SOLIDS` (`Tetrahedron`, `Cube`, `Octahedron`, `Dodecahedron`, `Icosahedron`). Inscribing `dualPolyhedron` swaps $(V, F) \leftrightarrow (F, V)$ while preserving Euler's polyhedral invariant:
  $$\chi(S^2) = V - E + F = 2$$
- **Choreography:** Folds the origami net into a 3D `Solid` inside an optional `SpaceGrid`, fades in the inscribed dual wireframe/solid (`setWireframe`), displays live $V - E + F = 2$ counts via `StageAttach` + `'Face center → Dual vertex'` `Callout`, and gently rotates when settled via `scene.onIdle(...)`.
- **Tinker Controls:** `solidChoice` 5-way selector, `showDual` toggle, `axesGrid` toggle, and `faceExplode` slider.
