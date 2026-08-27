import type { TreeOrientation } from '../graph/tidyTree';
import { pruneToVisible, type TreeLayoutOptions } from './treeLayout';
import type { TreeModel, TreeNode } from './treeModel';

/**
 * The mind map's layout: radial, and deliberately unranked.
 *
 * The reference is `Tree view-1787354142527.png`, the holiday map. The thing
 * that separates it from the rigid diagram is not that its edges curve. It is
 * that nothing lines up: branches leave the centre at their own angles, a
 * chain wanders as it travels outward, and two siblings sit at different
 * distances from the centre. A tidy tree puts every node of a generation on a
 * rank, and mirroring two of them around a centre still produces ranks, only
 * in two directions. That is a rigid layout wearing curves.
 *
 * So this places by angle and radius, and then breaks the ring on purpose.
 * Four rules, in the order they apply:
 *
 * 1. **Sectors.** Branches are dealt into two fans rather than spread around
 *    the full clock, because the reference is legible left-to-right and a full
 *    circle is not. Horizontal puts the fans at 3 and 9 o'clock, vertical at 12
 *    and 6. This is the whole of what `Direction` means to a mind map: the fans
 *    rotate, nothing else changes.
 * 2. **Weighted slices.** A branch's share of its fan is proportional to how
 *    many leaves hang off it, so a bushy branch gets sky and a lone chain does
 *    not get a quarter of the map to itself. Children subdivide their parent's
 *    slice by the same rule, which is what keeps a child near its parent's
 *    angle while still spreading siblings out. `graph/radialLayout.ts`
 *    documents the same subdivision for the graph's focus mode.
 * 3. **Nudge and drift.** Radius is `depth * ringGap` plus a small offset keyed
 *    on the node's `chain`, and a node that is an only child is pushed a few
 *    degrees off its parent's angle. Without the first, every generation lands
 *    on a visible circle, which is a rank in polar coordinates. Without the
 *    second, a chain of only-children draws as a straight spoke, where the
 *    reference curves. Both are deterministic functions of the chain, so the
 *    same base always draws the same map: a random jitter would rearrange the
 *    picture on every re-query.
 * 4. **Collide outward.** Nodes are drawn at the size of their label, so two
 *    neighbours in a narrow slice can overlap. The later one moves outward
 *    until it clears. Moving outward rather than sideways is what produces the
 *    reference's staggered radii instead of fighting them.
 *
 * Pure and DOM-free, like `treeLayout.ts` and `tidyTree.ts`. Collapse comes
 * from the same `chain`-keyed map the outline persists, through the same
 * `pruneToVisible`, so a subtree shut in one mode is shut in all three.
 */

/**
 * Every constant the four rules above lean on, in one block, because three of
 * them are deterministic fudges stacked on each other and tuning one in
 * isolation is how a map starts to look accidental.
 */
export const RADIAL_TUNING = {
	/** How much of the clock one fan may use. 140 degrees leaves a clear gap
	 * above and below the centre, which is what keeps the two fans reading as
	 * two sides rather than as one ring with a seam. */
	sectorSpan: (140 * Math.PI) / 180,
	/** Radius jitter, as a fraction of the ring gap, applied either way. A
	 * sixth is enough to break the ring visually and small enough that depth is
	 * still readable as distance. */
	nudgeFraction: 1 / 6,
	/** How far an only child is pushed off its parent's angle. Eight degrees
	 * per generation accumulates into the reference's gentle curve over a chain
	 * of four or five, without ever bending a branch back on itself. */
	driftAngle: (8 * Math.PI) / 180,
	/** Where the accumulated drift stops. Past forty degrees a chain has turned
	 * far enough to start travelling back across its own branch. */
	maxDrift: (40 * Math.PI) / 180,
	/** A slice narrower than twice the drift is left alone: drifting inside it
	 * would push a node onto its neighbour to save it from a straight line. */
	minDriftSlice: (24 * Math.PI) / 180,
	/** Clear space between two node bounds at the same depth, in world units. */
	collideGap: 8,
	/**
	 * How far a ring may be pushed out to clear its own crowding, in ring gaps
	 * beyond where it would otherwise sit. Past this the slice is too narrow
	 * for the labels in it and the honest answer is to collapse something, not
	 * to fling one generation into the next county.
	 *
	 * Counted in gaps rather than as a multiple of the ring's own radius. A
	 * multiple caps the first ring at a few hundred units and the fifth at a
	 * few thousand, which is backwards: clearance is an absolute distance, so
	 * the ring that needs the most room to spread a given label is the one
	 * closest to the centre. The multiplier version left the first ring
	 * overlapping itself while every ring outside it had room to spare.
	 */
	maxExtraRings: 4,
} as const;

