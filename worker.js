// Pintu masuk Cloudflare Worker: API + foto lewat sini, sisanya file statis di /public
import * as data from './functions/api/data.js';
import * as login from './functions/api/login.js';
import * as photo from './functions/api/photo.js';
import * as photoFile from './functions/photos/[name].js';
import * as admins from './functions/api/admins.js';
import * as log from './functions/api/log.js';
import * as priv from './functions/api/private.js';
import * as setor from './functions/api/setor.js';
import * as info from './functions/api/info.js';
import * as dupes from './functions/api/dupes.js';
import * as bot from './functions/api/bot.js';
import * as reminder from './functions/api/reminder.js';
import * as notif from './functions/api/notif.js';
import * as jadwalSync from './functions/api/jadwal-sync.js';
import * as reportWa from './functions/api/report-wa.js';
import * as waGrup from './functions/api/wa-grup.js';
import * as backupApi from './functions/api/backup.js';
import { syncJadwal } from './lib/jadwal.js';
import { picuSheet } from './lib/sheet.js';
import { cleanRejectedPhotos } from './lib/cleanup.js';
import { runReminders } from './lib/reminder.js';
import { runNotif } from './lib/notif.js';
import { runReportWa } from './lib/report.js';
import { backupToDrive, backupFotoBatch } from './lib/backup.js';
import { picuTertunda, picuJadwal } from './lib/picu.js';
import { handleSeo, loadSite, homeSeoBlock, homeHero, HOME_LD, homeTitle, homeDesc } from './lib/seo.js';


const HF_OK = /^\/hf\/Xenova\/clip-vit-base-patch32\/resolve\/main\/[A-Za-z0-9_./-]+$/;
async function hfProxy(request, url, ctx) {
  if (!HF_OK.test(url.pathname) || url.pathname.includes('..')) return new Response('Not found', { status: 404 });
  const cache = caches.default, key = new Request(url.origin + url.pathname);
  let res = await cache.match(key);
  if (res) return res;
  const up = await fetch('https://huggingface.co' + url.pathname.slice(3), { redirect: 'follow' });
  if (!up.ok) return new Response('Model error ' + up.status, { status: up.status });
  res = new Response(up.body, { headers: { 'content-type': up.headers.get('content-type') || 'application/octet-stream', 'cache-control': 'public, max-age=2592000', 'access-control-allow-origin': '*' } });
  ctx.waitUntil(cache.put(key, res.clone()).catch(() => {}));
  return res;
}

const MITRA_BLOCK = `<!doctype html><html lang="id"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Halaman khusus tamu – PuncakGoVillas</title>
<style>body{margin:0;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#f6f3ec;color:#1d2b22;display:flex;min-height:100vh;align-items:center;justify-content:center;padding:20px;box-sizing:border-box}
.b{background:#fff;border:1px solid #e6e0d2;border-radius:20px;padding:28px;max-width:420px;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.06)}h1{font-size:22px;margin:12px 0 8px}p{color:#5d6b62;line-height:1.5}
a{display:block;margin-top:12px;padding:13px;border-radius:12px;background:#2c4a37;color:#fff;text-decoration:none;font-weight:700}</style></head>
<body><div class="b"><div style="font-size:42px">🔒</div><h1>Halaman khusus tamu</h1><p>Perangkat ini terdaftar dipakai akun <b>mitra / broker</b> PuncakGoVillas, jadi katalog villa di halaman tamu nggak bisa dibuka di sini.</p><a href="/admin">Buka halaman mitra</a></div></body></html>`;

const ROUTES = { '/api/jadwal-sync': jadwalSync, '/api/wa-grup': waGrup, '/api/report-wa': reportWa, '/api/backup': backupApi, '/api/data': data, '/api/login': login, '/api/photo': photo, '/api/admins': admins, '/api/log': log, '/api/private': priv, '/api/setor': setor, '/api/info': info, '/api/dupes': dupes, '/api/reminder': reminder, '/api/notif': notif,
  // Karyawan AI (robot PDF villa), login pakai header x-bot-key
  '/api/bot/photo': { onRequestPost: bot.photoPost }, '/api/bot/mitra': { onRequestGet: bot.mitraGet }, '/api/bot/lapor': { onRequestPost: bot.laporPost }, '/api/bot/backup': { onRequestGet: bot.backupGet, onRequestPost: bot.backupPost }, '/api/bot/info': { onRequestGet: bot.infoGet, onRequestPost: bot.infoPost }, '/api/bot/villa': { onRequestGet: bot.villaGet, onRequestPost: bot.villaPost, onRequestPut: bot.villaPut } };

