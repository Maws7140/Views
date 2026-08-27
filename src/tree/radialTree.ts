import type { TreeOrientation } from '../graph/tidyTree';
import { pruneToVisible, type TreeLayoutOptions } from './treeLayout';
import type { TreeModel, TreeNode } from './treeModel';

/**
 * The mind map's layout: branches fanned around a centre, each laid out in its
 * own frame.
 *
 * The reference is `Tree view-1787354142527.png`, the holiday map, and the
 * thing to notice in it is what happens past the first ring. The five branches
 * leave the centre at five different angles, but `family`'s four children do
 * not fan out: they are stacked one above the other at about the same distance
 * from the centre. So are `ticket`'s pair and `transportation`'s. The fan is
 * how the map is divided; stacking is how a branch is filled. Every mind map
 * tool works this way, and none of them fans past the first ring, for the
 * reason below.
 *
 * The first cut of this fanned all the way down, giving every node an angular
 * slice of its parent's. It is the obvious reading of "radial" and it does not
 * survive contact with a real base. A slice halves with every generation, and
 * clearing a label inside a slice of angle `d` needs a radius of roughly
 * `label / d`, so each generation had to sit several times further out than the
 * one before. Five hundred notes drew a map tens of thousands of units across,
 * which fits on screen only at a zoom where every label has vanished. Stacking
 * costs a node its own height once, wherever it sits, so the map grows with the
 * number of notes rather than exponentially with depth.
 *
 * What is left of the radial idea is what the reference actually shows:
 *
 * 1. **Fans.** The first ring is dealt into two fans, at 3 and 9 o'clock or at
 *    12 and 6, each branch taking a share proportional to how much it holds.
 *    This is the whole of what `Direction` means to a mind map.
 * 2. **Branch frames.** A branch is laid out along its own direction: `along`
 *    is distance outward, `across` is the stack. A branch pointing up and one
 *    pointing right are the same layout, rotated, which is what keeps a compact
 *    map from reading as ranked columns.
 * 3. **Nudge and drift.** A deterministic offset outward per node, and a
 *    sideways lean that accumulates down a chain of only children. Without the
 *    first a generation lands on a line; without the second a chain of only
 *    children draws as a straight spoke where the reference curves. Both are
 *    functions of the node's `chain`, so the same base always draws the same
 *    map rather than rearranging itself on every re-query.
 *
 * Pure and DOM-free, like `treeLayout.ts` and `tidyTree.ts`. Collapse comes
 * from the same `chain`-keyed map the outline persists, through the same
 * `pruneToVisible`, so a subtree shut in one mode is shut in all three. That
 * matters more here than anywhere else: a mind map of a whole vault is not
 * something anybody reads, and `Expand to depth` plus a click to open a branch
 * is how one is meant to be used.
 */

/**
 * Every constant the layout leans on, in one block, because several of them
 * are deterministic fudges stacked on each other and tuning one in isolation
 * is how a map starts to look accidental.
 */
export const RADIAL_TUNING = {
	/** How much of the clock one fan may use. 140 degrees leaves a clear gap
	 * above and below the centre, which is what keeps the two fans reading as
	 * two sides rather than as one ring with a seam. */
	sectorSpan: (140 * Math.PI) / 180,
	/**
	 * Outward jitter, as a fraction of the *requested* ring gap, applied either
	 * way.
	 *
	 * Of the ring gap rather than of the level gap, and folded into the level
	 * gap below, because it is clearance the layout has to buy rather than
	 * clearance it can spend: two nodes a level apart, one nudged towards the
	 * other, are closer than a level, and a jitter measured as a fraction of
	 * whatever gap it was then allowed to eat could always eat all of it.
	 */
	nudgeFraction: 1 / 6,
	/** How far an only child leans off its parent's line, as a fraction of the
	 * level gap, accumulating down the chain. */
	driftFraction: 0.22,
	/** Where that accumulation stops, in level gaps. Past this a chain has
	 * leaned far enough to start travelling back across its own branch. */
	maxDriftLevels: 1.2,
	/** Clear space between two neighbouring nodes, in world units. */
	gap: 12,
} as const;