export interface RadialTreeOptions extends Pick<TreeLayoutOptions, 'toggled' | 'expandToDepth'> {
	/** Horizontal fans the branches left and right, vertical up and down. The
	 * view's stored `treeOrientation` maps straight onto this. */
	orientation: TreeOrientation;
	/** World units per generation, before the nudge. */
	ringGap: number;
	/**
	 * What the renderer will draw the node at, used only by the collide pass.
	 * Defaults to a square of `ringGap / 2`, so a caller that has not measured
	 * its labels yet still gets a map with no overlaps at the default zoom.
	 */
	sizeOf?: (node: TreeNode) => { width: number; height: number };
}

/** One node placed on the canvas. `x` and `y` are what the renderer draws at;
 * `angle` and `radius` are kept because the edge painter needs the radial
 * direction at each end to curve a branch the way the reference does, and
 * recovering it from the point alone is wrong for the centre. */
export interface RadialPlacedNode {
	node: TreeNode;
	x: number;
	y: number;
	angle: number;
	radius: number;
	depth: number;
	/** Whether this node has children in the model that the layout pruned. */
	collapsed: boolean;
	/**
	 * The first-ring node this one hangs off, by id, or its own id when it is
	 * one. The renderer colours a whole branch from this. Null on the centre,
	 * which belongs to no branch.
	 */
	branchId: string | null;
}

export interface RadialEdge {
	parent: RadialPlacedNode;
	child: RadialPlacedNode;
}

export interface RadialTreeLayout {
	placed: RadialPlacedNode[];
	byId: Map<string, RadialPlacedNode>;
	edges: RadialEdge[];
	/**
	 * The node at the centre, or null when the base has more than one root.
	 *
	 * A forest has no single thing to put in the middle, and inventing one
	 * would be inventing a node the base does not contain. Instead the roots
	 * themselves become the first ring around an empty centre, which is also
	 * what a base grouped into several groups wants: one fan per group.
	 */
	centerId: string | null;
}

const EMPTY_LAYOUT: RadialTreeLayout = { placed: [], byId: new Map(), edges: [], centerId: null };

