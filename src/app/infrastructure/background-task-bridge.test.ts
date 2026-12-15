import test from 'node:test';
import assert from 'node:assert/strict';
import { bindService, loadClient } from './wails-test-runtime.js';
import type { BackgroundTaskRequest } from '../domain/background-task.js';

const { listBackgroundTasks, startBackgroundTask, stopBackgroundTask, readBackgroundTaskLog, forgetBackgroundTask } = await loadClient();

test('task bridge preserves task identity and incremental log cursor without using command output', async () => {
  const calls: unknown[][] = [];
  const bindings: Record<string, unknown> = {};
  const request: BackgroundTaskRequest = { taskId: 'dev', repoId: 'A', repoName: 'A', repoPath: 'E:/A', name: '开发', command: 'npm run dev', workDir: 'frontend' };
  bindings.ListBackgroundTasks = async () => { calls.push(['list']); return []; };
  bindings.StartBackgroundTask = async (value: BackgroundTaskRequest) => { calls.push(['start', value]); return { ...value, runId: 9 }; };
  bindings.StopBackgroundTask = async (...args: unknown[]) => { calls.push(['stop', ...args]); };
  bindings.ReadBackgroundTaskLog = async (...args: unknown[]) => { calls.push(['log', ...args]); return { text: 'tail', cursor: 12, reset: false, truncated: false }; };
  bindings.ForgetBackgroundTask = async (...args: unknown[]) => { calls.push(['forget', ...args]); };
  bindService(bindings);
  assert.deepEqual(await listBackgroundTasks(), []);
  assert.equal((await startBackgroundTask(request)).runId, 9);
  await stopBackgroundTask('A', 'dev');
  assert.equal((await readBackgroundTaskLog('A', 'dev', 9, 8)).text, 'tail');
  await forgetBackgroundTask('A', 'dev');
  assert.deepEqual(calls, [['list'], ['start', request], ['stop', 'A', 'dev'], ['log', 'A', 'dev', 9, 8], ['forget', 'A', 'dev']]);
  bindings.StopBackgroundTask = async () => { throw 'stop tree failure'; };
  await assert.rejects(stopBackgroundTask('A', 'dev'), error => error === 'stop tree failure');
});
