import type { Enqueue, Repo, Services } from '../core/types.js';
import { randomUUID } from 'node:crypto';
import { readIssue, remoteGithub } from '../development/github.js';

export function githubCapability({ repoFor, enqueue, now }: { now: Services['now']; repoFor: (id: string) => Repo; enqueue: Enqueue }): import('./capabilities.js').GitHubCapability {
  return {
    async readIssue(repoId, number) {
      if (!Number.isSafeInteger(number) || number < 1) throw new Error('Numéro d’issue invalide.');
      const { title, body, state } = await readIssue(await remoteGithub(repoFor(repoId)), number);
      return { number, title, body, state };
    },
    async proposeIssue({ repoId, title, text }) {
      const repo = repoFor(repoId);
      const origin = await remoteGithub(repo);
      if (repoFor(repoId).path !== repo.path) throw new Error('Le dépôt a changé.');
      return enqueue('github.issue', { title, text }, item => {
        item.repo = repo.id;
        item.issueDrafts = [{ id: randomUUID(), repo: repo.id, origin, title: item.title, text: item.text, date: now() }];
      });
    },
  };
}
