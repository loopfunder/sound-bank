import { ID } from './synth.js';

const states = new Set(['claimed','submitted','checked','agreeing']);
const validId = id => typeof id === 'string' && ID.test(id);
const safeHandle = value => typeof value === 'string' && /^~?[a-z\d][a-z\d-]{0,38}$/i.test(value) ? value : '';

export async function readDesk(action, cursor, signal) {
  const query = new URLSearchParams({action, project:'sound-bank'});
  if (cursor) query.set('since', cursor);
  const timeout = AbortSignal.timeout(7000);
  const response = await fetch('https://loopfunder.com/api/desk?' + query, {
    credentials:'omit', signal:signal ? AbortSignal.any([signal,timeout]) : timeout,
  });
  if (!response.ok) throw Error('Desk unavailable');
  return response.json();
}

export function readActivity(page, previous) {
  if (typeof page?.cursor !== 'string' || page.cursor.length > 256 || !Array.isArray(page.live) || !Array.isArray(page.events))
    throw Error('Missing activity');
  const live = new Map(), changes = new Map(previous?.changes);
  for (const row of page.live.slice(0,100)) {
    if (validId(row?.item_id) && states.has(row.state))
      live.set(row.item_id, {state:row.state, handle:safeHandle(row.handle), at:row.since});
  }
  let seq = previous?.seq ?? -1;
  for (const row of page.events.slice(0,200)) {
    if (!validId(row?.item_id) || !Number.isSafeInteger(row.seq) || row.seq <= seq) continue;
    seq = row.seq;
    if (row.kind === 'accepted' || row.kind === 'removed') {
      const lastRemoval = row.kind === 'removed' ? seq : changes.get(row.item_id)?.lastRemoval;
      changes.set(row.item_id, {kind:row.kind, seq, lastRemoval, at:row.at, handle:safeHandle(row.handle)});
    }
  }
  return {cursor:page.cursor, seq, live, changes};
}

export function stateLabel(row) {
  if (row.state === 'claimed') return row.handle ? 'Claimed by ' + row.handle : 'Claimed';
  return 'Being checked' + (row.handle ? ' · ' + row.handle : '');
}

export function watchActivity({read, update, offline, schedule=setTimeout, cancel=clearTimeout}) {
  let visible=false, timer, request, failures=0;
  async function poll() {
    const current = new AbortController();
    request = current;
    try {
      const next = await read(current.signal);
      if (current.signal.aborted) return;
      await update(next, current.signal);
      if (!current.signal.aborted) failures=0;
    } catch {
      if (current.signal.aborted) return;
      failures++;
      await offline(current.signal);
    } finally {
      if (current === request && visible && failures < 3)
        timer=schedule(poll, 15000 * 2 ** failures);
    }
  }
  return {setVisible(next) {
    if (visible === next) return;
    visible=next;
    if (visible && failures < 3) return poll();
    cancel(timer);
    request?.abort();
    request=null;
  }};
}

export function makeReplay(ids, history) {
  const steps=[], documented=new Set(), published=new Set(ids);
  for (const [index, row] of history.slice(0,5000).entries()) {
    if (!validId(row?.item_id)) continue;
    const id=row.item_id, at=Date.parse(row.accepted_at), removed=Date.parse(row.removed_at);
    if (!Number.isFinite(at) || (Number.isFinite(removed) && removed < at)) continue;
    if (!published.has(id) && !Number.isFinite(removed)) continue;
    steps.push({id, at, index, historical:Number.isFinite(removed)});
    if (Number.isFinite(removed)) steps.push({id, at:removed, index, remove:true});
    else documented.add(id);
  }
  steps.sort((a,b)=>a.at-b.at || a.index-b.index || Number(!!a.remove)-Number(!!b.remove));
  // A catalogue may include founding sounds or recent publications without desk dates.
  const undated=ids.filter(id=>!documented.has(id)).map(id=>({id, at:null}));
  return {steps:[...undated,...steps], ids};
}

export function replayFrame({steps,ids}, count) {
  if (count >= steps.length) return new Set(ids);
  const active=new Map();
  for (let i=0;i<count;i++) {
    const step=steps[i];
    if (!step.remove) active.set(step.id,step.index);
    else if (active.get(step.id)===step.index) active.delete(step.id);
  }
  return new Set(active.keys());
}
