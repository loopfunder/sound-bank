import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ID, render, validatePatch } from '../src/synth.js';
import { kindName, waveform } from '../src/main.js';

// Equal-time envelope control points in sixteenths of the peak. These are
// commissioning sketches, with one timing study per pad in the printed bank.
const gestures = {
  x001:'0fb743210000', x002:'0b620fa84210', x003:'0d730e810fc74210',
  x004:'0bf843100000', x005:'0fc521000000', x006:'0fd750931000',
  x007:'08e974310000', x008:'0f420a864210', x009:'05cf93210000',
  x010:'047bd369fa30', x011:'0fa309310000', x012:'0fda76543100',
  x013:'048cf9430610', x014:'0b634fdb7410', x015:'0ca50f20864210',
  x016:'0e62579bf8410', x017:'0cf62048fd6200', x018:'0ea7300079520',
  x019:'0fc410008b864210', x020:'02688899baaf2000', x021:'0f30cfb9752100',
  x022:'058cfa9865421000', x023:'046cfb9865321000', x024:'0fd2008e30008510',
  x025:'013568abceffb300', x026:'02468aceffda8640', x027:'02799aaaa10ec30620',
  x028:'024687acdb85640320', x029:'026cfeec963008e200', x030:'0e206c009303f50610',
  x031:'0fcbb9897865432100', x032:'01234689acde50fc10', x033:'07209a20bc30fd975310',
};
const inks = { click:'#e4d5aa', coin:'#ffce79', jump:'#a3daca', alarm:'#fda493', door:'#c2c9e8', impact:'#dac095' };

const escape = (text) => String(text).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function plate(title, left, right, ink, drawing) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 96" width="240" height="96" role="img"><title>${escape(title)}</title>
<rect width="240" height="96" rx="5" fill="#172e27"/>
<path d="M8 22H232 M8 46H232 M8 70H232 M8 15V73 M64 15V73 M120 15V73 M176 15V73 M232 15V73" fill="none" stroke="#395548" stroke-width="1"/>
<g stroke="${ink}">${drawing}</g>
<g fill="#edf1dc" font-family="monospace" font-size="13"><text x="9" y="89">${escape(left)}</text><text x="231" y="89" text-anchor="end">${escape(right)}</text></g></svg>\n`;
}

function soundPlate(patch) {
  const error = validatePatch(patch);
  if (error) throw new Error(error);
  const bins = waveform(render(patch), 112);
  const peak = bins.reduce((max,[lo,hi]) => Math.max(max, -lo, hi), 1);
  const y = (value) => (46 - 38 * value / peak).toFixed(1);
  const path = bins.map(([lo,hi], i) => `M${9+i*2} ${y(hi)}V${y(lo)}`).join('');
  return plate(`${patch.id} ${kindName(patch.kind)} • peak-normalized waveform`,
    `${patch.id} / ${kindName(patch.kind)}`, `${patch.duration_ms} ms`, inks[patch.kind],
    `<path d="${path}" fill="none" stroke-width="1.7" stroke-linecap="round"/>`);
}

function slotPlate(item) {
  const id = item.item_id;
  const levels = [...gestures[id]].map(c => parseInt(c, 16));
  const edge = (sign) => levels.map((level, i) =>
    `${(8+224*i/(levels.length-1)).toFixed(1)},${(46+sign*level*2.4).toFixed(1)}`);
  const points = [...edge(-1), ...edge(1).reverse()].join(' ');
  const ink = inks[item.spec.kind];
  return plate(`${item.title} • suggested amplitude over time`, `${id} / ${kindName(item.spec.kind)}`,
    item.detail.tier, ink, `<polygon points="${points}" stroke-width="1.8" stroke-dasharray="4 2" fill="${ink}" fill-opacity=".17"/>`);
}

export function makeThumbs(root, items, sounds, {check = false} = {}) {
  const folder = join(root, 'thumbs');
  const drawings = new Map();
  const accepted = new Map(sounds.map(({patch}) => [patch.id, patch]));
  for (const item of items) {
    const id = item.item_id;
    if (!ID.test(id)) throw new Error('Invalid plate id');
    const actual = accepted.get(id);
    const svg = actual ? soundPlate(actual) : slotPlate(item);
    if (actual) drawings.set(`${id}.svg`, svg);
    if (!actual || item.detail.preview === `thumbs/slot-${id}.svg`) drawings.set(`slot-${id}.svg`, svg);
  }
  if (!check) mkdirSync(folder, {recursive:true});
  for (const [name, svg] of drawings) {
    if (Buffer.byteLength(svg) >= 20000) throw new Error(`Oversize drawing: ${name}`);
    const path = join(folder, name);
    if (existsSync(path) && readFileSync(path,'utf8') === svg) continue;
    if (check) throw new Error(`Outdated thumbnail: ${name}`);
    writeFileSync(path, svg);
  }
  for (const name of readdirSync(folder)) {
    if (!/^(slot-)?x[0-9]{3}\.svg$/.test(name) || drawings.has(name)) continue;
    if (check) throw new Error(`Obsolete thumbnail: ${name}`);
    unlinkSync(join(folder, name));
  }
  return drawings.size;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const records = (dir) => readdirSync(join(root, dir)).filter(name => /^x\d{3}\.json$/.test(name))
    .map(name => JSON.parse(readFileSync(join(root,dir,name),'utf8')));
  makeThumbs(root, records('desk/items'), records('sounds').map(patch => ({patch})), {check:process.argv.includes('--check')});
}
