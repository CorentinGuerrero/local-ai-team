import { createMachine, initialTransition, transition } from 'xstate';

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

export async function executeSteps(run, steps) {
  let [state] = initialTransition(lifecycle);
  const send = type => { [state] = transition(lifecycle, state, { type }); };
  send(run.project.sample ? 'SAMPLE' : run.task.kind === 'pull' ? 'PULL' : 'START');
  while (state.status === 'active') {
    if (run.canceled()) return send('CANCEL');
    try {
      const completed = await steps[String(state.value)](run);
      send(completed === false ? 'CANCEL' : 'NEXT');
    } catch (error) {
      send(error.quota || error.daily ? 'QUOTA' : 'FAIL');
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

export function reviewDecision(correct, polish, rounds, limit) {
  const [start] = initialTransition(verdict);
  const [end] = transition(verdict, start, { type: 'DECIDE', correct, polish, rounds, limit });
  return end.value;
}
