/**
 * `Actor`: First-class custom composite object for a Story (human, animal, computer,
 * balance scale, clock, probe, or any multi-part illustration/rig).
 *
 * Composes `$lib/engine`'s `Group`, `Curve` (`parseRawSvgPath` / `svgPathPoints`), `Solid`,
 * nested hinge `joint`s, and named `attach` anchors so every custom object runs seamlessly
 * with `draw`, `morph`, `rotate`, `moveAlong`, `indicate`, `frameCamera`, theme `ColorRole`s,
 * and scrub-seeking.
 */
import { Curve, type CurveStyle } from './curve.svelte.ts';
import {
	ORIGIN,
	boundsFromPoints,
	type ColorRole,
	type PathPiece,
	type Vec3
} from '../core/math.ts';
import { Group, Shape, type ShapeStyle } from './shape.svelte.ts';
import { parseRawSvgPath, svgPathPoints } from './shapes.svelte.ts';

export type ActorOptions = ShapeStyle & {
	pivot?: Vec3;
	/** Named child `Shape`s (`human.part('rightArm')`, `computer.part('screen')`). */
	parts?: Record<string, Shape>;
	/** Named local anchor coordinates (`human.resolveAttach('hand')`), transformed into stage space automatically. */
	anchors?: Record<string, Vec3 | (() => Vec3)>;
};

export type ActorJointOptions = {
	/** Optional parent `Group` (e.g. a `shoulder` joint when creating an `elbow` joint). Defaults to the `Actor` root. */
	parent?: Group;
};

export type ActorSVGPartSpec = Omit<CurveStyle, 'name' | 'key'> & {
	/** SVG `<path d="...">` command string in shared actor SVG coordinates. */
	d: string;
	/** Optional per-part size override (when omitted, all parts normalize together to preserve relative scale & placement). */
	size?: number;
	/** Optional per-part center override. */
	center?: Vec3;
};

export class Actor extends Group {
	readonly #parts = new Map<string, Shape>();
	readonly #joints = new Map<string, Group>();

	constructor(options: ActorOptions = {}) {
		const { parts, anchors, ...groupOpts } = options;
		const items: Shape[] = parts ? Object.values(parts) : [];
		super(...items, groupOpts);

		if (parts) {
			for (const [key, shape] of Object.entries(parts)) {
				this.#parts.set(key, shape);
			}
		}
		if (anchors) {
			for (const [name, localOrFn] of Object.entries(anchors)) {
				this.defineAnchor(name, localOrFn);
			}
		}
	}

	/** Registers a named child part on this `Actor` and attaches it to `parent ?? this`. */
	addPart<T extends Shape>(key: string, shape: T, parent: Group = this): T {
		if (this.#parts.has(key)) {
			throw new Error(`Duplicate part or joint name "${key}" on Actor "${this.name}".`);
		}
		this.#parts.set(key, shape);
		parent.add(shape);
		return shape;
	}

