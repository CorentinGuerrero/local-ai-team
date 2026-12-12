import { randomUUID } from 'node:crypto';
import { readIssue, remoteGithub } from '../dev/github.mjs';

/** @returns {import('./capabilities.js').GitHubCapability} */
export function githubCapability({ repoFor, enqueue, now }) {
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
