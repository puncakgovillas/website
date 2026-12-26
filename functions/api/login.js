import { json } from '../../lib/lib.js';
import { login, makeToken, currentUser, getAdmins, saveAdmins, hashPassword } from '../../lib/auth.js';
import { addLog } from '../../lib/log.js';

// POST /api/login  { name, password } -> { token, name, role }
export async function onRequestPost({ request, env }) {
  if (!env.ADMIN_PASSWORD) return json({ error: 'ADMIN_PASSWORD belum diatur di Cloudflare.' }, 500);
  let b = {};
  try { b = await request.json(); } catch {}
  const u = await login(env, b.name, b.password);
  if (!u) {
    await new Promise((r) => setTimeout(r, 800)); // perlambat tebak-tebakan password
    return json({ error: 'Nama atau password salah.' }, 401);
  }
  return json({ token: await makeToken(env, u), id: u.id, name: u.name, role: u.role, canSeeOwner: !!u.canSeeOwner, canCalAll: !!u.canCalAll });
}

// GET /api/login -> siapa yang lagi login
export async function onRequestGet({ request, env }) {
  const u = await currentUser(request, env);
  if (!u) return json({ error: 'Sesi habis, silakan login lagi.' }, 401);
  return json(u);
}

// PUT /api/login { oldPassword, newPassword } -> admin/mitra ganti password sendiri (pemilik pakai ADMIN_PASSWORD di Cloudflare)
export async function onRequestPut({ request, env }) {
  const u = await currentUser(request, env);
  if (!u) return json({ error: 'Sesi habis, silakan login lagi.' }, 401);
  if (u.role === 'owner') return json({ error: 'Password pemilik diganti lewat Cloudflare (ADMIN_PASSWORD).' }, 400);
  let b = {};
  try { b = await request.json(); } catch {}
  const oldPw = String(b.oldPassword || ''), newPw = String(b.newPassword || '');
  if (newPw.length < 6) return json({ error: 'Password baru minimal 6 karakter.' }, 400);
  const list = await getAdmins(env);
  const a = list.find((x) => x.id === u.id);
  if (!a) return json({ error: 'Akun nggak ketemu.' }, 404);
  if ((await hashPassword(oldPw, a.salt)) !== a.hash) { await new Promise((r) => setTimeout(r, 800)); return json({ error: 'Password lama salah.' }, 400); }
  a.salt = crypto.randomUUID(); a.hash = await hashPassword(newPw, a.salt); a.ver = (a.ver || 1) + 1;
  await saveAdmins(env, list);
  await addLog(env, u, [{ t: 'akun', text: a.name + ' ganti password sendiri' }]);
  const role = a.type === 'mitra' ? 'mitra' : 'staff';
  return json({ ok: true, token: await makeToken(env, { id: a.id, name: a.name, role, ver: a.ver, canSeeOwner: role === 'staff' && !!a.canSeeOwner }) });
}
