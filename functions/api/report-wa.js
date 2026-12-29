import { json } from '../../lib/lib.js';
import { runReportWa } from '../../lib/report.js';

// POST /api/report-wa { staff } (Bearer JADWAL_KEY) -> dipanggil aplikasi Pembukuan, tombol "Kirim WA sekarang" di tab Report kerja.
// Nomor & isi pesan selalu diambil dari Pembukuan, jadi endpoint ini nggak bisa dipakai kirim WA bebas.
export async function onRequestPost({ request, env }) {
  const got = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, ''), key = env.JADWAL_KEY || '';
  let d = got.length ^ key.length; for (let i = 0; i < key.length; i++) d |= got.charCodeAt(i) ^ key.charCodeAt(i);
  if (!key || d !== 0) return json({ error: 'Kunci salah.' }, 401);
  let b = {}; try { b = await request.json(); } catch {}
  if (!b.staff) return json({ error: 'Karyawan belum dipilih.' }, 400);
  try { return json(await runReportWa(env, String(b.staff))); }
  catch (e) { return json({ error: String((e && e.message) || e) }, 502); }
}
