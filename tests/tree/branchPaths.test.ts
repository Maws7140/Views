import assert from 'node:assert/strict';
import test from 'node:test';
import {
	branchCurve,
	pointOnCurve,
	tangentOnCurve,
	taperedRibbon,
	type BranchAnchor,
} from '../../src/tree/branchPaths';

function anchor(x: number, y: number, angle: number, inset = 0): BranchAnchor {
	return { x, y, angle, inset };
}

test('a branch starts and ends on the node edge, not at its centre', () => {
	const parent = anchor(0, 0, 0, 20);
	const child = anchor(100, 0, 0, 10);
	const curve = branchCurve(parent, child);
	assert.deepEqual(curve.start, { x: 20, y: 0 });
	assert.deepEqual(curve.end, { x: 90, y: 0 });
});

test('insets that would cross are shrunk rather than drawing the branch backwards', () => {
	// A 190-wide pill whose child sits 150 away: both insets together are more
	// than the run between them, and without the squeeze the start lands past
	// the end and the branch is drawn in reverse.
	const curve = branchCurve(anchor(0, 0, 0, 95), anchor(150, 0, 0, 95));
	assert.ok(curve.start.x < curve.end.x, 'the branch was drawn backwards');
	assert.ok(curve.start.x > 0 && curve.end.x < 150, 'the ends left their own nodes');
});

test('two nodes at the same point give a degenerate curve rather than NaN', () => {
	const curve = branchCurve(anchor(5, 5, 0, 12), anchor(5, 5, Math.PI, 12));
	for (const point of [curve.start, curve.control1, curve.control2, curve.end]) {
		assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y));
	}
});

test('the branch leaves along the parent radius and arrives along the child one', () => {
	// Parent points up the page, child points right: the curve should bulge
	// upward out of the parent and come in flat from the left of the child.
	const parent = anchor(0, 0, -Math.PI / 2, 0);
	const child = anchor(100, 0, 0, 0);
	const curve = branchCurve(parent, child);
	assert.ok(curve.control1.y < curve.start.y, 'the branch did not leave along the parent radius');
	assert.ok(Math.abs(curve.control1.x - curve.start.x) < 1e-9, 'it drifted sideways leaving the parent');
	assert.ok(curve.control2.x < curve.end.x, 'the branch did not arrive along the child radius');
});

test('the curve runs from one end to the other', () => {
	const curve = branchCurve(anchor(0, 0, 0, 5), anchor(80, 40, Math.PI / 4, 5));
	assert.deepEqual(pointOnCurve(curve, 0), curve.start);
	const end = pointOnCurve(curve, 1);
	assert.ok(Math.abs(end.x - curve.end.x) < 1e-9 && Math.abs(end.y - curve.end.y) < 1e-9);
});

test('the tangent is a unit vector all along the curve', () => {
	const curve = branchCurve(anchor(0, 0, Math.PI / 3, 8), anchor(-120, 60, Math.PI, 8));
	for (const t of [0, 0.25, 0.5, 0.75, 1]) {
		const tangent = tangentOnCurve(curve, t);
		assert.ok(Math.abs(Math.hypot(tangent.x, tangent.y) - 1) < 1e-9, `tangent at ${t} is not a unit vector`);
	}
});

test('a curve whose control point sits on its endpoint still has a direction', () => {
	// `branchCurve` produces this whenever the two ends coincide after inset,
	// and a zero-length derivative would otherwise divide by zero.
	const flat = { start: { x: 0, y: 0 }, control1: { x: 0, y: 0 }, control2: { x: 10, y: 0 }, end: { x: 10, y: 0 } };
	const tangent = tangentOnCurve(flat, 0);
	assert.ok(Math.abs(Math.hypot(tangent.x, tangent.y) - 1) < 1e-9);
	assert.ok(tangent.x > 0, 'it should fall back to the chord direction');
});

test('the ribbon is a closed outline, one point per sample down each side', () => {
	const curve = branchCurve(anchor(0, 0, 0, 0), anchor(100, 0, 0, 0));
	const outline = taperedRibbon(curve, 10, 2, 8);
	assert.equal(outline.length, (8 + 1) * 2);
	for (const point of outline) assert.ok(Number.isFinite(point.x) && Number.isFinite(point.y));
});

test('the ribbon is as wide as it was asked to be at each end', () => {
	const curve = branchCurve(anchor(0, 0, 0, 0), anchor(100, 0, 0, 0));
	const samples = 12;
	const outline = taperedRibbon(curve, 12, 3, samples);
	// The first point of each side is the start; the last of the forward side
	// and the first of the reversed side are the end.
	const startWidth = Math.hypot(
		outline[0].x - outline[outline.length - 1].x,
		outline[0].y - outline[outline.length - 1].y,
	);
	const endWidth = Math.hypot(
		outline[samples].x - outline[samples + 1].x,
		outline[samples].y - outline[samples + 1].y,
	);
	assert.ok(Math.abs(startWidth - 12) < 1e-6, `start width was ${startWidth}`);
	assert.ok(Math.abs(endWidth - 3) < 1e-6, `end width was ${endWidth}`);
});

test('the ribbon narrows monotonically from trunk to twig', () => {
	const curve = branchCurve(anchor(0, 0, 0, 0), anchor(60, 60, Math.PI / 4, 0));
	const samples = 10;
	const outline = taperedRibbon(curve, 14, 2, samples);
	let previous = Infinity;
	for (let index = 0; index <= samples; index += 1) {
		const opposite = outline[outline.length - 1 - index];
		const width = Math.hypot(outline[index].x - opposite.x, outline[index].y - opposite.y);
		assert.ok(width <= previous + 1e-9, `width grew again at sample ${index}`);
		previous = width;
	}
});

test('the ribbon straddles the curve rather than sitting to one side of it', () => {
	const curve = branchCurve(anchor(0, 0, 0, 0), anchor(0, 100, Math.PI / 2, 0));
	const samples = 6;
	const outline = taperedRibbon(curve, 8, 8, samples);
	for (let index = 0; index <= samples; index += 1) {
		const t = index / samples;
		const centre = pointOnCurve(curve, t);
		const opposite = outline[outline.length - 1 - index];
		const midX = (outline[index].x + opposite.x) / 2;
		const midY = (outline[index].y + opposite.y) / 2;
		assert.ok(Math.abs(midX - centre.x) < 1e-9 && Math.abs(midY - centre.y) < 1e-9);
	}
});

test('a sample count below two is raised rather than producing an empty shape', () => {
	const curve = branchCurve(anchor(0, 0, 0, 0), anchor(50, 0, 0, 0));
	assert.equal(taperedRibbon(curve, 6, 2, 0).length, (2 + 1) * 2);
	assert.equal(taperedRibbon(curve, 6, 2, 1).length, (2 + 1) * 2);
});
