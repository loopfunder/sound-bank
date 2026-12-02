import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import test from 'node:test';
import * as player from '../src/main.js';

test('a copied patch link keeps the deployment prefix and replaces the old selection', () => {
  assert.equal(typeof player.patchUrl, 'function');
  assert.equal(player.patchUrl('https://example.invalid/a/b/?preview=1#x001', 'x003'),
    'https://example.invalid/a/b/?preview=1#x003');
});

test('the static social card uses shipped art within the size budget', () => {
  const page = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const art = page.match(/property="og:image" content="(\.\/(?:src|shots)\/[^"\s]+)"/);
  assert.ok(art, 'relative preview image in the static head');
  assert.ok(statSync(new URL('../' + art[1], import.meta.url)).size <= 200_000);
  assert.match(page, /name="twitter:card" content="summary_large_image"/);
});

test('the founding pickup has a shelf title while the downloadable patch keeps its original name', () => {
  const founding = { id: 'x002', title: 'Copper Token' };
  assert.equal(player.displayTitle(founding), 'Copper Pickup');
  assert.equal(founding.title, 'Copper Token');
  assert.equal(player.displayTitle({ id: 'x002', title: 'New Bell' }), 'New Bell');
});