export interface RadialTreeOptions extends Pick<TreeLayoutOptions, 'toggled' | 'expandToDepth'> {
	/** Horizontal fans the branches left and right, vertical up and down. The
	 * view's stored `treeOrientation` maps straight onto this. */
	orientation: TreeOrientation;
	/** World units between one generation and the next, before the nudge, and
	 * the floor on how far the first ring sits from the centre. */
	ringGap: number;
	/**
	 * What the renderer will draw each node at. Every clearance in here is
	 * measured from it, so a caller that has not measured its labels gets a map
	 * laid out for squares of `ringGap / 2`.
	 */
	sizeOf?: (node: TreeNode) => { width: number; height: number };
}

/** One node placed on the canvas. `x` and `y` are what the renderer draws at;
 * `angle` is the direction its branch travels, which the edge painter needs in
 * order to curve a branch the way the reference does. */
export interface RadialPlacedNode {
	node: TreeNode;
	x: number;
	y: number;
	angle: number;
	/** Distance along the branch, which is not `hypot(x, y)`: a node stacked
	 * off the branch's line is further from the centre than its own generation.
	 * The renderer uses this for nothing and the tests use it for depth. */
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

interface Size {
	width: number;
	height: number;
}

interface LayoutContext {
	visible: Map<string, TreeNode>;
	children: Map<string, string[]>;
	collapsed: Set<string>;
	sizeOf: (id: string) => Size;
	options: RadialTreeOptions;
	/** Subtree thickness by id, for one branch angle at a time. The walk asks
	 * for the same subtree once per sibling, and recomputing it each time would
	 * make a deep tree quadratic. */
	thickness: Map<string, number>;
}

const EMPTY_LAYOUT: RadialTreeLayout = { placed: [], byId: new Map(), edges: [], centerId: null };

export function computeRadialTreeLayout(model: TreeModel, options: RadialTreeOptions): RadialTreeLayout {
	if (model.roots.length === 0) return EMPTY_LAYOUT;

	const { visible, children, collapsed, parentOf } = pruneToVisible(model, options);
	const fallback = { width: options.ringGap / 2, height: options.ringGap / 2 };
	const context: LayoutContext = {
		visible,
		children,
		collapsed,
		sizeOf: (id) => {
			const node = visible.get(id);
			return node === undefined ? fallback : options.sizeOf?.(node) ?? fallback;
		},
		options,
		thickness: new Map(),
	};

	const centerId = model.roots.length === 1 ? model.roots[0].id : null;
	const firstRing = centerId === null
		? model.roots.map((root) => root.id)
		: children.get(centerId) ?? [];

	const placed: RadialPlacedNode[] = [];
	const byId = new Map<string, RadialPlacedNode>();
	const add = (entry: RadialPlacedNode): void => {
		placed.push(entry);
		byId.set(entry.node.id, entry);
	};

	const centerNode = centerId === null ? undefined : visible.get(centerId);
	if (centerNode !== undefined) {
		add({
			node: centerNode,
			x: 0,
			y: 0,
			angle: 0,
			radius: 0,
			depth: 0,
			collapsed: collapsed.has(centerId as string),
			branchId: null,
		});
	}

	for (const fan of dealToFans(firstRing, context)) placeFan(fan.ids, fan.angle, context, add);

	// Sorted by depth so the renderer draws generations in order: otherwise any
	// overlap between a node and a branch looks arbitrary between renders.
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

/**
 * Lays one fan out in its own frame and rotates the result into the world.
 *
 * `along` is distance outward from the centre, `across` is the stack, both in
 * the fan's own direction, so the left fan is the right one turned around and
 * the vertical pair are both turned a quarter. That rotation is the entire
 * difference between the two `Direction` settings.
 *
 * The first ring is stacked exactly like every generation under it, which is
 * the part that took two tries to get right. Spreading the first ring by angle
 * and stacking below it means the ring has to sit far enough out that its
 * arc can hold every leaf in the map: five hundred notes put the first ring
 * eighteen thousand units from the centre, and the whole map only fit on
 * screen at a zoom where nothing was legible. Stacking it costs each branch
 * its own thickness once. With five branches the stack is short and their
 * curves leave the centre at visibly different angles, which is the reference's
 * fan; with a hundred branches it becomes a column, which is what every mind
 * map tool degrades to and the only thing that can be read at that size.
 *
 * Iterative, for the reason every walk in this plugin is: a `parentProperty`
 * chain has no depth bound and a layout is a bad place to meet the engine's
 * stack limit.
 */
function placeFan(
	ids: readonly string[],
	angle: number,
	context: LayoutContext,
	add: (entry: RadialPlacedNode) => void,
): void {
	if (ids.length === 0) return;
	const direction = { x: Math.cos(angle), y: Math.sin(angle) };
	const across = { x: -direction.y, y: direction.x };
	// Thickness depends on the angle it was measured at, and each fan has its
	// own, so a memo from the other fan is stale.
	context.thickness.clear();
	const levelGap = levelGapFor(angle, context);
	const maxDrift = RADIAL_TUNING.maxDriftLevels * levelGap;

	interface Pending {
		id: string;
		depth: number;
		/** Centre of the span this node's subtree owns, across the fan. */
		center: number;
		/** Sideways lean carried down from the chain above. */
		drift: number;
		onlyChild: boolean;
		/** The first-ring node this one hangs off, which is what colours it. */
		branchId: string;
	}

	const spans = ids.map((id) => thicknessOf(id, angle, context));
	const total = spans.reduce((sum, span) => sum + span, 0);
	let cursor = -total / 2;
	const stack: Pending[] = [];
	ids.forEach((id, index) => {
		stack.push({
			id,
			depth: 1,
			center: cursor + spans[index] / 2,
			drift: 0,
			onlyChild: false,
			branchId: id,
		});
		cursor += spans[index];
	});

	while (stack.length > 0) {
		const { id, depth, center, drift, onlyChild, branchId } = stack.pop() as Pending;
		const node = context.visible.get(id);
		if (node === undefined) continue;

		const lean = onlyChild
			? clamp(drift + RADIAL_TUNING.driftFraction * levelGap, -maxDrift, maxDrift)
			: drift;
		const along = depth * levelGap + nudge(node, context.options);
		const offset = center + lean;
		add({
			node,
			x: direction.x * along + across.x * offset,
			y: direction.y * along + across.y * offset,
			angle,
			radius: along,
			depth,
			collapsed: context.collapsed.has(id),
			branchId,
		});

		const kids = context.children.get(id) ?? [];
		if (kids.length === 0) continue;
		// Each child owns a slice of the stack as thick as its own subtree, so
		// a bushy child is given room and a leaf is given one line.
		const childSpans = kids.map((kid) => thicknessOf(kid, angle, context));
		const childTotal = childSpans.reduce((sum, span) => sum + span, 0);
		let childCursor = offset - childTotal / 2;
		kids.forEach((kid, index) => {
			stack.push({
				id: kid,
				depth: depth + 1,
				center: childCursor + childSpans[index] / 2,
				// A lean is only carried on through a chain of only children;
				// real siblings have spans of their own to sit in.
				drift: kids.length === 1 ? lean : 0,
				onlyChild: kids.length === 1,
				branchId,
			});
			childCursor += childSpans[index];
		});
	}
}

/**
 * How much room a subtree needs across its branch: the sum of its children's,
 * or its own footprint when it has none.
 *
 * Post-order and iterative, memoised in the context. The memo is keyed by id
 * alone, so it is cleared whenever the branch angle changes: a wide flat pill
 * costs its height to a branch travelling sideways and its width to one
 * travelling up the page.
 */
function thicknessOf(id: string, angle: number, context: LayoutContext): number {
	const cached = context.thickness.get(id);
	if (cached !== undefined) return cached;

	const order: string[] = [];
	const stack = [id];
	while (stack.length > 0) {
		const current = stack.pop() as string;
		order.push(current);
		for (const kid of context.children.get(current) ?? []) stack.push(kid);
	}
	for (let index = order.length - 1; index >= 0; index -= 1) {
		const current = order[index];
		const own = footprintAcross(context.sizeOf(current), angle) + RADIAL_TUNING.gap;
		const kids = context.children.get(current) ?? [];
		if (kids.length === 0) {
			context.thickness.set(current, own);
			continue;
		}
		let sum = 0;
		for (const kid of kids) sum += context.thickness.get(kid) ?? own;
		// A node is never thinner than itself, however few leaves hang off it.
		context.thickness.set(current, Math.max(own, sum));
	}
	return context.thickness.get(id) ?? footprintAcross(context.sizeOf(id), angle) + RADIAL_TUNING.gap;
}

/** A box's extent across a branch pointing at `angle`. */
function footprintAcross(size: Size, angle: number): number {
	return Math.abs(size.width * Math.sin(angle)) + Math.abs(size.height * Math.cos(angle));
}

/** And along it, which is what sets the distance between two generations. */
function footprintAlong(size: Size, angle: number): number {
	return Math.abs(size.width * Math.cos(angle)) + Math.abs(size.height * Math.sin(angle));
}

/**
 * The distance between generations of one branch: the requested ring gap, or
 * enough to clear the widest node twice over, whichever is larger.
 *
 * A pill 190 wide on a branch travelling sideways needs 190 between its centre
 * and its child's, and a ring gap of 150 does not provide it, so without this a
 * child sits on top of its parent.
 */
function levelGapFor(angle: number, context: LayoutContext): number {
	let widest = 0;
	for (const id of context.visible.keys()) {
		widest = Math.max(widest, footprintAlong(context.sizeOf(id), angle));
	}
	// Room for the two nudges as well as for the labels. A node's footprint
	// along the branch is the full extent of the box in that direction, so a
	// separation of `widest` already clears any pair of them (the separating
	// axis is the branch's own); the jitter is what has to be added on top,
	// twice, since both ends can lean towards each other.
	return Math.max(
		context.options.ringGap,
		widest + RADIAL_TUNING.gap + 2 * nudgeAmplitude(context.options),
	);
}

/** The jitter's half-range, in world units. */
function nudgeAmplitude(options: RadialTreeOptions): number {
	return RADIAL_TUNING.nudgeFraction * options.ringGap;
}

/**
 * Splits the first ring into two fans.
 *
 * Branches are dealt heaviest first into whichever fan is lighter, so the two
 * sides carry roughly the same amount rather than the same number of branches:
 * one bushy branch opposite four twigs is the case a naive alternating split
 * gets wrong. Weight is the thickness a branch's whole subtree needs, which is
 * the thing actually competing for room.
 *
 * Inside a fan the branches go back into model order, so reading down one side
 * follows the base's own order rather than the order they happened to be dealt
 * in.
 */
function dealToFans(firstRing: readonly string[], context: LayoutContext): Array<{ ids: string[]; angle: number }> {
	const [centreA, centreB] = context.options.orientation === 'topDown'
		// Screen coordinates: y grows downward, so -PI/2 is the top fan.
		? [-Math.PI / 2, Math.PI / 2]
		: [0, Math.PI];
	if (firstRing.length === 0) return [{ ids: [], angle: centreA }, { ids: [], angle: centreB }];

	context.thickness.clear();
	const weights = new Map<string, number>();
	for (const id of firstRing) weights.set(id, thicknessOf(id, centreA, context));

	const order = new Map(firstRing.map((id, index) => [id, index]));
	const fans = [
		{ ids: [] as string[], weight: 0, angle: centreA },
		{ ids: [] as string[], weight: 0, angle: centreB },
	];
	const byWeight = [...firstRing].sort((a, b) => {
		const difference = (weights.get(b) ?? 0) - (weights.get(a) ?? 0);
		return difference !== 0 ? difference : (order.get(a) ?? 0) - (order.get(b) ?? 0);
	});
	for (const id of byWeight) {
		const fan = fans[0].weight <= fans[1].weight ? fans[0] : fans[1];
		fan.ids.push(id);
		fan.weight += weights.get(id) ?? 0;
	}

	for (const fan of fans) fan.ids.sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
	return fans.map((fan) => ({ ids: fan.ids, angle: fan.angle }));
}

/** Deterministic outward offset, up to the jitter's half-range either way. */
function nudge(node: TreeNode, options: RadialTreeOptions): number {
	return (hash01(`${node.chain} :: radius`) - 0.5) * 2 * nudgeAmplitude(options);
}

function clamp(value: number, low: number, high: number): number {
	return Math.min(high, Math.max(low, value));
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
