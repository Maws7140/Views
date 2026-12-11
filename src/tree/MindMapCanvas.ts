import { App } from 'obsidian';
import { CanvasTools } from '../canvas/CanvasTools';
import { Viewport } from '../canvas/Viewport';
import type { Point } from '../canvas/viewportMath';
import { IconRaster, paintIconGlyph } from '../graph/iconRaster';
import type { TreeOrientation } from '../graph/tidyTree';
import { stableColor } from '../table-colors/palettes';
import { branchCurve, taperedRibbon, type BranchAnchor } from './branchPaths';
import { computeRadialTreeLayout, type RadialPlacedNode, type RadialTreeLayout } from './radialTree';
import type { TreeModel, TreeNode } from './treeModel';

/**
 * The mind map: pills fanning out from a centre on tapering curved branches.
 *
 * The reference is `Tree view-1787354142527.png`, ranked first of the three
 * organic images, with image 2 supplying the branch itself. Nodes are pills
 * sized to their own label rather than uniform tiles, because a mind map that
 * pads every label out to one width is a diagram again; the layout
 * (`radialTree.ts`) is told those sizes so it can keep a crowded ring clear.
 *
 * Same `TreeModel`, same `Then nest by` slots and the same persisted collapse
 * map as the outline and the diagram. A subtree shut in one is shut in all
 * three. What is different here is only where things are put and how they are
 * painted.
 *
 * One deliberate departure from image 1: its branches are dotted, and these
 * are solid. A dotted line has one width, and the taper is what carries depth
 * in image 2 and in this; a dotted taper is a row of shapes rather than a
 * branch. The taper won.
 */

export interface MindMapCanvasOptions {
	orientation: TreeOrientation;
	showCounts: boolean;
	expandToDepth: number;
	/** Rows the user toggled, keyed by `TreeNode.chain`, as the outline reports
	 * and the view persists them. */
	toggled: ReadonlyMap<string, boolean>;
	/** A node's own colour from the `Type property`, which wins over the colour
	 * its branch would give it. Null leaves it to the branch. */
	colorOf?: (node: TreeNode) => string | null;
	/** Ordered icon candidates for a node, from the plugin's one resolver. */
	iconsOf?: (node: TreeNode) => string[];
	/** A click on a note's icon, rather than the rest of its pill, edits the
	 * icon and its color instead of opening the note. */
	onIconClick?: (path: string) => void;
	/** Where a branch's own colour comes from. The view passes the same palette
	 * every other surface colours values from. */
	palette: string[];
}

/** Pill geometry, in world units. Only the height is fixed: width is the
 * label's, capped, which is the whole difference from the diagram's tiles. */
const PILL_HEIGHT = 28;
const ROOT_HEIGHT = 36;
const PILL_RADIUS = 14;
const PILL_PADDING_X = 12;
const MAX_PILL_WIDTH = 190;
const MIN_PILL_WIDTH = 44;
const LABEL_FONT_SIZE = 12;
const ROOT_FONT_SIZE = 14;
const COUNT_FONT_SIZE = 10;
const ICON_SIZE = 14;
const ICON_GAP = 6;
/** Added around the icon square, so the icon stays hittable when zoomed out. */
const ICON_HIT_SLOP = 3;
/** World units per generation, before the layout's own nudge and ring
 * clearance. Generous next to the diagram's level gap because a branch here
 * curves rather than turning a corner, and a curve needs room to read as one. */
const RING_GAP = 150;
/** Branch width at the trunk and at the twig. The trunk width is what image 2
 * spends its depth cue on. */
const TRUNK_WIDTH = 7;
const TWIG_WIDTH = 1.6;
/** How fast a branch thins with depth: each generation is this much of the
 * one above, floored at `TWIG_WIDTH`. */
const TAPER_FALLOFF = 0.62;
const DIMMED_ALPHA = 0.2;
/** Fill strength of a pill against its own branch colour. Low, because the
 * reference's pills are pale with a saturated edge, and a label has to stay
 * readable on top of one. */
