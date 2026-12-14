/**
 * `Camera`: 3D/2D perspective camera with shell-supplied `SafeInsets`
 * and automatic bounding-box frustum framing (`poseForTargets`).
 *
 * The camera knows zero page layout, card slots, or CSS breakpoints —
 * it frames geometry strictly inside `width x height` minus `safeInsets`.
 */
import { SignalCell } from './compile-batch.svelte.ts';
import { boxCorners, clamp, mergeBounds, type Bounds3D, type Vec3 } from './math.ts';
import type { Shape } from '../shapes/shape.svelte.ts';

export type CameraPose = {
	x: number;
	y: number;
	z: number;
	yaw: number;
	pitch: number;
	zoom: number;
};

export type SafeInsets = {
	top: number;
	right: number;
	bottom: number;
	left: number;
};

/** Minimum clamped depth ratio so points near/behind the eye never invert or explode. */
export const PERSPECTIVE_MIN_DEPTH_RATIO = 0.08;

/** Perspective scale factor `k` at camera-space depth `rz` (`+rz` toward the eye at `eyeDistance`). */
export function perspectiveScale(rz: number, eye: number): number {
	return eye / Math.max(eye * PERSPECTIVE_MIN_DEPTH_RATIO, eye - rz);
}

export class Camera {
	/** Viewport pixel dimensions bound by `<Stage>`. */
	width = $state(1200);
	height = $state(800);

	/** Safe-area insets (in pixels) supplied deterministically by `<Deck>`. */
	insetTop = $state(0);
	insetRight = $state(0);
	insetBottom = $state(0);
	insetLeft = $state(0);

	/** Orbit target and orientation (animated by the timeline). */
	readonly #x = new SignalCell(0);
	readonly #y = new SignalCell(0);
	readonly #z = new SignalCell(0);
	readonly #yaw = new SignalCell(0);
	readonly #pitch = new SignalCell(0);
	readonly #zoom = new SignalCell(1);

	get x(): number {
		return this.#x.value;
	}
	set x(v: number) {
		this.#x.value = v;
	}
	get y(): number {
		return this.#y.value;
	}
	set y(v: number) {
		this.#y.value = v;
	}
	get z(): number {
		return this.#z.value;
	}
	set z(v: number) {
		this.#z.value = v;
	}
	get yaw(): number {
		return this.#yaw.value;
	}
	set yaw(v: number) {
		this.#yaw.value = v;
	}
	get pitch(): number {
		return this.#pitch.value;
	}
	set pitch(v: number) {
		this.#pitch.value = v;
	}
	get zoom(): number {
		return this.#zoom.value;
	}
	set zoom(v: number) {
		this.#zoom.value = v;
	}

	readonly frameWidth: number;
	readonly frameHeight: number;

	constructor(frameWidth = 8.2, frameHeight = 6.8, initial: Partial<CameraPose> = {}) {
		this.frameWidth = frameWidth;
		this.frameHeight = frameHeight;
		if (initial.x !== undefined) this.x = initial.x;
		if (initial.y !== undefined) this.y = initial.y;
		if (initial.z !== undefined) this.z = initial.z;
		if (initial.yaw !== undefined) this.yaw = initial.yaw;
		if (initial.pitch !== undefined) this.pitch = initial.pitch;
		if (initial.zoom !== undefined) this.zoom = initial.zoom;
	}

	/** Updates safe-area pixel insets from the shell. */
	setSafeInsets(insets: SafeInsets): void {
		this.insetTop = Math.max(0, insets.top);
		this.insetRight = Math.max(0, insets.right);
		this.insetBottom = Math.max(0, insets.bottom);
		this.insetLeft = Math.max(0, insets.left);
	}

	get safeWidth(): number {
		return Math.max(120, this.width * 0.25, this.width - this.insetLeft - this.insetRight);
	}

	get safeHeight(): number {
		return Math.max(120, this.height * 0.25, this.height - this.insetTop - this.insetBottom);
	}

	/** Pixels per world unit inside the safe stage box. */
	get pixelsPerUnit(): number {
		return (
			Math.min(this.safeWidth / this.frameWidth, this.safeHeight / this.frameHeight) * this.zoom ||
			80
		);
	}

	get eyeDistance(): number {
		return this.frameHeight * 2.5;
	}

