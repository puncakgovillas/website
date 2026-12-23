# Backup & restore semua sistem PuncakGoVillas

Dokumen ini isinya: semua yang udah dibangun, datanya disimpan di mana, dicadangin ke mana, dan cara balikinnya kalau
website kena hack, data kehapus, atau akun Cloudflare hilang. Simpan salinan dokumen ini juga di luar GitHub (PC / Drive).

## 1. Peta sistem

| Sistem | Kode (GitHub, private) | Jalan di | Data utamanya |
|---|---|---|---|
| Website puncakgovillas.com + /admin | `puncakgovillas/website` | Cloudflare Worker `website` | R2 bucket `puncakgovillas-data` |
| Pembukuan pembukuan.puncakgovillas.com | `puncakgovillas/pembukuan-villa` | Cloudflare Worker `pembukuan-villa` | D1 database `pembukuan` (id 6493d622-…) |
| Bot konten, iklan, Shorts, publisher (konten.puncakgovillas.com) | `puncakgovillas/karyawan-ai-konten` | Cloudflare Worker `karyawan-ai-konten` | KV `KONTEN_KV` (token Google/TikTok/YouTube, draft) + Google Drive |
| Robot PDF villa, editor video, perintah dari chat | `karyawan-ai-konten` (folder `pdfvilla/`, `editor/`, `.github/workflows/`) | GitHub Actions + scheduled task Claude | Google Drive (foto villa, hasil PDF) |
| Foto & video mentah, hasil PDF, konten | – | Google Drive akun PGV | Google sendiri (punya Sampah 30 hari + riwayat versi) |

Cloudflare juga yang pegang **DNS domain** puncakgovillas.com. Kalau akun Cloudflare diambil orang, domain ikut terancam → paling penting dijaga (lihat bagian 5).

## 2. Isi data yang dicadangin

### Website (R2 `puncakgovillas-data`)
| File di R2 | Isinya | Rahasia? |
|---|---|---|
| `data.json` | semua villa (nama, harga, fasilitas, daftar foto, status, pengelola), tanggal terisi, high season, tanggal merah, pengaturan, FAQ, promo | publik |
| `private.json` | nama & no. HP pemilik villa | **RAHASIA** |
| `setor.json` | harga setor per villa | **RAHASIA** |
| `info.json` | info admin (harga nego, wifi, penjaga) + aturan umum | **RAHASIA** |
| `admins.json` | akun admin/staff/mitra + hash password (PBKDF2) | **RAHASIA** |
| `reminders.json` | status pengingat WA jadwal ke mitra | – |
| `log/YYYY-MM.json` | riwayat siapa ngubah apa | – |
| `photos/*.jpg` | semua foto villa (±4.400 file) | publik |
| `backups/*.json` | versi lama `data.json` tiap simpan (cadangan bawaan, tapi masih di Cloudflare yang sama) | – |

### Pembukuan (D1 `pembukuan`)
| Tabel | Isinya |
|---|---|
| `docs` | booking/penjualan (kode PGV-…), pengeluaran, petty cash, stok & mutasi, staf, absen, meta (daftar villa) |
| `users` | akun login pembukuan + hash password |
| `vers`, `seq` | nomor versi & nomor urut kode booking |
| `fotos` | foto absen staf (nggak ikut backup harian karena gede; ambil manual pakai `?fotos=1`) |

Jadwal booking juga udah otomatis ke-sinkron ke Google Sheet (Apps Script `SHEET_SYNC_URL`), jadi ada salinan kedua.

## 3. Backup otomatis (jalan sendiri, nggak perlu diapa-apain)

- **Tiap hari 03:00 WIB** (cron Worker website, `lib/backup.js`): `data.json`, `private.json`, `setor.json`, `info.json`, `admins.json`,
  `reminders.json`, log bulan ini, daftar semua foto, dan **seluruh database Pembukuan** dikirim ke
  **Google Drive akun PGV → My Drive / `Backup PGV` / `<tanggal>`**.
  Disimpan 30 hari terakhir + tiap tanggal 1 disimpan selamanya (cadangan bulanan). Folder lama masuk Sampah Drive.
- **Tiap 10 menit**: 5 foto villa yang belum pernah dicadangin disalin ke `Backup PGV/foto` (±720 foto/hari; semua foto lama
  kelar ±6 hari setelah aktif, habis itu cuma foto baru). Catatan foto yang udah: R2 `backup-foto.json`.
- Kalau ada yang gagal, bot konten lapor ke grup Telegram Kantor PGV. Status terakhir disimpan di KV `backup:terakhir`.
- Jalanin manual kapan aja: `POST https://puncakgovillas.com/api/bot/backup` (header `x-bot-key`) — Claude bisa.
- Ambil satu file mentah: `GET /api/bot/backup?f=data|private|setor|info|admins|reminders|log-2026-12|foto` (x-bot-key),
  pembukuan: `GET https://pembukuan.puncakgovillas.com/agent/backup` (Bearer AGENT_TOKEN).

**Folder `Backup PGV` di Drive isinya data rahasia (no. HP pemilik, harga setor, hash password). Jangan dibagikan ke siapa pun.**

Lapis kedua yang disarankan: sebulan sekali download folder `Backup PGV/<tanggal 1>` ke hardisk/flashdisk (E:\Kantor PGV\Backup).

## 4. Yang NGGAK bisa dicadangin otomatis: secret / token

Nilai secret cuma ada di Cloudflare (nggak bisa dibaca balik). **Catat nilainya di password manager** (Bitwarden/Google Password Manager),
biar kalau bikin ulang Worker tinggal isi lagi. Daftar namanya:

