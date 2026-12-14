# Story Design Blueprint — `From a Point to a Polyhedron` (`/tinkertales/engine`)

> Companion detailed write-up: [`./README.md`](./README.md) · Parent blueprint: [`../DESIGN.md`](../DESIGN.md)

## 1. Nine-Beat Dimensional Progression (`0D ──► 1D ──► 2D ──► 3D`)

```text
  2D ORTHOGRAPHIC-LIKE STAGE (pitch = 0, yaw = 0)
  ───────────────────────────────────────────────
  [01 point]           [02 segment]             [03 polygons]            [04 calculus]
     (●)          ──►   ●━━━━━━━━●         ──►    ╱‾‾‾‾╲ / ○        ──►   y ▲   ╱ A(r)=πr²
   0D Origin            1D Span [-L, +L]         Closed n-gon ->          └─┼──◢━━► r
   P0 = (0,0,0)         BendingArc + Brace       Circle (∑θ_ext = 2π)       Archimedes rings
   (0 Tinker)           Tinker: halfSpan L       Tinker: polySides          Tinker: probeX r
                                                                                  │
   ┌────────────────────────── 3D CAMERA PITCHES INTO SPACE ──────────────────────┘
   ▼  (yaw = 0.62, pitch = 0.46)
  [05 sheet]           [06 warp]                [07 blueprint]           [08 torus]
    ╱‾‾‾‾‾‾╱     ──►     ╭──────╮         ──►     ╭══════╮         ──►     ╭──────╮
   ╱ W×W  ╱             ╱  k<0   ╲               │  u,v   │               (  (  )  ) ◄─ clipPlane
  ╱______╱             ╰──────────╯               ╰══════╯                 ╰──────╯
  Flat Surface         Gauss Saddle             Rolled Cylinder          Closed Genus-1 Torus
  W = √A               y + k(x² - z²)           + VectorField -> 0       ringCurl -> 1
  Tinker: sheetWidth   Tinker: curvatureK       Tinker: r, extrude,      Tinker: r, ringCurl,
                                                        paperMix                 sliceOffset, paperMix
                                                                                  │
   ┌────────────────────────── UNWINDS FLAT & FOLDS ORIGAMI NET ──────────────────┘
   ▼
  [09 euler]
      ╱╲               Origami fold (-1 -> 0 -> +1) across all 5 Platonic solids
     ╱  ╲──────►       + inscribed dualPolyhedron + face explode + ambient onIdle spin
     ╲  ╱              Stage HUD Formula: χ(S²) = V - E + F = 2
      ╲╱               Tinker: solidChoice, showDual, axesGrid, faceExplode
```

## 2. Continuous Stage Object Lifelines Across Beats `01..09`

```text
  Object / Actor        01    02    03    04    05    06    07    08    09
  ───────────────────  ────  ────  ────  ────  ────  ────  ────  ────  ────
  originPoint           ██►   ──►   fade
  primaryCurve                ██═══morph══replace┐
  NumberLine / Brace          ██►   fade         │
  Actor + n-gon row                 ██►   fade   │
  Axes + area/tangent                     ◄──────┘██► fade
  riderDot + Trail                        ────────██► fade
  mainSurface (U×V)                             ██══warp══morph══clip► fade
  saddleFlow (Vectors)                                ██►   fade
  boundaryRims (2->1)                                       ██══merge► fade
  polySolid + dualSolid                                                 ██══idle
  spaceGrid (3D XYZ)                                                    ██══toggle
  stageSpace Formulas   ██────██────██────██────██────██────██────██────██
```

## 3. Per-Beat UI Card & Overlay Wiring (`story.svelte.ts` + `ui-config.ts`)

```text
  Beat ID      Desktop Card   Mobile Card   Tinker Dock     On-Stage Overlays
  ───────────  ─────────────  ────────────  ──────────────  ─────────────────────────────
  01 point     center         bottom        (none)          Formula: P_0 = (0, 0, 0)
  02 segment   left           bottom        bottom          StageAttach: 'total span' @ Brace
  03 polygons  top-right      bottom        bottom-right    Formula: ∑ θ_ext = 2π + Actor rig
  04 calculus  left           bottom        bottom-left     StageAttach: "A'(r) = 2πr" @ riderDot
  05 sheet     right          bottom        bottom-right    Formula: A = W²
  06 warp      bottom-left    bottom        top-right       Formula: K = -4k² < 0
  07 blueprint left           bottom        bottom-right    Callouts: 'Circular meridian', 'Straight ruling'
  08 torus     right          top           bottom-right    Callout: 'Central hole (g = 1)'
  09 euler     left           bottom        bottom-right    StageAttach: 'V − E + F = 2' @ eulerFormula
                                                            Callout: 'Face center → Dual vertex'
```
