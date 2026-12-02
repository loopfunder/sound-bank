import assert from 'node:assert/strict';
import test from 'node:test';
import * as player from '../src/main.js';

const id = 'x008';
const first = '2026-12-01T12:00:00Z', second = '2026-12-01T13:00:00Z';
const row = {item_id:id, handle:'~ada', title:'Washer drop', since:first};
const page = (live, events=[]) => ({cursor:'12', live, events});
const event = (kind, seq) => ({...row, kind, seq, at:second});
import {readActivity, makeReplay, replayFrame, watchActivity} from '../src/world.js';

test('activity replaces leases, preserves accepted events across cursors and drops withdrawn sounds', async () => {
  assert.equal(typeof readActivity,'function');
  for (const state of ['claimed','submitted','checked','agreeing']) {
    const result = readActivity(page([{...row,state}]));
    assert.equal(result.live.get(id).state,state);
    assert.equal(result.live.get(id).handle,'~ada');
    for (const kind of ['released','rejected']) {
      assert.equal(readActivity(page([], [event(kind,1)]), result).live.size,0);
    }
  }
  const accepted = readActivity(page([], [event('accepted',2)]));
  assert.equal(readActivity(page([]),accepted).changes.get(id).kind,'accepted');
  const removed = readActivity(page([], [event('removed',3)]),accepted);
  assert.equal(readActivity(page([], [event('accepted',2)]),removed).changes.get(id).kind,'removed');
  assert.throws(() => readActivity({}));
});

test('replay leaves removed pieces out and shows a refill as a normal arrival', async () => {
  assert.equal(typeof makeReplay,'function');
  const ids = ['x002','x008','x004'];
  const history = [
    {item_id:'x004',accepted_at:first,removed_at:second},
    {item_id:id,accepted_at:second},
    {item_id:'x009',accepted_at:first,removed_at:second},
    {item_id:'x004',accepted_at:'2026-12-01T14:00:00Z'},
  ];
  const replay = makeReplay(ids,history);
  assert.ok(!replay.steps.some(step => step.remove || step.id === 'x009'));
  assert.deepEqual(replay.steps.map(step => step.id), ['x002', id, 'x004']);
  assert.equal(replay.steps.filter(step => step.id === 'x004').length, 1);
  assert.equal(replay.steps.at(-1).at, Date.parse('2026-12-01T14:00:00Z'));
  for (let i = 0; i <= replay.steps.length; i++) assert.ok(!replayFrame(replay,i).has('x009'));
  assert.equal(replayFrame(replay,0).size,0);
  assert.deepEqual([...replayFrame(replay,replay.steps.length)].sort(), [...ids].sort());
  assert.deepEqual([...replayFrame(makeReplay(ids,[]),3)].sort(),[...ids].sort());
});

test('offline fallback refreshes the published index finitely, with backoff and no overlapping requests', async () => {
  assert.equal(typeof watchActivity,'function');
  let calls=0, fallback=0;
  const timers=[];
  const watch=watchActivity({read:async()=>{calls++;throw Error('offline')}, offline:async()=>fallback++,
    update:()=>assert.fail(), schedule:(fn,delay)=>{timers.push({fn,delay});return 1},cancel:()=>{}});
  await watch.setVisible(true);
  assert.equal(timers[0].delay,30000);
  await timers.shift().fn();
  assert.equal(timers[0].delay,60000);
  await timers.shift().fn();
  assert.deepEqual([calls,fallback,timers.length],[3,3,0]);
});

test('a copied patch link opens the live listening desk even when copied during history', () => {
  assert.equal(player.patchUrl('https://example.test/bank/?replay=1&ref=desk#x001','x008'),
    'https://example.test/bank/?ref=desk#x008');
});

test('existing pickup titles are readable on the shelf without changing the sound files', () => {
  const patch={id:'x007',title:'Token in a Glass Jar'};
  assert.equal(player.displayTitle(patch),'Pickup in a Glass Jar');
  assert.equal(patch.title,'Token in a Glass Jar');
});

test('hiding cancels an in-flight activity response and resuming schedules just one poll', async () => {
  const pending=[], timers=[], events=[];
  const watcher=watchActivity({read:signal=>new Promise(resolve=>pending.push({signal,resolve})),
    update:async row=>events.push(row),offline:async()=>assert.fail(),
    schedule:(fn,delay)=>{timers.push(delay);return fn;},cancel:()=>{}});
  const first=watcher.setVisible(true);
  watcher.setVisible(false);
  assert.equal(pending[0].signal.aborted,true);
  const next=watcher.setVisible(true);
  pending[1].resolve('new');
  await next;
  pending[0].resolve('stale');
  await first;
  assert.deepEqual(events,['new']);
  assert.deepEqual(timers,[15000]);
});

test('removal followed by reacceptance between polls keeps the withdrawal sequence', () => {
  const result=readActivity(page([], [event('removed',7),event('accepted',8)]));
  assert.equal(result.changes.get(id).kind,'accepted');
  assert.equal(result.changes.get(id).lastRemoval,7);
});

test('a desk-only acceptance cannot become a sound before its publication', () => {
  const replay=makeReplay(['x002'],[
    {item_id:'x009',accepted_at:first},
    {item_id:'x002',accepted_at:second},
  ]);
  assert.deepEqual(replay.steps.map(step=>step.id),['x002']);
});

test('the public brief renderer remains available to existing callers', () => {
  assert.equal(typeof player.showBriefs, 'function');
});
