// Picu robot "villa dari aplikasi" (GitHub Actions aplikasi.yml di repo karyawan-ai-konten) biar backup Drive + PDF
// jalan begitu villa disimpan, nggak nunggu jadwal GitHub (yang suka telat berjam-jam).
// Butuh secret GH_TOKEN di Cloudflare: fine-grained token GitHub, repo karyawan-ai-konten, izin "Actions: Read and write".
// Belum diisi = diem aja (robot tetap jalan dari jadwal GitHub).
// Alur: simpan villa -> langsung dispatch (maks 1x / 3 menit). Kalau kena jeda / gagal -> ditandai, dicoba lagi di cron 10 menit.
const KEY = 'robot-pdf.json';
const JEDA = 3 * 60 * 1000;
const WF = 'https://api.github.com/repos/puncakgovillas/karyawan-ai-konten/actions/workflows/';
const URL_DISPATCH = WF + 'aplikasi.yml/dispatches';

async function baca(env) {
  const o = await env.BUCKET.get(KEY);
  return o ? await o.json().catch(() => ({})) : {};
}

async function dispatch(env, url = URL_DISPATCH) {
  const r = await fetch(url, {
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

// Cadangan jadwal GitHub (cron GitHub sering telat berjam-jam sejak Des 2026): tiap cron 10 menit website,
// robot yang udah lewat jatahnya dinyalain lewat dispatch. Kalau jadwal GitHub-nya jalan juga, nggak apa-apa
// (workflow-nya punya concurrency group, paling jalan dobel sekali).
const JADWAL_KEY = 'robot-jadwal.json';
const JADWAL = [
  { wf: 'editor.yml', tiap: 2 * 3600e3 },      // Editor konten otomatis (jadwal GitHub "15 */2 * * *")
  { wf: 'pindah-done.yml', tiap: 3600e3 },     // Robot antrian PDF + pindahin folder ke Done (jadwal GitHub ":45")
];
export async function picuJadwal(env, now = Date.now()) {
  if (!env.GH_TOKEN || !env.BUCKET) return;
  const o = await env.BUCKET.get(JADWAL_KEY);
  const s = o ? await o.json().catch(() => ({})) : {};
  let ubah = false;
  for (const j of JADWAL) {
    const t = s[j.wf] || {};
    if (t.at && now - t.at < j.tiap - 5 * 60e3) continue;
    try { await dispatch(env, WF + j.wf + '/dispatches'); s[j.wf] = { at: now }; }
    catch (e) { s[j.wf] = { ...t, error: String(e).slice(0, 200), gagalAt: now }; }
    ubah = true;
  }
  if (ubah) await env.BUCKET.put(JADWAL_KEY, JSON.stringify(s));
}
