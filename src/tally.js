// One count line for the whole site. Desk numbers come from the public board read;
// founding sounds are shelf sounds that are not desk tickets.
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const whole = n => Number.isSafeInteger(n) && n >= 0;

export function readBoard(board) {
  const items = Array.isArray(board?.items) ? board.items.filter(item => typeof item?.item_id === 'string') : null;
  const open = board?.counters?.open, merged = board?.counters?.merged;
  if (!items || !items.length || !whole(open) || !whole(merged)) return null;
  return {
    tickets: new Set(items.map(item => item.item_id)),
    open: new Set(items.filter(item => item.state === 'open').map(item => item.item_id)),
    merged: new Set(items.filter(item => item.state === 'merged').map(item => item.item_id)),
    counters: {open, merged, total: items.length},
  };
}

export function tally(shelfIds, board) {
  const desk = readBoard(board);
  if (!desk) {
    const built = shelfIds.length;
    return {built, line: count(built, 'sound', 'sounds') + ' built', shelf: count(built, 'sound', 'sounds')};
  }
  const founding = shelfIds.filter(id => !desk.tickets.has(id)).length;
  const contributed = desk.counters.merged;
  const built = founding + contributed;
  return {
    built, founding, contributed, open: desk.counters.open, tickets: desk.counters.total,
    line: `${count(built, 'sound', 'sounds')} built: ${founding} founding, ${contributed} by contributors · ` +
      `${desk.counters.open} open of ${count(desk.counters.total, 'pad', 'pads')}`,
    shelf: count(built, 'sound', 'sounds'),
    // A shelf sound is shown as built only if it is founding or the board says merged.
    shows: id => !desk.tickets.has(id) || desk.merged.has(id),
    isOpen: id => desk.open.has(id),
  };
}
