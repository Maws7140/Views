import assert from 'node:assert/strict';
import test from 'node:test';
import type { BasesPropertyId } from 'obsidian';
import {
	computeRadialTreeLayout,
	RADIAL_TUNING,
	type RadialPlacedNode,
	type RadialTreeOptions,
} from '../../src/tree/radialTree';
import { buildTreeModel, type TreeEntryLike, type TreeModel } from '../../src/tree/treeModel';

const folder = 'file.folder' as BasesPropertyId;

function entry(path: string, folderValue: string): TreeEntryLike {
	const basename = path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '');
	return {
		file: { path, basename },
		getValue: (id: BasesPropertyId) => (String(id) === 'file.folder' ? folderValue : null),
	};
}

function modelOf(paths: Array<[string, string]>): TreeModel {
	return buildTreeModel(
		[{ key: null, entries: paths.map(([path, folderValue]) => entry(path, folderValue)) }],
		{ nestBy: [folder], parentProperty: null, splitNestedValues: true, mergeFolderNotes: true },
	);
}

/**
 * One root, `Holiday`, with five branches of deliberately unequal weight: the
 * reference map's own shape, which is what the fan dealing and the weighted
 * slices are for.
 */
function holiday(): TreeModel {
	return modelOf([
		['Holiday/activity/trip/Duomo.md', 'Holiday/activity/trip'],
		['Holiday/activity/trip/Uffizi.md', 'Holiday/activity/trip'],
		['Holiday/activity/sport/cycling.md', 'Holiday/activity/sport'],
		['Holiday/activity/sport/swimming.md', 'Holiday/activity/sport'],
		['Holiday/family/Zoe.md', 'Holiday/family'],
		['Holiday/family/Anna.md', 'Holiday/family'],
		['Holiday/family/Julius.md', 'Holiday/family'],
		['Holiday/family/Finn.md', 'Holiday/family'],
		['Holiday/transportation/car.md', 'Holiday/transportation'],
		['Holiday/transportation/plane.md', 'Holiday/transportation'],
		['Holiday/tuscany/Florence.md', 'Holiday/tuscany'],
		['Holiday/accommodation/apartment.md', 'Holiday/accommodation'],
	]);
}

function options(overrides: Partial<RadialTreeOptions> = {}): RadialTreeOptions {
	return {
		orientation: 'leftToRight',
		ringGap: 120,
		toggled: new Map(),
		expandToDepth: 20,
		...overrides,
	};
}

/** Angle folded into (-PI, PI], so two angles can be compared without one of
 * them being the same direction expressed a turn away. */
function normalize(angle: number): number {
	let value = angle;
	while (value > Math.PI) value -= Math.PI * 2;
	while (value <= -Math.PI) value += Math.PI * 2;
	return value;
}

function byLabel(placed: RadialPlacedNode[], label: string): RadialPlacedNode {
	const found = placed.find((entryOf) => entryOf.node.label === label);
	assert.ok(found, `expected a node labelled ${label}`);
	return found as RadialPlacedNode;
}

test('an empty model lays out nothing rather than a lone centre', () => {
	const layout = computeRadialTreeLayout({ roots: [], byId: new Map(), total: 0 }, options());
	assert.equal(layout.placed.length, 0);
	assert.equal(layout.centerId, null);
});

test('one root becomes the centre, at the origin, belonging to no branch', () => {
	const layout = computeRadialTreeLayout(holiday(), options());
	const centre = layout.byId.get(layout.centerId as string);
	assert.ok(centre);
	assert.equal(centre?.node.label, 'Holiday');
	assert.equal(centre?.x, 0);
	assert.equal(centre?.y, 0);
	assert.equal(centre?.depth, 0);
	assert.equal(centre?.branchId, null);
});

test('a forest has no centre, and its roots are the first ring', () => {
	const model = modelOf([
		['Skoo/CS 360/hw1.md', 'Skoo/CS 360'],
		['Work/notes/one.md', 'Work/notes'],
	]);
	const layout = computeRadialTreeLayout(model, options());
	assert.equal(layout.centerId, null);
	// Both roots sit on ring one, so radius still means generations from the
	// middle whether or not anything is drawn there.
	const roots = layout.placed.filter((placed) => placed.depth === 1);
	assert.equal(roots.length, 2);
	for (const root of roots) assert.equal(root.branchId, root.node.id);
});

