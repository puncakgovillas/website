// API khusus "Karyawan AI" (robot otomatis): tambah villa baru dari PDF villa di Google Drive.
// Login pakai header `x-bot-key` = secret BOT_KEY di Cloudflare (beda dari ADMIN_PASSWORD).
// Robot cuma bisa: upload foto, TAMBAH villa baru dengan status "pending" (belum tampil ke tamu),
// UPDATE FOTO & HARGA/SPEK villa yang udah ada (PUT), dan nugasin villa ke akun mitra (dari folder mitra di Drive). Nggak bisa hapus villa / ubah jadwal, status.
// Villa baru muncul di tab Verifikasi admin; pemilik yang setujui sebelum tampil.
import { DATA_KEY, json, needBucket } from '../../lib/lib.js';
import { addLog } from '../../lib/log.js';
import { nameKey } from '../../lib/dupes.js';
import { getAdmins } from '../../lib/auth.js';

const BOT = { id: 'bot', name: 'Karyawan AI', role: 'bot' };
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

function sameStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
function checkBot(request, env) {
  if (!env.BOT_KEY || env.BOT_KEY.length < 12) return json({ error: 'BOT_KEY belum diatur di Cloudflare.' }, 503);
  if (!sameStr(request.headers.get('x-bot-key') || '', env.BOT_KEY)) return json({ error: 'Kunci robot salah.' }, 401);
  return null;
}
// Cari akun pengelola (mitra atau admin) dari nama; huruf besar/kecil, spasi & awalan "Mitra"/"Admin" diabaikan
// (folder Drive "Mitra Nival" -> akun "Nival"). Kalau ada mitra & admin sama nama, mitra yang dipakai. '' = nggak diminta.
const accKey = (n) => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/^(mitra|admin) /, '');
async function findMitra(env, name) {
  const k = accKey(name);
  if (!k) return { acc: null };
  const list = (await getAdmins(env)).filter((a) => accKey(a.name) === k);
  const acc = list.find((a) => a.type === 'mitra') || list[0];
  return acc ? { acc } : { error: json({ error: 'Akun "' + String(name).trim() + '" belum ada di website (bikin dulu di Pengaturan > Akun admin).', mitraMissing: true }, 404) };
}

// GET /api/bot/mitra -> { mitra: [nama], admin: [nama] }  (cuma nama, buat dicocokin sama folder di Drive)
export async function mitraGet({ request, env }) {
  const miss = needBucket(env) || checkBot(request, env);
  if (miss) return miss;
  const list = await getAdmins(env);
  return json({ mitra: list.filter((a) => a.type === 'mitra').map((a) => a.name), admin: list.filter((a) => a.type !== 'mitra').map((a) => a.name) });
}

const int = (x) => { const n = Math.round(Number(x)); return Number.isFinite(n) && n > 0 ? n : 0; };
const str = (x, max = 300) => String(x == null ? '' : x).trim().slice(0, max);

// POST /api/bot/photo  (body = file gambar) -> { url }
export async function photoPost({ request, env }) {
  const miss = needBucket(env) || checkBot(request, env);
  if (miss) return miss;
  const type = (request.headers.get('content-type') || '').split(';')[0].trim();
  const ext = TYPES[type];
  if (!ext) return json({ error: 'Format foto harus JPG, PNG, atau WEBP.' }, 400);
  const buf = await request.arrayBuffer();
  if (!buf.byteLength) return json({ error: 'Foto kosong.' }, 400);
  if (buf.byteLength > 8 * 1024 * 1024) return json({ error: 'Foto terlalu besar (maks 8 MB).' }, 413);
  const name = crypto.randomUUID().replace(/-/g, '') + '.' + ext;
  await env.BUCKET.put('photos/' + name, buf, {
    customMetadata: { by: BOT.name },
    httpMetadata: { contentType: type, cacheControl: 'public, max-age=31536000, immutable' },
  });
  return json({ url: '/photos/' + name });
}

// GET /api/bot/villa?name=Villa CH 65 -> { exists, id, status }  (cek dulu biar nggak dobel)
export async function villaGet({ request, env }) {
  const miss = needBucket(env) || checkBot(request, env);
  if (miss) return miss;
  const k = nameKey(new URL(request.url).searchParams.get('name'));
  if (!k) return json({ error: 'Nama villa kosong.' }, 400);
  const obj = await env.BUCKET.get(DATA_KEY);
  const villas = obj ? (await obj.json()).villas || [] : [];
  const v = villas.find((x) => nameKey(x.name) === k);
  let mitra = '';
  if (v && v.ownerAcc) { const a = (await getAdmins(env)).find((x) => x.id === v.ownerAcc); mitra = a ? a.name : ''; }
  return json(v ? { exists: true, id: v.id, name: v.name, status: v.status || 'ok', photos: (v.photos || []).length, photosAt: v.botPhotosAt || v.createdAt || '', mitra } : { exists: false });
}

