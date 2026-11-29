import { json, needBucket, DATA_KEY } from '../../lib/lib.js';
import { requireUser } from '../../lib/auth.js';
import { addLog } from '../../lib/log.js';

// Harga setor (harga yang disetor ke pemilik villa): RAHASIA. Disimpan terpisah (setor.json), nggak pernah ikut ke data publik.
// Yang boleh lihat & ubah: pemilik, semua akun admin, dan mitra (cuma villa miliknya).
const KEY = 'setor.json';
const NUMS = ['setorWd', 'setorSemi', 'setorWe', 'setorHs'];

async function read(env) {
  const o = await env.BUCKET.get(KEY);
  if (!o) return { villas: {} };
  try { const d = await o.json(); return d && d.villas ? d : { villas: {} }; } catch { return { villas: {} }; }
}
const allowed = (u) => u.role === 'owner' || u.role === 'staff' || u.role === 'mitra';
async function mitraIds(env, user) {
  if (user.role !== 'mitra') return null;
  const o = await env.BUCKET.get(DATA_KEY);
  const d = o ? await o.json() : { villas: [] };
  return new Set((d.villas || []).filter((v) => v.ownerAcc === user.id).map((v) => v.id));
}

export async function onRequestGet({ request, env }) {
  const miss = needBucket(env); if (miss) return miss;
  const { user, error } = await requireUser(request, env); if (error) return error;
  if (!allowed(user)) return json({ error: 'Nggak punya akses.' }, 403);
  const data = await read(env), ids = await mitraIds(env, user);
  if (ids) Object.keys(data.villas).forEach((id) => { if (!ids.has(id)) delete data.villas[id]; });
  return json(data, 200, { 'cache-control': 'no-store' });
}

export async function onRequestPut({ request, env }) {
  const miss = needBucket(env); if (miss) return miss;
  const { user, error } = await requireUser(request, env); if (error) return error;
  if (!allowed(user)) return json({ error: 'Nggak punya akses.' }, 403);
  let b;
  try { b = await request.json(); } catch { return json({ error: 'Data tidak valid.' }, 400); }
  if (!b || typeof b.villas !== 'object') return json({ error: 'Data tidak valid.' }, 400);
  const cur = await read(env), ids = await mitraIds(env, user), items = [];
  for (const [id, v] of Object.entries(b.villas)) {
    if (!/^[A-Za-z0-9_-]{1,40}$/.test(id) || !v || typeof v !== 'object') continue;
    if (ids && !ids.has(id)) continue;
    const next = {};
    NUMS.forEach((f) => { const n = Math.round(Number(String(v[f] == null ? '' : v[f]).replace(/\D/g, ''))); if (n > 0 && n < 1e10) next[f] = n; });
    const note = String(v.setorNote == null ? '' : v.setorNote).trim().slice(0, 300); if (note) next.setorNote = note;
    const strip = (o) => JSON.stringify(Object.fromEntries(Object.entries(o || {}).filter(([k]) => k !== 'updatedBy' && k !== 'updatedAt')));
    if (strip(cur.villas[id]) === strip(next)) continue;
    if (Object.keys(next).length) cur.villas[id] = { ...next, updatedBy: user.name, updatedAt: new Date().toISOString() };
    else delete cur.villas[id];
    const nm = (b.names || {})[id] || 'Villa';
    items.push({ t: 'villa', villa: (b.names || {})[id] || '', text: nm + ': ubah harga setor' });
  }
  if (items.length) {
    await env.BUCKET.put(KEY, JSON.stringify(cur), { httpMetadata: { contentType: 'application/json' } });
    await addLog(env, user, items);
  }
  const out = { ...cur.villas };
  if (ids) Object.keys(out).forEach((id) => { if (!ids.has(id)) delete out[id]; });
  return json({ ok: true, villas: out });
}