const PILL_FILL_ALPHA = 0.16;
/** Half-extent of the square a click on the twisty must land in. */
const TWISTY_HIT = 9;
/**
 * Zoom thresholds. A mind map is meant to be looked at whole, so it spends
 * most of its life zoomed out, and the two things that cost per node are the
 * ribbon fills and the icon glyphs.
 */
/** The scale a map opens at when it is too big to frame whole. Comfortably
 * above the threshold where labels stop being drawn, since a view that opens
 * with no labels is the thing this exists to avoid. */
const READABLE_SCALE = 0.55;

const LOD = {
	/** Below this scale a branch is drawn as a plain stroke rather than a
	 * filled taper. The taper is a few screen pixels wide there either way. */
	taper: 0.55,
	/** Below this, icons are skipped. */
	icons: 0.5,
	/** Below this, labels are skipped and the map reads as its shape. */
	labels: 0.2,
	/** Curve samples per branch when zoomed in, and when out. */
	samplesNear: 14,
	samplesFar: 5,
} as const;

interface ThemeColors {
	text: string;
	muted: string;
	edge: string;
	pillFill: string;
	accent: string;
	fontFamily: string;
}

export interface MindMapHit {
	placed: RadialPlacedNode;
	part: 'pill' | 'twisty' | 'icon';
}

interface PillSize {
	width: number;
	height: number;
}

export class MindMapCanvas {
	private readonly viewport: Viewport<MindMapHit>;
	private readonly tools: CanvasTools<MindMapHit>;
	private readonly iconRaster: IconRaster;
	/** Off-screen context used only to measure labels, which has to happen
	 * before the layout runs and therefore cannot use the drawing one. */
	private readonly measureCtx: CanvasRenderingContext2D | null;
	private readonly measured = new Map<string, number>();
	private model: TreeModel = { roots: [], byId: new Map(), total: 0 };
	private options: MindMapCanvasOptions = {
		orientation: 'leftToRight',
		showCounts: true,
		expandToDepth: 2,
		toggled: new Map(),
		palette: [],
	};
	private layout: RadialTreeLayout = { placed: [], byId: new Map(), edges: [], centerId: null };
	private sizes = new Map<string, PillSize>();
	private branchColors = new Map<string, string>();
	private theme: ThemeColors = fallbackTheme();
	private hovered: RadialPlacedNode | null = null;

	constructor(
		private readonly containerEl: HTMLElement,
		private readonly app: App,
		private readonly onToggle: (chain: string, expanded: boolean) => void,
	) {
		this.containerEl.addClass('views-tree-canvas');
		this.iconRaster = new IconRaster(this.app);
		this.measureCtx = document.createElement('canvas').getContext('2d');
		this.viewport = new Viewport<MindMapHit>(this.containerEl, {
			draw: (ctx, scale) => this.draw(ctx, scale),
			hitTest: (world) => this.hitTest(world),
			onClick: (hit) => this.onHitClicked(hit, false),
			onAlternateClick: (hit) => this.onHitClicked(hit, true),
			onHover: (hit) => this.setHovered(hit?.placed ?? null),
		});
		this.tools = new CanvasTools(this.containerEl, {
			viewport: this.viewport,
			fitPoints: () => ({
				points: this.layout.placed,
				halfWidth: MAX_PILL_WIDTH / 2,
				halfHeight: ROOT_HEIGHT / 2,
			}),
		});
	}

	destroy(): void {
		this.tools.destroy();
		this.viewport.destroy();
		this.containerEl.empty();
		this.containerEl.removeClass('views-tree-canvas');
	}

	resetView(): void {
		this.viewport.resetView();
	}

