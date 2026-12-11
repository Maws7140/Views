import type { NoteSnapshot, WorkflowStep } from './model';

/** Isolates CPU work from the UI; it is NOT a security sandbox or a no-network guarantee. */
export function runPlannerScript(source: string, notes: NoteSnapshot[], signal: AbortSignal): Promise<WorkflowStep[]> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) { reject(new Error('Cancelled.')); return; }
		const code = `onmessage = async event => { try { const notes = event.data; const steps = await (async (notes) => { ${source}\n })(notes); postMessage({steps}); } catch(e) { postMessage({error:String(e)}); } };`;
		const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
		let worker: Worker;
		try { worker = new Worker(url); } catch (error) { URL.revokeObjectURL(url); reject(error); return; }
		const finish = (error?: unknown, steps?: WorkflowStep[]) => { clearTimeout(timer); signal.removeEventListener('abort', abort); worker.terminate(); URL.revokeObjectURL(url); error ? reject(error) : resolve(steps!); };
		const abort = () => finish(new Error('Planner cancelled.'));
		const timer = setTimeout(() => finish(new Error('Planner exceeded 10 seconds.')), 10000);
		signal.addEventListener('abort', abort, { once: true });
		worker.onmessage = event => event.data.error ? finish(new Error(event.data.error)) : finish(undefined, event.data.steps);
		worker.onerror = event => finish(new Error(event.message));
		worker.postMessage(notes);
	});
}
