import assert from 'node:assert/strict';
import { cp, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { cases, judge, root } from '../../evaluation/judge.mjs';

test('the judge accepts a right answer and rejects an untouched project and a plausible wrong one', async () => {
  for (const id of cases) {
    const verdict = async variant => {
      const dir = await mkdtemp(join(tmpdir(), 'lat-case-'));
      try {
        await cp(join(root, 'project'), dir, { recursive: true });
        if (variant) await cp(join(root, 'cases', id, variant), dir, { recursive: true });
        return await judge(id, dir);
      } finally { await rm(dir, { recursive: true, force: true }); }
    };
    const good = await verdict('good');
    assert.deepEqual(good.failed, [], id);
    assert.equal(good.quality, true, id);
    assert.notEqual(good.rule, false, id);
    assert.equal((await verdict('wrong')).quality, false, id + ' : la variante incorrecte est acceptée');
    assert.equal((await verdict()).quality, false, id + ' : le projet inchangé est accepté');
  }
});