	update(model: TreeModel, options: MindMapCanvasOptions): void {
		this.model = model;
		this.options = options;
		this.theme = readThemeColors(this.containerEl);
		// Cleared on every update because a theme change moves the font, and a
		// width measured against the old one would size every pill wrongly.
		this.measured.clear();
		this.rebuildLayout();
		this.viewport.fit(this.layout.placed, MAX_PILL_WIDTH / 2, ROOT_HEIGHT / 2);
		// A map of a few thousand nodes fits only at a scale where every label
		// has been dropped, which is a grey smear with nothing to aim at. Open
		// over the middle at a legible zoom instead; the whole map is one click
		// away on the fit button.
		if (this.viewport.scale < READABLE_SCALE) this.viewport.focus({ x: 0, y: 0 }, READABLE_SCALE);
		this.viewport.requestDraw();
		this.tools.refresh();
	}

	private rebuildLayout(): void {
		this.sizes = new Map();
		const center = this.centerCandidate();
		// Memoised, and the memo is what the renderer and the hit test read
		// later. The layout asks for a size once per node and again for every
		// clearance comparison in its ring, and resolving a size means asking
		// the icon resolver whether this note has an icon, which walks the
		// note's folder chain and can reach Notebook Navigator. Doing that
		// several times per node per layout is the difference between a mind
		// map that opens and one that hitches.
		this.layout = computeRadialTreeLayout(this.model, {
			orientation: this.options.orientation,
			ringGap: RING_GAP,
			toggled: this.options.toggled,
			expandToDepth: this.options.expandToDepth,
			sizeOf: (node) => {
				const cached = this.sizes.get(node.id);
				if (cached !== undefined) return cached;
				const size = this.sizeOf(node, node.id === center);
				this.sizes.set(node.id, size);
				return size;
			},
		});
		this.assignBranchColors();
	}

	/** Which node the layout will treat as the centre, needed while measuring,
	 * before the layout has said so. A single root is the centre; a forest has
	 * none. Mirrors `computeRadialTreeLayout`'s own rule. */
	private centerCandidate(): string | null {
		return this.model.roots.length === 1 ? this.model.roots[0].id : null;
	}

	/**
	 * One colour per first-ring branch, from the same palette every other
	 * surface colours values from, keyed on the branch's `chain` so it survives
	 * a re-query and a hierarchy reorder.
	 */
	private assignBranchColors(): void {
		this.branchColors = new Map();
		for (const placed of this.layout.placed) {
			if (placed.depth !== 1) continue;
			const color = stableColor(placed.node.chain, this.options.palette);
			if (color !== null) this.branchColors.set(placed.node.id, color);
		}
	}

	private sizeOf(node: TreeNode, isCenter: boolean): PillSize {
		const height = isCenter ? ROOT_HEIGHT : PILL_HEIGHT;
		const fontSize = isCenter ? ROOT_FONT_SIZE : LABEL_FONT_SIZE;
		let width = PILL_PADDING_X * 2 + this.labelWidth(node.label, fontSize);
		if ((this.options.iconsOf?.(node) ?? []).length > 0) width += ICON_SIZE + ICON_GAP;
		if (this.options.showCounts && node.kind === 'container') {
			width += this.labelWidth(String(node.noteCount), COUNT_FONT_SIZE) + 8;
		}
		return { width: Math.max(MIN_PILL_WIDTH, Math.min(MAX_PILL_WIDTH, width)), height };
	}

	/** Cached, because the layout asks for every node's size and the collide
	 * pass asks again, and `measureText` is the expensive call in both. */
	private labelWidth(text: string, fontSize: number): number {
		const key = `${fontSize}\x00${text}`;
		const cached = this.measured.get(key);
		if (cached !== undefined) return cached;
		if (this.measureCtx === null) {
			// No 2D context (a headless or starved environment): fall back to a
			// rough per-character width rather than sizing every pill to zero.
			const estimate = text.length * fontSize * 0.55;
			this.measured.set(key, estimate);
			return estimate;
		}
		this.measureCtx.font = `${fontSize}px ${this.theme.fontFamily}`;
		const width = this.measureCtx.measureText(text).width;
		this.measured.set(key, width);
		return width;
	}

	// ---- Drawing ------------------------------------------------------------

