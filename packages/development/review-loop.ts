// Keeps the back and forth between the tech lead and the developer bounded and readable.

/** Times a mission may be sent back to the developer on its own before a person decides. */
export const defaultMaxCorrections = 3;

/** The limit of a project; projects saved before have none. */
export function correctionLimit(project?: Pick<import('../core/types.js').Project, 'maxCorrections'>) {
  const value = project?.maxCorrections;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 10 ? value : defaultMaxCorrections;
}

const same = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * The blocking points of a mission after a review: each one is new, persisting or resolved.
 * A point the tech lead does not mention stays open until a review approves the work.
 */
export function trackBlockers(previous: { id: string, text: string, status: string }[] = [], review: { verdict: string, comment?: string, blockers?: { id?: string, status?: string, text?: string }[] }, failedTests: { repo?: string }[] = []) {
  const reported = [...(review.blockers || [])].filter((item): item is typeof item & { text: string } => Boolean(item?.text?.trim()));
  const approved = review.verdict === 'ready';
  let last = previous.reduce((max, item) => Math.max(max, Number(item.id.slice(1)) || 0), 0);
  const points = previous.map(point => {
    const index = reported.findIndex(item => item.id === point.id || same(item.text) === same(point.text));
    const item = index < 0 ? null : reported.splice(index, 1)[0];
    // Failing tests are a fact of the service: once they pass, their point is settled.
    const testsFixed = point.text.startsWith('Tests en échec') && !failedTests.length;
    const resolved = approved || testsFixed || item?.status === 'resolved' || (!item && point.status === 'resolved');
    return { ...point, status: resolved ? 'resolved' : 'persisting' };
  });
  if (!approved) {
    for (const item of reported) if (item.status !== 'resolved') points.push({ id: 'p' + ++last, text: item.text.trim(), status: 'new' });
  }
  const open = () => points.some(point => point.status !== 'resolved');
  // A refusal without a listed point, or failing tests, must still show what blocks.
  const fallback = failedTests.length ? 'Tests en échec : ' + failedTests.map(test => test.repo).join(', ')
    : !approved && !open() ? String(review.comment || 'Corrections demandées par le tech lead.').split('\n')[0].slice(0, 500) : '';
  if (fallback) {
    const known = points.find(point => same(point.text) === same(fallback));
    if (known) known.status = 'persisting';
    else points.push({ id: 'p' + ++last, text: fallback, status: 'new' });
  }
  // The oldest resolved points make room on a very long mission.
  return points.slice(-60);
}