	get pixelOffset(): [number, number] {
		return [(this.insetLeft - this.insetRight) * 0.5, (this.insetTop - this.insetBottom) * 0.5];
	}

	/** World vector -> camera space (`x` right, `y` up, `z` towards viewer). */
	rotate(p: Vec3, yaw = this.yaw, pitch = this.pitch): Vec3 {
		const cy = Math.cos(yaw);
		const sy = Math.sin(yaw);
		const cp = Math.cos(pitch);
		const sp = Math.sin(pitch);
		const rx = p[0] * cy + p[2] * sy;
		const rz = -p[0] * sy + p[2] * cy;
		return [rx, p[1] * cp - rz * sp, p[1] * sp + rz * cp];
	}

	/** Camera space vector -> world space (used to sync Three.js `PerspectiveCamera`). */
	unrotate(p: Vec3): Vec3 {
		const cy = Math.cos(this.yaw);
		const sy = Math.sin(this.yaw);
		const cp = Math.cos(this.pitch);
		const sp = Math.sin(this.pitch);
		const ry = p[1] * cp + p[2] * sp;
		const rz = -p[1] * sp + p[2] * cp;
		return [p[0] * cy - rz * sy, ry, p[0] * sy + rz * cy];
	}

	/** Projects a 3D world point onto canvas pixel coordinates `[x, y, depth, scale]`. */
	project(point: Vec3): { x: number; y: number; depth: number; scale: number } {
		const s = this.pixelsPerUnit;
		const [dx, dy] = this.pixelOffset;
		const [rx, ry, rz] = this.rotate([point[0] - this.x, point[1] - this.y, point[2] - this.z]);
		const k = perspectiveScale(rz, this.eyeDistance);
		return {
			x: this.width * 0.5 + dx + rx * k * s,
			y: this.height * 0.5 + dy - ry * k * s,
			depth: rz,
			scale: k
		};
	}

	/** Validates that `targets` is a `Bounds3D` box or contains at least one geometric leaf `Shape`. */
	validateTargets(targets: Shape | readonly Shape[] | Bounds3D): void {
		if ('min' in (targets as object)) return;
		const list = Array.isArray(targets) ? targets : [targets as Shape];
		if (list.length === 0) {
			throw new Error('frameCamera() requires at least one target Shape or a Bounds3D box.');
		}
		const hasLeafGeometry = (list as readonly Shape[]).some((t) =>
			t.family().some((n: Shape) => n.kind !== 'group')
		);
		if (!hasLeafGeometry) {
			throw new Error('frameCamera() target has no geometry (empty Group).');
		}
	}

	/**
	 * Computes a `CameraPose` that centers and fits `targets` inside the perspective frustum (#27).
	 */
	poseForTargets(
		targets: Shape | readonly Shape[] | Bounds3D,
		options: { padding?: number; yaw?: number; pitch?: number } = {}
	): CameraPose {
		this.validateTargets(targets);
		let box: Bounds3D;
		if ('min' in targets) {
			box = targets;
		} else {
			const list = Array.isArray(targets) ? targets : [targets as Shape];
			box = mergeBounds(list.map((t) => t.bounds()));
		}

		const yaw = options.yaw ?? this.yaw;
		const pitch = options.pitch ?? this.pitch;
		const pad = options.padding ?? 1.28;
		const [cx, cy, cz] = box.center;
		const eye = this.eyeDistance;

		let maxHalfW = 0.25;
		let maxHalfH = 0.25;
		for (const corner of boxCorners(box)) {
			const [rx, ry, rz] = this.rotate(
				[corner[0] - cx, corner[1] - cy, corner[2] - cz],
				yaw,
				pitch
			);
			const k = perspectiveScale(rz, eye);
			maxHalfW = Math.max(maxHalfW, Math.abs(rx * k));
			maxHalfH = Math.max(maxHalfH, Math.abs(ry * k));
		}

		const zoomW = this.frameWidth / (2 * maxHalfW * pad);
		const zoomH = this.frameHeight / (2 * maxHalfH * pad);
		const zoom = clamp(Math.min(zoomW, zoomH), 0.25, 3.5);

		return { x: cx, y: cy, z: cz, yaw, pitch, zoom };
	}
}
