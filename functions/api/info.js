import { json, needBucket } from '../../lib/lib.js';
import { requireUser } from '../../lib/auth.js';
import { readInfo, saveInfo } from '../../lib/info.js';

// GET /api/info -> { villas: { [id]: {...} }, umum: [{ bagian, hal, isi }] }  (pemilik & admin, mitra ditolak)
export async function onRequestGet({ request, env }) {
  const miss = needBucket(env); if (miss) return miss;
  const { error } = await requireUser(request, env, 'team'); if (error) return error;
  return json(await readInfo(env), 200, { 'cache-control': 'no-store' });
}

// PUT /api/info { villas?, umum?, names? }  (lihat saveInfo)
export async function onRequestPut({ request, env }) {
  const miss = needBucket(env); if (miss) return miss;
  const { user, error } = await requireUser(request, env, 'team'); if (error) return error;
  let b;
  try { b = await request.json(); } catch { return json({ error: 'Data tidak valid.' }, 400); }
  if (!b || typeof b !== 'object') return json({ error: 'Data tidak valid.' }, 400);
  try { return json({ ok: true, ...(await saveInfo(env, user, { villas: b.villas, umum: b.umum, names: b.names || {} })) }, 200, { 'cache-control': 'no-store' }); }
  catch (e) { return json({ error: e.message }, 503); }
}
