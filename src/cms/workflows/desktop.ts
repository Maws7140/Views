import { FileSystemAdapter, Platform, type App } from 'obsidian';
import type { NoteSnapshot, WorkflowStep } from './model';
type Command = Extract<WorkflowStep, { kind: 'command' }>;

export function desktopAvailable(app: App): boolean { return Platform.isDesktopApp && app.vault.adapter instanceof FileSystemAdapter; }
export function commandArguments(args: string[], paths: string[], path?: string): string[] {
	return args.flatMap(arg => {
		if (arg === '{{paths}}') return paths;
		if (arg.includes('{{paths}}')) throw new Error('{{paths}} must be a whole argument.');
		if (arg.includes('{{path}}') && path === undefined) throw new Error('{{path}} requires each: true.');
		return [arg.replace(/\{\{path\}\}/g, () => path ?? '')];
	});
}
/** No shell interpolation. A shell/interpreter is possible only when explicitly chosen as the executable. */
export async function runDesktop(app: App, command: Command, notes: NoteSnapshot[], signal: AbortSignal, log: (text: string) => void): Promise<void> {
	if (!desktopAvailable(app)) throw new Error('External executables are available only on desktop.');
	const { spawn } = await import('child_process');
	const cwd = (app.vault.adapter as FileSystemAdapter).getBasePath();
	const paths = notes.map(n => n.path);
	for (const target of command.each ? paths : [undefined]) {
		if (signal.aborted) throw new Error('Cancelled before the next command.');
		const args = commandArguments(command.args, paths, target);
		await new Promise<void>((resolve, reject) => {
			const child = spawn(command.executable, args, { cwd, shell: false, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
			let stopped = false;
			const stop = () => { stopped = true; child.kill(); };
			const timer = setTimeout(stop, (command.timeout ?? 60) * 1000);
			signal.addEventListener('abort', stop, { once: true });
			let size = 0;
			const output = (buffer: Buffer) => { if (size >= 64000) return; const text = buffer.toString().slice(0, 64000 - size); size += text.length; log(text); };
			child.stdout.on('data', output); child.stderr.on('data', output);
			const clean = () => { clearTimeout(timer); signal.removeEventListener('abort', stop); };
			child.on('error', error => { clean(); reject(error); });
			child.on('close', code => { clean(); stopped ? reject(new Error('Command cancelled or timed out. Descendant processes and external effects may continue.')) : code === 0 ? resolve() : reject(new Error(`Executable exited with code ${code}.`)); });
			child.stdin.on('error', () => { /* A command need not consume stdin. */ });
			child.stdin.end(JSON.stringify({ version: 1, vaultRoot: cwd, paths, target: target ?? null, notes }));
		});
	}
}
