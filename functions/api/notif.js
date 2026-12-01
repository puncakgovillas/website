// Pengaturan notifikasi jadwal (khusus pemilik): no. WA pemilik, status WhatsApp/Telegram, riwayat kiriman, tes kirim.
import { json, needBucket } from '../../lib/lib.js';
import { requireUser, getAdmins } from '../../lib/auth.js';
import { readNotif, saveNotif, normWa, sendWa, sendTg, runNotif } from '../../lib/notif.js';

// GET /api/notif
export async function onRequestGet({ request, env }) {
  const miss = needBucket(env); if (miss) return miss;
  const { error } = await requireUser(request, env, 'owner'); if (error) return error;
  const st = await readNotif(env);
  return json({ ownerWa: st.ownerWa || '', waReady: !!env.FONNTE_TOKEN, tgReady: !!env.KONTEN, startedAt: st.startedAt || '', lastRun: st.lastRun || '', daily: st.daily || '', log: st.log.slice(-20).reverse() }, 200, { 'cache-control': 'no-store' });
}

// PUT /api/notif { ownerWa }
export async function onRequestPut({ request, env }) {
  const miss = needBucket(env); if (miss) return miss;
  const { error } = await requireUser(request, env, 'owner'); if (error) return error;
  let b = {}; try { b = await request.json(); } catch {}
  const raw = String(b.ownerWa || '').trim();
  const wa = raw ? normWa(raw) : '';
  if (raw && !wa) return json({ error: 'No. WA nggak valid. Contoh: 081234567890' }, 400);
  const st = await readNotif(env);
  st.ownerWa = wa;
  await saveNotif(env, st);
  return json({ ok: true, ownerWa: wa });
}

// POST /api/notif { test: 'owner' | <id akun> }  atau  { run: true } (jalanin pengecekan sekarang)
export async function onRequestPost({ request, env }) {
  const miss = needBucket(env); if (miss) return miss;
  const { error } = await requireUser(request, env, 'owner'); if (error) return error;
  let b = {}; try { b = await request.json(); } catch {}
  if (b.run) return json({ ok: true, result: await runNotif(env, Date.now(), { forceDaily: !!b.daily }) });
  const text = '🔔 Tes notifikasi jadwal PuncakGoVillas. Kalau pesan ini nyampe, notif udah jalan.';
  if (b.test === 'owner') {
    const st = await readNotif(env);
    const tg = await sendTg(env, text);
    const wa = st.ownerWa ? await sendWa(env, st.ownerWa, text) : { ok: false, why: 'no. WA pemilik belum diisi' };
    return json({ ok: tg.ok || wa.ok, telegram: tg, whatsapp: wa });
  }
  const acc = (await getAdmins(env)).find((a) => a.id === b.test);
  if (!acc) return json({ error: 'Akun nggak ketemu.' }, 404);
  const wa = acc.wa ? await sendWa(env, acc.wa, text) : { ok: false, why: 'no. WA ' + acc.name + ' belum diisi' };
  return json({ ok: wa.ok, whatsapp: wa });
}
