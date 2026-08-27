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

test('a chain of only children curves instead of drawing a spoke', () => {
	// Every node of a branch travels in the branch's own direction, so the
	// curve is not in the angles: it is the lean, which accumulates across the
	// branch as the chain goes out. Without it the chain draws as a straight
	// spoke, where the reference wanders.
	const model = modelOf([['Root/a/b/c/leaf.md', 'Root/a/b/c']]);
	const layout = computeRadialTreeLayout(model, options());
	const chain = layout.placed
		.filter((placed) => placed.depth >= 1)
		.sort((a, b) => a.depth - b.depth);
	assert.ok(chain.length >= 4);

	const branch = chain[0];
	const across = { x: -Math.sin(branch.angle), y: Math.cos(branch.angle) };
	const offsets = chain.map((placed) => placed.x * across.x + placed.y * across.y);
	const leans = offsets.map((offset) => offset - offsets[0]);
	assert.ok(Math.abs(leans[leans.length - 1]) > 1e-6, 'the chain never left its branch line');
	// One way, not back and forth: a wobble either side of the line is what
	// the first version of this did, and it does not read as a curve.
	const sign = Math.sign(leans[leans.length - 1]);
	for (let index = 1; index < leans.length; index += 1) {
		assert.ok(
			Math.abs(leans[index]) >= Math.abs(leans[index - 1]) - 1e-9,
			'the lean fell back towards the line',
		);
		assert.ok(leans[index] === 0 || Math.sign(leans[index]) === sign, 'the chain doubled back');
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

test('a heavier branch is given more of the stack than a lighter one', () => {
	// The first ring is stacked like every generation under it, so a branch's
	// share is measured across the fan: `family` holds four leaves and needs
	// four lines of stack, `tuscany` holds one and needs one.
	const layout = computeRadialTreeLayout(holiday(), options({
		sizeOf: () => ({ width: 160, height: 28 }),
	}));
	const span = (label: string): number => {
		const branch = byLabel(layout.placed, label);
		const across = { x: -Math.sin(branch.angle), y: Math.cos(branch.angle) };
		const offsets = layout.placed
			.filter((placed) => placed.branchId === branch.node.id)
			.map((placed) => placed.x * across.x + placed.y * across.y);
		return Math.max(...offsets) - Math.min(...offsets);
	};
	assert.ok(span('family') > span('tuscany'), 'the bushy branch was not given more stack');
});

test('children stack beside their parent rather than fanning out from it', () => {
	// The whole reason the layout is not a fan past the first ring: in the
	// reference, `family`'s four children sit one above the other at about the
	// same distance out, and that is what keeps a big map compact.
	const layout = computeRadialTreeLayout(holiday(), options({
		sizeOf: () => ({ width: 160, height: 28 }),
	}));
	const family = byLabel(layout.placed, 'family');
	const kids = layout.placed.filter((placed) => placed.depth === 2 && placed.branchId === family.node.id);
	assert.equal(kids.length, 4);
	// Distance along the branch is one level gap for all of them, give or take
	// the nudge, rather than each sitting further out than the last.
	const spread = Math.max(...kids.map((kid) => kid.radius)) - Math.min(...kids.map((kid) => kid.radius));
	assert.ok(spread < 120, `children sat ${spread.toFixed(0)} apart along the branch, so they fanned`);
});

test('the map grows with the number of notes, not exponentially with depth', () => {
	// The bug this layout replaced: an angular slice halves every generation,
	// so clearing a label inside one needs a radius several times the last.
	// A five-deep chain drew a map tens of thousands of units across.
	const extent = (depth: number): number => {
		const path = Array.from({ length: depth }, (_, index) => `l${index}`).join('/');
		const model = modelOf([[`Root/${path}/leaf.md`, `Root/${path}`]]);
		const layout = computeRadialTreeLayout(model, options({
			ringGap: 150,
			sizeOf: () => ({ width: 190, height: 28 }),
		}));
		return Math.max(...layout.placed.map((placed) => Math.hypot(placed.x, placed.y)));
	};
	const shallow = extent(2);
	const deep = extent(6);
	// Four more generations at a couple of hundred units each. Linear, with
	// room to spare; the old layout multiplied instead.
	assert.ok(deep < shallow + 6 * 260, `a six-deep chain reached ${deep.toFixed(0)}, from ${shallow.toFixed(0)}`);
});

test('a chain of only children does not stack its pills on top of each other', () => {
	// The case the holiday map never produces: every node of a chain sits on
	// very nearly the same ray, so its neighbours are a ring gap apart along
	// their own width. A pill 190 wide one 150 gap out from its parent covers
	// it. The angular pass says nothing about this, because there is no
	// angular separation to work with.
	const size = { width: 190, height: 28 };
	const model = modelOf([['Root/a/b/c/d/leaf.md', 'Root/a/b/c/d']]);
	const layout = computeRadialTreeLayout(model, options({ ringGap: 150, sizeOf: () => size }));
	for (const edge of layout.edges) {
		const overlaps = Math.abs(edge.parent.x - edge.child.x) < size.width
			&& Math.abs(edge.parent.y - edge.child.y) < size.height;
		assert.ok(!overlaps, `${edge.parent.node.label} covers ${edge.child.node.label}`);
	}
});

test('no two nodes overlap, whatever their labels are worth', () => {
	// The invariant a reader actually sees. The angular pass keeps a ring
	// clear and the radial pass keeps a ring off the one inside it, but what
	// has to hold is that the boxes the renderer draws do not intersect: a
	// pill 190 wide one ring gap of 150 out from its parent would sit on top
	// of it, which is what the radial pass exists to prevent.
	const size = { width: 190, height: 28 };
	const layout = computeRadialTreeLayout(holiday(), options({ ringGap: 150, sizeOf: () => size }));
	for (let a = 0; a < layout.placed.length; a += 1) {
		for (let b = a + 1; b < layout.placed.length; b += 1) {
			const first = layout.placed[a];
			const second = layout.placed[b];
			const overlaps = Math.abs(first.x - second.x) < size.width
				&& Math.abs(first.y - second.y) < size.height;
			assert.ok(
				!overlaps,
				`${first.node.label} and ${second.node.label} overlap at `
					+ `(${first.x.toFixed(0)}, ${first.y.toFixed(0)}) and (${second.x.toFixed(0)}, ${second.y.toFixed(0)})`,
			);
		}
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
