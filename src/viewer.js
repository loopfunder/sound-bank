import {makeReplay, readActivity, readDesk, replayFrame, stateLabel, watchActivity} from './world.js';
import {mountPresence} from './presence.js';

function age(at) {
  const minutes=Math.max(0,Math.floor((Date.now()-Date.parse(at))/60000));
  if (!Number.isFinite(minutes)) return '';
  if (!minutes) return ' · just now';
  if (minutes<60) return ' · '+minutes+' min ago';
  if (minutes<1440) return ' · '+Math.floor(minutes/60)+' hr ago';
  return ' · '+Math.floor(minutes/1440)+' days ago';
}

export function mountWorld({byId, bank, cards, briefs, applyIndex, showSounds, stopSound, select, selectedId, readIndex, fallback}) {
  const panel=byId('replay-panel'), range=byId('replay-step'), replayLink=byId('replay-link');
  const presence=mountPresence({byId,findPad:id=>cards.get(id)?.pad ?? briefs.cards.get(id)?.li});
  let activity={live:new Map(),changes:new Map()}, online=false, refreshBudget=fallback?3:0;
  let history, replay, liveSelection, liveHash, step=0, playing=false, timer, revision=0, replaying=false;
  const archivePads=new Map(), arrivals=new Map(), withdrawn=new Map();
  const visibleIds=()=>[...bank.keys()].filter(id=>activity.changes.get(id)?.kind!=='removed' && !withdrawn.has(id));
  const title=id=>cards.get(id)?.link.textContent ?? briefs.cards.get(id)?.item.title ?? 'Pad '+id;

  function renderLive() {
    if (replaying) return;
    const published=visibleIds(), lines=[];
    showSounds(new Set(published));
    for (const [id,{li,action,add}] of briefs.cards) {
      const live=activity.live.get(id);
      const awaiting=activity.changes.get(id)?.kind==='accepted';
      const label=live ? stateLabel(live) : awaiting ? 'Awaiting publication' : '';
      if (label) {
        li.dataset.state=live?.state==='claimed' ? 'claimed' : live ? 'checking' : 'accepted';
        if (action.textContent!==label) {
          const marker=document.createElement('span');
          marker.className='build-state';
          marker.tabIndex=0;
          marker.textContent=label;
          const focused=action.contains(document.activeElement);
          action.replaceChildren(marker);
          if (focused) marker.focus();
        }
      } else {
        delete li.dataset.state;
        if (!action.contains(add)) {
          const focused=action.contains(document.activeElement);
          action.replaceChildren(add);
          if (focused) add.focus();
        }
      }
    }
    briefs.filter();
    for (const [id,row] of activity.live) lines.push(title(id)+' · '+stateLabel(row)+age(row.at));
    const latest=new Map(arrivals);
    for (const [id,row] of activity.changes) {
      if (row.kind==='accepted') latest.set(id,row);
      else latest.delete(id);
    }
    const sorted=[...latest].sort((a,b)=>Date.parse(b[1].at)-Date.parse(a[1].at));
    for (const [id,row] of sorted) {
      const placed=published.includes(id);
      if (placed) {
        const card=cards.get(id);
        const credit='Placed by '+bank.get(id).author;
        if (!card.arrival) {
          card.arrival=document.createElement('p');
          card.arrival.className='build-state';
          card.pad.append(card.arrival);
        }
        card.arrival.textContent=credit;
        if (arrivals.has(id)) card.pad.classList.add('arrival');
      }
    }
    for (const [id,row] of sorted.slice(0,5)) {
      const message=published.includes(id) ? 'Placed by '+bank.get(id).author : 'Awaiting publication';
      lines.push(title(id)+' · '+message+age(row.at));
    }
    if (!lines.length) lines.push(online ? 'No pads are being built right now.' : 'Showing the published patch shelf.');
    const list=byId('activity-lines');
    if (JSON.stringify(lines)!==JSON.stringify([...list.children].map(li=>li.textContent)))
      list.replaceChildren(...lines.map(line=>{const li=document.createElement('li');li.textContent=line;return li;}));
    byId('reload-shelf').hidden = online && (refreshBudget>0 || !sorted.some(([id])=>!published.includes(id)));
    presence.paint();
  }

  async function refresh(signal) {
    try {
      const next=await readIndex(signal);
      if (signal.aborted || replaying) return;
      const previous=new Set(bank.keys());
      applyIndex(next);
      for (const [id,old] of withdrawn) {
        if (!bank.has(id) || old!==bank.get(id)) withdrawn.delete(id);
      }
      for (const id of bank.keys()) if (!previous.has(id)) arrivals.set(id,{at:new Date().toISOString()});
      for (const id of arrivals.keys()) if (!bank.has(id)) arrivals.delete(id);
    } catch { /* Keep the last usable published shelf. */ }
  }
  const watcher=watchActivity({
    read:async signal=>readActivity(await readDesk('activity',activity.cursor,signal),activity),
    async update(next,signal) {
      for (const [id,row] of next.changes) {
        if (row.seq===activity.changes.get(id)?.seq) continue;
        const newlyWithdrawn = activity.seq != null && row.lastRemoval > activity.seq;
        if ((row.kind==='removed' || newlyWithdrawn) && bank.has(id)) withdrawn.set(id,bank.get(id));
        if (!bank.has(id) || withdrawn.has(id)) refreshBudget=5;
      }
      activity=next;
      online=true;
      renderLive();
      if (refreshBudget>0) {
        refreshBudget--;
        await refresh(signal);
        if (!signal.aborted) renderLive();
      }
    },
    async offline(signal) {
      online=false;
      activity={...activity,live:new Map()};
      renderLive();
      await refresh(signal);
      if (!signal.aborted) renderLive();
    }
  });
  function syncVisibility() {
    const live=!document.hidden && !replaying;
    void watcher.setVisible(live);
    presence.enable(live);
    if (document.hidden) pause();
  }
  function pause() {
    clearTimeout(timer);
    playing=false;
    byId('replay-play').textContent='Play';
  }
  function drawStep() {
    const ids=replayFrame(replay,step), last=replay.steps[step-1];
    const historical=new Set();
    if (step<replay.steps.length) {
      for (const event of replay.steps.slice(0,step)) {
        if (event.remove || !event.historical) historical.delete(event.id);
        else historical.add(event.id);
      }
    }
    for (const id of ids) {
      if (cards.has(id) && !historical.has(id)) continue;
      if (!archivePads.has(id)) {
        const pad=document.createElement('li');
        pad.className='pad';
        pad.textContent='Earlier sound at pad '+id;
        archivePads.set(id,pad);
        byId('pads').append(pad);
      }
    }
    for (const [id,pad] of archivePads) pad.hidden=!ids.has(id) || (cards.has(id) && !historical.has(id));
    showSounds(new Set([...ids].filter(id=>!historical.has(id) && bank.has(id))));
    if (step===replay.steps.length && ids.has(liveSelection)) select(liveSelection);
    byId('count').textContent=`${ids.size} ${ids.size===1?'sound':'sounds'}`;
    range.value=String(step);
    const date=last?.at!=null ? new Date(last.at).toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'}) : '';
    const name=last && (last.historical || last.remove ? 'Pad '+last.id : title(last.id));
    const description=last ? (date || 'Date unrecorded')+' · '+name+(last.remove?' left the shelf':' arrived') : 'Empty shelf';
    byId('replay-caption').textContent=description+' · '+byId('count').textContent;
    range.setAttribute('aria-valuetext',byId('replay-caption').textContent);
  }
  function play() {
    if (!replay?.steps.length) return;
    if (step===replay.steps.length) {step=0;drawStep();}
    playing=true;
    byId('replay-play').textContent='Pause';
    const delay=Math.min(250,40000/replay.steps.length)/Number(byId('replay-speed').value);
    function advance() {
      step++;
      drawStep();
      if (step>=replay.steps.length) pause(); else timer=setTimeout(advance,delay);
    }
    timer=setTimeout(advance,delay);
  }
  function address(on) {
    const url=new URL(location.href);
    if (on) {
      liveHash = url.hash;
      url.searchParams.set('replay','1');
    } else {
      url.searchParams.delete('replay');
      url.hash = liveHash;
    }
    window.history.replaceState(null,'',url);
  }
  async function start() {
    if (replaying) return;
    replaying=true;
    const turn=++revision;
    liveSelection=selectedId();
    stopSound();
    syncVisibility();
    address(true);
    panel.hidden=false;
    replayLink.hidden=true;
    byId('happening').hidden=true;
    byId('commissions').hidden=true;
    range.disabled=true;
    byId('replay-play').disabled=true;
    byId('replay-caption').textContent='Loading build history…';
    showSounds(new Set());
    byId('back-live').focus();
    history??=readDesk('timeline').then(data=>{
      if (data?.project!=='sound-bank' || !Array.isArray(data.items)) throw Error('Missing timeline');
      return data;
    }).catch(()=>null);
    const data=await history;
    if(turn!==revision) return;
    replay=makeReplay(visibleIds(),data?.items??[]);
    range.max=String(replay.steps.length);
    range.disabled=!replay.steps.length;
    byId('replay-play').disabled=range.disabled;
    byId('replay-note').textContent=!data?.items.length ? 'Showing the published shelf in catalogue order. Build dates are unavailable.' :
      data.truncated ? 'Showing the available portion of the build history.' : '';
    step=0;
    drawStep();
    pause();
    if (!document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches) play();
  }
  function back() {
    revision++;
    pause();
    panel.querySelector('video').pause();
    for (const pad of archivePads.values()) pad.remove();
    archivePads.clear();
    replay=null;
    replaying=false;
    address(false);
    panel.hidden=true;
    replayLink.hidden=false;
    byId('happening').hidden=false;
    byId('commissions').hidden=!briefs.cards.size;
    renderLive();
    select(liveSelection);
    syncVisibility();
    replayLink.focus();
  }
  replayLink.addEventListener('click',event=>{
    if(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();void start();
  });
  byId('back-live').addEventListener('click',back);
  byId('replay-play').addEventListener('click',()=>playing?pause():play());
  range.addEventListener('input',()=>{if(replay){pause();step=Number(range.value);drawStep();}});
  byId('replay-speed').addEventListener('change',()=>{if(playing){pause();play();}});
  document.addEventListener('visibilitychange',syncVisibility);
  window.addEventListener('pagehide',()=>{void watcher.setVisible(false);presence.enable(false);pause();});
  window.addEventListener('pageshow',syncVisibility);
  byId('happening').hidden=false;
  if (new URL(location.href).searchParams.get('replay')==='1') void start();
  else {renderLive();syncVisibility();}
}