test('branches are dealt into two fans, not spread around the clock', () => {
	const layout = computeRadialTreeLayout(holiday(), options());
	const firstRing = layout.placed.filter((placed) => placed.depth === 1);
	assert.ok(firstRing.length >= 4, 'expected the reference map\'s several branches');

	const half = RADIAL_TUNING.sectorSpan / 2;
	for (const placed of firstRing) {
		const toRight = Math.abs(normalize(placed.angle));
		const toLeft = Math.abs(normalize(placed.angle - Math.PI));
		assert.ok(
			toRight <= half + 1e-9 || toLeft <= half + 1e-9,
			`${placed.node.label} is outside both fans at ${placed.angle}`,
		);
	}
	assert.ok(firstRing.some((placed) => Math.abs(normalize(placed.angle)) <= half), 'the right fan is empty');
	assert.ok(
		firstRing.some((placed) => Math.abs(normalize(placed.angle - Math.PI)) <= half),
		'the left fan is empty',
	);
});

test('vertical turns the fans, and changes nothing else about the map', () => {
	const horizontal = computeRadialTreeLayout(holiday(), options());
	const vertical = computeRadialTreeLayout(holiday(), options({ orientation: 'topDown' }));
	assert.equal(vertical.placed.length, horizontal.placed.length);

	const half = RADIAL_TUNING.sectorSpan / 2;
	for (const placed of vertical.placed.filter((node) => node.depth === 1)) {
		const up = Math.abs(normalize(placed.angle + Math.PI / 2));
		const down = Math.abs(normalize(placed.angle - Math.PI / 2));
		assert.ok(up <= half + 1e-9 || down <= half + 1e-9, `${placed.node.label} is outside both fans`);
	}
	// The same node keeps its distance from the centre; only its direction
	// moved. Compared with a tolerance because the radii come out of a sine of
	// rotated angles, so the two orientations differ in the last bit or two.
	for (const placed of vertical.placed) {
		const twin = horizontal.byId.get(placed.node.id);
		assert.ok(twin);
		assert.ok(
			Math.abs(placed.radius - (twin as { radius: number }).radius) < 1e-6,
			`${placed.node.label} changed distance when the fans turned`,
		);
	}
});

test('a heavier branch gets a wider slice than a lighter one', () => {
	const layout = computeRadialTreeLayout(holiday(), options());
	// `family` has four leaves, `tuscany` has one. Their children are what the
	// slice is spent on, so measure the sky each subtree actually occupies.
	const spread = (label: string): number => {
		const branch = byLabel(layout.placed, label);
		const angles = layout.placed
			.filter((placed) => placed.branchId === branch.node.id)
			.map((placed) => placed.angle);
		return Math.max(...angles) - Math.min(...angles);
	};
	assert.ok(spread('family') > spread('tuscany'), 'the bushy branch was not given more room');
});

test('the two fans carry roughly the same weight, not the same branch count', () => {
	// One branch with eight leaves against four branches with one each. Dealing
	// alternately would put four twigs opposite the bush and leave one side
	// nearly empty.
	const model = modelOf([
		...Array.from({ length: 8 }, (_, index) => [
			`Root/bush/leaf${index}.md`,
			'Root/bush',
		] as [string, string]),
		['Root/a/one.md', 'Root/a'],
		['Root/b/one.md', 'Root/b'],
		['Root/c/one.md', 'Root/c'],
		['Root/d/one.md', 'Root/d'],
	]);
	const layout = computeRadialTreeLayout(model, options());
	const firstRing = layout.placed.filter((placed) => placed.depth === 1);
	const rightCount = firstRing.filter((placed) => Math.abs(normalize(placed.angle)) <= Math.PI / 2).length;
	assert.equal(rightCount, 1, 'the heavy branch should hold one fan by itself');
	assert.equal(firstRing.length - rightCount, 4, 'the light branches should share the other fan');
});

test('a generation does not land on a circle', () => {
	const layout = computeRadialTreeLayout(holiday(), options());
	const ring = layout.placed.filter((placed) => placed.depth === 2);
	assert.ok(ring.length >= 3);
	const radii = new Set(ring.map((placed) => Math.round(placed.radius)));
	assert.ok(radii.size > 1, 'every node of a generation sat at the same radius, which is a rank');
});

test('a chain of only children curves instead of drawing a spoke', () => {
	const model = modelOf([['Root/a/b/c/leaf.md', 'Root/a/b/c']]);
	const layout = computeRadialTreeLayout(model, options());
	const angles = layout.placed
		.filter((placed) => placed.depth >= 1)
		.sort((a, b) => a.depth - b.depth)
		.map((placed) => placed.angle);
	const distinct = new Set(angles.map((angle) => angle.toFixed(6)));
	assert.ok(distinct.size > 1, 'the chain inherited one angle the whole way out');
	// Never doubling back: each step moves by at most the drift.
	for (let index = 1; index < angles.length; index += 1) {
		assert.ok(
			Math.abs(angles[index] - angles[index - 1]) <= RADIAL_TUNING.driftAngle + 1e-9,
			'a step bent further than the drift allows',
		);
	}
});

