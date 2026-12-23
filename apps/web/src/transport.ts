export const isPreview = false;

export async function request<T>(payload: unknown, view: { project?: { id: string } | null; page: string }, read: (response: Response) => Promise<T>) {
  const [kind, linked] = location.hash.slice(1).split('/');
  const project = view.project?.id || (kind === 'assistant' ? 'personal-assistant' : linked) || '';
  const query = new URLSearchParams({ page: view.page, project });
  const response = await fetch(payload ? '/api/action' : '/api/v1/workspace?' + query, payload ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  } : undefined);
  // The selected project may have been deleted in another tab.
  if (!payload && project && response.status === 404) return read(await fetch('/api/v1/workspace'));
  return read(response);
}
