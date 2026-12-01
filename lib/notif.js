// Notifikasi jadwal villa ke pemilik (Yunus) & ke akun pengelola (mitra/admin).
// Jalan dari Cron Trigger tiap 10 menit (worker.js -> runNotif). Aturan:
//  1) Villa baru masuk -> kabarin pemilik + pengelola villa ("tolong isi jadwal dalam 6 jam").
//  2) 6 jam setelah masuk, jadwal belum pernah diisi / dicek -> notif pertama.
//  3) Selanjutnya ikut aturan "update jadwal minimal settings.calDays hari sekali" (default 6, sama dengan
//     peringatan di /admin): kalau udah lewat batas, diingetin tiap hari jam 09.00 WIB sampai diupdate.
// Saluran: WhatsApp lewat Fonnte (secret FONNTE_TOKEN di Cloudflare) + Telegram grup Kantor PGV (buat pemilik,
// lewat Worker konten). No. WA pemilik disimpan di R2 notif.json, no. WA akun di admins.json (field wa). Rahasia.
import { DATA_KEY } from './lib.js';
import { getAdmins } from './auth.js';

export const NOTIF_KEY = 'notif.json';
export const NEW_HOURS = 6;
const CAL_START = '2026-11-26T11:00:00.000Z'; // sama dengan app.js: villa tanpa catatan dihitung dari sini
const DAILY_HOUR_WIB = 9;
const ADMIN_URL = 'https://puncakgovillas.com/admin';

const wibDate = (ms) => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);
const wibHour = (ms) => new Date(ms + 7 * 3600e3).getUTCHours();

export function calDaysOf(data) { const n = parseInt((data.settings || {}).calDays, 10); return n > 0 ? n : 6; }

// '' = aman · 'new' = villa baru, udah >= 6 jam tapi jadwalnya belum pernah diisi/dicek · 'stale' = lewat batas calDays.
// HARUS sama dengan calNeed() di public/app.js.
export function calNeed(v, booked, calDays, now = Date.now()) {
  if (!v || v.status === 'rejected' || (!v.status && v.active === false)) return '';
  const cal = Date.parse(v.calAt || CAL_START), created = Date.parse(v.createdAt || '') || 0;
  if (now - cal >= calDays * 864e5) return 'stale';
  const hasDates = Array.isArray(booked) && booked.length > 0;
  if (created && cal - created < 120e3 && !hasDates && now - created >= NEW_HOURS * 3600e3) return 'new';
  return '';
}

export function normWa(s) {
  let d = String(s || '').replace(/\D/g, '');
  if (d.startsWith('0')) d = '62' + d.slice(1);
  else if (d.startsWith('8')) d = '62' + d;
  return d.length >= 10 && d.length <= 15 ? d : '';
}

export async function readNotif(env) {
  const o = await env.BUCKET.get(NOTIF_KEY);
  let s = {};
  if (o) { try { s = (await o.json()) || {}; } catch { s = {}; } }
  s.sent = s.sent || {};
  s.log = Array.isArray(s.log) ? s.log : [];
  return s;
}
export async function saveNotif(env, s) {
  s.log = s.log.slice(-60);
  await env.BUCKET.put(NOTIF_KEY, JSON.stringify(s), { httpMetadata: { contentType: 'application/json' } });
}

// Kirim WhatsApp lewat Fonnte. Balikin { ok, why }.
export async function sendWa(env, to, text) {
  if (!env.FONNTE_TOKEN) return { ok: false, why: 'WhatsApp belum aktif (FONNTE_TOKEN belum diisi)' };
  const target = normWa(to);
  if (!target) return { ok: false, why: 'no. WA belum diisi' };
  const fd = new FormData();
  fd.append('target', target);
  fd.append('message', text);
  fd.append('countryCode', '62');
  try {
    const r = await fetch('https://api.fonnte.com/send', { method: 'POST', headers: { Authorization: env.FONNTE_TOKEN }, body: fd });
    const j = await r.json().catch(() => ({}));
    return j && j.status ? { ok: true } : { ok: false, why: 'Fonnte: ' + String((j && (j.reason || j.detail)) || r.status).slice(0, 120) };
  } catch (e) { return { ok: false, why: 'Fonnte error: ' + String(e && e.message || e).slice(0, 120) }; }
}

