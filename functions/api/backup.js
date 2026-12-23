import { json, needBucket, DATA_KEY } from '../../lib/lib.js';

// Backup harian website (dipanggil Apps Script "Sinkron Jadwal PGV" pakai JADWAL_KEY, disimpan ke Google Drive).
// GET /api/backup            -> semua data JSON (villa, jadwal, harga, akun admin, harga setor, kontak pemilik, pengingat, riwayat bulan ini)
// GET /api/backup?foto=list  -> daftar file foto (buat disalin satu-satu ke Drive)
function authed(request, env) {
  if (!env.JADWAL_KEY) return false;
  const got = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (got.length !== env.JADWAL_KEY.length) return false;
  let d = 0; for (let i = 0; i < got.length; i++) d |= got.charCodeAt(i) ^ env.JADWAL_KEY.charCodeAt(i);
  return d === 0;
}

const FILES = [DATA_KEY, 'admins.json', 'setor.json', 'info.json', 'private.json', 'reminders.json'];

export async function onRequestGet({ request, env }) {
  const miss = needBucket(env); if (miss) return miss;
  if (!authed(request, env)) return json({ error: 'Kunci salah.' }, 401);
  const url = new URL(request.url);
  if (url.searchParams.get('foto') === 'list') {
    const out = []; let cursor;
    do { const r = await env.BUCKET.list({ prefix: 'photos/', cursor, limit: 1000 }); r.objects.forEach((o) => out.push({ k: o.key.slice(7), s: o.size })); cursor = r.truncated ? r.cursor : undefined; } while (cursor);
    return json({ foto: out }, 200, { 'cache-control': 'no-store' });
  }
  const files = {};
  for (const k of FILES) { const o = await env.BUCKET.get(k); files[k] = o ? await o.json().catch(() => null) : null; }
  const month = new Date().toISOString().slice(0, 7);
  const lg = await env.BUCKET.get('log/' + month + '.json');
  files['log/' + month + '.json'] = lg ? await lg.json().catch(() => null) : null;
  const d = files[DATA_KEY] || {};
  return json({ format: 'pgv-website-backup', versi: 1, dibuat: new Date().toISOString(), ringkasan: { villa: (d.villas || []).length, rev: d.rev || 0, admin: Array.isArray(files['admins.json']) ? files['admins.json'].length : 0 }, files }, 200, { 'cache-control': 'no-store' });
}
