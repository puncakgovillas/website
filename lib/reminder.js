// Pengingat WhatsApp ke mitra yang belum update jadwal villanya (kirim lewat Fonnte).
// Jalan dari Cron Trigger tiap 10 menit (lihat worker.js). Nggak mengubah data.json, jadi nggak ganggu admin yang lagi edit.
//
// Aturan:
// - Yang dihitung: semua villa yang dipegang akun itu (ownerAcc = id akun; mitra maupun admin staf), baik yang diupload sendiri maupun yang
//   diupload Karyawan AI / admin lain lalu ditugaskan ke akun itu. Pemegang villa yang bertanggung jawab ngisi jadwalnya.
//   Belum ditolak, nggak disembunyikan, dan belum pernah diupdate jadwalnya sejak diupload / sejak ditugaskan
//   (calAt nggak lebih baru dari waktu itu, dan nggak ada tanggal terisi dari hari ini ke depan).
// - Juga diingetin kalau jadwal villanya udah >= settings.calDays hari (default 6) nggak diupdate, sama kayak peringatan di halaman admin.
// - Kirim pertama: 1 jam setelah upload / ditugaskan (yang paling baru dari keduanya). Habis itu diulang tiap hari (maks 1 WA per mitra per hari) sampai semua villanya diupdate.
// - Satu WA berisi daftar semua villa mitra itu yang belum diupdate.
// - Jam tenang 21.00-07.00 WIB: nggak kirim, ditunda sampai pagi.
// - Butuh secret FONNTE_TOKEN dan nomor WA di akun mitra (Pengaturan -> Akun admin).
import { DATA_KEY } from './lib.js';
import { getAdmins } from './auth.js';
import { addLog } from './log.js';

export const REM_KEY = 'reminders.json';
export const FIRST_MIN = 60;            // menit setelah upload sebelum pengingat pertama
export const REPEAT_MS = 23 * 3600e3;   // jarak minimal antar pengingat harian
export const RETRY_MS = 60 * 60e3;      // kalau kirim gagal (mis. device Fonnte putus), coba lagi paling cepat sejam kemudian
const QUIET_FROM = 21, QUIET_TO = 7;    // jam WIB
const UPDATED_GAP_MS = 5000;            // calAt lebih baru dari createdAt segini = sudah pernah diupdate
const CAL_START = '2026-11-26T11:00:00.000Z'; // sama kayak public/app.js: villa tanpa calAt dihitung dari sini
const DAY_MS = 864e5;

// Batas hari jadwal boleh nggak diupdate (Pengaturan -> batas update jadwal, default 6), sama kayak halaman admin
export function calDays(data) { const n = parseInt(data && data.settings && data.settings.calDays, 10); return n > 0 ? n : 6; }

// 0812-xxx / +62 812 / 812xxx -> 62812xxx. Kosong kalau bentuknya nggak masuk akal.
export function normPhone(s) {
  let d = String(s == null ? '' : s).replace(/\D/g, '');
  if (d.startsWith('0')) d = '62' + d.slice(1);
  else if (d.startsWith('8')) d = '62' + d;
  return /^62\d{8,13}$/.test(d) ? d : '';
}

const wibHour = (t) => new Date(t + 7 * 3600e3).getUTCHours();
const wibToday = (t) => new Date(t + 7 * 3600e3).toISOString().slice(0, 10);

// Villa akun ini yang perlu diingetin (umur >= minAgeMin menit):
// - why 'baru': belum pernah diupdate jadwalnya sejak diupload / ditugaskan, dan belum ada tanggal terisi ke depan
// - why 'lama': jadwalnya udah >= calDays hari nggak diupdate (aturan yang sama dengan peringatan di halaman admin)
export function pendingVillas(data, acc, now, minAgeMin = FIRST_MIN) {
  const today = wibToday(now), booked = data.booked || {}, lim = calDays(data), out = [];
  for (const v of data.villas || []) {
    if (v.ownerAcc !== acc.id || v.status === 'rejected' || v.active === false) continue;
    // Waktu mulai tanggung jawab: upload atau penugasan ke mitra, mana yang lebih baru
    const base = Math.max(Date.parse(v.createdAt || '') || 0, Date.parse(v.assignedAt || '') || 0);
    if (base && now - base < minAgeMin * 60e3) continue;
    const calT = Date.parse(v.calAt || '') || 0;
    const neverUpdated = base && !(calT && calT - base > UPDATED_GAP_MS) && !(booked[v.id] || []).some((d) => d >= today);
    if (neverUpdated) { out.push({ ...v, why: 'baru' }); continue; }
    const age = Math.floor((now - Math.max(calT || Date.parse(CAL_START), base)) / DAY_MS);
    if (age >= lim) out.push({ ...v, why: 'lama', age });
  }
  return out;
}

