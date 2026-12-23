// Info admin per villa + aturan umum buat bales tamu (info.json di R2): RAHASIA, nggak pernah ikut data publik.
// Isinya harga nego paling rendah, password wifi, kontak penjaga, dll. Cuma tim (pemilik & admin), mitra nggak bisa.
import { addLog } from './log.js';

export const INFO_KEY = 'info.json';
export const INFO_NUMS = ['negoWd', 'negoWe', 'negoHs', 'negoNy1', 'negoNy2', 'negoNy3'];
export const INFO_TEXT = ['maps', 'penjaga', 'wifiNama', 'wifiPass', 'akses', 'parkir', 'kompor', 'gas', 'riceCooker', 'survei', 'videoCall', 'surveiDengan', 'musik', 'ig', 'catatan'];
const ID = /^[A-Za-z0-9_-]{1,40}$/;

const angka = (x) => { const n = typeof x === 'number' ? Math.round(x) : Number(String(x == null ? '' : x).replace(/\D/g, '')); return n > 0 && n < 1e10 ? n : 0; };
const teks = (x, max) => String(x == null ? '' : x).trim().slice(0, max);
const parse = async (obj) => {
  // Kalau file ada tapi rusak: lempar error, jangan dianggap kosong (nanti ketimpa)
  const d = obj ? await obj.json() : {};
  return { villas: d.villas || {}, umum: Array.isArray(d.umum) ? d.umum : [] };
};

export async function readInfo(env) { return parse(await env.BUCKET.get(INFO_KEY)); }

function bersihVilla(v) {
  const out = {};
  INFO_NUMS.forEach((k) => { if (k in v) out[k] = angka(v[k]); });
  INFO_TEXT.forEach((k) => { if (k in v) out[k] = teks(v[k], k === 'catatan' ? 1000 : 300); });
  return out;
}
function bersihUmum(list) {
  return list.filter((x) => x && typeof x === 'object')
    .map((x) => ({ bagian: teks(x.bagian, 60) || 'Lainnya', hal: teks(x.hal, 120), isi: teks(x.isi, 1000) }))
    .filter((x) => x.hal).slice(0, 200);
}

// villas: { id: { field: nilai } } -> cuma field yang dikirim yang diganti; nilai kosong = hapus field itu.
// umum: [{ bagian, hal, isi }] -> ganti seluruh daftar.
// isiKosong = true: cuma ngisi yang masih kosong, isian orang nggak pernah ketimpa (buat import).
export async function saveInfo(env, user, { villas, umum, names = {}, isiKosong = false }) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const obj = await env.BUCKET.get(INFO_KEY);
    const cur = await parse(obj), items = [], nowIso = new Date().toISOString();
    for (const [id, v] of Object.entries(villas || {})) {
      if (!ID.test(id) || !v || typeof v !== 'object') continue;
      const old = cur.villas[id] || {}, next = { ...old };
      let ubah = false;
      for (const [k, x] of Object.entries(bersihVilla(v))) {
        if (isiKosong && old[k]) continue;
        if ((old[k] || '') === (x || '')) continue;
        if (x) next[k] = x; else delete next[k];
        ubah = true;
      }
      if (!ubah) continue;
      cur.villas[id] = { ...next, updatedBy: user.name, updatedAt: nowIso };
      const nm = teks(names[id], 80);
      // Riwayat nggak nyimpen isinya (ada password wifi & harga nego)
      items.push({ t: 'villa', villa: nm, text: (nm || 'Villa') + ': ubah info admin' });
    }
    if (Array.isArray(umum)) {
      let list = bersihUmum(umum);
      if (isiKosong) {
        const kunci = (x) => (x.bagian + '|' + x.hal).toLowerCase();
        const baru = new Map(list.map((x) => [kunci(x), x]));
        const ada = new Set(cur.umum.map(kunci));
        list = cur.umum.map((x) => (x.isi ? x : { ...x, isi: (baru.get(kunci(x)) || {}).isi || '' })).concat(list.filter((x) => !ada.has(kunci(x))));
      }
      if (JSON.stringify(list) !== JSON.stringify(cur.umum)) { cur.umum = list; items.push({ t: 'setting', text: 'Ubah aturan umum (info admin)' }); }
    }
    if (!items.length) return { ...cur, berubah: 0 };
    const put = await env.BUCKET.put(INFO_KEY, JSON.stringify(cur), {
      onlyIf: obj ? { etagMatches: obj.etag } : { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: 'application/json' },
    });
    if (!put) continue; // keduluan simpan lain, ulang dari data terbaru
    await addLog(env, user, items.length > 20 ? [{ t: 'villa', text: 'Isi info admin ' + items.length + ' data sekaligus' }] : items);
    return { ...cur, berubah: items.length };
  }
  throw new Error('Lagi ramai yang nyimpan, coba lagi sebentar.');
}
