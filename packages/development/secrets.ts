// Looks for passwords and keys in the lines a proposal adds, before anything leaves the machine.
// No agent, no network and no program to install: only Git, already required by the missions.
import type { Patch, SecretCheck, SecretFinding } from '../core/types.js';
import { errorMessage } from '../core/errors.js';
import { createHash } from 'node:crypto';
import { localGit } from './git.js';

interface AddedLine { path: string; line: number; text: string }

// Known formats: the provider's prefix makes a false alarm unlikely.
const formats: [label: string, pattern: RegExp][] = [
  ['Jeton GitHub', /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})/g],
  ['Jeton GitLab', /\bglpat-[\w-]{20,}/g],
  ['Clé d’accès AWS', /\b(?:AKIA|ASIA)[A-Z2-7]{16}\b/g],
  ['Clé Google', /\bAIza[\w-]{35}/g],
  ['Secret OAuth Google', /\bGOCSPX-[\w-]{28}/g],
  ['Jeton Slack', /\bxox[abeprs]-[A-Za-z0-9-]{20,}/g],
  ['Webhook Slack', /hooks\.slack\.com\/services\/T\w{6,}\/B\w{6,}\/\w{20,}/g],
  ['Clé Stripe', /\b[sr]k_live_[A-Za-z0-9]{16,}/g],
  ['Clé Anthropic', /\bsk-ant-[\w-]{20,}/g],
  ['Clé OpenAI', /\bsk-(?:(?:proj|svcacct|admin)-[\w-]{20,}|[A-Za-z0-9]{40,})/g],
  ['Jeton npm', /\bnpm_[A-Za-z0-9]{36}/g],
  ['Clé SendGrid', /\bSG\.[\w-]{20,}\.[\w-]{40,}/g],
];
const addressPassword = /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"`]*:([^\s:/@'"`]{6,})@(?!(?:localhost|127\.0\.0\.1)\b)[\w.-]+/gi;
// A name that announces a secret, followed by a literal value.
const assignment = /(?:password|passwd|mot_?de_?passe|secret|token|api_?key|private_?key|access_?key)\w*["'`]?\s*(?::|=>?|:=)\s*(["'`])([^"'`\s]{12,200})\1/gi;
const placeholder = /example|exemple|placeholder|change[-_]?me|your[-_]|dummy|fake|redacted|x{4,}|\*{3,}|\$\{|\{\{|<[^>]*>|0{6,}|12345678/i;
const samplePath = /(^|\/)(?:tests?|__tests__|specs?|fixtures?|mocks?|e2e)\/|[._-](?:test|spec)\.[a-z]+$|\.(?:md|mdx|rst|adoc)$/i;

function entropy(text: string) {
  const counts = new Map<string, number>();
  for (const letter of text) counts.set(letter, (counts.get(letter) || 0) + 1);
  return -[...counts.values()].reduce((sum, count) => sum + count / text.length * Math.log2(count / text.length), 0);
}
// An address or a name made of words, such as « session-token-v2 », is not a secret.
const looksNamed = (value: string) => /^(?:[a-z][a-z0-9+.-]*:\/\/|[./])/i.test(value) || /^[a-z]+\d{0,2}(?:[-_.:/][a-z]*\d{0,2})+$/i.test(value);
const looksRandom = (value: string) => !looksNamed(value) && /\d/.test(value) && /[A-Za-z]/.test(value) && entropy(value) >= 3.5;

/** Added lines of a unified diff made without context. Line counts, not prefixes, tell a header from content. */
export function addedLines(diff: string): AddedLine[] {
  const added: AddedLine[] = [];
  let path = '', line = 0, removed = 0, left = 0;
  for (const text of diff.split('\n')) {
    if (left > 0 && text.startsWith('+')) {
      added.push({ path, line: line++, text: text.slice(1) });
      left--;
    } else if (removed > 0 && text.startsWith('-')) removed--;
    else if (text.startsWith('+++ ')) path = text.slice(4).replace(/\t$/, '').replace(/^b\//, '');
    else {
      const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(text);
      if (hunk) [removed, line, left] = [Number(hunk[1] ?? 1), Number(hunk[2]), Number(hunk[3] ?? 1)];
    }
  }
  if (left > 0 || removed > 0) throw new Error('Le diff est incomplet.');
  return added;
}

/** Possible secrets in added lines. The value itself never leaves this function, only its fingerprint. */
export function findSecrets(lines: AddedLine[]): Omit<SecretFinding, 'repo'>[] {
  const found = new Map<string, Omit<SecretFinding, 'repo'>>();
  lines.forEach(({ path, line, text }, index) => {
    const add = (kind: string, value: string) => {
      const fingerprint = createHash('sha256').update(value).digest('hex');
      const key = path + ':' + line + ':' + fingerprint;
      if (!found.has(key)) found.set(key, { kind, path, line, fingerprint });
    };
    for (const [kind, pattern] of formats) {
      for (const match of text.matchAll(pattern)) if (!placeholder.test(match[0])) add(kind, match[0]);
    }
    // The header alone is often just text that code compares with: the key itself must follow.
    const header = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----(.*)/.exec(text);
    if (header) {
      const following = lines.slice(index + 1, index + 6).filter(next => next.path === path).map(next => next.text);
      const body = [header[1], ...following].map(part => /[A-Za-z0-9+/=]{40,}/.exec(part)?.[0]).find(Boolean);
      if (body) add('Clé privée', body);
    }
    // Tests and documentation are full of invented passwords: only the known formats count there.
    if (samplePath.test(path)) return;
    for (const [, value] of text.matchAll(addressPassword)) if (!placeholder.test(value)) add('Mot de passe dans une adresse', value);
    for (const [, , value] of text.matchAll(assignment)) if (looksRandom(value) && !placeholder.test(value)) add('Valeur secrète écrite en dur', value);
  });
  // One value caught by two rules on the same line keeps its first, more precise, name.
  return [...found.values()];
}

/**
 * Checks what the proposals add. Anything that prevents a complete reading gives « failed », never « clean ».
 * `allowed` returns the fingerprints a person accepted for a repository.
 */
export async function checkSecrets(patches: Patch[], allowed: (repo: string) => string[] = () => []): Promise<SecretCheck> {
  const date = new Date().toISOString();
  try {
    const findings: SecretFinding[] = [];
    for (const patch of patches) {
      const diff = await localGit(patch.path, ['-c', 'color.ui=never', '-c', 'core.quotePath=false', 'diff', '--no-ext-diff', '--no-textconv',
        '--no-renames', '--text', '--unified=0', '--src-prefix=a/', '--dst-prefix=b/', patch.base, patch.sha, '--'], { maxBytes: 20_000_000 });
      if (!diff.startsWith('diff --git ')) throw new Error('Aucune modification lisible dans ' + patch.name + '.');
      const accepted = new Set(allowed(patch.id));
      findings.push(...findSecrets(addedLines(diff)).filter(item => !accepted.has(item.fingerprint)).map(item => ({ ...item, repo: patch.id })));
    }
    return { state: findings.length ? 'found' : 'clean', date, findings };
  } catch (error) {
    return { state: 'failed', date, findings: [], error: errorMessage(error).slice(0, 300) };
  }
}

export const describeSecrets = (findings: SecretFinding[]) => findings.slice(0, 30).map(item => item.path + ':' + item.line + ' · ' + item.kind).join('\n');
