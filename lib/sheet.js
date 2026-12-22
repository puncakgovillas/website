// Baca tanda "terisi" dari Google Sheet JADWAL VILLA PUNCAKGOVILLAS (villa pribadi) buat Tanggal Terisi website.
// Sheet-nya bisa dibuka siapa aja yang punya link, jadi cukup diunduh sebagai .xlsx (warna sel ikut) tanpa login.
// Terisi = sel tanggal yang ada tulisannya ATAU diblok merah. Nama tamu nggak pernah disimpan ke website.
import { DATA_KEY } from './lib.js';
import { matchVillas, nameKey, todayWIB } from './jadwal.js';

export const SHEET_ID = '18uHYdqqM-pxuoL8tgyisVyKdgELtxlRmTF73F-aMhpY';
const BULAN = ['JANUARI', 'FEBRUARI', 'MARET', 'APRIL', 'MEI', 'JUNI', 'JULI', 'AGUSTUS', 'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DESEMBER'];
const BUKAN_ISI = /^(-+|x|kosong|available|cancel(led)?|batal)$/i;
const pad = (n) => String(n).padStart(2, '0');

// Buka isi zip: { namaFile: () => Promise<teks> }
function unzip(buf) {
  const b = new Uint8Array(buf), dv = new DataView(b.buffer, b.byteOffset, b.byteLength), files = {};
  let e = b.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('File Google Sheet nggak kebaca (mungkin link-nya udah nggak dibagikan).');
  let p = dv.getUint32(e + 16, true);
  for (let n = dv.getUint16(e + 10, true); n > 0; n--) {
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true);
    const at = dv.getUint32(p + 42, true), name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nl));
    files[name] = () => {
      const s = at + 30 + dv.getUint16(at + 26, true) + dv.getUint16(at + 28, true), raw = b.subarray(s, s + size);
      if (method === 0) return Promise.resolve(new TextDecoder().decode(raw));
      return new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    };
    p += 46 + nl + dv.getUint16(p + 30, true) + dv.getUint16(p + 32, true);
  }
  return files;
}

// tanpa RegExp per sel: Worker paket gratis cuma dijatah CPU sedikit
function attr(tag, k) {
  const i = (' ' + tag).indexOf(' ' + k + '="'); if (i < 0) return '';
  const a = i + k.length + 2; return tag.slice(a, tag.indexOf('"', a));
}
const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&');
const teks = (x) => unesc([...x.matchAll(/<t(?:\s[^>]*)?>([^<]*)<\/t>/g)].map((m) => m[1]).join(''));
const kolom = (s) => { let n = 0; for (const c of s) n = n * 26 + c.charCodeAt(0) - 64; return n; };
function merah(argb) {
  const m = /^(?:[0-9a-f]{2})?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(argb || '');
  return !!m && parseInt(m[1], 16) >= 150 && parseInt(m[2], 16) <= 110 && parseInt(m[3], 16) <= 110;
}