test('the same base lays out identically twice, so nothing jitters on a re-query', () => {
	const first = computeRadialTreeLayout(holiday(), options());
	const second = computeRadialTreeLayout(holiday(), options());
	assert.equal(first.placed.length, second.placed.length);
	for (const placed of first.placed) {
		const twin = second.byId.get(placed.node.id);
		assert.ok(twin);
		assert.equal(placed.x, twin?.x);
		assert.equal(placed.y, twin?.y);
	}
});

test('a crowded ring is pushed out until its neighbours clear', () => {
	// Wide nodes in a crowded ring: at the nominal radius these would overlap.
	const layout = computeRadialTreeLayout(holiday(), options({
		sizeOf: () => ({ width: 160, height: 34 }),
	}));
	const clearance = Math.hypot(160, 34) + RADIAL_TUNING.collideGap;
	for (const depth of [1, 2, 3]) {
		const ring = [...layout.placed.filter((placed) => placed.depth === depth)]
			.sort((a, b) => a.angle - b.angle);
		for (let index = 1; index < ring.length; index += 1) {
			const previous = ring[index - 1];
			const current = ring[index];
			const gap = Math.hypot(previous.x - current.x, previous.y - current.y);
			assert.ok(gap >= clearance - 1e-6, `${previous.node.label} and ${current.node.label} overlap`);
		}
	}
});

test('a ring moves as a unit, so one crowded pair does not fling a sibling out alone', () => {
	// The first cut pushed the offending node outward on its own, which drew a
	// spiral: siblings of one generation ended up a ring and a half apart.
	const layout = computeRadialTreeLayout(holiday(), options({
		sizeOf: () => ({ width: 160, height: 34 }),
	}));
	for (const depth of [1, 2, 3]) {
		const radii = layout.placed.filter((placed) => placed.depth === depth).map((placed) => placed.radius);
		if (radii.length < 2) continue;
		const spread = Math.max(...radii) - Math.min(...radii);
		const room = RADIAL_TUNING.nudgeFraction * 120 * 2;
		assert.ok(spread <= room + 1e-6, `ring ${depth} spread ${spread}, wider than the nudge allows`);
	}
});

test('a deeper generation never draws inside a shallower one', () => {
	const layout = computeRadialTreeLayout(holiday(), options({
		sizeOf: () => ({ width: 160, height: 34 }),
	}));
	const furthest = new Map<number, number>();
	const nearest = new Map<number, number>();
	for (const placed of layout.placed) {
		furthest.set(placed.depth, Math.max(furthest.get(placed.depth) ?? 0, placed.radius));
		nearest.set(placed.depth, Math.min(nearest.get(placed.depth) ?? Infinity, placed.radius));
	}
	for (const depth of [...furthest.keys()].sort((a, b) => a - b)) {
		const deeper = nearest.get(depth + 1);
		if (deeper === undefined) continue;
		assert.ok(deeper > (furthest.get(depth) as number), `ring ${depth + 1} overlaps ring ${depth}`);
	}
});

test('collapsing a node hides its subtree and marks it, exactly as the diagram does', () => {
	const model = holiday();
	const family = model.roots[0].children.find((child) => child.label === 'family');
	assert.ok(family);
	const layout = computeRadialTreeLayout(model, options({
		toggled: new Map([[(family as { chain: string }).chain, false]]),
	}));
	const placed = byLabel(layout.placed, 'family');
	assert.equal(placed.collapsed, true);
	assert.equal(
		layout.placed.filter((node) => node.branchId === placed.node.id).length,
		1,
		'a collapsed branch drew more than its own node',
	);
});

test('every node knows which branch it belongs to, all the way out', () => {
	const layout = computeRadialTreeLayout(holiday(), options());
	const activity = byLabel(layout.placed, 'activity');
	const duomo = byLabel(layout.placed, 'Duomo');
	assert.equal(duomo.branchId, activity.node.id);
	assert.equal(activity.branchId, activity.node.id);
});

test('edges join placed nodes, and every child has exactly one', () => {
	const layout = computeRadialTreeLayout(holiday(), options());
	const childIds = new Set(layout.edges.map((edge) => edge.child.node.id));
	assert.equal(childIds.size, layout.edges.length, 'a node was given two parents');
	assert.equal(layout.edges.length, layout.placed.length - 1, 'a placed node has no edge to its parent');
	for (const edge of layout.edges) {
		assert.ok(layout.byId.has(edge.parent.node.id));
		assert.ok(layout.byId.has(edge.child.node.id));
	}
});
