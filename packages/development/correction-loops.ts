interface Series {
  loops?: number;
  loopSeries?: number;
  loopLog?: string[];
  loopLogged?: string;
  autoFix?: boolean;
}

// Automatic correction loops between the developer and the tech lead.
// A loop is one correction followed by its review. A person is asked to step in after each series.
export const LOOPS_PER_SERIES = 5;

// Corrections are on unless the form explicitly turns them off.
export function autoFixEnabled(input?: { autoFix?: string | boolean }) {
  return input?.autoFix !== 'off' && input?.autoFix !== false;
}

// What follows a review: stop on approval, correct while the series has loops left, else pause.
export function nextStep({ status, autoFix, retryTests = false, loops = 0 }: { status: string; autoFix: boolean; retryTests?: boolean; loops?: number }) {
  if (status !== 'changes' || retryTests || !autoFix) return 'stop';
  return loops < LOOPS_PER_SERIES ? 'correct' : 'pause';
}

// Adds a correction's account to the series log, once per commit: a new review of the same commit adds nothing.
export function recordCorrection(task: Series, summary: string, commit: string) {
  const log = task?.loopLog || [];
  if (!((task?.loops ?? 0) > 0) || !summary || commit === task.loopLogged) return { loopLog: log, loopLogged: task?.loopLogged };
  return { loopLog: [...log, String(summary).slice(0, 300)], loopLogged: commit };
}

// "Boucle 3/5": the loop in progress, or the last finished one once the series is paused.
export function loopLabel(task: Series) {
  const loops = Math.min(task?.loops || 0, LOOPS_PER_SERIES);
  return task?.autoFix && loops > 0 ? 'Boucle ' + loops + '/' + LOOPS_PER_SERIES : '';
}

// Summary shown to the person when a series ends without approval.
export function pauseSummary(task: Series, review?: { comment?: string; comments?: { body: string }[] }) {
  const corrections = (task.loops || 0);
  const done = (task.loopLog || []).filter((text): text is string => typeof text === 'string' && Boolean(text.trim())).map(text => text.trim());
  const remaining = [review?.comment, ...(review?.comments || []).map(item => item?.body)]
    .filter((text): text is string => typeof text === 'string' && Boolean(text.trim())).map(text => text.trim());
  return {
    loops: corrections,
    series: (task.loopSeries || 0) + 1,
    done,
    text: corrections + ' correction(s) réalisée(s) sans validation du tech lead. ' +
      (done.length ? 'Corrections : ' + done.map((text, index) => (index + 1) + '. ' + text).join(' ') + ' ' : '') +
      (remaining.length ? 'Problèmes restants : ' + remaining.join(' ') : 'Aucun détail de revue.'),
  };
}