function pick(mod, method) {
  const name = 'onRequest' + method.charAt(0) + method.slice(1).toLowerCase();
  return mod[name];
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    // www -> tanpa www, http -> https (biar Google cuma index 1 versi alamat)
    if (url.hostname === 'www.puncakgovillas.com' || (url.protocol === 'http:' && url.hostname === 'puncakgovillas.com' && (request.method === 'GET' || request.method === 'HEAD'))) {
      url.hostname = 'puncakgovillas.com';
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    const mod = ROUTES[url.pathname];
    if (mod) {
      const fn = pick(mod, request.method);
      if (!fn) return new Response('Method not allowed', { status: 405 });
      return fn({ request, env, ctx, params: {} });
    }
    // Proxy model AI pemilih foto (biar nggak keblokir/CORS di HP/laptop admin), di-cache di Cloudflare
    if (request.method === 'GET' && url.pathname.startsWith('/hf/')) return hfProxy(request, url, ctx);
    const m = /^\/photos\/([^/]+)$/.exec(url.pathname);
    if (m && request.method === 'GET') {
      return photoFile.onRequestGet({ request, env, ctx, params: { name: m[1] } });
    }
    // Perangkat yang pernah login akun mitra (cookie pgv_m) nggak boleh buka katalog tamu
    if (request.method === 'GET' && /(^|;\s*)pgv_m=1/.test(request.headers.get('cookie') || '') && (url.pathname === '/' || /^\/(villa(\/[^/]*|-[a-z0-9-]+)?|sewa-villa-[a-z0-9-]+|panduan-booking|harga-sewa-villa-puncak)\/?$/.test(url.pathname))) {
      return new Response(MITRA_BLOCK, { status: 403, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store' } });
    }
    // Halaman buat Google: detail villa, per area, per kategori, sitemap, robots
    if (request.method === 'GET' && /^\/(villa(\/[^/]*|-[a-z0-9-]+)?|sewa-villa-[a-z0-9-]+|panduan-booking|harga-sewa-villa-puncak|sitemap\.xml|robots\.txt)\/?$/.test(url.pathname)) {
      try { const r = await handleSeo(request, env); if (r) return r; } catch (e) { console.error('seo', e); }
    }
    // /admin: manifest aplikasi "PGV Admin" langsung dari server (iPhone ambil manifest sebelum script jalan)
    if (request.method === 'GET' && /^\/admin\/?$/.test(url.pathname)) {
      const res = await env.ASSETS.fetch(new Request(url.origin + '/', request));
      let html = await res.text();
      html = html.replace('href="/manifest.webmanifest"', 'href="/admin.webmanifest"').replace('content="PuncakGoVillas">', 'content="PGV Admin">')
        .replace(/<title>[^<]*<\/title>/, '<title>PGV Admin</title>');
      return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
    }
    // Halaman utama: tempel daftar area & kategori (teks + link) biar kebaca Google
    if (request.method === 'GET' && url.pathname === '/') {
      const res = await env.ASSETS.fetch(request);
      try {
        const site = await loadSite(env);
        let html = await res.text();
        const at = (t) => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
        html = html.replace(/<title>[^<]*<\/title>/, '<title>' + at(homeTitle(site)) + '</title>')
          .replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="' + at(homeDesc(site)) + '">');
        html = html.replace('</head>', '<link rel="canonical" href="https://puncakgovillas.com/">\n<script type="application/ld+json">' + JSON.stringify(HOME_LD(site)).replace(/</g, '\\u003c') + '</script>\n</head>')
          .replace('<div id="app"></div>', () => '<div id="app">' + homeHero(site) + '</div>')
          .replace('</body>', () => homeSeoBlock(site) + '\n</body>');
        return new Response(html, { status: res.status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=120' } });
      } catch (e) { console.error('home seo', e); return res; }
    }
    return env.ASSETS.fetch(request);
  },
  // Cron (lihat wrangler.toml): harian 03:00 WIB = bersihin foto villa yang udah lama ditolak + cadangan ke Google Drive; tiap 10 menit = pengingat WA jadwal ke mitra + tarik jadwal dari Pembukuan + cicil cadangan foto ke Drive
  async scheduled(event, env, ctx) {
    if (!env.BUCKET) return;
    if (event.cron === '*/10 * * * *') {
      ctx.waitUntil(runReminders(env, { origin: 'https://puncakgovillas.com' }).catch((e) => console.error('reminder', e)));
      if (env.PEMBUKUAN && env.JADWAL_KEY) ctx.waitUntil(syncJadwal(env).catch((e) => console.error('jadwal sync', e)));
      // tanda terisi yang ditulis langsung di Google Sheet jadwal
      ctx.waitUntil(picuSheet(env).catch((e) => console.error('gsheet sync', e)));
      ctx.waitUntil(backupFotoBatch(env).catch((e) => console.error('backup foto', e)));
      // pengingat WA report kerja harian ke karyawan (jam & daftar orangnya diatur di Pembukuan)
      ctx.waitUntil(runReportWa(env).catch((e) => console.error('report wa', e)));
      ctx.waitUntil(runNotif(env).catch((e) => console.error('notif', e)));
      ctx.waitUntil(picuTertunda(env).catch((e) => console.error('picu robot', e)));
      ctx.waitUntil(picuJadwal(env).catch((e) => console.error('picu jadwal', e)));
    }
    else {
      ctx.waitUntil(cleanRejectedPhotos(env));
      ctx.waitUntil(backupToDrive(env).catch((e) => console.error('backup', e)));
    }
  },
};
