import { command } from './process.js';

// Tells the person that a decision waits for them: a macOS notification and, when configured,
// a JSON webhook (Slack incoming webhooks read its text field). Off during tests and with
// LOCAL_AI_TEAM_NOTIFY=off. A failed notification never affects the mission.
export function createNotifier({ env = process.env, platform = process.platform, run = command, post = fetch, baseUrl = '' } = {}) {
  const enabled = env.LOCAL_AI_TEAM_NOTIFY !== 'off' && !env.NODE_TEST_CONTEXT;
  const webhook = env.LOCAL_AI_TEAM_WEBHOOK_URL || '';
  const recent = new Map<string, number>();
  return function notify({ project = '', title, detail = '', path = '' }: { project?: string; title: string; detail?: string; path?: string }) {
    if (!title) return;
    const key = project + '\0' + title;
    // The same event within a minute (a retried step, a repeated poll) notifies once.
    if (Date.now() - (recent.get(key) || 0) < 60_000) return;
    recent.set(key, Date.now());
    const heading = 'Local AI Team' + (project ? ' · ' + project : '');
    const body = String(title).slice(0, 200);
    if (enabled && platform === 'darwin') {
      // Values travel as arguments, never inside the AppleScript source.
      void run('osascript', ['-e', 'on run argv', '-e', 'display notification (item 2 of argv) with title (item 1 of argv) subtitle (item 3 of argv)',
        '-e', 'end run', heading, body, String(detail).replace(/\s+/g, ' ').slice(0, 160)], { timeout: 5000 }).catch(() => {});
    }
    if ((enabled || env.LOCAL_AI_TEAM_WEBHOOK_IN_TESTS) && /^https:\/\//.test(webhook)) {
      const link = baseUrl ? baseUrl + '/' + (path ? '#' + path : '') : '';
      void post(webhook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(5000),
        body: JSON.stringify({ text: heading + ' — ' + body + (detail ? '\n' + String(detail).slice(0, 500) : '') + (link ? '\n' + link : ''),
          project, title: body, detail: String(detail).slice(0, 500), link }) }).catch(() => {});
    }
  };
}
