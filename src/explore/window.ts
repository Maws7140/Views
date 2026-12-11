/** Fixed-size preview cards allow bounded DOM even for very large feeds. */
export function feedWindow(count: number, offset: number, viewport: number, extent: number): { start: number; end: number } {
	if (count <= 0 || extent <= 0) return { start: 0, end: 0 };
	const start = Math.max(0, Math.min(count - 1, Math.floor(Math.max(0, offset) / extent)) - 2);
	return { start, end: Math.min(count, start + Math.ceil(Math.max(0, viewport) / extent) + 5) };
}
