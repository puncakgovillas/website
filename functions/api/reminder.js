import { json, needBucket } from '../../lib/lib.js';
import { requireUser, getAdmins } from '../../lib/auth.js';
import { runReminders, normPhone, sendWa } from '../../lib/reminder.js';

// GET /api/reminder -> simulasi (pemilik): siapa yang akan dikirimi pengingat sekarang, tanpa mengirim apa pun
export async function onRequestGet({ request, env }) {
  const miss = needBucket(env); if (miss) return miss;
  const { error } = await requireUser(request, env, 'owner'); if (error) return error;
  const r = await runReminders(env, { dry: true, force: true, origin: new URL(request.url).origin });
  return json({ ...r, fonnte: !!env.FONNTE_TOKEN });
}

// POST /api/reminder { test: accId } -> kirim WA tes ke satu mitra (pemilik), buat cek nomor & koneksi Fonnte
export async function onRequestPost({ request, env }) {
  const miss = needBucket(env); if (miss) return miss;
  const { error } = await requireUser(request, env, 'owner'); if (error) return error;
  let b = {};
  try { b = await request.json(); } catch {}
  const acc = (await getAdmins(env)).find((a) => a.id === b.test);
  if (!acc) return json({ error: 'Akun nggak ketemu.' }, 404);
  const phone = normPhone(acc.phone);
  if (!phone) return json({ error: 'Nomor WA akun ini belum diisi atau formatnya salah.' }, 400);
  const r = await sendWa(env, phone, 'Halo ' + acc.name + ', ini pesan tes dari PuncakGoVillas. Kalau pesan ini masuk, nomor WhatsApp kamu sudah benar dan pengingat jadwal villa akan dikirim ke sini. 🙏');
  if (!r.ok) return json({ error: 'Gagal kirim: ' + r.reason }, 502);
  return json({ ok: true });
}