	private draw(ctx: CanvasRenderingContext2D, scale: number): void {
		if (this.layout.placed.length === 0) {
			drawEmptyState(ctx, scale, this.theme, this.model.total);
			return;
		}
		this.drawBranches(ctx, scale);
		for (const placed of this.layout.placed) this.drawPill(ctx, placed, scale);
	}

	/**
	 * One curve per edge, tapering with depth and coloured by branch.
	 *
	 * Per edge rather than per parent, which is the opposite of the rigid
	 * diagram's shared trunk and is the point: a planning map reads as a
	 * structure because its branches share a channel, and a mind map reads as
	 * grown because they do not.
	 */
	private drawBranches(ctx: CanvasRenderingContext2D, scale: number): void {
		const filled = scale >= LOD.taper;
		const samples = scale >= 1 ? LOD.samplesNear : LOD.samplesFar;

		for (const edge of this.layout.edges) {
			const color = this.branchColorFor(edge.child) ?? this.theme.edge;
			ctx.globalAlpha = this.branchAlpha(edge.child);
			const curve = branchCurve(this.anchorOf(edge.parent, edge.child), this.anchorOf(edge.child, edge.parent));
			const start = this.branchWidth(edge.parent.depth);
			const end = this.branchWidth(edge.child.depth);

			if (!filled) {
				ctx.beginPath();
				ctx.moveTo(curve.start.x, curve.start.y);
				ctx.bezierCurveTo(
					curve.control1.x, curve.control1.y,
					curve.control2.x, curve.control2.y,
					curve.end.x, curve.end.y,
				);
				// Held at a screen pixel or two so a zoomed-out map stays legible
				// instead of fading to nothing.
				ctx.lineWidth = Math.max(end, 1.2 / scale);
				ctx.strokeStyle = color;
				ctx.stroke();
				continue;
			}

			const outline = taperedRibbon(curve, start, end, samples);
			ctx.beginPath();
			ctx.moveTo(outline[0].x, outline[0].y);
			for (let index = 1; index < outline.length; index += 1) ctx.lineTo(outline[index].x, outline[index].y);
			ctx.closePath();
			ctx.fillStyle = color;
			ctx.fill();
		}
		ctx.globalAlpha = 1;
	}

	/**
	 * Where a branch meets a node, and which way it leaves.
	 *
	 * The direction is the node's own radial angle, which is what makes a fan
	 * of siblings look grown rather than drawn from one point. The centre has
	 * no radial angle of its own, so it borrows the direction of whatever it is
	 * connecting to.
	 */
	private anchorOf(placed: RadialPlacedNode, towards: RadialPlacedNode): BranchAnchor {
		const size = this.sizes.get(placed.node.id) ?? { width: MIN_PILL_WIDTH, height: PILL_HEIGHT };
		const angle = placed.depth === 0
			? Math.atan2(towards.y - placed.y, towards.x - placed.x)
			: placed.angle;
		// Inset by the pill's own half-extent in the direction of travel, so a
		// branch stops at the edge of a wide pill and a tall one alike.
		const inset = insetFor(size, Math.atan2(towards.y - placed.y, towards.x - placed.x));
		return { x: placed.x, y: placed.y, angle, inset };
	}

	private branchWidth(depth: number): number {
		return Math.max(TWIG_WIDTH, TRUNK_WIDTH * TAPER_FALLOFF ** Math.max(0, depth - 1));
	}

	private branchColorFor(placed: RadialPlacedNode): string | null {
		const own = this.options.colorOf?.(placed.node) ?? null;
		if (own !== null) return own;
		return placed.branchId === null ? null : this.branchColors.get(placed.branchId) ?? null;
	}

	/** Hovering anything lights its whole branch and dims the others, which is
	 * how a mind map answers "what is this part of" without a click. */
	private branchAlpha(placed: RadialPlacedNode): number {
		if (this.hovered === null) return 1;
		if (this.hovered.branchId === null || placed.branchId === null) return 1;
		return this.hovered.branchId === placed.branchId ? 1 : DIMMED_ALPHA;
	}

