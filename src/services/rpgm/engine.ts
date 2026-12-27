// @ts-nocheck
import { openAsBlob, createWriteStream } from 'node:fs';
import { rename, rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { readZip, unzip, writeZip, parseLCF, makeCodec, same, fail } from './core.js';
import { readLzh } from './lzh.js';

const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
async function post(url, headers, body) {
  const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  if (!r.ok) fail('HTTP ' + r.status);
  return r.json();
}
const API = {
  async gtx(a, sl, tl) {
    const d = await post('https://translate-pa.googleapis.com/v1/translateHtml', { 'Content-Type': 'application/json+protobuf', 'X-Goog-API-Key': 'AIzaSyATBXajvzQLTDHEQbcpq0Ihe0vWDHmO520' }, [[a.map(esc), sl, tl], 'te_lib']);
    return d[0].map(unesc);
  },
  async edge(a, sl, tl) {
    const d = await post(`https://edge.microsoft.com/translate/translatetext?from=${sl === 'auto' ? '' : sl}&to=${tl}&isEnterpriseClient=false`, { 'Content-Type': 'application/json' }, a);
    return d.map(x => x.translations[0].text);
  },
};

const CODE = String.raw`\\[a-zA-Z]\[(?:[^\[\]]|\[[^\]]*\])*\]|\\.|%[A-Za-z]`;
const MARK = /\[\s*\[\s*(\d+)\s*\]\s*\]/g;
function protector(glossary) {
  const g = new Map(Object.entries(glossary));
  const terms = [...g.keys()].sort((a, b) => b.length - a.length).map(k => /^\w+$/.test(k) ? `\\b${k}\\b` : k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const re = new RegExp([CODE, ...terms].join('|'), 'g');
  return text => { const keep = []; const src = text.replace(re, m => `[[${keep.push(g.get(m) ?? m) - 1}]]`); return { text, src, keep, re }; };
}
const valid = (j, o) => [...o.matchAll(MARK)].map(m => +m[1]).sort((a, b) => a - b).join() === j.keep.map((_, i) => i).join();
const vis = s => s.replace(/\\[Nn]\[[^\]]*\]/g, 'NNNNNNNN').replace(/\\[Vv]\[[^\]]*\]/g, 'VVVV').replace(new RegExp(CODE, 'g'), '').replace(/[^\x00-\u00ff\uff61-\uff9f]/g, 'xx').length;
function wrap(s, w) {
  const lines = [''];
  for (const word of s.trim().split(/ +/)) {
    const i = lines.length - 1, next = lines[i] ? lines[i] + ' ' + word : word;
    if (vis(next) <= w) { lines[i] = next; continue; }
    if (lines[i]) lines.push('');
    if (vis(word) <= w) { lines[lines.length - 1] = word; continue; }
    for (const t of word.match(new RegExp(CODE + '|.', 'gu'))) { if (vis(lines.at(-1) + t) > w) lines.push(''); lines[lines.length - 1] += t; }
  }
  return lines;
}
function segments(lines) {
  const out = []; let cur = '';
  lines.forEach((l, i) => {
    if (cur) l = l.trimStart();
    cur += cur && !/[\u3040-\u30ff\u4e00-\u9fff]/.test(cur) ? ' ' + l : l;
    if (/[。！？.!?」]\s*$/.test(l) || (i === 0 && (/[:：]\s*$/.test(l) || /^\s*[「『]/.test(lines[1] || '')))) { out.push(cur); cur = ''; }
  });
  if (cur) out.push(cur);
  return out;
}

// ZIP biasa, atau ZIP berisi installer LZH
async function openGame(path) {
  let file = await openAsBlob(path), list = await readZip(file);
  const lzh = list.find(e => /\.lzh$/i.test(e.name));
  if (lzh && !list.some(e => /rpg_rt\.ldb$/i.test(e.name))) {
    const items = readLzh(await unzip(file, lzh)).map(x => [{ flags: 0, method: 0, time: 0x58210000, raw: x.raw }, x.data]);
    file = await writeZip(null, items.map(i => i[0]), new Map(items));
    list = await readZip(file);
  }
  const ldb = list.find(e => /(^|\/)rpg_rt\.ldb$/i.test(e.name)) ?? fail('RPG_RT.ldb tidak ditemukan. Ini bukan game RPG Maker 2000/2003.');
  const base = ldb.name.slice(0, -10), rel = e => e.name.startsWith(base) ? e.name.slice(base.length) : '';
  if (!list.some(e => /^rpg_rt\.lmt$/i.test(rel(e)))) fail('RPG_RT.lmt tidak ditemukan');
  return { file, list, targets: [ldb, ...list.filter(e => /^map\d{4}\.lmu$/i.test(rel(e)))] };
}

