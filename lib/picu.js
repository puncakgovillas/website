// Picu robot "villa dari aplikasi" (GitHub Actions aplikasi.yml di repo karyawan-ai-konten) biar backup Drive + PDF
// jalan begitu villa disimpan, nggak nunggu jadwal GitHub (yang suka telat berjam-jam).
// Butuh secret GH_TOKEN di Cloudflare: fine-grained token GitHub, repo karyawan-ai-konten, izin "Actions: Read and write".
// Belum diisi = diem aja (robot tetap jalan dari jadwal GitHub).
// Alur: simpan villa -> langsung dispatch (maks 1x / 3 menit). Kalau kena jeda / gagal -> ditandai, dicoba lagi di cron 10 menit.
const KEY = 'robot-pdf.json';
const JEDA = 3 * 60 * 1000;
const URL_DISPATCH = 'https://api.github.com/repos/puncakgovillas/karyawan-ai-konten/actions/workflows/aplikasi.yml/dispatches';

async function baca(env) {
  const o = await env.BUCKET.get(KEY);
  return o ? await o.json().catch(() => ({})) : {};
}

async function dispatch(env) {
  const r = await fetch(URL_DISPATCH, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + env.GH_TOKEN,
      accept: 'application/vnd.github+json',
      'user-agent': 'puncakgovillas-worker',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ ref: 'main' }),
    signal: AbortSignal.timeout(8000),
  });
  if (r.status !== 204) throw new Error('GitHub ' + r.status + ' ' + (await r.text()).slice(0, 200));
}

// Dipanggil abis villa disimpan (PUT /api/data, villa berubah).
export async function picuRobot(env) {
  if (!env.GH_TOKEN || !env.BUCKET) return;
  const s = await baca(env);
  const now = Date.now();
  if (s.at && now - s.at < JEDA) {
    await env.BUCKET.put(KEY, JSON.stringify({ ...s, perlu: true }));
    return;
  }
  try {
    await dispatch(env);
    await env.BUCKET.put(KEY, JSON.stringify({ at: now, perlu: false }));
  } catch (e) {
    await env.BUCKET.put(KEY, JSON.stringify({ ...s, perlu: true, error: String(e).slice(0, 200) }));
  }
}

// Cron tiap 10 menit: kalau ada simpanan yang belum kepicu, picu sekarang.
export async function picuTertunda(env) {
  if (!env.GH_TOKEN || !env.BUCKET) return;
  const s = await baca(env);
  if (!s.perlu) return;
  try {
    await dispatch(env);
    await env.BUCKET.put(KEY, JSON.stringify({ at: Date.now(), perlu: false }));
  } catch (e) {
    await env.BUCKET.put(KEY, JSON.stringify({ ...s, error: String(e).slice(0, 200) }));
  }
}