	private drawPill(ctx: CanvasRenderingContext2D, placed: RadialPlacedNode, scale: number): void {
		const { node } = placed;
		const size = this.sizes.get(node.id) ?? { width: MIN_PILL_WIDTH, height: PILL_HEIGHT };
		const isCenter = placed.depth === 0;
		const hovered = this.hovered === placed;
		const color = this.branchColorFor(placed) ?? this.theme.accent;
		const left = placed.x - size.width / 2;
		const top = placed.y - size.height / 2;

		ctx.globalAlpha = this.branchAlpha(placed);
		ctx.beginPath();
		roundedRect(ctx, left, top, size.width, size.height, Math.min(PILL_RADIUS, size.height / 2));
		// Pale fill, saturated edge: the reference's pills, and what keeps a
		// label readable on top of a strong branch colour.
		ctx.fillStyle = this.theme.pillFill;
		ctx.fill();
		ctx.globalAlpha *= PILL_FILL_ALPHA;
		ctx.fillStyle = color;
		ctx.fill();
		ctx.globalAlpha = this.branchAlpha(placed);
		ctx.lineWidth = isCenter || hovered ? 2 : 1.25;
		ctx.strokeStyle = hovered ? this.theme.accent : color;
		ctx.stroke();

		if (scale >= LOD.labels) this.drawPillContents(ctx, placed, size, isCenter, scale);
		if (node.children.length > 0) this.drawTwisty(ctx, placed);
		ctx.globalAlpha = 1;
	}

	private drawPillContents(
		ctx: CanvasRenderingContext2D,
		placed: RadialPlacedNode,
		size: PillSize,
		isCenter: boolean,
		scale: number,
	): void {
		const { node } = placed;
		const left = placed.x - size.width / 2;
		let textLeft = left + PILL_PADDING_X;

		const icons = this.options.iconsOf?.(node) ?? [];
		if (icons.length > 0 && scale >= LOD.icons) {
			const glyph = this.iconRaster.request(
				icons,
				node.kind === 'note' ? 'note' : 'value',
				ICON_SIZE,
				this.theme.text,
				() => this.viewport.requestDraw(),
			);
			if (glyph !== null) {
				paintIconGlyph(ctx, glyph, textLeft + ICON_SIZE / 2, placed.y, this.theme.text, ICON_SIZE, this.theme.fontFamily);
			}
			// Reserved whether or not the glyph resolved this frame, so a label
			// does not jump sideways when an icon finishes loading.
			textLeft += ICON_SIZE + ICON_GAP;
		}

		let textRight = left + size.width - PILL_PADDING_X;
		if (this.options.showCounts && node.kind === 'container') {
			ctx.font = `${COUNT_FONT_SIZE}px ${this.theme.fontFamily}`;
			ctx.fillStyle = this.theme.muted;
			ctx.textAlign = 'right';
			ctx.textBaseline = 'middle';
			const count = String(node.noteCount);
			ctx.fillText(count, textRight, placed.y + 1);
			textRight -= ctx.measureText(count).width + 8;
		}

		ctx.font = `${isCenter ? ROOT_FONT_SIZE : LABEL_FONT_SIZE}px ${this.theme.fontFamily}`;
		ctx.fillStyle = this.theme.text;
		ctx.textAlign = 'left';
		ctx.textBaseline = 'middle';
		ctx.fillText(ellipsize(ctx, node.label, Math.max(textRight - textLeft, 0)), textLeft, placed.y + 1);
	}

