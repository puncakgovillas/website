# PuncakGoVillas – website cari villa

Website: https://puncakgovillas.com · Admin: https://puncakgovillas.com/admin

- `public/` – halaman (HTML, CSS, JS, gambar)
- `functions/` – API di Cloudflare Worker (`worker.js`)
  - `GET /api/data` data villa (publik) · `PUT /api/data` simpan (admin, header `x-admin-key`)
  - `POST/GET/DELETE /api/photo` upload, daftar, hapus foto (admin)
  - `GET /photos/<file>` foto dari R2
- `lib/seed.js` – data awal, dipakai kalau `data.json` di R2 belum ada

Setting di Cloudflare Workers:
- R2 binding `BUCKET` → bucket `puncakgovillas-data` (sudah di `wrangler.toml`)
- Environment variable (secret) `ADMIN_PASSWORD`

Setiap simpan, versi lama dicadangkan ke `backups/` di R2.

Deploy otomatis dari branch `main` lewat Cloudflare Workers Builds.

## Link buat dikirim ke tamu
- Semua villa kosong & muat: `/?ci=2027-01-09&co=2027-01-10&g=25` (tanggal + jumlah orang langsung keisi, hasil langsung tampil).
- Saring fasilitas: tambah `&f=billiard` (bisa juga `kolam`, `karaoke`; gabung pakai koma = semuanya harus ada). Dibaca dari daftar fasilitas villa (`FAC` di app.js).
- Villa pilihan admin: `/?pilih=id1,id2&ci=...&co=...&g=...` (maks 30 villa).

## Akun admin
- Pemilik masuk dengan nama bebas + `ADMIN_PASSWORD`.
- Admin staf dibuat pemilik di Pengaturan → Akun admin (disimpan di R2 `admins.json`, password di-hash PBKDF2).
- Tiap simpan dicatat di R2 `log/YYYY-MM.json` (siapa, kapan, apa yang berubah) → tab Riwayat (khusus pemilik).

## Kontak pemilik villa (rahasia)
- Disimpan terpisah di R2 `private.json`, lewat `GET/PUT /api/private`. Nggak pernah masuk `data.json`/website publik (`PUT /api/data` juga membuang field owner*).
- Yang bisa lihat: pemilik + admin yang dicentang "lihat kontak pemilik" (Pengaturan → Akun admin).

## Akun mitra (pemilik villa)
- Jenis akun `mitra` cuma bisa lihat & atur villa dengan `ownerAcc` = id akunnya (villa yang dia tambah, atau yang ditugasin pemilik lewat Edit villa).
- Server (`mergeMitra` di `functions/api/data.js`) yang maksa batasan ini: perubahan mitra ke villa lain, pengaturan, high season diabaikan.
- Mitra cuma bisa isi & lihat kontak pemilik villanya sendiri; nggak bisa akses riwayat, daftar/hapus foto, dan akun.
- Simpan bentrok (409) digabung otomatis di browser (merge 3 arah) lalu dicoba sekali lagi.

## Verifikasi villa dari mitra/broker (anti dobel)
- Villa **baru** yang diinput akun mitra otomatis `status: "pending"` (diatur server, mitra nggak bisa ubah) dan nggak tampil ke tamu.
- Mitra wajib isi no. HP pemilik buat villa baru.
- `GET /api/dupes`: admin dapat daftar villa pending + villa lain yang mirip (no. HP pemilik sama, nama sama/mirip, lokasi & kamar sama). Mitra cuma dapat tanda "kemungkinan dobel" buat villanya sendiri.
- Tab **Verifikasi** di admin: Setujui / Bukan dobel (disimpan di `notDup`) / Tolak (status `rejected`, villa nggak dihapus).
- `createdBy` / `createdAt` diisi server pas villa pertama kali dibuat → dasar aturan komisi "yang input duluan".
- Villa lama (sebelum fitur ini) nggak ikut dicek.
- Villa yang ditolak: fotonya dihapus otomatis 30 hari setelah ditolak (Cron Trigger harian `0 20 * * *` = 03:00 WIB, `lib/cleanup.js`). Data teks tetap disimpan. Admin juga bisa klik **Hapus permanen** buat langsung buang villa + fotonya.

## Jenis harga per malam
Urutan: high season (rentang di admin) > Natal (malam 24 & 25 Des = weekend) > Sabtu = weekend > Jumat / malam sebelum tanggal merah (Min–Kam) = semi weekend > weekday.
Harga semi weekend diisi per villa (`priceSemi`); kalau kosong pakai rata-rata weekday & weekend (dibulatkan 50rb).
Tanggal merah disimpan di `holidays` ([{date,label}]), default libur nasional SKB 3 Menteri 2027 (`DEF_HOL` di app.js).

## Halaman SEO (dirender server, `lib/seo.js`)
- `/villa` semua villa · `/villa/<slug>` detail villa · `/sewa-villa-<area>` per area · `/villa-kolam-renang-puncak`, `/villa-rombongan-puncak`, `/villa-karaoke-puncak`, `/villa-murah-puncak`
- `/sitemap.xml`, `/robots.txt`; halaman utama ditempel blok link area/kategori + JSON-LD.
- Slug dihitung dari nama villa (urut id). Fungsi `slugify`/`villaSlug` di app.js harus sama dengan lib/seo.js.

