import { json, needBucket } from '../../lib/lib.js';
import { requireUser } from '../../lib/auth.js';
import { syncJadwal } from '../../lib/jadwal.js';

// Tombol "Sinkron sekarang" di admin (pemilik & admin). Sinkron otomatis tiap 10 menit jalan dari Cron.
export async function onRequestPost({ request, env }) {
  const miss = needBucket(env); if (miss) return miss;
  const { user, error } = await requireUser(request, env); if (error) return error;
  if (user.role !== 'owner' && user.role !== 'staff') return json({ error: 'Nggak punya akses.' }, 403);
  try { return json(await syncJadwal(env, user.name)); }
  catch (e) { return json({ error: String((e && e.message) || e) }, 502); }
}
