// Pengingat report kerja harian karyawan. Data karyawan, jam, dan isi pesan ada di aplikasi Pembukuan (repo pembukuan-villa, src/lapor.js);
// Worker ini cuma kurir: ambil antrean lewat Service Binding PEMBUKUAN, kirim lewat Fonnte, lalu laporin hasilnya balik.
// Numpang cron tiap 10 menit karena jatah cron Cloudflare udah penuh.
import { sendWa, normPhone } from './reminder.js';

async function pembukuan(env, path, body) {
  const r = await env.PEMBUKUAN.fetch('https://pembukuan.puncakgovillas.com' + path, { method: 'POST', headers: { authorization: 'Bearer ' + env.JADWAL_KEY, 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => null);
  if (!r.ok || !j) throw new Error('pembukuan ' + path + ' ' + r.status);
  return j;
}

// staff: id karyawan (tombol "Kirim WA sekarang"); kosong = semua yang waktunya diingetin
export async function runReportWa(env, staff) {
  if (!env.PEMBUKUAN || !env.JADWAL_KEY) return { terkirim: 0, gagal: [], error: 'Aplikasi Pembukuan belum tersambung.' };
  if (!env.FONNTE_TOKEN) return { terkirim: 0, gagal: [], error: 'FONNTE_TOKEN belum diisi di Cloudflare.' };
  const q = await pembukuan(env, '/lapor/antre', staff ? { staff } : {});
  const hasil = [];
  for (const k of q.kirim || []) {
    const phone = normPhone(k.wa);
    const r = phone ? await sendWa(env, phone, k.pesan) : { ok: false, reason: 'nomor WA salah' };
    hasil.push({ staff: k.staff, tgl: k.tgl, tahap: k.tahap, ok: r.ok, ket: r.ok ? '' : r.reason });
  }
  if (hasil.length) await pembukuan(env, '/lapor/hasil', { hasil }).catch((e) => console.error('report hasil', e));
  return { terkirim: hasil.filter((h) => h.ok).length, gagal: hasil.filter((h) => !h.ok), ...(q.error ? { error: q.error } : {}) };
}