// POST /api/bot/villa  { name, location, bedrooms, bathrooms, capMax, priceWeekday, priceSemi, priceWeekend, facilities[], desc, photos[], mitra? }
// -> { ok, id }  · 409 kalau nama villa sudah ada · 404 kalau akun mitra nggak ada
// mitra = nama akun mitra (dari folder mitra di Drive) -> villa langsung "dikelola" mitra itu (ownerAcc).
export async function villaPost({ request, env }) {
  const miss = needBucket(env) || checkBot(request, env);
  if (miss) return miss;
  let b;
  try { b = await request.json(); } catch { return json({ error: 'Data tidak valid.' }, 400); }
  const name = str(b && b.name, 80);
  if (!nameKey(name)) return json({ error: 'Nama villa kosong.' }, 400);
  const photos = (Array.isArray(b.photos) ? b.photos : []).filter((p) => /^\/photos\/[a-z0-9]+\.(jpg|png|webp)$/.test(p)).slice(0, 80);
  if (!photos.length) return json({ error: 'Minimal 1 foto (upload dulu lewat /api/bot/photo).' }, 400);
  const m = await findMitra(env, b.mitra);
  if (m.error) return m.error;
  const priceWeekday = int(b.priceWeekday), priceWeekend = int(b.priceWeekend);
  const villa = {
    id: Math.random().toString(36).slice(2, 9),
    name, location: str(b.location, 120),
    bedrooms: int(b.bedrooms), bathrooms: int(b.bathrooms), capStd: 0, capMax: int(b.capMax),
    priceWeekday, priceSemi: int(b.priceSemi), priceWeekend, priceHigh: int(b.priceHigh) || priceWeekend,
    facilities: (Array.isArray(b.facilities) ? b.facilities : []).map((f) => str(f, 60)).filter(Boolean).slice(0, 40),
    desc: str(b.desc, 2000), photos, active: true, status: 'pending',
    createdBy: BOT.name, createdById: BOT.id,
  };
  if (m.acc) villa.ownerAcc = m.acc.id;

  // Simpan dengan cek etag (kalau ada yang nyimpan barengan, ulang baca-tulis)
  for (let attempt = 0; attempt < 4; attempt++) {
    const obj = await env.BUCKET.get(DATA_KEY);
    if (!obj) return json({ error: 'data.json belum ada.' }, 500);
    const current = await obj.json();
    const villas = current.villas || [];
    const dup = villas.find((x) => nameKey(x.name) === nameKey(name));
    if (dup) return json({ error: 'Villa dengan nama ini sudah ada.', exists: true, id: dup.id, status: dup.status || 'ok' }, 409);
    while (villas.some((x) => x.id === villa.id)) villa.id = Math.random().toString(36).slice(2, 9);
    const nowIso = new Date().toISOString();
    Object.assign(villa, { createdAt: nowIso, updatedBy: BOT.name, updatedAt: nowIso, calAt: nowIso, calBy: BOT.name });
    const next = { ...current, villas: [...villas, villa], rev: (current.rev || 0) + 1, savedAt: nowIso, savedBy: BOT.name };
    const stamp = nowIso.slice(0, 13);
    const put = await env.BUCKET.put(DATA_KEY, JSON.stringify(next), {
      onlyIf: { etagMatches: obj.etag },
      httpMetadata: { contentType: 'application/json' },
    });
    if (!put) continue; // keduluan simpan lain, coba lagi
    await env.BUCKET.put(`backups/${stamp}.json`, JSON.stringify(current), { httpMetadata: { contentType: 'application/json' } });
    await addLog(env, BOT, [{ t: 'villa', villa: name, text: 'Tambah villa baru (otomatis dari PDF, nunggu verifikasi): ' + name + (m.acc ? ' · dikelola ' + m.acc.name : '') }]);
    return json({ ok: true, id: villa.id, rev: next.rev });
  }
  return json({ error: 'Lagi ramai yang nyimpan, coba lagi sebentar.' }, 503);
}

