import { json } from '../../lib/lib.js';

// Kirim jadwal (PDF dari Google Sheet) ke grup WhatsApp lewat Fonnte yang udah nyambung di website.
// Dipanggil Apps Script "Sinkron Jadwal PGV" pakai kunci JADWAL_KEY, jadi token Fonnte tetap cuma di Cloudflare.
//   GET  -> daftar grup WA di nomor Fonnte (buat cari id grup)
//   POST (multipart: target=<id>@g.us, message, file=PDF) -> kirim ke grup itu

function authed(request, env) {
  if (!env.JADWAL_KEY) return false;
  const got = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (got.length !== env.JADWAL_KEY.length) return false;
  let d = 0; for (let i = 0; i < got.length; i++) d |= got.charCodeAt(i) ^ env.JADWAL_KEY.charCodeAt(i);
  return d === 0;
}

async function fonnte(env, path, body) {
  const r = await fetch('https://api.fonnte.com/' + path, { method: 'POST', headers: { Authorization: env.FONNTE_TOKEN }, body });
  const j = await r.json().catch(() => ({}));
  return { r, j };
}

export async function onRequestGet({ request, env }) {
  if (!authed(request, env)) return json({ error: 'Kunci salah.' }, 401);
  if (!env.FONNTE_TOKEN) return json({ error: 'FONNTE_TOKEN belum diisi di Cloudflare' }, 500);
  await fonnte(env, 'fetch-group');
  const { j } = await fonnte(env, 'get-whatsapp-group');
  const list = (j.data || []).map(g => ({ id: g.id, nama: g.name }));
  return json({ grup: list, detail: list.length ? undefined : (j.detail || j.reason) });
}

export async function onRequestPost({ request, env }) {
  if (!authed(request, env)) return json({ error: 'Kunci salah.' }, 401);
  if (!env.FONNTE_TOKEN) return json({ error: 'FONNTE_TOKEN belum diisi di Cloudflare' }, 500);
  const f = await request.formData();
  const target = String(f.get('target') || '');
  if (!/^[0-9-]+@g\.us$/.test(target)) return json({ error: 'Target harus id grup WA (…@g.us).' }, 400);
  const file = f.get('file');
  if (file && file.size > 8e6) return json({ error: 'File kegedean.' }, 400);
  const fd = new FormData();
  fd.append('target', target);
  fd.append('message', String(f.get('message') || '').slice(0, 2000));
  if (file && typeof file !== 'string') { fd.append('file', file, f.get('filename') || 'jadwal.pdf'); fd.append('filename', String(f.get('filename') || 'jadwal.pdf')); }
  const { r, j } = await fonnte(env, 'send', fd);
  const st = j.status !== undefined ? j.status : j.Status;
  const ok = r.ok && (st === true || st === 'true');
  let reason = j.reason || j.detail || ('HTTP ' + r.status);
  if (/disconnected/i.test(reason)) reason = 'device Fonnte terputus dari WhatsApp, scan ulang QR di dashboard Fonnte';
  return json({ ok, reason }, ok ? 200 : 502);
}
