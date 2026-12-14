/**
 * Pure framework-agnostic Three.js WebGL renderer for a `Scene`.
 *
 * - Zero Svelte, zero CSS, zero hex color literals, and zero page-layout assumptions.
 * - Reusable by both `$lib/ui` (`<WebGLLayer>`) in the browser and a headless 60fps Video Exporter.
 */
import * as THREE from 'three';
import { mixRgb, type ColorRole, type Palette, type Rgb, type Vec3 } from '../core/math.ts';
import type { Scene } from '../core/scene.svelte.ts';
import type { Shape, WebGLFrameContext, WebGLSyncHandle } from '../shapes/shape.svelte.ts';

export type WebGLStageController = {
	renderFrame(): void;
	dispose(): void;
};

export function mountSceneWebGL(
	canvas: NonNullable<THREE.WebGLRendererParameters['canvas']>,
	getScene: () => Scene,
	getPalette: () => Palette,
	options: { pixelRatio?: number; maxPixelRatio?: number } = {}
): WebGLStageController {
	const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
	const pr = options.pixelRatio ?? 1;
	renderer.setPixelRatio(Math.min(Math.max(0.5, pr), options.maxPixelRatio ?? 2));
	renderer.setClearColor(new THREE.Color(0, 0, 0), 0);
	renderer.localClippingEnabled = true;

	const world = new THREE.Scene();
	const camera = new THREE.PerspectiveCamera();

	const white = new THREE.Color(1, 1, 1);
	const keyLight = new THREE.DirectionalLight(white, 2.5);
	keyLight.position.set(-1.4, 1.8, 1.4);
	keyLight.target.position.set(0, 0, -1);
	const rimLight = new THREE.DirectionalLight(white.clone(), 0.9);
	rimLight.position.set(1.6, -1.1, 0.6);
	rimLight.target.position.set(0, 0, -1);
	camera.add(keyLight, keyLight.target, rimLight, rimLight.target);
	world.add(camera, new THREE.AmbientLight(white, 0.88));

	const handles = new Map<Shape, WebGLSyncHandle>();
	const clipPlanePool = new Map<Shape, THREE.Plane[]>();
	const EMPTY_PLANES: THREE.Plane[] = [];
	let lastW = -1;
	let lastH = -1;

	function renderFrame(): void {
		const scene = getScene();
		const cam = scene.camera;
		const w = cam.width;
		const h = cam.height;
		if (!w || !h) return;

		if (w !== lastW || h !== lastH) {
			renderer.setSize(w, h, false);
			lastW = w;
			lastH = h;
		}
		const eye = cam.eyeDistance;
		camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(h / (2 * cam.pixelsPerUnit * eye)));
		camera.aspect = w / h;
		camera.near = eye * 0.06;
		camera.far = eye * 8;

		const back: Vec3 = cam.unrotate([0, 0, eye]);
		camera.position.set(cam.x + back[0], cam.y + back[1], cam.z + back[2]);
		camera.up.set(...cam.unrotate([0, 1, 0]));
		camera.lookAt(cam.x, cam.y, cam.z);

		const [dx, dy] = cam.pixelOffset;
		if (dx !== 0 || dy !== 0) {
			camera.setViewOffset(w, h, -dx, -dy, w, h);
		} else {
			camera.clearViewOffset();
		}
		camera.updateProjectionMatrix();

		const pal = getPalette();
		const rimTint = mixRgb(pal.secondary, [1, 1, 1], 0.55);
		rimLight.color.setRGB(...rimTint, THREE.SRGBColorSpace);

		const ctx: WebGLFrameContext = {
			world,
			camera: cam,
			width: w,
			height: h,
			palette: pal,
			resolveRole: (role: ColorRole): Rgb => pal[role] ?? pal.ink,
			resolveClipPlanes: (shape: Shape): THREE.Plane[] => {
				const planes = shape.activeClipPlanes;
				if (planes.length === 0) return EMPTY_PLANES;
				let slot = clipPlanePool.get(shape);
				if (!slot) {
					slot = [];
					clipPlanePool.set(shape, slot);
				}
				while (slot.length < planes.length) slot.push(new THREE.Plane());
				if (slot.length > planes.length) slot.length = planes.length;
				for (let i = 0; i < planes.length; i++) {
					const cp = planes[i];
					const [nx, ny, nz] = cp.normal;
					const len = Math.hypot(nx, ny, nz) || 1;
					slot[i].normal.set(nx / len, ny / len, nz / len);
					slot[i].constant = cp.constant / len;
				}
				return slot;
			}
		};

		const seen = new Set<Shape>();
		const all = scene.shapes.flatMap((s) => s.family());
		for (const shape of all) {
			if (!shape.createWebGL) continue;
			seen.add(shape);
			let handle = handles.get(shape);
			if (!handle) {
				if (shape.effectiveOpacity < 0.01) continue;
				handle = shape.createWebGL(world);
				handles.set(shape, handle);
			}
			handle.sync(ctx);
		}

		for (const [shape, handle] of handles) {
			if (!seen.has(shape)) {
				handle.dispose();
				handles.delete(shape);
				clipPlanePool.delete(shape);
			}
		}

		renderer.render(world, camera);
	}

	function dispose(): void {
		for (const handle of handles.values()) handle.dispose();
		handles.clear();
		clipPlanePool.clear();
		renderer.dispose();
		renderer.forceContextLoss();
	}

	return { renderFrame, dispose };
}