// Telegram grup Kantor PGV (cuma buat pemilik), lewat Worker konten (service binding KONTEN).
export async function sendTg(env, text) {
  if (!env.KONTEN) return { ok: false, why: 'Telegram belum disambung' };
  try {
    const r = await env.KONTEN.fetch('https://lapor.internal/lapor', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) });
    return r.ok ? { ok: true } : { ok: false, why: 'Telegram ' + r.status };
  } catch (e) { return { ok: false, why: 'Telegram error' }; }
}

// Ke pemilik: Telegram grup + WhatsApp (kalau no. WA pemilik diisi).
async function toOwner(env, st, text, now) {
  const tg = await sendTg(env, text);
  const wa = st.ownerWa ? await sendWa(env, st.ownerWa, text) : { ok: false, why: 'no. WA pemilik belum diisi' };
  st.log.push({ at: new Date(now).toISOString(), to: 'Pemilik', ok: tg.ok || wa.ok, ch: [tg.ok ? 'Telegram' : '', wa.ok ? 'WA' : ''].filter(Boolean).join('+'), why: tg.ok && wa.ok ? '' : [tg.ok ? '' : tg.why, wa.ok ? '' : wa.why].filter(Boolean).join('; '), text: text.slice(0, 160) });
}
async function toAcc(env, st, acc, text, now) {
  const r = acc && acc.wa ? await sendWa(env, acc.wa, text) : { ok: false, why: 'no. WA ' + (acc ? acc.name : 'akun') + ' belum diisi' };
  st.log.push({ at: new Date(now).toISOString(), to: acc ? acc.name : '?', ok: r.ok, ch: r.ok ? 'WA' : '', why: r.ok ? '' : r.why, text: text.slice(0, 160) });
  return r;
}

const list = (vs) => vs.map((v) => '- ' + v.name).join('\n');
const sayAcc = (acc, r) => (acc ? (r && r.ok ? 'WA ke ' + acc.name + ' terkirim' : 'belum kekirim ke ' + acc.name + ' (' + (r ? r.why : '-') + ')') : 'villa belum ditugasin ke akun mana pun');

