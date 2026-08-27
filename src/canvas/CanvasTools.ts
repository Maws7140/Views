import { setIcon } from 'obsidian';
import type { Viewport } from './Viewport';

/**
 * Zoom in, zoom out and fit, floating over a canvas view.
 *
 * The canvas modes had pan and zoom from the day they shipped, on the wheel and
 * on a drag, and no way to find out. A pane that looks like a picture does not
 * announce that it can be dragged, and at a scale where every label has fallen
 * away there is nothing recognisable to try it on: the view reads as broken
 * rather than as zoomed out. Three buttons say what the pane can do.
 *
 * Fit is the important one. Wheel zoom can strand a user somewhere with nothing
 * on screen, and hunting for the content by dragging is not a recovery; fit is
 * one click back to the whole map.
 */

/** Per click. Gentle enough to hold a place in a large map, brisk enough that
 * getting from a fitted view to a readable one is a few clicks rather than a
 * dozen. */
const ZOOM_STEP = 1.3;

export interface CanvasToolsHost<T> {
	viewport: Viewport<T>;
	/** Everything the fit has to frame, in world units, plus the half-extent of
	 * whatever is drawn at each point. */
	fitPoints: () => { points: Iterable<{ x: number; y: number }>; halfWidth: number; halfHeight: number };
}

export class CanvasTools<T> {
	private readonly el: HTMLElement;
	private readonly readoutEl: HTMLElement;

	constructor(containerEl: HTMLElement, private readonly host: CanvasToolsHost<T>) {
		this.el = containerEl.createDiv({ cls: 'views-canvas-tools' });

		this.button('lucide-zoom-in', 'Zoom in', () => this.host.viewport.zoomBy(ZOOM_STEP));
		this.button('lucide-zoom-out', 'Zoom out', () => this.host.viewport.zoomBy(1 / ZOOM_STEP));
		this.button('lucide-maximize', 'Fit to screen', () => {
			const { points, halfWidth, halfHeight } = this.host.fitPoints();
			// `fitNow`, not `fit`: this is the user asking, so it overrides the
			// fact that they moved the view by hand, which is exactly the state
			// somebody clicking it is trying to get out of.
			this.host.viewport.fitNow(points, halfWidth, halfHeight);
			this.refresh();
		});

		this.readoutEl = this.el.createDiv({ cls: 'views-canvas-zoom' });
		this.refresh();
	}

	/** Called by the renderer after anything that can change the scale, so the
	 * readout is not a number from two gestures ago. */
	refresh(): void {
		this.readoutEl.setText(`${Math.round(this.host.viewport.scale * 100)}%`);
	}

	destroy(): void {
		this.el.remove();
	}

	private button(icon: string, label: string, onClick: () => void): void {
		const button = this.el.createEl('button', {
			cls: 'views-canvas-tool',
			attr: { type: 'button', 'aria-label': label, title: label },
		});
		setIcon(button, icon);
		button.addEventListener('click', (event) => {
			// The canvas is listening for clicks of its own underneath this.
			event.stopPropagation();
			onClick();
			this.refresh();
		});
	}
}