// PUT /api/bot/villa  { id, photos[]?, mitra?, spec? } -> update villa yang udah ada (foto/doc spek baru di Drive).
// spec (opsional, kalau doc spek/harga di Drive berubah): { location, bedrooms, bathrooms, capMax, priceWeekday,
// priceSemi, priceWeekend, priceHigh, facilities[] }. Cuma field yang diisi (angka > 0 / teks nggak kosong) yang diganti.
// Cuma foto yang diganti; harga, fasilitas, jadwal, status tayang nggak disentuh. mitra cuma dipasang
// kalau villa itu belum dikelola siapa-siapa (nggak pernah ngerebut villa dari akun lain). Foto lama nggak dihapus
// (bisa dibersihin admin lewat "foto nganggur"), jadi selalu bisa dibalikin dari backups/.
export async function villaPut({ request, env }) {
  const miss = needBucket(env) || checkBot(request, env);
  if (miss) return miss;
  let b;
  try { b = await request.json(); } catch { return json({ error: 'Data tidak valid.' }, 400); }
  const id = str(b && b.id, 20);
  const photos = (Array.isArray(b && b.photos) ? b.photos : []).filter((p) => /^\/photos\/[a-z0-9]+\.(jpg|png|webp)$/.test(p)).slice(0, 80);
  if (!id) return json({ error: 'id villa kosong.' }, 400);
  const sp = b && typeof b.spec === 'object' && b.spec ? b.spec : null;
  const patch = {};
  if (sp) {
    for (const k of ['bedrooms', 'bathrooms', 'capMax', 'priceWeekday', 'priceSemi', 'priceWeekend', 'priceHigh']) if (int(sp[k])) patch[k] = int(sp[k]);
    if (str(sp.location, 120)) patch.location = str(sp.location, 120);
    const fac = (Array.isArray(sp.facilities) ? sp.facilities : []).map((f) => str(f, 60)).filter(Boolean).slice(0, 40);
    if (fac.length) patch.facilities = fac;
  }
  if (!photos.length && !Object.keys(patch).length) return json({ error: 'Nggak ada yang diupdate (foto / spec kosong).' }, 400);
  const m = await findMitra(env, b.mitra);
  if (m.error) return m.error;
  for (let attempt = 0; attempt < 4; attempt++) {
    const obj = await env.BUCKET.get(DATA_KEY);
    if (!obj) return json({ error: 'data.json belum ada.' }, 500);
    const current = await obj.json();
    const villas = current.villas || [];
    const i = villas.findIndex((x) => x.id === id);
    if (i < 0) return json({ error: 'Villa nggak ketemu.' }, 404);
    if (villas[i].status === 'rejected') return json({ error: 'Villa ini ditolak admin, nggak diupdate.' }, 409);
    const nowIso = new Date().toISOString();
    const old = villas[i];
    const v = { ...old, ...patch, updatedBy: BOT.name, updatedAt: nowIso };
    if (photos.length) { v.photos = photos; v.botPhotosAt = nowIso; }
    const LBL = { bedrooms: 'kamar', bathrooms: 'kamar mandi', capMax: 'max orang', priceWeekday: 'weekday', priceSemi: 'semi weekend', priceWeekend: 'weekend', priceHigh: 'high season', location: 'lokasi', facilities: 'fasilitas' };
    const ubah = Object.keys(patch).filter((k) => JSON.stringify(old[k]) !== JSON.stringify(patch[k])).map((k) => k === 'facilities' ? LBL[k] : LBL[k] + ' ' + (old[k] || '-') + ' -> ' + patch[k]);
    const setMitra = m.acc && !villas[i].ownerAcc;
    if (setMitra) v.ownerAcc = m.acc.id;
    const next = { ...current, villas: villas.map((x, k) => (k === i ? v : x)), rev: (current.rev || 0) + 1, savedAt: nowIso, savedBy: BOT.name };
    const put = await env.BUCKET.put(DATA_KEY, JSON.stringify(next), {
      onlyIf: { etagMatches: obj.etag },
      httpMetadata: { contentType: 'application/json' },
    });
    if (!put) continue;
    await env.BUCKET.put(`backups/${nowIso.slice(0, 13)}.json`, JSON.stringify(current), { httpMetadata: { contentType: 'application/json' } });
    await addLog(env, BOT, [{ t: 'villa', villa: v.name, text: v.name + ': update otomatis dari Drive' + (photos.length ? ' · ganti foto (' + photos.length + ')' : '') + (ubah.length ? ' · ' + ubah.join(', ') : '') + (setMitra ? ' · ditugasin ke ' + m.acc.name : '') }]);
    return json({ ok: true, id, rev: next.rev, changed: ubah });
  }
  return json({ error: 'Lagi ramai yang nyimpan, coba lagi sebentar.' }, 503);
}

// POST /api/bot/lapor  { text } -> laporan Karyawan AI PDF Villa dikirim ke grup Telegram Kantor PGV
// lewat Worker konten (service binding KONTEN; token Telegram cuma ada di Worker konten).
export async function laporPost({ request, env }) {
  const miss = checkBot(request, env);
  if (miss) return miss;
  if (!env.KONTEN) return json({ error: 'Service binding KONTEN belum ada.' }, 503);
  let b;
  try { b = await request.json(); } catch { return json({ error: 'Data tidak valid.' }, 400); }
  const text = str(b && b.text, 8000);
  if (!text) return json({ error: 'Laporan kosong.' }, 400);
  const r = await env.KONTEN.fetch('https://lapor.internal/lapor', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }),
  });
  const out = await r.json().catch(() => ({}));
  return json(r.ok ? { ok: true } : { error: out.error || 'Gagal kirim ke grup (' + r.status + ').' }, r.ok ? 200 : 502);
}
