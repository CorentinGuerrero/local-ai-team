import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deckScenes } from '../../dist/packages/visuals/deck.js';
import { pptx } from '../../dist/packages/visuals/pptx.js';

test('the PowerPoint file is a valid archive with editable texts, the brand font and the logo', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'local-ai-team-pptx-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const deck = { slides: [{ type: 'cover', title: 'R&D <sans> détour', highlight: 'sans' }, { type: 'cta', title: 'Essaie' }] };
  const scenes = deckScenes(deck, { name: 'Projet', format: 'landscape', brand: { logo: 'data:,' } });
  const bytes = Buffer.from(await pptx(scenes, { title: 'Deck', font: 'Georgia', logo: { bytes: Uint8Array.of(1, 2, 3), type: 'image/png', width: 10, height: 5 } }).arrayBuffer());
  const file = join(dir, 'deck.pptx');
  await writeFile(file, bytes);
  // git reads no zip: the archive is walked through its central directory, and unzip checks it when installed.
  const parts = new Map();
  for (let at = bytes.readUInt32LE(bytes.length - 6); bytes.readUInt32LE(at) === 0x02014b50;) {
    const [size, length, offset] = [bytes.readUInt32LE(at + 20), bytes.readUInt16LE(at + 28), bytes.readUInt32LE(at + 42)];
    const name = bytes.toString('utf8', at + 46, at + 46 + length);
    parts.set(name, bytes.subarray(offset + 30 + length, offset + 30 + length + size));
    at += 46 + length;
  }
  try { execFileSync('unzip', ['-t', file], { stdio: 'pipe' }); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  assert.ok(['[Content_Types].xml', 'ppt/presentation.xml', 'ppt/slides/slide2.xml', 'ppt/media/logo.png'].every(name => parts.has(name)));
  const slide = parts.get('ppt/slides/slide1.xml').toString();
  assert.match(slide, /R&amp;D &lt;/);
  assert.match(slide, /<a:t>sans<\/a:t>/);
  assert.match(slide, /typeface="Georgia"/);
  assert.match(slide, /r:embed="rId2"/);
  assert.match(parts.get('ppt/presentation.xml').toString(), /sldSz cx="12192000" cy="6858000"/);
});