	/** A chevron just outside the pill, on the far side from the centre, which
	 * is where that node's children are. */
	private drawTwisty(ctx: CanvasRenderingContext2D, placed: RadialPlacedNode): void {
		const center = this.twistyCenter(placed);
		const arm = 3.5;
		const open = !placed.collapsed;
		// Rotated to face along the branch rather than always pointing right:
		// a chevron pointing away from the centre reads as "opens outward"
		// wherever on the map it sits.
		const angle = placed.depth === 0 ? 0 : placed.angle;
		const cos = Math.cos(angle);
		const sin = Math.sin(angle);
		const direction = open ? 1 : -1;
		const point = (dx: number, dy: number): Point => ({
			x: center.x + (dx * direction * cos - dy * sin),
			y: center.y + (dx * direction * sin + dy * cos),
		});
		const back = point(-arm, -arm);
		const tip = point(arm, 0);
		const front = point(-arm, arm);
		ctx.beginPath();
		ctx.moveTo(back.x, back.y);
		ctx.lineTo(tip.x, tip.y);
		ctx.lineTo(front.x, front.y);
		ctx.lineWidth = 1.5;
		ctx.lineCap = 'round';
		ctx.lineJoin = 'round';
		ctx.strokeStyle = this.theme.muted;
		ctx.stroke();
	}

	private twistyCenter(placed: RadialPlacedNode): Point {
		const size = this.sizes.get(placed.node.id) ?? { width: MIN_PILL_WIDTH, height: PILL_HEIGHT };
		const angle = placed.depth === 0 ? 0 : placed.angle;
		const reach = insetFor(size, angle) + 9;
		return { x: placed.x + Math.cos(angle) * reach, y: placed.y + Math.sin(angle) * reach };
	}

	// ---- Input --------------------------------------------------------------

	/** Linear over the placed nodes, for the reason `TreeCanvas.hitTest` gives:
	 * a tree has no simulation, so there is no quadtree to reuse and a few
	 * thousand comparisons on a pointer move cost nothing next to the frame. */
	private hitTest(world: Point): MindMapHit | null {
		for (let index = this.layout.placed.length - 1; index >= 0; index -= 1) {
			const placed = this.layout.placed[index];
			if (placed.node.children.length > 0) {
				const twisty = this.twistyCenter(placed);
				if (Math.abs(world.x - twisty.x) <= TWISTY_HIT && Math.abs(world.y - twisty.y) <= TWISTY_HIT) {
					return { placed, part: 'twisty' };
				}
			}
			const size = this.sizes.get(placed.node.id) ?? { width: MIN_PILL_WIDTH, height: PILL_HEIGHT };
			if (
				Math.abs(world.x - placed.x) <= size.width / 2
				&& Math.abs(world.y - placed.y) <= size.height / 2
			) {
				const iconX = placed.x - size.width / 2 + PILL_PADDING_X + ICON_SIZE / 2;
				if (
					placed.node.path !== undefined
					&& this.options.onIconClick
					&& (this.options.iconsOf?.(placed.node) ?? []).length > 0
					&& Math.abs(world.x - iconX) <= ICON_SIZE / 2 + ICON_HIT_SLOP
					&& Math.abs(world.y - placed.y) <= ICON_SIZE / 2 + ICON_HIT_SLOP
				) {
					return { placed, part: 'icon' };
				}
				return { placed, part: 'pill' };
			}
		}
		return null;
	}

	private onHitClicked(hit: MindMapHit, newLeaf: boolean): void {
		if (hit.part === 'twisty') {
			this.toggle(hit.placed);
			return;
		}
		const { path } = hit.placed.node;
		if (hit.part === 'icon' && path !== undefined && !newLeaf) {
			this.options.onIconClick?.(path);
			return;
		}
		if (path === undefined) {
			if (hit.placed.node.children.length > 0) this.toggle(hit.placed);
			return;
		}
		const file = this.app.vault.getFileByPath(path);
		if (file !== null) void this.app.workspace.getLeaf(newLeaf).openFile(file);
	}

	private toggle(placed: RadialPlacedNode): void {
		const expanded = placed.collapsed;
		// The map the view owns is what the next update reads, so it is updated
		// here as well rather than waiting for the round trip through config.
		(this.options.toggled as Map<string, boolean>).set(placed.node.chain, expanded);
		this.onToggle(placed.node.chain, expanded);
		this.rebuildLayout();
		this.viewport.requestDraw();
	}

