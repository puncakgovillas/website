import { json, needBucket } from '../../lib/lib.js';
import { requireUser } from '../../lib/auth.js';
import { syncJadwal } from '../../lib/jadwal.js';
import { syncSheet, picuSheet } from '../../lib/sheet.js';

// Tombol "Sinkron sekarang" di admin (pemilik & admin). Sinkron otomatis tiap 10 menit jalan dari Cron.
export async function onRequestPost({ request, env }) {
  const miss = needBucket(env); if (miss) return miss;
  // Dipanggil langsung dari aplikasi Pembukuan tiap ada booking disimpan/diubah (pakai JADWAL_KEY).
  const bearer = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (bearer && env.JADWAL_KEY && bearer.length === env.JADWAL_KEY.length) {
    let d = 0; for (let i = 0; i < bearer.length; i++) d |= bearer.charCodeAt(i) ^ env.JADWAL_KEY.charCodeAt(i);
    if (d === 0) {
      // ?sheet=1 = cuma baca tanda terisi dari Google Sheet (dipanggil cron lewat binding SELF)
      try { return json(new URL(request.url).searchParams.get('sheet') === '1' ? await syncSheet(env) : await syncJadwal(env, 'Pembukuan')); }
      catch (e) { return json({ error: String((e && e.message) || e) }, 502); }
    }
  }
  const { user, error } = await requireUser(request, env); if (error) return error;
  if (user.role !== 'owner' && user.role !== 'staff') return json({ error: 'Nggak punya akses.' }, 403);
  try {
    const hasil = await syncJadwal(env, user.name);
    const sheet = await picuSheet(env).catch((e) => ({ err: String((e && e.message) || e) }));
    return json({ ...hasil, sheet });
  }
  catch (e) { return json({ error: String((e && e.message) || e) }, 502); }
}