export function computeRadialTreeLayout(model: TreeModel, options: RadialTreeOptions): RadialTreeLayout {
	if (model.roots.length === 0) return EMPTY_LAYOUT;

	const { visible, children, collapsed, parentOf } = pruneToVisible(model, options);
	const centerId = model.roots.length === 1 ? model.roots[0].id : null;
	const firstRing = centerId === null
		? model.roots.map((root) => root.id)
		: children.get(centerId) ?? [];

	const weights = leafWeights(visible, children, parentOf);
	const placed: RadialPlacedNode[] = [];
	const byId = new Map<string, RadialPlacedNode>();

	const add = (entry: RadialPlacedNode): void => {
		placed.push(entry);
		byId.set(entry.node.id, entry);
	};

	if (centerId !== null) {
		const node = visible.get(centerId);
		if (node !== undefined) {
			add({
				node,
				x: 0,
				y: 0,
				angle: 0,
				radius: 0,
				depth: 0,
				collapsed: collapsed.has(centerId),
				branchId: null,
			});
		}
	}

	// Depth is measured from the centre, so a first-ring node sits on ring one
	// whether it is the centre's child or a root of a forest. That keeps radius
	// meaning the same thing in both cases.
	for (const { id, start, end } of dealToFans(firstRing, weights, options.orientation)) {
		placeSubtree(id, start, end, 1, id, {
			visible,
			children,
			collapsed,
			weights,
			options,
			add,
		});
	}

	assignRadii(placed, options);
	for (const entry of placed) {
		entry.x = Math.cos(entry.angle) * entry.radius;
		entry.y = Math.sin(entry.angle) * entry.radius;
	}

	// Sorted by depth so the renderer draws generations in order, the same
	// reason `computeTreeLayout` sorts: otherwise any overlap between a node
	// and a branch looks arbitrary between renders.
	placed.sort((a, b) => a.depth - b.depth);

	const edges: RadialEdge[] = [];
	for (const [childId, parentId] of parentOf) {
		const child = byId.get(childId);
		const parent = byId.get(parentId);
		if (child === undefined || parent === undefined) continue;
		edges.push({ parent, child });
	}

	return { placed, byId, edges, centerId };
}

interface PlaceContext {
	visible: Map<string, TreeNode>;
	children: Map<string, string[]>;
	collapsed: Set<string>;
	weights: Map<string, number>;
	options: RadialTreeOptions;
	add: (entry: RadialPlacedNode) => void;
}

/**
 * Places one node at the middle of the slice it was given, then hands each of
 * its children a share of that slice.
 *
 * Iterative for the same reason every other walk in this plugin is: a
 * `parentProperty` chain has no depth bound and a layout is a bad place to
 * meet the engine's stack limit.
 */
function placeSubtree(
	rootId: string,
	rootStart: number,
	rootEnd: number,
	rootDepth: number,
	branchId: string,
	context: PlaceContext,
): void {
	interface Pending {
		id: string;
		start: number;
		end: number;
		depth: number;
		/** Whether this node is its parent's only child, carried down rather
		 * than looked up: finding it by searching the child lists would be a
		 * scan of the whole tree per node. */
		onlyChild: boolean;
		/** Drift carried down from the chain above, so a run of only children
		 * curves in one direction rather than wobbling either side of its
		 * slice. Reset to zero wherever a node has real siblings, since they
		 * are given slices of their own to sit in. */
		bias: number;
	}
	const stack: Pending[] = [
		{ id: rootId, start: rootStart, end: rootEnd, depth: rootDepth, onlyChild: false, bias: 0 },
	];
	// One direction per branch, not per node: the reference's chains curl one
	// way along their whole length.
	const direction = hash01(branchId) < 0.5 ? -1 : 1;

	while (stack.length > 0) {
		const { id, start, end, depth, onlyChild, bias } = stack.pop() as Pending;
		const node = context.visible.get(id);
		if (node === undefined) continue;

		const kids = context.children.get(id) ?? [];
		const middle = (start + end) / 2;
		// An only child inherits its parent's slice exactly, so without this it
		// inherits its parent's angle exactly and the chain draws as a spoke.
		const wanted = onlyChild ? bias + direction * RADIAL_TUNING.driftAngle : bias;
		const angle = driftedAngle(start, end, middle, wanted);
		// What the next generation inherits, measured from its own slice's
		// centre, which is this node's slice centre when it is an only child.
		const carried = kids.length === 1 ? angle - middle : 0;

		// Radius is left to `assignRadii`, which needs the whole ring before it
		// can tell how far out that ring has to sit.
		context.add({
			node,
			x: 0,
			y: 0,
			angle,
			radius: 0,
			depth,
			collapsed: context.collapsed.has(id),
			branchId,
		});

		if (kids.length === 0) continue;
		let cursor = start;
		const total = kids.reduce((sum, kid) => sum + (context.weights.get(kid) ?? 1), 0);
		for (const kid of kids) {
			const share = ((context.weights.get(kid) ?? 1) / total) * (end - start);
			stack.push({
				id: kid,
				start: cursor,
				end: cursor + share,
				depth: depth + 1,
				onlyChild: kids.length === 1,
				bias: carried,
			});
			cursor += share;
		}
	}
}