	private setHovered(placed: RadialPlacedNode | null): void {
		if (placed === this.hovered) return;
		this.hovered = placed;
		this.viewport.requestDraw();
	}
}

/**
 * How far the pill's edge is from its centre in a given direction.
 *
 * The pill is a rounded rectangle, so this is the rectangle's own edge
 * distance: whichever of the two half-extents the ray meets first. A single
 * bounding radius would leave a visible gap at the flat sides of a wide pill,
 * which is where most branches actually arrive.
 */
function insetFor(size: PillSize, angle: number): number {
	const cos = Math.abs(Math.cos(angle));
	const sin = Math.abs(Math.sin(angle));
	const horizontal = cos > 1e-6 ? size.width / 2 / cos : Infinity;
	const vertical = sin > 1e-6 ? size.height / 2 / sin : Infinity;
	return Math.min(horizontal, vertical);
}

function roundedRect(
	ctx: CanvasRenderingContext2D,
	x: number,
	y: number,
	width: number,
	height: number,
	radius: number,
): void {
	const r = Math.min(radius, width / 2, height / 2);
	ctx.moveTo(x + r, y);
	ctx.arcTo(x + width, y, x + width, y + height, r);
	ctx.arcTo(x + width, y + height, x, y + height, r);
	ctx.arcTo(x, y + height, x, y, r);
	ctx.arcTo(x, y, x + width, y, r);
	ctx.closePath();
}

/** Trims a label to fit, with a trailing ellipsis. Binary search rather than a
 * character walk: `measureText` is the expensive call here. */
function ellipsize(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
	if (maxWidth <= 0) return '';
	if (ctx.measureText(text).width <= maxWidth) return text;
	let low = 0;
	let high = text.length;
	while (low < high) {
		const mid = Math.ceil((low + high) / 2);
		if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) low = mid;
		else high = mid - 1;
	}
	return low === 0 ? '' : `${text.slice(0, low)}…`;
}

function readThemeColors(el: HTMLElement): ThemeColors {
	const style = getComputedStyle(el);
	const read = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
	return {
		text: read('--text-normal', '#dcddde'),
		muted: read('--text-muted', '#999999'),
		edge: read('--background-modifier-border', '#484f58'),
		pillFill: read('--background-primary', '#1e1e1e'),
		accent: read('--interactive-accent', '#7c3aed'),
		fontFamily: read('--font-interface', 'sans-serif'),
	};
}

function fallbackTheme(): ThemeColors {
	return {
		text: '#dcddde',
		muted: '#999999',
		edge: '#484f58',
		pillFill: '#1e1e1e',
		accent: '#7c3aed',
		fontFamily: 'sans-serif',
	};
}

/**
 * What a canvas mode draws when the model is empty.
 *
 * The outline says this in a paragraph (`TreeOutline.emptyMessage`) and the
 * canvases said nothing at all, so a base with no hierarchy configured drew a
 * blank pane that reads as a broken view rather than an unconfigured one. Same
 * words, because it is the same problem and the fix is the same control.
 */
function drawEmptyState(
	ctx: CanvasRenderingContext2D,
	scale: number,
	theme: { muted: string; fontFamily: string },
	total: number,
): void {
	const lines = total === 0
		? ['This base returned no notes.']
		: [
			'Nothing to nest by yet.',
			"Set the base's Group by, or add a Then nest by property.",
			"Grouping by file.folder gives you the vault's own folders.",
		];
	// Drawn in world units under the viewport's transform, so it is divided
	// back out to keep the message the same size whatever the zoom.
	const size = 14 / scale;
	ctx.font = `${size}px ${theme.fontFamily}`;
	ctx.fillStyle = theme.muted;
	ctx.textAlign = 'center';
	ctx.textBaseline = 'middle';
	lines.forEach((line, index) => {
		ctx.fillText(line, 0, (index - (lines.length - 1) / 2) * size * 1.5);
	});
}
