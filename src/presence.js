// The shared module owns the ephemeral session. Sound Bank sends a stable pad
// number, independent of viewport width, and never sends visitor-entered text.
export function mountPresence({byId, findPad, load = () => import('https://loopfunder.com/js/world-presence.js')}) {
  const toggle=byId('presence-switch'), count=byId('people');
  const motion=matchMedia('(prefers-reduced-motion: reduce)');
  toggle.checked=!motion.matches;
  let enabled=false, generation=0, channel, peers=[], markers=[], lastSlot, lastMove=0, moveTimer;
  function paint() {
    for (const mark of markers) mark.remove();
    markers=[];
    for (const [id,total] of peers) {
      const pad=findPad(id);
      if (!pad || pad.hidden) continue;
      const mark=document.createElement('span');
      mark.className='peer';
      mark.textContent=total === 1 ? '●' : '● '+total;
      mark.setAttribute('aria-label', `${total} ${total===1?'visitor':'visitors'} at this pad`);
      pad.append(mark);
      markers.push(mark);
    }
  }
  function clear() {
    generation++;
    clearTimeout(moveTimer);
    channel?.leave?.();
    channel=null;
    lastSlot=null;
    peers=[];
    count.textContent='';
    paint();
  }
  async function sync() {
    clear();
    if (!enabled || !toggle.checked) return;
    const turn=generation;
    try {
      const module=await load();
      if (turn!==generation) return;
      // Independent instances isolate a late join from a later visit.
      const api=module.createPresence?.() ?? module;
      channel=api;
      const failures=new Map();
      async function boundedFetch(url, options) {
        if (turn!==generation && !options.keepalive) throw Error('Session ended');
        const action=new URL(url).searchParams.get('action');
        try {
          const res=await fetch(url,{...options,credentials:'omit',signal:AbortSignal.timeout(6000)});
          if (!res.ok) throw Error('Presence unavailable');
          const data=await res.clone().json();
          if (typeof data?.enabled!=='boolean') throw Error('Invalid presence');
          failures.set(action,0);
          return res;
        } catch (error) {
          failures.set(action,(failures.get(action) || 0)+1);
          if (turn===generation && failures.get(action)>=3) clear();
          throw error;
        }
      }
      const joined=await api.join('sound-bank',{fetch:boundedFetch, onChange(state) {
        if (turn!==generation) return;
        const slots=new Map();
        if (state?.enabled && Array.isArray(state.visitors)) {
          for (const peer of state.visitors.slice(0,50)) {
            if (peer?.key===state.selfKey || !Number.isFinite(peer?.x) || !Number.isFinite(peer.y)) continue;
            if (findPad(peer.slot)) slots.set(peer.slot, (slots.get(peer.slot)??0)+1);
          }
        }
        peers=slots;
        const n=state?.count;
        count.textContent=state?.enabled && Number.isSafeInteger(n) && n>=0 ? `${n} ${n===1?'person':'people'} here` : '';
        paint();
      }});
      if (turn===generation && joined?.active!==false) channel=joined?.move ? joined : api;
    } catch { if (turn===generation) clear(); }
  }
  function point(event) {
    const id=event.target.closest?.('[data-slot]')?.dataset.slot;
    if (!channel?.move || !findPad(id) || id===lastSlot) return;
    lastSlot=id;
    clearTimeout(moveTimer);
    function send() {
      lastMove=performance.now();
      channel?.move({x:Number(id.slice(1)), y:0, slot:id});
    }
    const wait=200-(performance.now()-lastMove);
    if (wait<=0) send(); else moveTimer=setTimeout(send,wait);
  }
  document.addEventListener('focusin',point);
  document.addEventListener('pointerover',point);
  toggle.addEventListener('change',sync);
  motion.addEventListener('change',()=>{toggle.checked=!motion.matches; void sync();});
  return {paint, enable(next) {if (next!==enabled) {enabled=next; void sync();}}};
}
