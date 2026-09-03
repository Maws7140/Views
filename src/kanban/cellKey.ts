/** A collision-free identity shared by every Kanban cell code path. */
export function kanbanCellKey(columnKey: string, laneKey: string): string {
	return `${columnKey}\u0000${laneKey}`;
}
