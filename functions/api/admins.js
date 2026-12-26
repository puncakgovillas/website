import { json, needBucket } from '../../lib/lib.js';
import { requireUser, getAdmins, saveAdmins, hashPassword } from '../../lib/auth.js';
import { addLog } from '../../lib/log.js';
import { normPhone } from '../../lib/reminder.js';

// GET /api/admins -> daftar admin staf (pemilik)
export async function onRequestGet({ request, env }) {
  const miss = needBucket(env); if (miss) return miss;
  const { error } = await requireUser(request, env, 'owner'); if (error) return error;
  const list = await getAdmins(env);
  return json({ admins: list.map((a) => ({ id: a.id, name: a.name, createdAt: a.createdAt, canSeeOwner: !!a.canSeeOwner, canCalAll: !!a.canCalAll, type: a.type === 'mitra' ? 'mitra' : 'staff', phone: a.phone || '' })) });
}

// POST /api/admins { name, password } -> tambah admin / ganti password kalau namanya sudah ada (pemilik)
export async function onRequestPost({ request, env }) {
  const miss = needBucket(env); if (miss) return miss;
  const { user, error } = await requireUser(request, env, 'owner'); if (error) return error;
  let b = {};
  try { b = await request.json(); } catch {}
  const name = String(b.name || '').trim().slice(0, 40), pw = String(b.password || '');
  if (!name) return json({ error: 'Nama admin wajib diisi.' }, 400);
  if (pw.length < 6) return json({ error: 'Password minimal 6 karakter.' }, 400);
  const phone = b.phone ? normPhone(b.phone) : '';
  if (b.phone && !phone) return json({ error: 'Nomor WA nggak valid. Contoh: 0812xxxxxxxx.' }, 400);
  const list = await getAdmins(env);
  const salt = crypto.randomUUID();
  const hash = await hashPassword(pw, salt);
  const ex = list.find((a) => a.name.toLowerCase() === name.toLowerCase());
  if (ex) { ex.salt = salt; ex.hash = hash; ex.ver = (ex.ver || 1) + 1; if (phone) ex.phone = phone; }
  else list.push({ id: crypto.randomUUID().slice(0, 8), name, salt, hash, ver: 1, type: b.type === 'mitra' ? 'mitra' : 'staff', canSeeOwner: b.type !== 'mitra' && !!b.canSeeOwner, ...(phone ? { phone } : {}), createdAt: new Date().toISOString() });
  await saveAdmins(env, list);
  await addLog(env, user, [{ t: 'akun', text: (ex ? 'Ganti password: ' : (b.type === 'mitra' ? 'Tambah akun mitra: ' : 'Tambah admin: ')) + name }]);
  return json({ ok: true });
}

// DELETE /api/admins?id=xxx (pemilik)
export async function onRequestDelete({ request, env }) {
  const miss = needBucket(env); if (miss) return miss;
  const { user, error } = await requireUser(request, env, 'owner'); if (error) return error;
  const id = new URL(request.url).searchParams.get('id');
  const list = await getAdmins(env);
  const a = list.find((x) => x.id === id);
  if (!a) return json({ error: 'Admin nggak ketemu.' }, 404);
  await saveAdmins(env, list.filter((x) => x.id !== id));
  await addLog(env, user, [{ t: 'akun', text: 'Hapus admin: ' + a.name }]);
  return json({ ok: true });
}

// PATCH /api/admins { id, canSeeOwner, canCalAll } -> atur boleh/tidak lihat kontak pemilik & ubah jadwal semua villa (pemilik)
export async function onRequestPatch({ request, env }) {
  const miss = needBucket(env); if (miss) return miss;
  const { user, error } = await requireUser(request, env, 'owner'); if (error) return error;
  let b = {};
  try { b = await request.json(); } catch {}
  const list = await getAdmins(env);
  const a = list.find((x) => x.id === b.id);
  if (!a) return json({ error: 'Admin nggak ketemu.' }, 404);
  const items = [];
  if ('phone' in b) {
    const ph = String(b.phone || '').trim() ? normPhone(b.phone) : '';
    if (String(b.phone || '').trim() && !ph) return json({ error: 'Nomor WA nggak valid. Contoh: 0812xxxxxxxx.' }, 400);
    if (ph) a.phone = ph; else delete a.phone;
    items.push({ t: 'akun', text: (ph ? 'Isi nomor WA ' : 'Hapus nomor WA ') + a.name });
  }
  if ('canSeeOwner' in b && a.type !== 'mitra') { a.canSeeOwner = !!b.canSeeOwner; items.push({ t: 'akun', text: (a.canSeeOwner ? 'Kasih akses kontak pemilik ke ' : 'Cabut akses kontak pemilik dari ') + a.name }); }
  if ('canCalAll' in b && a.type !== 'mitra') { a.canCalAll = !!b.canCalAll; items.push({ t: 'akun', text: (a.canCalAll ? 'Kasih akses ubah jadwal semua villa ke ' : 'Cabut akses ubah jadwal semua villa dari ') + a.name }); }
  if (b.type === 'mitra' || b.type === 'staff') { a.type = b.type; if (a.type === 'mitra') { a.canSeeOwner = false; a.canCalAll = false; } a.ver = (a.ver || 1) + 1; items.push({ t: 'akun', text: 'Ubah jenis akun ' + a.name + ' jadi ' + (a.type === 'mitra' ? 'mitra' : 'admin') }); }
  if ('wa' in b) {
    const raw = String(b.wa || '').trim(), wa = raw ? normWa(raw) : '';
    if (raw && !wa) return json({ error: 'No. WA nggak valid. Contoh: 081234567890' }, 400);
    if (wa !== (a.wa || '')) { if (wa) a.wa = wa; else delete a.wa; items.push({ t: 'akun', text: (wa ? 'Isi no. WA notifikasi ' : 'Hapus no. WA notifikasi ') + a.name }); }
  }
  await saveAdmins(env, list);
  await addLog(env, user, items);
  return json({ ok: true });
}