// xlsx -> { bulan: ['2026-12', ...], villa: { 'PGV Bali 1 (4 Kamar)': ['2026-12-24', ...] } } (cuma hari ini ke depan)
export async function parseSheet(buf, today) {
  const f = unzip(buf), read = (n) => (f[n] ? f[n]() : Promise.resolve(''));
  const [wb, rels, ss, st] = await Promise.all(['xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/sharedStrings.xml', 'xl/styles.xml'].map(read));
  const str = [...ss.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => teks(m[1]));
  const fills = [...((/<fills[\s\S]*?<\/fills>/.exec(st) || [''])[0]).matchAll(/<fill>([\s\S]*?)<\/fill>/g)]
    .map((m) => /patternType="solid"/.test(m[1]) && merah((/<fgColor[^>]*rgb="([^"]*)"/.exec(m[1]) || [])[1]));
  const red = [...((/<cellXfs[\s\S]*?<\/cellXfs>/.exec(st) || [''])[0]).matchAll(/<xf\s[^>]*>/g)].map((m) => !!fills[+attr(m[0], 'fillId')]);
  const target = {};
  for (const m of rels.matchAll(/<Relationship\s[^>]*>/g)) target[attr(m[0], 'Id')] = 'xl/' + attr(m[0], 'Target').replace(/^\/?(xl\/)?/, '');

  const bulan = [], villa = {};
  for (const m of wb.matchAll(/<sheet\s[^>]*>/g)) {
    const t = /^\s*([A-Z]+)\s+(\d{4})\s*$/.exec(unesc(attr(m[0], 'name')).toUpperCase()), bl = t ? BULAN.indexOf(t[1]) + 1 : 0;
    if (!bl) continue;
    const ym = t[2] + '-' + pad(bl);
    if (ym < today.slice(0, 7)) continue;
    const xml = await read(target[attr(m[0], 'r:id')]), rows = {};
    for (const c of xml.matchAll(/<c\s([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const r = /^([A-Z]+)(\d+)$/.exec(attr(c[1], 'r')); if (!r) continue;
      const tp = attr(c[1], 't'), v = (/<v>([^<]*)<\/v>/.exec(c[2] || '') || [])[1];
      const isi = tp === 's' ? str[+v] || '' : tp === 'inlineStr' ? teks(c[2] || '') : unesc(v || '');
      (rows[+r[2]] = rows[+r[2]] || {})[kolom(r[1])] = { isi: isi.trim(), red: !!red[+(attr(c[1], 's') || 0)] };
    }
    // sel digabung (mis. 1 tamu 2 malam): isi & warna sel pertama berlaku buat semua malamnya
    for (const g of xml.matchAll(/<mergeCell ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)) {
      const a = (rows[+g[2]] || {})[kolom(g[1])]; if (!a) continue;
      for (let y = +g[2]; y <= +g[4]; y++) for (let x = kolom(g[1]); x <= kolom(g[3]); x++) (rows[y] = rows[y] || {})[x] = a;
    }
    const nos = Object.keys(rows).map(Number).sort((a, b) => a - b);
    const hdr = nos.find((n) => /^nama villa$/i.test((rows[n][2] || {}).isi || ''));
    if (!hdr) continue;
    bulan.push(ym);
    const hari = new Date(Date.UTC(+t[2], bl, 0)).getUTCDate();
    for (const n of nos) {
      const nama = n > hdr ? (rows[n][2] || {}).isi : ''; if (!nama) continue;
      const set = villa[nama] = villa[nama] || [];
      for (let d = 1; d <= hari; d++) {
        const c = rows[n][2 + d], ds = ym + '-' + pad(d);
        if (c && ds >= today && !BUKAN_ISI.test(c.isi) && (c.isi || c.red)) set.push(ds);
      }
    }
  }
  if (!bulan.length || !Object.keys(villa).length) throw new Error('Isi Google Sheet jadwal nggak dikenal (tab bulan / kolom "Nama Villa" nggak ketemu).');
  return { bulan, villa };
}

export async function fetchSheet(today) {
  const r = await fetch('https://docs.google.com/spreadsheets/d/' + SHEET_ID + '/export?format=xlsx', { signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error('Google Sheet jawab ' + r.status);
  return parseSheet(await r.arrayBuffer(), today);
}

// Gabungin ke data. data.sheeted = tanggal yang terisi CUMA gara-gara tanda di sheet, jadi kalau tandanya dihapus tanggalnya kosong lagi.
// Tanggal dari Pembukuan (data.synced) & yang diisi manual di website nggak pernah dihapus dari sini. Balikin { changed, info }.
export function applySheet(data, sheet) {
  data.booked = data.booked || {}; data.sheeted = data.sheeted || {};
  const villas = (data.villas || []).filter((v) => v.status !== 'rejected');
  const map = (data.settings && data.settings.syncMap) || {};
  // nama yang cuma angka ("PGV 255") jangan ditebak, bisa nyasar ke villa orang lain
  const names = Object.keys(sheet.villa), tebak = names.filter((n) => map[n] || /[a-z]/.test(nameKey(n)));
  const { res, unmatched } = matchVillas(tebak, villas, map);
  names.forEach((n) => { if (!tebak.includes(n)) unmatched.push(n); });
  const want = {};
  Object.entries(res).forEach(([n, v]) => { want[v.id] = (want[v.id] || []).concat(sheet.villa[n]); });
  Object.keys(data.sheeted).forEach((id) => { if (!want[id]) want[id] = []; });
  let changed = false, nights = 0;
  Object.keys(want).forEach((id) => {
    const lama = data.booked[id] || [], prev = new Set(data.sheeted[id] || []), syn = new Set((data.synced || {})[id] || []);
    const tetap = new Set(lama.filter((d) => !prev.has(d) || syn.has(d)));
    const baru = [...new Set(want[id])].filter((d) => !tetap.has(d)).sort();
    const all = [...tetap, ...baru].sort();
    if (JSON.stringify(all) !== JSON.stringify(lama) || JSON.stringify(baru) !== JSON.stringify(data.sheeted[id] || [])) changed = true;
    if (all.length) data.booked[id] = all; else delete data.booked[id];
    if (baru.length) data.sheeted[id] = baru; else delete data.sheeted[id];
    nights += baru.length;
  });
  return { changed, info: { villas: Object.keys(res).length, nights, unmatched: unmatched.filter((n) => sheet.villa[n].length).slice(0, 50) } };
}

// Unduh sheet + simpan ke data.json (cuma kalau ada yang berubah). Sheet error -> tanda terakhir dibiarin, errornya dicatat buat admin.
export async function syncSheet(env) {
  let sheet = null, err = '';
  try { sheet = await fetchSheet(todayWIB()); } catch (e) { err = String((e && e.message) || e).slice(0, 200); }
  for (let attempt = 0; attempt < 4; attempt++) {
    const obj = await env.BUCKET.get(DATA_KEY);
    if (!obj) throw new Error('data.json belum ada.');
    const data = await obj.json(), old = (data.syncInfo || {}).sheet || {};
    const { changed, info } = sheet ? applySheet(data, sheet) : { changed: false, info: { ...old, err } };
    if (!changed && JSON.stringify(old) === JSON.stringify(info)) return { ok: !err, changed: false, ...info };
    data.syncInfo = { ...(data.syncInfo || {}), sheet: info };
    data.rev = (data.rev || 0) + 1; data.savedAt = new Date().toISOString(); data.savedBy = 'Google Sheet';
    const put = await env.BUCKET.put(DATA_KEY, JSON.stringify(data), { onlyIf: { etagMatches: obj.etag }, httpMetadata: { contentType: 'application/json' } });
    if (put) return { ok: !err, changed: true, ...info };
  }
  throw new Error('Lagi ramai yang nyimpan, coba lagi sebentar.');
}

// Dijalanin sebagai panggilan terpisah (binding SELF) biar jatah CPU-nya nggak ngambil jatah cron yang lain.
export async function picuSheet(env) {
  if (!env.SELF || !env.JADWAL_KEY) return syncSheet(env);
  const r = await env.SELF.fetch('https://puncakgovillas.com/api/jadwal-sync?sheet=1', { method: 'POST', headers: { authorization: 'Bearer ' + env.JADWAL_KEY } });
  if (!r.ok) throw new Error('Sinkron Google Sheet gagal (' + r.status + ')');
  return r.json();
}