/**
 * The slice's centre, plus however far the chain above has drifted, capped and
 * then clamped inside the slice.
 *
 * Capped because an unbounded accumulation would eventually turn a long chain
 * back across its own branch, and clamped because leaving the slice would put
 * the node on a cousin's line, which is the one thing the slice rule exists to
 * prevent. A slice too narrow to drift inside simply does not: bending a node
 * onto its neighbour to save it from a straight line is not a trade worth
 * making.
 */
function driftedAngle(start: number, end: number, middle: number, wanted: number): number {
	if (end - start < RADIAL_TUNING.minDriftSlice) return middle;
	const capped = Math.max(-RADIAL_TUNING.maxDrift, Math.min(RADIAL_TUNING.maxDrift, wanted));
	return Math.min(end, Math.max(start, middle + capped));
}

/** Deterministic radius offset, up to `nudgeFraction` of a ring either way. */
function nudge(node: TreeNode, ringGap: number): number {
	return (hash01(`${node.chain} :: radius`) - 0.5) * 2 * RADIAL_TUNING.nudgeFraction * ringGap;
}

/**
 * Splits the first ring into two fans and gives each branch a slice of its
 * fan.
 *
 * Branches are dealt heaviest first into whichever fan is lighter, so the two
 * sides carry roughly the same number of leaves rather than the same number of
 * branches: one bushy branch opposite four twigs is the case a naive
 * alternating split gets wrong. Ties break on model order, and the dealing is
 * a pure function of the weights, so the same base always deals the same way.
 *
 * Inside a fan the branches are put back in model order before slicing, so
 * reading down one side follows the base's own order rather than the order
 * they happened to be dealt in.
 */
function dealToFans(
	firstRing: readonly string[],
	weights: Map<string, number>,
	orientation: TreeOrientation,
): Array<{ id: string; start: number; end: number }> {
	if (firstRing.length === 0) return [];

	const [centreA, centreB] = orientation === 'topDown'
		// Screen coordinates: y grows downward, so -PI/2 is the top fan.
		? [-Math.PI / 2, Math.PI / 2]
		: [0, Math.PI];

	const order = new Map(firstRing.map((id, index) => [id, index]));
	const fans: Array<{ ids: string[]; weight: number; centre: number }> = [
		{ ids: [], weight: 0, centre: centreA },
		{ ids: [], weight: 0, centre: centreB },
	];
	const byWeight = [...firstRing].sort((a, b) => {
		const difference = (weights.get(b) ?? 1) - (weights.get(a) ?? 1);
		return difference !== 0 ? difference : (order.get(a) ?? 0) - (order.get(b) ?? 0);
	});
	for (const id of byWeight) {
		const fan = fans[0].weight <= fans[1].weight ? fans[0] : fans[1];
		fan.ids.push(id);
		fan.weight += weights.get(id) ?? 1;
	}

	const slices: Array<{ id: string; start: number; end: number }> = [];
	for (const fan of fans) {
		if (fan.ids.length === 0) continue;
		fan.ids.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
		const span = RADIAL_TUNING.sectorSpan;
		let cursor = fan.centre - span / 2;
		for (const id of fan.ids) {
			const share = ((weights.get(id) ?? 1) / fan.weight) * span;
			slices.push({ id, start: cursor, end: cursor + share });
			cursor += share;
		}
	}
	return slices;
}