export async function runNotif(env, now = Date.now(), opt = {}) {
  const obj = await env.BUCKET.get(DATA_KEY);
  if (!obj) return { skipped: 'no data' };
  const data = await obj.json();
  const st = await readNotif(env);
  // Run pertama: mulai catat dari sekarang, villa lama nggak dianggap "baru masuk"
  if (!st.startedAt) { st.startedAt = new Date(now).toISOString(); await saveNotif(env, st); return { started: st.startedAt }; }
  const start = Date.parse(st.startedAt);
  const accs = new Map((await getAdmins(env)).map((a) => [a.id, a]));
  const calDays = calDaysOf(data), booked = data.booked || {};
  const villas = (data.villas || []).filter((v) => v.status !== 'rejected');
  const fresh = (v) => { const c = Date.parse(v.createdAt || '') || 0; return c >= start && now - c < 3 * 864e5; };
  const byAcc = (vs) => { const m = new Map(); vs.forEach((v) => { const k = v.ownerAcc || ''; if (!m.has(k)) m.set(k, []); m.get(k).push(v); }); return m; };
  const mark = (v, k) => { (st.sent[v.id] = st.sent[v.id] || {})[k] = new Date(now).toISOString(); };
  const out = { masuk: 0, jam6: 0, harian: 0 };

  // 1) Villa baru masuk
  const masuk = villas.filter((v) => fresh(v) && !(st.sent[v.id] || {}).masuk);
  for (const [k, vs] of byAcc(masuk)) {
    const acc = accs.get(k);
    let r = null;
    if (acc) r = await toAcc(env, st, acc, 'Halo ' + acc.name + ', villa kamu udah masuk di PuncakGoVillas ✅\n' + list(vs) + '\n\nTolong isi jadwalnya (tanggal yang udah terisi) maksimal ' + NEW_HOURS + ' jam dari sekarang ya, di ' + ADMIN_URL + ' tab Jadwal. Kalau belum ada tamu, klik "✓ Udah dicek".' + (vs.some((v) => v.status === 'pending') ? '\nVilla baru dicek admin dulu sebelum tampil ke tamu.' : ''), now);
    await toOwner(env, st, '🆕 Villa baru masuk (' + vs.length + ')\n' + vs.map((v) => '- ' + v.name + ' · input ' + (v.createdBy || '-') + (v.status === 'pending' ? ' · nunggu verifikasi' : '')).join('\n') + '\nDikelola: ' + (acc ? acc.name : 'Tim') + '\n' + sayAcc(acc, r), now);
    vs.forEach((v) => mark(v, 'masuk')); out.masuk += vs.length;
  }

  // 2) 6 jam setelah masuk, jadwal belum diisi
  const jam6 = villas.filter((v) => fresh(v) && !(st.sent[v.id] || {}).h6 && calNeed(v, booked[v.id], calDays, now) === 'new');
  for (const [k, vs] of byAcc(jam6)) {
    const acc = accs.get(k);
    let r = null;
    if (acc) r = await toAcc(env, st, acc, '⏰ Pengingat jadwal villa\nUdah ' + NEW_HOURS + ' jam sejak villa ini masuk, tapi jadwalnya belum diisi:\n' + list(vs) + '\n\nIsi di ' + ADMIN_URL + ' tab Jadwal (klik tanggal yang terisi), atau klik "✓ Udah dicek" kalau masih kosong semua. Jadwal wajib diupdate minimal ' + calDays + ' hari sekali.', now);
    await toOwner(env, st, '⏰ ' + NEW_HOURS + ' jam belum isi jadwal (' + (acc ? acc.name : 'Tim') + ')\n' + list(vs) + '\n' + sayAcc(acc, r), now);
    vs.forEach((v) => mark(v, 'h6')); out.jam6 += vs.length;
  }

  // 3) Harian jam 09.00 WIB: villa yang jadwalnya lewat batas calDays
  const today = wibDate(now);
  if (opt.forceDaily || (st.daily !== today && wibHour(now) >= DAILY_HOUR_WIB)) {
    st.daily = today;
    const stale = villas.filter((v) => calNeed(v, booked[v.id], calDays, now) === 'stale');
    const age = (v) => Math.floor((now - Date.parse(v.calAt || CAL_START)) / 864e5);
    const lines = [];
    for (const [k, vs] of byAcc(stale)) {
      vs.sort((a, b) => age(b) - age(a));
      const acc = accs.get(k);
      let r = null;
      if (acc) r = await toAcc(env, st, acc, '📅 Pengingat update jadwal\nHalo ' + acc.name + ', jadwal villa ini udah lebih dari ' + calDays + ' hari belum diupdate:\n' + vs.map((v) => '- ' + v.name + ' (' + age(v) + ' hari)').join('\n') + '\n\nCek & update di ' + ADMIN_URL + ' tab Jadwal. Kalau nggak ada perubahan, klik "✓ Udah dicek" biar pengingatnya berhenti.', now);
      lines.push('👤 ' + (acc ? acc.name : 'Tim / belum ditugasin') + ': ' + vs.length + ' villa' + (acc ? (r && r.ok ? ' (WA terkirim)' : ' (WA belum kekirim: ' + r.why + ')') : '') + '\n' + vs.map((v) => '   - ' + v.name + ' (' + age(v) + ' hari)').join('\n'));
      out.harian += vs.length;
    }
    if (lines.length) await toOwner(env, st, '📅 Rekap jadwal villa ' + today + '\nBelum update lebih dari ' + calDays + ' hari:\n\n' + lines.join('\n'), now);
  }

  // Bersihin catatan lama (> 30 hari)
  const ids = new Set((data.villas || []).map((v) => v.id));
  Object.keys(st.sent).forEach((id) => { const s = st.sent[id]; const t = Date.parse(s.h6 || s.masuk || 0); if (!ids.has(id) || now - t > 30 * 864e5) delete st.sent[id]; });
  st.lastRun = new Date(now).toISOString();
  await saveNotif(env, st);
  return out;
}