	/** Looks up a named child part (`actor.part('arm')`), throwing a clear error if unknown. */
	part<T extends Shape = Shape>(key: string): T {
		const found = this.#parts.get(key);
		if (!found) {
			const known = [...this.#parts.keys()].join(', ') || '(none)';
			throw new Error(`Unknown part "${key}" on Actor "${this.name}". Available parts: ${known}.`);
		}
		return found as T;
	}

	/** Names of all registered parts on this `Actor`. */
	get partNames(): string[] {
		return [...this.#parts.keys()];
	}

	/**
	 * Creates and registers an articulated child `Group` whose pivot is pinned at `localPivot`
	 * (pass a trailing `{ parent: shoulder }` option to nest multi-link `shoulder -> elbow -> wrist` chains).
	 */
	joint(name: string, localPivot: Vec3, ...items: (Shape | ActorJointOptions)[]): Group {
		const last = items[items.length - 1];
		const hasOpts = last !== undefined && !(last instanceof Shape);
		const opts: ActorJointOptions = hasOpts ? (last as ActorJointOptions) : {};
		const children = (hasOpts ? items.slice(0, -1) : items) as Shape[];
		const host = opts.parent ?? this;

		if (this.#parts.has(name) || this.#joints.has(name)) {
			throw new Error(`Duplicate part or joint name "${name}" on Actor "${this.name}".`);
		}
		const g = new Group(...children, {
			name: `${this.name}:${name}`,
			key: name,
			pivot: localPivot
		});
		this.#joints.set(name, g);
		this.#parts.set(name, g);
		host.add(g);
		this.attach(name, () => host.transformPoint(localPivot));
		return g;
	}

	/** Registers a local coordinate (or reactive local point) as a stage-space `attach` anchor. */
	defineAnchor(name: string, localPoint: Vec3 | (() => Vec3)): this {
		return this.attach(name, () =>
			this.transformPoint(typeof localPoint === 'function' ? localPoint() : localPoint)
		);
	}

	/** Returns a reactive `() => Vec3` world-space point getter for any registered anchor or joint `name`. */
	anchor(name: string): () => Vec3 {
		return () => this.resolveAttach(name);
	}

	/**
	 * Builds a multi-part 2D vector `Actor` from named SVG `<path d="...">` definitions,
	 * normalizing all parts against their **shared** SVG bounding box so relative sizes and
	 * positions (e.g. a computer's screen vs. stand, or a character's head vs. torso) stay intact.
	 */
	static fromSVG(
		name: string,
		svgParts: Record<string, string | ActorSVGPartSpec>,
		options: Omit<ActorOptions, 'parts' | 'name'> & {
			role?: ColorRole;
			size?: number;
			center?: Vec3;
			flipY?: boolean;
			curveSamples?: number;
		} = {}
	): Actor {
		const {
			size: actorSize = 1.8,
			center: actorCenter = ORIGIN,
			flipY,
			curveSamples,
			...actorOpts
		} = options;

		const parsedEntries = Object.entries(svgParts).map(([key, raw]) => {
			const spec: ActorSVGPartSpec = typeof raw === 'string' ? { d: raw } : raw;
			const rawPieces = parseRawSvgPath(spec.d, { flipY, curveSamples });
			return { key, spec, rawPieces };
		});

		const sharedPts = parsedEntries
			.filter((e) => e.spec.size === undefined)
			.flatMap((e) => e.rawPieces.flatMap((p) => p.points));
		const sharedBox =
			sharedPts.length > 0 ? boundsFromPoints(sharedPts) : boundsFromPoints([ORIGIN]);
		const sharedSpan = Math.max(
			sharedBox.max[0] - sharedBox.min[0],
			sharedBox.max[1] - sharedBox.min[1],
			1e-6
		);
		const sharedScale = actorSize / sharedSpan;

		const parts: Record<string, Shape> = {};
		for (const { key, spec, rawPieces } of parsedEntries) {
			const { d, size, center, ...style } = spec;
			let pts: PathPiece[];
			if (size !== undefined) {
				pts = svgPathPoints(d, {
					size,
					center: center ?? actorCenter,
					flipY,
					curveSamples
				});
			} else if (center !== undefined) {
				const partPts = rawPieces.flatMap((p) => p.points);
				const partBox = partPts.length > 0 ? boundsFromPoints(partPts) : sharedBox;
				pts = rawPieces.map(({ points, closed }) => ({
					closed,
					points: points.map((p): Vec3 => [
						center[0] + (p[0] - partBox.center[0]) * sharedScale,
						center[1] + (p[1] - partBox.center[1]) * sharedScale,
						center[2] + (p[2] - partBox.center[2]) * sharedScale
					])
				}));
			} else {
				pts = rawPieces.map(({ points, closed }) => ({
					closed,
					points: points.map((p): Vec3 => [
						actorCenter[0] + (p[0] - sharedBox.center[0]) * sharedScale,
						actorCenter[1] + (p[1] - sharedBox.center[1]) * sharedScale,
						actorCenter[2] + (p[2] - sharedBox.center[2]) * sharedScale
					])
				}));
			}
			parts[key] = new Curve(() => pts, {
				name: `${name}:${key}`,
				key,
				role: style.role ?? actorOpts.role ?? 'ink',
				...style
			});
		}
		return new Actor({ ...actorOpts, name, parts });
	}
}