/**
 * Leaves under each node, which is what a slice is proportional to.
 *
 * Leaves rather than total descendants, because the map's crowding is set by
 * how many things end up drawn at the outside of a branch. A deep chain of
 * single children needs no more sky than one leaf does, and counting
 * descendants would hand it as much room as a wide shallow branch.
 *
 * Pre-order from the roots, then folded in reverse, which is what guarantees
 * every child is resolved before its parent asks for it. The first cut seeded
 * the walk from every visible node instead, and since the pruned map lists
 * parents before children, the children were popped first and every parent was
 * folded before them: each fell back to a weight of one, so a parent's weight
 * came out as its number of children and a deep branch counted as a twig. It
 * was invisible in the drawn map whenever the branches landed in different
 * fans, since a fan with one branch in it hands over the whole sector either
 * way.
 */
function leafWeights(
	visible: Map<string, TreeNode>,
	children: Map<string, string[]>,
	parentOf: Map<string, string>,
): Map<string, number> {
	const weights = new Map<string, number>();
	const order: string[] = [];
	// Roots only. A node with no entry in `parentOf` is either a real root or
	// the centre, and every other node is reached by walking down.
	const stack = [...visible.keys()].filter((id) => !parentOf.has(id));
	// `seen` guards against a malformed model looping rather than against the
	// traversal revisiting: a tree reaches each node once.
	const seen = new Set<string>();
	while (stack.length > 0) {
		const id = stack.pop() as string;
		if (seen.has(id)) continue;
		seen.add(id);
		order.push(id);
		for (const kid of children.get(id) ?? []) stack.push(kid);
	}
	for (let index = order.length - 1; index >= 0; index -= 1) {
		const id = order[index];
		const kids = children.get(id) ?? [];
		if (kids.length === 0) {
			weights.set(id, 1);
			continue;
		}
		let sum = 0;
		for (const kid of kids) sum += weights.get(kid) ?? 1;
		weights.set(id, sum);
	}
	return weights;
}

/**
 * Decides how far out each ring sits, then nudges each node off it.
 *
 * A ring is pushed out far enough that its tightest angular pair clears, which
 * is chord geometry: two nodes an angle `d` apart on a circle of radius `r`
 * are `2r sin(d/2)` apart, so the radius that clears a given gap falls
 * straight out of it. Scaling the whole ring rather than moving the offending
 * node is deliberate. The first cut pushed individual nodes outward until they
 * cleared, and in a crowded generation that flung one sibling half a ring
 * past its neighbours while the rest stayed put; the map read as a spiral
 * rather than as a tree. A ring that moves as a unit keeps every sibling
 * comparable, and the per-node nudge on top is what stops it reading as a
 * circle.
 *
 * Rings never move inward and never overtake each other, so depth still reads
 * as distance from the centre.
 */
