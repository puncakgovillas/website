// Sinkron jadwal dari aplikasi Pembukuan (pembukuan.puncakgovillas.com) ke "Tanggal Terisi" website.
// Jalan otomatis tiap 10 menit (Cron di worker.js) dan bisa dipicu manual dari admin (POST /api/jadwal-sync).
// Ambil lewat Service Binding PEMBUKUAN (wrangler.toml) + secret JADWAL_KEY yang sama di dua worker.
// Tanda terisi yang ditulis langsung di Google Sheet diurus terpisah di lib/sheet.js (data.sheeted).
// Aturan: tanggal yang diisi manual di website TIDAK dihapus. Yang diganti cuma tanggal yang dulu datang dari pembukuan.
import { DATA_KEY } from './lib.js';

const pad = (n) => String(n).padStart(2, '0');
const ymd = (d) => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
export const todayWIB = () => ymd(new Date(Date.now() + 7 * 3600e3));
function nights(a, b) {
  const out = [], d = new Date(a + 'T00:00:00Z'), e = new Date(b + 'T00:00:00Z');
  for (let i = 0; d < e && i < 400; i++) { out.push(ymd(d)); d.setUTCDate(d.getUTCDate() + 1); }
  return out;
}

// "Villa PGV Adisa 1 (Y216) - 6 Kamar" -> "adisa 1 y216"
export function nameKey(s) {
  return String(s == null ? '' : s).toLowerCase()
    .replace(/\(\s*\d+\s*kamar\s*\)|\b\d+\s*kamar\b/g, ' ')
    .replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(villa|vila|pgv)\b/g, ' ')
    .replace(/\s+/g, ' ').trim();
}

// Cocokin nama villa di pembukuan ke villa website. Urutan: peta manual (settings.syncMap) > nama sama > semua kata cocok & cuma 1 kandidat.
export function matchVillas(names, villas, map) {
  const byId = {}, byKey = {};
  villas.forEach((v) => { byId[v.id] = v; const k = nameKey(v.name); (byKey[k] = byKey[k] || []).push(v); });
  const res = {}, unmatched = [];
  names.forEach((n) => {
    const m = map && map[n] && byId[map[n]];
    if (m) { res[n] = m; return; }
    const k = nameKey(n);
    if (k && byKey[k] && byKey[k].length === 1) { res[n] = byKey[k][0]; return; }
    const ws = k.split(' ').filter(Boolean);
    const cand = ws.length ? villas.filter((v) => { const t = ' ' + nameKey(v.name) + ' '; return ws.every((w) => t.includes(' ' + w + ' ')); }) : [];
    if (cand.length === 1) res[n] = cand[0]; else unmatched.push(n);
  });
  return { res, unmatched };
}

// Terapkan jadwal ke data (dipakai juga oleh tes). Balikin { changed, info }.
export function applyJadwal(data, jad, today) {
  data.booked = data.booked || {}; data.synced = data.synced || {};
  const villas = (data.villas || []).filter((v) => v.status !== 'rejected');
  const map = (data.settings && data.settings.syncMap) || {};
  const { res, unmatched } = matchVillas(Object.keys(jad.villa || {}), villas, map);
  const want = {};
  Object.entries(res).forEach(([n, v]) => {
    const set = want[v.id] = want[v.id] || {};
    (jad.villa[n] || []).forEach((r) => {
      if (!Array.isArray(r) || !/^\d{4}-\d\d-\d\d$/.test(r[0]) || !/^\d{4}-\d\d-\d\d$/.test(r[1]) || r[1] <= r[0]) return;
      nights(r[0], r[1]).forEach((d) => { if (d >= today) set[d] = 1; });
    });
  });
  // villa yang dulu tersinkron tapi sekarang nggak ada booking di pembukuan -> tanggal sinkronnya dibersihin
  Object.keys(data.synced).forEach((id) => { if (!want[id] && villas.some((v) => v.id === id)) want[id] = {}; });
  let changed = false, total = 0;
  Object.keys(want).forEach((id) => {
    const ns = Object.keys(want[id]).sort(), prev = {};
    (data.synced[id] || []).forEach((d) => { prev[d] = 1; });
    const all = {};
    (data.booked[id] || []).forEach((d) => { if (!prev[d]) all[d] = 1; });
    ns.forEach((d) => { all[d] = 1; });
    const m = Object.keys(all).sort();
    if (JSON.stringify(m) !== JSON.stringify(data.booked[id] || [])) changed = true;
    if (JSON.stringify(ns) !== JSON.stringify(data.synced[id] || [])) changed = true;
    if (m.length) data.booked[id] = m; else delete data.booked[id];
    if (ns.length) data.synced[id] = ns; else delete data.synced[id];
    total += ns.length;
  });
  const info = { at: new Date().toISOString(), auto: true, villas: Object.keys(data.synced).length, nights: total, unmatched: unmatched.slice(0, 50) };
  const old = data.syncInfo || {};
  if (JSON.stringify(old.unmatched || []) !== JSON.stringify(info.unmatched) || old.villas !== info.villas || old.nights !== info.nights) changed = true;
  return { changed, info };
}

export async function fetchJadwal(env) {
  if (!env.PEMBUKUAN) throw new Error('Service binding PEMBUKUAN belum ada (wrangler.toml).');
  if (!env.JADWAL_KEY) throw new Error('Secret JADWAL_KEY belum diisi di Cloudflare (worker website).');
  const r = await env.PEMBUKUAN.fetch('https://pembukuan.puncakgovillas.com/jadwal', { headers: { authorization: 'Bearer ' + env.JADWAL_KEY } });
  if (!r.ok) throw new Error('Pembukuan jawab ' + r.status + (r.status === 401 ? ' (JADWAL_KEY di dua worker beda / belum diisi)' : ''));
  const j = await r.json();
  if (!j || j.pgv !== 'jadwal' || typeof j.villa !== 'object') throw new Error('Format jadwal dari pembukuan nggak dikenal.');
  return j;
}

// Ambil + simpan (cek etag, ulang kalau keduluan admin nyimpan). Simpan cuma kalau ada yang berubah.
export async function syncJadwal(env, by = 'Sinkron otomatis') {
  const jad = await fetchJadwal(env);
  const today = todayWIB();
  for (let attempt = 0; attempt < 4; attempt++) {
    const obj = await env.BUCKET.get(DATA_KEY);
    if (!obj) throw new Error('data.json belum ada.');
    const cur = await obj.json();
    const next = JSON.parse(JSON.stringify(cur));
    const { changed, info } = applyJadwal(next, jad, today);
    if (cur.syncInfo && cur.syncInfo.sheet) info.sheet = cur.syncInfo.sheet;
    if (!changed) return { ok: true, changed: false, ...info };
    const nowIso = new Date().toISOString();
    next.syncInfo = info;
    next.rev = (cur.rev || 0) + 1; next.savedAt = nowIso; next.savedBy = by;
    const put = await env.BUCKET.put(DATA_KEY, JSON.stringify(next), { onlyIf: { etagMatches: obj.etag }, httpMetadata: { contentType: 'application/json' } });
    if (put) return { ok: true, changed: true, ...info };
  }
  throw new Error('Lagi ramai yang nyimpan, coba lagi sebentar.');
}