- Worker `website`: `ADMIN_PASSWORD`, `BOT_KEY`, `JADWAL_KEY`, `FONNTE_TOKEN`
- Worker `pembukuan-villa`: `JADWAL_KEY` (harus sama dengan website), `AGENT_TOKEN`, `TG_BOT_TOKEN`, `TG_WEBHOOK_SECRET`, `TG_ALLOWED_CHATS`, `TG_ALLOWED_USERS`, `ANTHROPIC_API_KEY`
- Worker `karyawan-ai-konten`: `EDITOR_KEY`, `GOOGLE_CLIENT_SECRET`, `TG_BOT_TOKEN`, `TG_WEBHOOK_SECRET`, `TG_ALLOWED_CHATS`, `TG_ALLOWED_USERS`,
  `META_TOKEN`, `META_ADS_TOKEN`, `META_AD_ACCOUNT`, `THREADS_TOKEN`, `TIKTOK_CLIENT_SECRET`, `IKLAN_CHAT`, `ANTHROPIC_API_KEY`
- GitHub repo `karyawan-ai-konten` → Settings → Secrets: `EDITOR_KEY`, `REMOTION_LICENSE_KEY`
- Project settings Claude → Network secrets: host `puncakgovillas.com` (x-bot-key = BOT_KEY), `pembukuan.puncakgovillas.com` (Bearer AGENT_TOKEN)
- Token login Google Drive/YouTube/TikTok ada di KV — nggak perlu dicatat, cukup login ulang: `/sambungdrive`, `/sambungyoutube`, `/sambungtiktok`.

## 5. Cara restore

Semua perintah `npx wrangler …` dijalanin di folder repo yang bersangkutan, setelah `npx wrangler login` (akun Cloudflare).
Atau minta Claude: "restore website dari backup tanggal X".

### A. Website di-deface / data villa dirusak (akun masih aman)
1. Ganti dulu `ADMIN_PASSWORD` + `BOT_KEY` di Cloudflare, cek tab Riwayat siapa yang ngubah, hapus akun admin yang aneh.
2. Paling cepat: ambil versi sebelum rusak dari R2 `backups/<jam>.json` (Cloudflare → R2 → puncakgovillas-data → backups), atau dari Drive `Backup PGV/<tanggal>/website-data.json`.
3. `npx wrangler r2 object put puncakgovillas-data/data.json --file website-data.json --content-type application/json --remote`
4. Sama untuk `private.json`, `setor.json`, `info.json`, `admins.json` kalau ikut rusak.
5. Kode website diubah orang? Kode asli ada di GitHub → Workers & Pages → website → Deployments → rollback ke deploy lama, atau push ulang `main`.

### B. Akun Cloudflare hilang total / Worker & R2 kehapus
1. Bikin akun Cloudflare baru, pindahin domain puncakgovillas.com (ganti nameserver di registrar domain).
2. Bikin R2 bucket `puncakgovillas-data`, D1 database `pembukuan` (ganti `database_id` di `pembukuan-villa/wrangler.toml`), KV buat konten (ganti id di `karyawan-ai-konten/wrangler.toml`).
3. Sambungin 3 repo GitHub ke Workers Builds (deploy otomatis dari `main`), isi semua secret dari bagian 4.
4. Data website: upload file `website-*.json` dari Drive pakai perintah A.3 (nama di R2 tanpa awalan `website-`; `website-log-2026-12.json` → `log/2026-12.json`).
5. Foto: download folder `Backup PGV/foto` dari Drive, lalu tiap file:
   `npx wrangler r2 object put puncakgovillas-data/photos/<nama> --file <nama> --remote` (Claude bisa bikinin skrip loop-nya).
6. Pembukuan: lihat C.
7. Bot: login ulang `/sambungdrive`, `/sambungyoutube`, `/sambungtiktok`; pasang webhook Telegram `GET /tg/setup?key=<TG_WEBHOOK_SECRET>` di dua bot.

### C. Data pembukuan rusak / kehapus
- Kejadiannya < 7 hari lalu (akun masih ada): D1 Time Travel, balik ke jam tertentu:
  `npx wrangler d1 time-travel restore pembukuan --timestamp=2026-12-20T10:00:00+07:00`
- Lebih lama / database baru: ambil `Backup PGV/<tanggal>/pembukuan.json` dari Drive, lalu di repo `pembukuan-villa`:
  `python tools/restore_backup.py pembukuan.json > restore.sql` → `npx wrangler d1 execute pembukuan --remote --file restore.sql`
  (isi tabel diganti total dengan isi cadangan; transaksi setelah tanggal cadangan harus diinput ulang).

### D. GitHub hilang
Kode juga ada di Cloudflare (deploy terakhir) dan salinan di PC (`git clone` ketiga repo ke E:\Kantor PGV\kode, update sebulan sekali).

Perintah siap-copy buat AI baru: lihat PERINTAH-RESTORE.md.

## 6. Pencegahan (lebih penting dari restore)
1. **2FA (verifikasi 2 langkah)** di: Cloudflare, GitHub, Google akun PGV & bujilshop, Meta Business, TikTok, Fonnte.
2. Password `ADMIN_PASSWORD` panjang & unik, jangan sama dengan password lain; akun admin staf/mitra yang udah nggak kerja langsung dihapus.
3. Jangan kirim token/password lewat chat WA/Telegram.
4. Email pemulihan Cloudflare & GitHub harus email yang aktif dan ber-2FA.
