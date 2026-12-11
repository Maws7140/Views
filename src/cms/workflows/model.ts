export interface NoteSnapshot { path: string; content: string }
export type WorkflowStep = (
	| { kind: 'property'; property: string; value?: unknown; remove?: boolean }
	| { kind: 'append' | 'prepend' | 'write'; text: string }
	| { kind: 'replace'; find: string; text: string }
	| { kind: 'move' | 'duplicate'; folder: string }
	| { kind: 'rename'; pattern: string }
	| { kind: 'trash' }
	| { kind: 'export'; format: 'json' | 'csv' | 'markdown' | 'html'; destination: string; content?: boolean; fields?: string[] }
	| { kind: 'obsidian-command'; id: string; each?: boolean }
	| { kind: 'command'; executable: string; args: string[]; each?: boolean; timeout?: number }
) & { paths?: string[] };
export interface Workflow { name: string; steps: WorkflowStep[]; script?: string }
export interface FileChange { kind: 'update' | 'create' | 'trash'; path: string; destination: string; before: string | null; after: string | null }
export interface WorkflowPlan { changes: FileChange[]; commands: Extract<WorkflowStep, { kind: 'command' | 'obsidian-command' }>[]; selectedPaths: string[] }

export function safeVaultPath(raw: string): string {
	const path = raw.replace(/\\/g, '/');
	if (!path || path !== path.trim() || /[\x00-\x1f<>:"|?*]/.test(path) || path.startsWith('/') || path.split('/').some(p => !p || p === '.' || p === '..' || p.startsWith('.') || /[. ]$/.test(p) || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))) {
		throw new Error(`Invalid or hidden vault path: ${raw}`);
	}
	return path;
}
export function readWorkflow(raw: unknown): Workflow {
	if (!raw || typeof raw !== 'object') throw new Error('Workflow must be an object.');
	const w = JSON.parse(JSON.stringify(raw)) as Workflow;
	if (typeof w.name !== 'string' || !w.name.trim() || !Array.isArray(w.steps) || w.steps.length > 50 || (w.script !== undefined && typeof w.script !== 'string')) throw new Error('Give the workflow a name and at most 50 steps.');
	for (const step of w.steps) {
		if (!step || typeof step !== 'object') throw new Error('Invalid step.');
		if (step.paths !== undefined && (!Array.isArray(step.paths) || step.paths.some(p => typeof p !== 'string'))) throw new Error('Step paths must be an array of selected note paths.');
		if ('each' in step && step.each !== undefined && typeof step.each !== 'boolean') throw new Error('each must be true or false.');
		if (step.kind === 'export' && step.fields !== undefined && (!Array.isArray(step.fields) || step.fields.some(p => typeof p !== 'string' || !p.trim() || /^(file|formula)\./.test(p)))) throw new Error('Export fields must be note-property names.');
		switch (step.kind) {
			case 'property': if (!step.property || typeof step.property !== 'string' || /^(file|formula)\./.test(step.property) || !step.property.replace(/^note\./, '').trim() || /[\r\n\0]/.test(step.property) || ['__proto__', 'constructor', 'prototype'].includes(step.property.replace(/^note\./, ''))) throw new Error('Writable note property required.'); break;
			case 'append': case 'prepend': case 'write': if (typeof step.text !== 'string') throw new Error('Text required.'); break;
			case 'replace': if (!step.find || typeof step.find !== 'string' || typeof step.text !== 'string') throw new Error('Replace needs nonempty find and text.'); break;
			case 'move': case 'duplicate': step.folder = safeVaultPath(step.folder); break;
			case 'rename': if (typeof step.pattern !== 'string' || !step.pattern) throw new Error('Rename pattern required.'); break;
			case 'trash': break;
			case 'export': if (!['json', 'csv', 'markdown', 'html'].includes(step.format)) throw new Error('Invalid export format.'); step.destination = safeVaultPath(step.destination); break;
			case 'command':
				if (!step.executable || typeof step.executable !== 'string' || /[\r\n\0]/.test(step.executable) || !Array.isArray(step.args) || step.args.some(a => typeof a !== 'string' || a.includes('\0'))) throw new Error('Command requires an executable and an array of argument strings.');
				if (step.timeout !== undefined && (!Number.isFinite(step.timeout) || step.timeout < 1 || step.timeout > 600)) throw new Error('Timeout must be 1–600 seconds.');
				break;
			case 'obsidian-command': if (typeof step.id !== 'string' || !step.id.trim()) throw new Error('Obsidian command ID required.'); break;
			default: throw new Error('Unknown action kind.');
		}
	}
	return JSON.parse(JSON.stringify(w));
}
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
export function exportNotes(notes: NoteSnapshot[], format: 'json' | 'csv' | 'markdown' | 'html', content = true, fields: string[] = [], readProperties: (source: string) => Record<string, unknown> = () => ({})): string {
	const rows = notes.map(n => {
		const properties = fields.length ? readProperties(n.content) : {};
		const selected = Object.fromEntries(fields.map(field => [field, Object.prototype.hasOwnProperty.call(properties, field.replace(/^note\./, '')) ? properties[field.replace(/^note\./, '')] : null]));
		return { path: n.path, ...(fields.length ? { properties: selected } : {}), ...(content ? { content: n.content } : {}) };
	});
	if (format === 'json') return JSON.stringify(rows, null, 2);
	if (format === 'csv') {
		const quote = (value: string) => `"${(/^[\s]*[=+@-]/.test(value) ? "'" : '') + value.replace(/"/g, '""')}"`;
		return [['path', ...fields, ...(content ? ['content'] : [])].map(quote).join(','), ...rows.map(n => [n.path, ...fields.map(f => typeof n.properties?.[f] === 'string' ? String(n.properties[f]) : JSON.stringify(n.properties?.[f] ?? null)), ...(content ? [n.content!] : [])].map(quote).join(','))].join('\r\n');
	}
	if (format === 'html') return '<!doctype html><meta charset="utf-8"><title>Selected notes</title>' + rows.map(n => `<article><h2>${escapeHtml(n.path)}</h2>${n.properties ? `<pre>${escapeHtml(JSON.stringify(n.properties, null, 2))}</pre>` : ''}${content ? `<pre>${escapeHtml(n.content!)}</pre>` : ''}</article>`).join('\n');
	return rows.map(n => `# ${n.path}\n\n${n.properties ? JSON.stringify(n.properties, null, 2) + '\n\n' : ''}${content ? n.content : ''}`).join('\n\n---\n\n');
}
export function planWorkflow(notes: NoteSnapshot[], workflow: Workflow, existing: readonly string[], propertyEdit?: (source: string, step: Extract<WorkflowStep, { kind: 'property' }>) => string, readProperties?: (source: string) => Record<string, unknown>): WorkflowPlan {
	workflow = readWorkflow(workflow);
	const originals = new Map(notes.map(n => [n.path, n]));
	if (originals.size !== notes.length) throw new Error('Selection contains duplicate paths.');
	const occupied = new Set(existing.map(p => p.toLocaleLowerCase()));
	const destinations = new Set<string>();
	const changes: FileChange[] = [];
	for (const step of workflow.steps) if (step.paths?.some(path => !originals.has(path))) throw new Error('Step targets a note outside the reviewed selection.');
	const commands = workflow.steps.filter((s): s is Extract<WorkflowStep, { kind: 'command' | 'obsidian-command' }> => s.kind === 'command' || s.kind === 'obsidian-command');
	if (commands.some(c => c.kind === 'obsidian-command') && (commands.length !== 1 || commands[0].each)) throw new Error('Obsidian commands must run once and alone: completion is not awaitable.');
	if (commands.length && workflow.steps.some(s => !['command', 'obsidian-command'].includes(s.kind))) throw new Error('Keep external commands in a separate workflow: their effects cannot be previewed or safely combined with note plans.');
	const exports = workflow.steps.filter((s): s is Extract<WorkflowStep, { kind: 'export' }> => s.kind === 'export');
	const projected: (NoteSnapshot & { originalPath: string })[] = [];
	const reserve = (path: string, original?: string) => {
		safeVaultPath(path); const key = path.toLocaleLowerCase();
		if ((occupied.has(key) && path !== original) || destinations.has(key)) throw new Error(`Destination already exists or is duplicated: ${path}`);
		destinations.add(key);
	};
	for (const [index, note] of notes.entries()) {
		safeVaultPath(note.path);
		let path = note.path, content = note.content, trashed = false;
		for (const step of workflow.steps) {
			if (step.paths && !step.paths.includes(note.path)) continue;
			if (trashed && !['export', 'command'].includes(step.kind)) throw new Error('Trash must be the final note operation.');
			if (step.kind === 'property') { if (!propertyEdit) throw new Error('Property editing is unavailable.'); content = propertyEdit(content, step); }
			if (step.kind === 'append') content += step.text;
			if (step.kind === 'write') content = step.text;
			if (step.kind === 'prepend') {
				// Keep YAML frontmatter at the beginning of the note.
				const fm = content.match(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/)?.[0] ?? '';
				content = fm + step.text + content.slice(fm.length);
			}
			if (step.kind === 'replace') content = content.split(step.find).join(step.text);
			if (step.kind === 'move') path = `${step.folder}/${path.split('/').pop()}`;
			if (step.kind === 'rename') {
				const name = path.split('/').pop()!.replace(/\.md$/i, '');
				const target = step.pattern.replace(/\{name\}/g, () => name).replace(/\{index\}/g, String(index + 1));
				if (target.includes('/') || target.includes('\\')) throw new Error('Rename patterns cannot include folders; use Move.');
				path = (path.includes('/') ? path.slice(0, path.lastIndexOf('/') + 1) : '') + target + '.md';
			}
			if (step.kind === 'duplicate') { const destination = `${step.folder}/${path.split('/').pop()}`; reserve(destination); changes.push({ kind: 'create', path: destination, destination, before: null, after: content }); }
			if (step.kind === 'trash') trashed = true;
		}
		if (trashed && (path !== note.path || content !== note.content)) throw new Error('Trash must run separately from edits or moves to the same note.');
		if (!trashed) projected.push({ path, content, originalPath: note.path });
		if (trashed || path !== note.path || content !== note.content) {
			if (!trashed) reserve(path, note.path);
			changes.push({ kind: trashed ? 'trash' : 'update', path: note.path, destination: path, before: note.content, after: trashed ? null : content });
		}
	}
	for (const step of exports) {
		reserve(step.destination); changes.push({ kind: 'create', path: step.destination, destination: step.destination, before: null, after: exportNotes(projected.filter(n => !step.paths || step.paths.includes(n.originalPath)).map(({ path, content }) => ({ path, content })), step.format, step.content !== false, step.fields, readProperties) });
	}
	return { changes, commands, selectedPaths: notes.map(n => n.path) };
}
