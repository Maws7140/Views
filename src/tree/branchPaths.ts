/**
 * The geometry of a mind map branch: one cubic curve per edge, and the outline
 * of the tapering ribbon drawn along it.
 *
 * Pure and DOM-free, like `radialTree.ts`. A canvas can stroke a bezier by
 * itself, so the reason this is a module rather than four lines inside the
 * renderer is the control points. A branch in the reference
 * (`Tree view-1787354142527.png`) leaves its parent heading *outward from the
 * centre* and arrives at its child from the inward side, which is what makes a
 * fan of siblings look like it grew rather than like it was drawn from one
 * point. Getting that right means knowing each end's radial direction, which
 * is exactly what the layout hands over, and it is worth testing rather than
 * eyeballing.
 *
 * The ribbon exists because image 2's branches taper: thick at the trunk, thin
 * at the twig. A canvas stroke has one width for the whole path, so a taper
 * has to be a filled shape, built by walking the curve and offsetting to both
 * sides by a width that shrinks as it goes.
 */

export interface Point {
	x: number;
	y: number;
}

/** One end of a branch: where the node is, and which way "outward" points
 * there. `angle` is the layout's own, so the centre (which has no direction of
 * its own) is handled by the caller passing the direction it wants. */
export interface BranchAnchor extends Point {
	angle: number;
	/** How far from the node's centre the branch should start or stop, so a
	 * curve meets the edge of a pill rather than disappearing under it. */
	inset: number;
}

export interface CubicCurve {
	start: Point;
	control1: Point;
	control2: Point;
	end: Point;
}

/**
 * How far along the run each control point sits, as a fraction of the straight
 * line between the two ends.
 *
 * 0.45 is most of the way to a right-angled entry without reaching it: high
 * enough that the branch clearly leaves along its own radius, low enough that
 * two siblings a few degrees apart do not cross each other on the way out.
 */
const CURVATURE = 0.45;

/**
 * The curve from a parent to one child.
 *
 * Both ends are pulled in by their own inset first, along the line between the
 * two nodes, so the curve starts and ends on the edge of whatever the renderer
 * draws rather than at its centre.
 */
export function branchCurve(parent: BranchAnchor, child: BranchAnchor): CubicCurve {
	const span = Math.hypot(child.x - parent.x, child.y - parent.y);
	// Two nodes on top of each other have no direction between them; returning
	// a degenerate curve is better than dividing by zero and painting NaN.
	if (span === 0) {
		const point = { x: parent.x, y: parent.y };
		return { start: point, control1: point, control2: point, end: point };
	}

	const toChild = { x: (child.x - parent.x) / span, y: (child.y - parent.y) / span };
	// Two insets that together exceed the run would put the start past the end
	// and draw the branch backwards, which is what a wide pill sitting close to
	// its child produces. Shrunk in proportion so both ends keep their share of
	// whatever room there is, leaving a hair of curve rather than an inverted
	// one. The layout is what should stop this happening at all; this is the
	// renderer refusing to draw nonsense when it does.
	const wanted = parent.inset + child.inset;
	const room = span * 0.9;
	const squeeze = wanted > room && wanted > 0 ? room / wanted : 1;
	const parentInset = parent.inset * squeeze;
	const childInset = child.inset * squeeze;
	const start = {
		x: parent.x + toChild.x * parentInset,
		y: parent.y + toChild.y * parentInset,
	};
	const end = {
		x: child.x - toChild.x * childInset,
		y: child.y - toChild.y * childInset,
	};

	const reach = Math.hypot(end.x - start.x, end.y - start.y) * CURVATURE;
	const parentOut = { x: Math.cos(parent.angle), y: Math.sin(parent.angle) };
	const childOut = { x: Math.cos(child.angle), y: Math.sin(child.angle) };
	return {
		start,
		// Out along the parent's own radius, and into the child against its
		// own: the branch grows outward and lands facing the way the child is
		// pointing.
		control1: { x: start.x + parentOut.x * reach, y: start.y + parentOut.y * reach },
		control2: { x: end.x - childOut.x * reach, y: end.y - childOut.y * reach },
		end,
	};
}

/** The point at `t` along the curve, `t` in [0, 1]. */
export function pointOnCurve(curve: CubicCurve, t: number): Point {
	const inverse = 1 - t;
	const a = inverse * inverse * inverse;
	const b = 3 * inverse * inverse * t;
	const c = 3 * inverse * t * t;
	const d = t * t * t;
	return {
		x: a * curve.start.x + b * curve.control1.x + c * curve.control2.x + d * curve.end.x,
		y: a * curve.start.y + b * curve.control1.y + c * curve.control2.y + d * curve.end.y,
	};
}

/** The unit tangent at `t`. Falls back to the chord where the derivative
 * vanishes, which happens when a control point sits on its own endpoint. */
export function tangentOnCurve(curve: CubicCurve, t: number): Point {
	const inverse = 1 - t;
	const x = 3 * inverse * inverse * (curve.control1.x - curve.start.x)
		+ 6 * inverse * t * (curve.control2.x - curve.control1.x)
		+ 3 * t * t * (curve.end.x - curve.control2.x);
	const y = 3 * inverse * inverse * (curve.control1.y - curve.start.y)
		+ 6 * inverse * t * (curve.control2.y - curve.control1.y)
		+ 3 * t * t * (curve.end.y - curve.control2.y);
	const length = Math.hypot(x, y);
	if (length > 1e-9) return { x: x / length, y: y / length };

	const chordX = curve.end.x - curve.start.x;
	const chordY = curve.end.y - curve.start.y;
	const chord = Math.hypot(chordX, chordY);
	return chord > 1e-9 ? { x: chordX / chord, y: chordY / chord } : { x: 1, y: 0 };
}

/**
 * The outline of a branch that starts `startWidth` wide and ends `endWidth`
 * wide, as one closed polygon: down one side of the curve and back up the
 * other.
 *
 * `samples` is the caller's lever on cost. The renderer drops it as the view
 * zooms out, where the difference between sixteen segments and four is not
 * visible but the difference in fill work over a few thousand branches is.
 */
export function taperedRibbon(
	curve: CubicCurve,
	startWidth: number,
	endWidth: number,
	samples: number,
): Point[] {
	const steps = Math.max(2, Math.floor(samples));
	const left: Point[] = [];
	const right: Point[] = [];

	for (let index = 0; index <= steps; index += 1) {
		const t = index / steps;
		const point = pointOnCurve(curve, t);
		const tangent = tangentOnCurve(curve, t);
		// Normal, not tangent: the ribbon's width is measured across the branch.
		const half = (startWidth + (endWidth - startWidth) * t) / 2;
		left.push({ x: point.x - tangent.y * half, y: point.y + tangent.x * half });
		right.push({ x: point.x + tangent.y * half, y: point.y - tangent.x * half });
	}

	right.reverse();
	return [...left, ...right];
}
