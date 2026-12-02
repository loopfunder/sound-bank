import assert from 'node:assert/strict';
import test from 'node:test';
import {tally, readBoard} from '../src/tally.js';

const ticket = (n, state) => ({item_id: 'x' + String(n).padStart(3, '0'), state});
const board = {
  counters: {open: 23, merged: 7},
  items: [4,5,6,7,15,18,32].map(n => ticket(n, 'merged'))
    .concat(Array.from({length: 33}, (_, i) => i + 1).filter(n => n > 3 && ![4,5,6,7,15,18,32].includes(n)).map(n => ticket(n, 'open'))),
};
const shelf = ['x001','x002','x003','x004','x005','x006','x007','x015','x018','x032'];

test('one line separates founding sounds from contributors and takes open and ticket numbers from the board', () => {
  const t = tally(shelf, board);
  assert.equal(t.line, '10 sounds built: 3 founding, 7 by contributors · 23 open of 30 pads');
  assert.equal(t.shelf, '10 sounds');
  assert.deepEqual([t.built, t.founding, t.contributed, t.open, t.tickets], [10, 3, 7, 23, 30]);
});

test('a shelf sound the board does not call merged is not counted or shown as built', () => {
  const t = tally([...shelf, 'x009'], board);
  assert.equal(t.founding, 3);
  assert.equal(t.built, 10);
  assert.equal(t.shows('x009'), false);
  assert.equal(t.shows('x001'), true);
  assert.equal(t.shows('x032'), true);
  assert.equal(t.isOpen('x009'), true);
  assert.equal(t.isOpen('x032'), false);
});

test('without a desk read the line keeps the built part only and never a local open total', () => {
  for (const missing of [null, {}, {items: []}, {counters: {open: 1}, items: board.items}]) {
    assert.equal(readBoard(missing), null);
    const t = tally(shelf, missing);
    assert.equal(t.line, '10 sounds built');
    assert.doesNotMatch(t.line, /open|pads/);
    assert.equal(t.shows, undefined);
  }
});
