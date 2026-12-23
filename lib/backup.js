// Cadangan harian ke Google Drive (di LUAR Cloudflare), biar kalau akun Cloudflare / R2 kena hack
// atau kehapus, data website + pembukuan masih bisa dibalikin. Jalan lewat cron harian 03:00 WIB.
// Alur: file penting di R2 + isi database Pembukuan -> Worker konten (service binding KONTEN)
// -> Drive akun PGV, folder "Backup PGV/<tanggal>". Worker konten yang hapus cadangan lama.
// Foto villa NGGAK ikut tiap hari (ribuan file); daftar fotonya ikut, file fotonya dicadangin terpisah (lihat BACKUP.md).
import { DATA_KEY, json } from './lib.js';

export const BACKUP_KEYS = [DATA_KEY, 'private.json', 'setor.json', 'info.json', 'admins.json', 'reminders.json'];

async function kirim(env, tgl, nama, body) {
  const r = await env.KONTEN.fetch('https://lapor.internal/backup?tgl=' + tgl + '&nama=' + encodeURIComponent(nama), {
    method: 'POST', headers: { 'content-type': 'application/json' }, body,
  });
  return r.ok ? null : nama + ': gagal ' + r.status + ' ' + (await r.text()).slice(0, 150);
}

export async function daftarFoto(env) {
  const out = [];
  let cursor;
  do {
    const page = await env.BUCKET.list({ prefix: 'photos/', cursor });
    page.objects.forEach((o) => out.push([o.key.slice(7), o.size]));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return out;
}

export async function backupToDrive(env, now = Date.now()) {
  if (!env.KONTEN) throw new Error('Service binding KONTEN belum ada.');
  const tgl = new Date(now + 7 * 3600e3).toISOString().slice(0, 10);
  const bulan = tgl.slice(0, 7);
  const gagal = [], ok = [];
  for (const key of [...BACKUP_KEYS, 'log/' + bulan + '.json']) {
    try {
      const obj = await env.BUCKET.get(key);
      if (!obj) continue;
      const e = await kirim(env, tgl, 'website-' + key.replace('/', '-'), obj.body);
      e ? gagal.push(e) : ok.push(key);
    } catch (e) { gagal.push(key + ': ' + (e && e.message)); }
  }
  try {
    const e = await kirim(env, tgl, 'website-daftar-foto.json', JSON.stringify({ dibuat: tgl, foto: await daftarFoto(env) }));
    e ? gagal.push(e) : ok.push('daftar foto');
  } catch (e) { gagal.push('daftar foto: ' + (e && e.message)); }
  if (env.PEMBUKUAN && env.JADWAL_KEY) {
    try {
      const r = await env.PEMBUKUAN.fetch('https://pembukuan.puncakgovillas.com/backup', { headers: { authorization: 'Bearer ' + env.JADWAL_KEY } });
      if (!r.ok) gagal.push('pembukuan: ' + r.status + ' ' + (await r.text()).slice(0, 150));
      else { const e = await kirim(env, tgl, 'pembukuan.json', r.body); e ? gagal.push(e) : ok.push('pembukuan'); }
    } catch (e) { gagal.push('pembukuan: ' + (e && e.message)); }
  } else gagal.push('pembukuan: service binding PEMBUKUAN / JADWAL_KEY belum ada');
  await env.KONTEN.fetch('https://lapor.internal/backup/selesai', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tgl, ok, gagal }),
  }).catch(() => {});
  return { tgl, ok, gagal };
}

// GET /api/bot/backup?f=<nama>  (x-bot-key) -> isi mentah satu file dari R2, buat cadangan manual ke PC.
//   f = data | private | setor | info | admins | reminders | log-YYYY-MM | foto (daftar semua file foto + ukuran)
// POST /api/bot/backup -> jalanin cadangan ke Drive sekarang juga (sama dengan cron harian).
export async function backupGet(env, url) {
  const f = url.searchParams.get('f') || '';
  if (f === 'foto') return json({ foto: await daftarFoto(env) });
  const key = /^log-\d{4}-\d{2}$/.test(f) ? 'log/' + f.slice(4) + '.json' : BACKUP_KEYS.find((k) => k === f + '.json');
  if (!key) return json({ error: 'f harus: data, private, setor, info, admins, reminders, log-YYYY-MM, foto' }, 400);
  const obj = await env.BUCKET.get(key);
  if (!obj) return json({ error: key + ' belum ada' }, 404);
  return new Response(obj.body, { headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });
}

// Foto villa dicicil ke Drive "Backup PGV/foto": tiap cron 10 menit 5 foto yang belum pernah dicadangin
// (~720 foto/hari; batas subrequest Cloudflare gratis 50/run, jadi jangan digedein). Catatan yang udah ada di R2 backup-foto.json.
export const FOTO_STATE = 'backup-foto.json';
export async function backupFotoBatch(env, n = 5) {
  if (!env.KONTEN) return { kirim: 0 };
  // 03:00-03:09 WIB giliran cadangan harian (biar nggak rebutan bikin folder "Backup PGV" pas pertama kali)
  const d = new Date();
  if (d.getUTCHours() === 20 && d.getUTCMinutes() < 10) return { kirim: 0 };
  const st = await env.BUCKET.get(FOTO_STATE);
  const state = st ? await st.json() : { done: [] };
  const done = new Set(state.done);
  const sisa = (await daftarFoto(env)).map((f) => f[0]).filter((f) => !done.has(f));
  let kirimN = 0;
  for (const nama of sisa.slice(0, n)) {
    const obj = await env.BUCKET.get('photos/' + nama);
    if (!obj) continue;
    const r = await env.KONTEN.fetch('https://lapor.internal/backup/foto?nama=' + encodeURIComponent(nama), { method: 'POST', body: obj.body });
    if (!r.ok) break;
    done.add(nama); kirimN++;
  }
  if (kirimN) await env.BUCKET.put(FOTO_STATE, JSON.stringify({ done: [...done], at: new Date().toISOString() }), { httpMetadata: { contentType: 'application/json' } });
  return { kirim: kirimN, sisa: sisa.length - kirimN };
}
