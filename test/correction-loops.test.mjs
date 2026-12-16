import assert from 'node:assert/strict';
import { test } from 'node:test';
import { autoFixEnabled, LOOPS_PER_SERIES, loopLabel, nextStep, pauseSummary, recordCorrection } from '../dev/correction-loops.mjs';

test('automatic corrections are on unless explicitly turned off', () => {
  assert.equal(autoFixEnabled({}), true);
  assert.equal(autoFixEnabled(undefined), true);
  assert.equal(autoFixEnabled({ autoFix: 'on' }), true);
  assert.equal(autoFixEnabled({ autoFix: 'off' }), false);
  assert.equal(autoFixEnabled({ autoFix: false }), false);
});

test('the tech lead approval stops the corrections at once', () => {
  assert.equal(nextStep({ status: 'ready', autoFix: true, loops: 0 }), 'stop');
  assert.equal(nextStep({ status: 'ready', autoFix: true, loops: 4 }), 'stop');
});

test('an approval stops the corrections even with a series that has loops left or a pause due', () => {
  for (const loops of [0, 3, 5, 6]) assert.equal(nextStep({ status: 'ready', autoFix: true, retryTests: false, loops }), 'stop');
});

test('corrections continue until the fifth loop, then pause', () => {
  assert.equal(LOOPS_PER_SERIES, 5);
  assert.equal(nextStep({ status: 'changes', autoFix: true, loops: 0 }), 'correct');
  assert.equal(nextStep({ status: 'changes', autoFix: true, loops: 4 }), 'correct');
  assert.equal(nextStep({ status: 'changes', autoFix: true, loops: 5 }), 'pause');
  assert.equal(nextStep({ status: 'changes', autoFix: true, loops: 12 }), 'pause');
});

test('no automatic loop when disabled or when tests are blocked by the environment', () => {
  assert.equal(nextStep({ status: 'changes', autoFix: false, loops: 0 }), 'stop');
  assert.equal(nextStep({ status: 'changes', autoFix: true, retryTests: true, loops: 0 }), 'stop');
});

test('the progress label shows the loop in progress and is capped', () => {
  assert.equal(loopLabel({ autoFix: true, loops: 3 }), 'Boucle 3/5');
  assert.equal(loopLabel({ autoFix: true, loops: 9 }), 'Boucle 5/5');
  assert.equal(loopLabel({ autoFix: true, loops: 0 }), '');
  assert.equal(loopLabel({ autoFix: false, loops: 3 }), '');
  assert.equal(loopLabel(undefined), '');
});

test('the pause summary lists the corrections and the remaining problems', () => {
  const summary = pauseSummary({ loops: 5, loopSeries: 1 }, { comment: 'Cas vide non géré.', comments: [{ body: 'Ligne 3 : null.' }, {}] });
  assert.equal(summary.loops, 5);
  assert.equal(summary.series, 2);
  assert.match(summary.text, /5 correction\(s\)/);
  assert.match(summary.text, /Cas vide non géré\. Ligne 3 : null\./);
  assert.match(pauseSummary({ loops: 5 }, null).text, /Aucun détail de revue/);
});

test('each correction is recorded once, even when its commit is reviewed again', () => {
  let task = { loops: 1, loopLog: [] };
  for (const [summary, commit] of [['Cas vide géré.', 'a1'], ['Erreur réseau reprise.', 'b2']]) {
    task = { ...task, ...recordCorrection(task, summary, commit) };
    task.loops += 1;
  }
  assert.deepEqual(task.loopLog, ['Cas vide géré.', 'Erreur réseau reprise.']);
  // New review of the paused commit: same commit, same summary, nothing added.
  const again = recordCorrection(task, 'Erreur réseau reprise.', 'b2');
  assert.deepEqual(again.loopLog, ['Cas vide géré.', 'Erreur réseau reprise.']);
  assert.equal(again.loopLogged, 'b2');
  assert.equal(pauseSummary({ ...task, ...again, loops: 2 }, null).done.length, 2);
});

test('nothing is recorded without a loop, a summary, or on an empty task', () => {
  assert.deepEqual(recordCorrection({ loops: 0, loopLog: [] }, 'Résumé', 'a1').loopLog, []);
  assert.deepEqual(recordCorrection({ loops: 1 }, '', 'a1').loopLog, []);
  assert.deepEqual(recordCorrection(undefined, 'Résumé', 'a1').loopLog, []);
  assert.equal(recordCorrection({ loops: 1 }, 'x'.repeat(500), 'a1').loopLog[0].length, 300);
});

test('the pause summary gives back the work of each correction of the series', () => {
  const summary = pauseSummary({ loops: 2, loopLog: ['Cas vide géré.', '  ', 'Erreur réseau reprise.', null] }, { comment: 'Reste le null.' });
  assert.deepEqual(summary.done, ['Cas vide géré.', 'Erreur réseau reprise.']);
  assert.match(summary.text, /Corrections : 1\. Cas vide géré\. 2\. Erreur réseau reprise\. Problèmes restants : Reste le null\./);
  assert.deepEqual(pauseSummary({ loops: 1 }, null).done, []);
});
