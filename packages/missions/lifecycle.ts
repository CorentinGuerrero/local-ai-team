import { createMachine, initialTransition, transition } from 'xstate';
import { failureReason, logEvent } from '../core/log.js';

// Each transition is pure. I/O runs once in the current step, outside the
// machine and outside SQLite transactions. Existing step handlers restore
// their checkpoints (repository handles must be rebuilt even on resume).
const lifecycle = createMachine({
  id: 'mission', initial: 'queued',
  on: { CANCEL: '.canceled', FAIL: '.failed', QUOTA: '.waiting' },
  states: {
    queued: { on: { START: 'prepare', PULL: 'pull', SAMPLE: 'sample' } },
    prepare: { on: { NEXT: 'develop' } },
    develop: { on: { NEXT: 'test' } },
    test: { on: { NEXT: 'review' } },
    review: { on: { NEXT: 'publish' } },
    publish: { on: { NEXT: 'done' } },
    pull: { on: { NEXT: 'done' } },
    sample: { on: { NEXT: 'done' } },
    waiting: { on: { RESUME: 'queued' } },
    canceled: { type: 'final' }, failed: { type: 'final' }, done: { type: 'final' },
  },
});

type Step = 'sample' | 'pull' | 'prepare' | 'develop' | 'test' | 'review' | 'publish';
interface Execution {
  project: { sample?: boolean };
  task: { kind: string };
  canceled(): boolean;
}

export async function executeSteps<T extends Execution>(run: T, steps: Record<Step, (run: T) => Promise<unknown>>) {
  let [state] = initialTransition(lifecycle);
  const send = (type: 'SAMPLE' | 'PULL' | 'START' | 'CANCEL' | 'NEXT' | 'QUOTA' | 'FAIL') => { [state] = transition(lifecycle, state, { type }); };
  send(run.project.sample ? 'SAMPLE' : run.task.kind === 'pull' ? 'PULL' : 'START');
  while (state.status === 'active') {
    if (run.canceled()) return send('CANCEL');
    const step = state.value as Step, started = Date.now();
    logEvent('step.start', { step });
    try {
      const completed = await steps[step](run);
      logEvent('step.end', { step, result: completed === false ? 'stopped' : 'ok', durationMs: Date.now() - started });
      send(completed === false ? 'CANCEL' : 'NEXT');
    } catch (error) {
      const waiting = error && typeof error === 'object' &&
        (('quota' in error && error.quota) || ('daily' in error && error.daily));
      logEvent('step.end', { step, result: waiting ? 'waiting' : run.canceled() ? 'canceled' : 'failed', durationMs: Date.now() - started, ...failureReason(error) });
      send(waiting ? 'QUOTA' : 'FAIL');
      throw error;
    }
  }
}

const verdict = createMachine({
  initial: 'reviewed',
  states: {
    reviewed: {
      on: {
        DECIDE: [
          { guard: ({ event }) => event.correct && event.rounds >= event.limit, target: 'human' },
          { guard: ({ event }) => event.correct || event.polish, target: 'correct' },
          { target: 'stop' },
        ],
      },
    },
    human: { type: 'final' }, correct: { type: 'final' }, stop: { type: 'final' },
  },
});

export function reviewDecision(correct: boolean, polish: boolean, rounds: number, limit: number) {
  const [start] = initialTransition(verdict);
  const [end] = transition(verdict, start, { type: 'DECIDE', correct, polish, rounds, limit });
  return end.value;
}