export async function translateGame({ input, output, cacheDb, source = 'auto', target = 'id', provider = 'gtx', glossary = { HP: 'HP', MP: 'MP' }, concurrency = 4, onProgress = () => {}, api = API }) {
  onProgress({ stage: 'baca' });
  const { file, list, targets } = await openGame(input);
  const raw = await unzip(file, targets[0]);
  const cs = (new TextDecoder('shift_jis').decode(raw).match(/[\u3041-\u3093\u30a1-\u30f3]/g) || []).length > 50 ? 'shift_jis' : 'windows-1252';
  const codec = makeCodec(cs), prot = protector(glossary), jobs = new Map(), parsed = [];
  for (const en of targets) {
    const kind = /ldb$/i.test(en.name) ? 'ldb' : 'lmu', data = await unzip(file, en), p = parseLCF(data, kind, codec);
    if (!same(p.build(), data)) fail('Uji baca-tulis gagal: ' + en.name);
    const sig = p.signature();
    for (const u of p.units) {
      u.parts = u.type === 'msg' ? segments(u.lines) : [u.text];
      for (const t of u.parts) if (t.trim() && !jobs.has(t)) jobs.set(t, prot(t));
    }
    parsed.push({ en, kind, data, p, sig });
  }

  const db = new DatabaseSync(cacheDb);
  db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; CREATE TABLE IF NOT EXISTS tl(k TEXT PRIMARY KEY, v TEXT NOT NULL)');
  const get = db.prepare('SELECT v FROM tl WHERE k=?'), put = db.prepare('INSERT OR REPLACE INTO tl VALUES(?,?)');
  const res = new Map(), todo = [], key = j => [source, target, j.src].join('|');
  for (const j of jobs.values()) {
    const c = get.get(key(j))?.v;
    if (!/\p{L}/u.test(j.src.replace(MARK, ''))) res.set(j.text, j.src);
    else if (c && valid(j, c)) res.set(j.text, c);
    else todo.push(j);
  }
  const batches = []; let b = [], len = 0;
  for (const j of todo) { if (b.length >= 40 || len + j.src.length > 3000) { if (b.length) batches.push(b); b = []; len = 0; } b.push(j); len += j.src.length; }
  if (b.length) batches.push(b);

  let primary = provider;
  async function request(arr) {
    let err;
    for (const p of [primary, primary === 'gtx' ? 'edge' : 'gtx']) {
      for (let t = 0; t < 3; t++) {
        try {
          const out = await api[p](arr, source, target);
          if (out.length !== arr.length || out.some(s => typeof s !== 'string' || !s.trim())) fail('respons tidak cocok');
          primary = p;
          return out;
        } catch (e) { err = e; await sleep(1000 * 2 ** t); }
      }
    }
    throw err;
  }
  let next = 0, done = 0, streak = 0, aborted;
  async function worker() {
    while (next < batches.length && !aborted) {
      const batch = batches[next++];
      try {
        const out = await request(batch.map(j => j.src));
        for (let i = 0; i < batch.length; i++) {
          const j = batch[i]; let o = out[i];
          if (!valid(j, o)) {
            const bits = j.text.split(new RegExp('(' + j.re.source + ')', 'g'));
            for (let k = 0; k < bits.length; k += 2) if (/\p{L}/u.test(bits[k])) bits[k] = (await request([bits[k]]))[0];
            let n = 0; o = bits.map((x, k) => k % 2 ? `[[${n++}]]` : x).join('');
          }
          res.set(j.text, o); put.run(key(j), o);
        }
        streak = 0;
      } catch (e) {
        if (++streak >= 3) aborted = e;
      }
      onProgress({ stage: 'terjemah', done: ++done, total: batches.length });
    }
  }
  try { await Promise.all(Array.from({ length: concurrency }, worker)); } finally { db.close(); }
  if (aborted) fail(`GTX dan Edge gagal berulang (${aborted.message}). Progres tersimpan, kirim ulang perintah untuk melanjutkan.`);

  onProgress({ stage: 'susun' });
  const changed = new Map(), long = [];
  codec.lost = 0;
  const tr = t => res.has(t) ? res.get(t).replace(MARK, (_, i) => jobs.get(t).keep[i] ?? '') : t;
  for (const f of parsed) {
    for (const u of f.p.units) {
      if (!u.parts.some(t => res.has(t))) continue;
      if (u.type === 'msg') u.set(u.parts.flatMap(t => wrap(tr(t), u.width)));
      else { const s = tr(u.text); if (vis(s) > u.max) long.push(s); u.set(s); }
    }
    const out = f.p.build(), check = parseLCF(out, f.kind, codec);
    if (check.signature() !== f.sig || !same(check.build(), out)) fail('Validasi gagal: ' + f.en.name);
    if (!same(out, f.data)) changed.set(f.en, out);
  }
  const part = output + '.part';
  try {
    await pipeline(Readable.fromWeb((await writeZip(file, list, changed)).stream()), createWriteStream(part));
    await rename(part, output);
  } finally { await rm(part, { force: true }); }
  return { total: jobs.size, translated: res.size, failed: jobs.size - res.size, files: changed.size, long: long.length, lost: codec.lost };
}