function assignRadii(placed: RadialPlacedNode[], options: RadialTreeOptions): void {
	const byDepth = new Map<number, RadialPlacedNode[]>();
	for (const entry of placed) {
		const ring = byDepth.get(entry.depth);
		if (ring === undefined) byDepth.set(entry.depth, [entry]);
		else ring.push(entry);
	}

	const nudgeRoom = RADIAL_TUNING.nudgeFraction * options.ringGap;
	let previousRadius = 0;
	let previousReach = 0;
	for (const depth of [...byDepth.keys()].sort((a, b) => a - b)) {
		const ring = byDepth.get(depth) as RadialPlacedNode[];
		const base = depth * options.ringGap;
		let radius = base;

		// The centre sits at the origin and is not a ring to be spaced: it is
		// one node at radius zero. Falling through to the general case gave it
		// a radius of one gap, which nothing drew but which every ring outside
		// it was then measured from, so the whole map was padded by a phantom
		// generation.
		if (depth === 0) {
			previousRadius = 0;
			previousReach = ringReach(ring, options);
			for (const entry of ring) entry.radius = 0;
			continue;
		}

		if (ring.length > 1) {
			ring.sort((a, b) => a.angle - b.angle);
			// The pair either side of the wrap is a neighbour too: the last node
			// of the ring and the first one are as close as the turn between
			// them, however far apart their raw angles read.
			for (let index = 1; index <= ring.length; index += 1) {
				const previous = ring[index - 1];
				const current = index === ring.length ? ring[0] : ring[index];
				if (previous === current) continue;
				const separation = index === ring.length
					? Math.PI * 2 - (ring[ring.length - 1].angle - ring[0].angle)
					: current.angle - previous.angle;
				if (separation <= 0) continue;
				// Both ends can be nudged towards each other, so the clearance
				// has to hold at the worst case rather than at the nominal one.
				const clearance = boundingRadius(previous, options)
					+ boundingRadius(current, options)
					+ RADIAL_TUNING.collideGap
					+ nudgeRoom * 2;
				// Half a turn or more apart is two nodes on opposite sides of
				// the map, where the sine stops growing and the formula stops
				// meaning anything.
				if (separation >= Math.PI) continue;
				const needed = clearance / (2 * Math.sin(separation / 2));
				if (needed > radius) {
					radius = Math.min(needed, base + RADIAL_TUNING.maxExtraRings * options.ringGap);
				}
			}
		}

		// Then the radial direction, which the angular pass says nothing about.
		// A node is drawn at the size of its label, so a ring one gap out from
		// its parent's can still sit on top of it: two pills 190 wide, one
		// behind the other along the same radius, need 190 between their
		// centres and a ring gap of 150 does not provide it. The clearance is
		// each ring's deepest reach along its own radius, which for a rounded
		// box is its half-width or its half-height depending on which way it
		// happens to point.
		const reach = ringReach(ring, options);
		radius = Math.max(
			radius,
			previousRadius + previousReach + reach + RADIAL_TUNING.collideGap + nudgeRoom * 2,
			previousRadius + options.ringGap,
		);
		previousRadius = radius;
		previousReach = reach;
		for (const entry of ring) entry.radius = radius + nudge(entry.node, options.ringGap);
	}
}

/** How far the furthest node of a ring reaches along its own radius, which is
 * what has to clear the ring inside it. */
function ringReach(ring: readonly RadialPlacedNode[], options: RadialTreeOptions): number {
	let reach = 0;
	for (const entry of ring) {
		const size = sizeOf(entry, options);
		// The node is a box, so its reach along a given direction is whichever
		// of the two half-extents that direction meets first. Using the
		// bounding radius instead would reserve the diagonal of every pill in
		// every direction, which on a wide flat pill is most of a ring of air.
		const cos = Math.abs(Math.cos(entry.angle));
		const sin = Math.abs(Math.sin(entry.angle));
		const horizontal = cos > 1e-6 ? size.width / 2 / cos : Infinity;
		const vertical = sin > 1e-6 ? size.height / 2 / sin : Infinity;
		reach = Math.max(reach, Math.min(horizontal, vertical));
	}
	return reach;
}

function sizeOf(entry: RadialPlacedNode, options: RadialTreeOptions): { width: number; height: number } {
	return options.sizeOf?.(entry.node) ?? { width: options.ringGap / 2, height: options.ringGap / 2 };
}

function boundingRadius(entry: RadialPlacedNode, options: RadialTreeOptions): number {
	const size = sizeOf(entry, options);
	return Math.hypot(size.width, size.height) / 2;
}

/**
 * FNV-1a over the string, mapped into [0, 1).
 *
 * A hash rather than a random number because every use of it here has to
 * survive a re-query: the map is rebuilt from scratch whenever the base's data
 * changes, and a node whose nudge came from `Math.random` would jump every
 * time. Keyed on `chain`, like the collapse state, so a node keeps its own
 * shape through a hierarchy reorder.
 */
function hash01(value: string): number {
	let hash = 0x811c9dc5;
	for (let index = 0; index < value.length; index += 1) {
		hash ^= value.charCodeAt(index);
		hash = Math.imul(hash, 0x01000193);
	}
	return ((hash >>> 0) % 100000) / 100000;
}