## Upload massal (folder / PDF)
Tombol **Upload Folder / PDF** di tab Villa (admin & staff). Folder: subfolder per villa (nama subfolder = nama villa), foto JPG/PNG diurutkan sesuai nama file, PDF di dalamnya dipakai buat data. PDF: nama dari nama file, foto = halaman-halaman PDF, data dari halaman terakhir. pdf.js di-host sendiri di `public/vendor/pdfjs` (Apache-2.0).

## Pengingat update jadwal
Tiap villa (yang tampil) dicatat kapan jadwalnya terakhir diupdate (`calAt`, `calBy`, dihitung server).
Dianggap update kalau tanggal terisi hari ini ke depan berubah, atau ada yang klik "Udah dicek, nggak ada perubahan".
Kalau lebih dari `settings.calDays` hari (default 6), muncul peringatan di atas halaman admin & di tab jadwal. Mitra cuma lihat villanya sendiri.

## Kalender harga, peraturan, FAQ, promo
- Halaman `/villa/<slug>` nampilin kalender harga 6 bulan (lib/pricing.js = hitungan harga versi server, harus sama dengan app.js), tanggal penuh, klik tanggal → WhatsApp, dan "jadwal terakhir diperbarui" (`calAt`).
- Peraturan: `settings.checkin`, `settings.checkout`, `settings.rules` (per baris) + `villa.rules`. FAQ & langkah booking: `settings.faq`, `settings.guide` (default di lib/content.js). Halaman `/panduan-booking` + FAQ di homepage (JSON-LD FAQPage).
- Diskon per villa: `disc` (%), `discFrom`, `discTo`. Banner promo: `settings.promo = {on,title,text,until}` dengan hitung mundur.

## Pengelola villa & batasan admin
- `villa.ownerAcc` = akun (admin/staff atau mitra) yang pegang villa. Pemilik bisa ganti langsung dari daftar villa.
- Akun admin (role `staff`) cuma bisa ngubah tanggal terisi villa yang `ownerAcc`-nya dia (dicek di server: `limitStaff` di functions/api/data.js) dan nggak bisa ganti pengelola. Sinkron dari Pembukuan cuma buat pemilik.

## Karyawan AI: PDF villa otomatis (`functions/api/bot.js`)
Robot yang ngecek folder Drive "Foto Villa dan Video Villa/1. Siap PDF", bikin PDF villa, lalu nambahin villanya ke website.
- Login pakai header `x-bot-key` = secret `BOT_KEY` di Cloudflare (min. 12 karakter, beda dari `ADMIN_PASSWORD`). Kalau `BOT_KEY` belum diisi, API ini mati.
- `POST /api/bot/lapor` `{text}` kirim laporan run ke grup Telegram Kantor PGV (lewat service binding `KONTEN` ke Worker `karyawan-ai-konten`) · `GET /api/bot/mitra` daftar nama akun mitra · `POST /api/bot/photo` upload foto · `GET /api/bot/villa?name=` cek villa udah ada · `POST /api/bot/villa` tambah villa baru · `PUT /api/bot/villa` `{id, photos?, spec?}` update villa yang udah ada: ganti foto (foto baru di Drive) dan/atau harga, kapasitas, fasilitas (`spec`, kalau doc spek di Drive berubah; skrip `--update --harga [--no-foto]`). Jadwal/status nggak disentuh, foto lama nggak dihapus, perubahan harga dicatat di Riwayat.
- Robot cuma bisa **nambah** villa baru (selalu `status: "pending"`, nggak tampil ke tamu → pemilik setujui di tab **Verifikasi**) dan **update foto, harga, kapasitas, fasilitas** villa yang udah ada (atas permintaan pemilik, 29 Nov: update lewat folder Drive "1. Siap PDF"). Nama yang udah ada ditolak (409). Nggak bisa hapus villa, ubah jadwal/status.
- Villa dari folder mitra di Drive: kirim `mitra` (nama akun mitra atau admin, awalan "Mitra"/"Admin" boleh ikut; skrip `--mitra Nival`) → villa baru langsung "Dikelola oleh" mitra itu. Pas ganti foto, mitra cuma dipasang kalau villanya belum dikelola siapa-siapa. Akun mitra belum ada → 404.

## Info Admin (rahasia)
Tab **Info Admin** di /admin: bahan buat bales tamu per villa (harga nego paling rendah, maps, penjaga, wifi, akses, parkir, survei, musik, IG, catatan) + aturan umum. Disimpan di R2 `info.json`, nggak pernah masuk data publik.
- `GET/PUT /api/info`: pemilik & admin (staff). Mitra ditolak (403). PUT cuma ganti field yang dikirim; `umum` diganti sekaligus satu daftar.
- `GET/POST /api/bot/info` (x-bot-key): baca semua / isi yang masih kosong aja (isian orang nggak ketimpa).