export function buildMessage(acc, villas, origin) {
  const MAX = 25, list = villas.slice(0, MAX).map((v, i) => (i + 1) + '. ' + v.name + (v.why === 'lama' ? ' (terakhir update ' + v.age + ' hari lalu)' : ' (belum pernah diupdate)')).join('\n') + (villas.length > MAX ? '\n...dan ' + (villas.length - MAX) + ' villa lainnya' : '');
  return 'Halo ' + acc.name + ', ini PuncakGoVillas.\n\n' +
    (villas.length === 1 ? 'Villa ini' : villas.length + ' villa ini') + ' jadi tanggung jawab kamu dan *jadwalnya perlu diupdate*:\n' + list + '\n\n' +
    'Mohon update tanggal yang sudah terisi (booked) di ' + (origin || 'https://puncakgovillas.com') + '/admin. ' +
    'Kalau memang nggak ada perubahan, klik "Udah dicek, nggak ada perubahan". ' +
    'Jadwal yang selalu update bikin villa lebih cepat disewa dan nggak dobel booking.\n\nTerima kasih 🙏';
}

export async function sendWa(env, target, message) {
  if (!env.FONNTE_TOKEN) return { ok: false, reason: 'FONNTE_TOKEN belum diisi di Cloudflare' };
  const fd = new FormData();
  fd.append('target', target); fd.append('message', message); fd.append('countryCode', '0');
  try {
    const r = await fetch('https://api.fonnte.com/send', { method: 'POST', headers: { Authorization: env.FONNTE_TOKEN }, body: fd });
    const j = await r.json().catch(() => ({}));
    const st = j.status !== undefined ? j.status : j.Status;
    let reason = j.reason || j.detail || ('HTTP ' + r.status);
    if (/disconnected/i.test(reason)) reason = 'device Fonnte terputus dari WhatsApp. Buka dashboard Fonnte lalu scan ulang QR sampai status Connected (' + reason + ')';
    else if (/token/i.test(reason)) reason += ' - cek secret FONNTE_TOKEN di Cloudflare';
    return { ok: r.ok && (st === true || st === 'true'), reason };
  } catch (e) { return { ok: false, reason: 'koneksi ke Fonnte gagal' }; }
}

async function readJson(env, key, fb) {
  const o = await env.BUCKET.get(key);
  if (!o) return fb;
  try { return await o.json(); } catch { return fb; }
}

// opts: { now, dry (cuma hitung, jangan kirim), force (abaikan jam tenang & jarak harian, buat tes manual) }
export async function runReminders(env, opts = {}) {
  const now = opts.now || Date.now();
  const out = { sent: [], skipped: [], failed: [] };
  if (!env.FONNTE_TOKEN && !opts.dry) { out.noToken = true; return out; } // belum disambung: diam saja, jangan menuhin riwayat
  const h = wibHour(now);
  if (!opts.force && (h >= QUIET_FROM || h < QUIET_TO)) { out.quiet = true; return out; }
  const data = await readJson(env, DATA_KEY, null);
  if (!data) return out;
  const admins = await getAdmins(env); // mitra dan admin staf sama-sama dapat pengingat buat villa yang mereka pegang
  const state = await readJson(env, REM_KEY, {});
  let dirty = false;
  for (const acc of admins) {
    const villas = pendingVillas(data, acc, now);
    if (!villas.length) { if (state[acc.id]) { delete state[acc.id]; dirty = true; } continue; }
    const st = state[acc.id] || { sent: {}, last: 0 };
    const fresh = villas.some((v) => v.why === 'baru' && !st.sent[v.id]); // villa 'lama' ikut jatah harian aja, biar nggak WA berkali-kali sehari
    const dailyDue = !st.last || now - st.last >= REPEAT_MS;
    if (!fresh && !dailyDue) { out.skipped.push({ acc: acc.name, why: 'sudah dikirim hari ini' }); continue; }
    if (!opts.force && st.failAt && now - st.failAt < RETRY_MS) { out.skipped.push({ acc: acc.name, why: 'baru gagal kirim, coba lagi nanti' }); continue; }
    const phone = normPhone(acc.phone);
    if (!phone) { out.skipped.push({ acc: acc.name, why: 'nomor WA belum diisi', villas: villas.map((v) => v.name) }); continue; }
    if (opts.dry) { out.sent.push({ acc: acc.name, phone, villas: villas.map((v) => v.name), dry: true }); continue; }
    const r = await sendWa(env, phone, buildMessage(acc, villas, opts.origin));
    if (!r.ok) { out.failed.push({ acc: acc.name, reason: r.reason }); st.failAt = now; state[acc.id] = st; dirty = true; continue; }
    delete st.failAt;
    villas.forEach((v) => { st.sent[v.id] = new Date(now).toISOString(); });
    st.last = now; state[acc.id] = st; dirty = true;
    out.sent.push({ acc: acc.name, phone, villas: villas.map((v) => v.name) });
  }
  if (dirty && !opts.dry) await env.BUCKET.put(REM_KEY, JSON.stringify(state), { httpMetadata: { contentType: 'application/json' } });
  if (!opts.dry && (out.sent.length || out.failed.length)) {
    const items = [
      ...out.sent.map((s) => ({ t: 'akun', text: 'Kirim WA pengingat jadwal ke ' + s.acc + ': ' + s.villas.join(', ') })),
      ...out.failed.map((f) => ({ t: 'akun', text: 'Gagal kirim WA pengingat ke ' + f.acc + ' (' + f.reason + ')' })),
    ];
    try { await addLog(env, { name: 'Sistem (otomatis)', role: 'system' }, items); } catch (e) { console.error('log reminder', e); }
  }
  return out;
}