## Harga setor (rahasia)
`setor.json` di R2 (endpoint `/api/setor`): `setorWd`, `setorSemi`, `setorWe`, `setorHs`, `setorNote` per villa. Nggak pernah masuk data publik. Bisa dilihat/diubah pemilik, semua akun admin (staff), dan mitra (cuma villanya sendiri).

## Pengingat WhatsApp jadwal (mitra) via Fonnte
- Tiap 10 menit (Cron `*/10 * * * *`, `lib/reminder.js`) Worker cek semua villa yang **dipegang akun mitra** (`ownerAcc` = id mitra): diupload mitra sendiri, atau diupload Karyawan AI / admin lalu ditugaskan ke mitra (mitra yang bertanggung jawab ngisi jadwal). Dihitung belum diupdate kalau `calAt` nggak lebih baru dari waktu upload / penugasan (`assignedAt`, diisi server tiap `ownerAcc` berubah) dan nggak ada tanggal terisi dari hari ini ke depan. Villa ditolak / disembunyikan nggak ikut.
- Juga diingetin kalau jadwal villanya udah lebih dari `settings.calDays` hari (default 6) nggak diupdate, aturan yang sama dengan peringatan di halaman admin. Villa kayak gini ikut jatah 1 WA per hari (nggak bikin WA tambahan di hari yang sama).
- 1 jam setelah upload atau penugasan: kirim 1 WA ke mitra berisi daftar villa yang belum diupdate. Habis itu diulang tiap hari (maks 1 WA per mitra per ~23 jam) sampai semua villanya diupdate. Jam tenang 21.00-07.00 WIB (ditunda ke pagi).
- Nomor WA mitra diisi di Pengaturan -> Akun admin (kolom No. WhatsApp, bisa diubah kapan saja, tombol **Tes WA** buat ngetes). Disimpan di `admins.json` (field `phone`, format 62...).
- Butuh secret **`FONNTE_TOKEN`** (token device dari fonnte.com) di Cloudflare Workers -> Settings -> Variables and secrets. Tanpa token, fitur diam (nggak ngapa-ngapain).
- State terakhir kirim: R2 `reminders.json`. Tiap pengiriman dicatat di Riwayat sebagai "Sistem (otomatis)". Nggak mengubah `data.json`.
- `GET /api/reminder` (pemilik) = simulasi siapa yang bakal dikirimi sekarang (tanpa mengirim). `POST /api/reminder {test: idAkun}` = kirim WA tes.
- Villa lama yang sudah ditugasin ke mitra sebelum fitur ini (belum ada `assignedAt`) dihitung dari waktu upload; kalau belum pernah diupdate jadwalnya, mitra langsung dapat pengingat begitu token Fonnte dipasang.

## Picu robot PDF dari aplikasi (`lib/picu.js`)
Tiap villa disimpan/disetujui di /admin (aplikasi PGV Admin), website langsung nyalain GitHub Actions `aplikasi.yml` (repo karyawan-ai-konten): backup data mentah ke Drive folder mitra + PDF ke "hasil pdf puncakgovillas". Maks 1x / 3 menit; sisanya dicoba lagi di cron 10 menit. Status di R2 `robot-pdf.json`.
Butuh secret `GH_TOKEN` (fine-grained token GitHub, repo karyawan-ai-konten, izin Actions: Read and write). Kosong = fitur ini mati, robot cuma jalan dari jadwal GitHub.

## Notifikasi jadwal ke pemilik (`lib/notif.js`)
Cron tiap 10 menit (`*/10 * * * *`). Aturan:
1. Villa baru masuk → kabar ke pemilik.
2. 6 jam setelah masuk, jadwal belum pernah diisi / diklik "Udah dicek" → pengingat pertama.
3. Selanjutnya ikut aturan `settings.calDays` (default 6 hari): villa yang lewat batas diingetin tiap hari jam 09.00 WIB sampai diupdate (pemilik dapat rekap per mitra).
- Saluran: grup Telegram Kantor PGV (lewat Worker konten) + WhatsApp pemilik. WA ke mitra TETAP lewat `lib/reminder.js` di atas (notif.js nggak ngirim ke mitra, biar nggak dobel).
- WhatsApp lewat **Fonnte** (`FONNTE_TOKEN`). Tanpa token, notif cuma ke Telegram.
- No. WA pemilik: Pengaturan → 🔔 Notifikasi jadwal ke kamu (R2 `notif.json`, rahasia).
- Villa yang udah ada sebelum fitur nyala nggak dianggap "baru masuk" (`notif.json` → `startedAt`).
- Tab Tanggal Terisi: pilihan per mitra + panel "Status jadwal per mitra" (⚠️ lewat batas, 🆕 villa baru belum isi jadwal).

## Cadangan jadwal robot GitHub (`lib/picu.js` → `picuJadwal`)
Jadwal (cron) GitHub Actions di repo karyawan-ai-konten sering telat berjam-jam. Cron 10 menit website ikut nyalain `editor.yml` (tiap 2 jam) dan `pindah-done.yml` (tiap jam) lewat dispatch pakai secret `GH_TOKEN` yang sama. Status terakhir di R2 `robot-jadwal.json`.
