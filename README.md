# 🌸 ATRIA

Bot WhatsApp berbasis [Baileys](https://github.com/WhiskeySockets/Baileys) dengan TypeScript. Satu codebase untuk VPS Linux dan Termux.

> Baileys bukan klien resmi WhatsApp. Akun yang dipakai bot bisa diblokir, jadi pakai nomor cadangan.

## Status

| Fase | Isi | Status |
|---|---|---|
| 1 | Koneksi (QR / pairing code), sesi, reconnect, dashboard, command umum | ✅ Kode selesai. Tautan ke WhatsApp asli **belum diuji** |
| 2 | `.s`, `.sa` | ✅ Kode selesai, diuji dengan FFmpeg. Di WhatsApp asli **belum diuji** |
| 3 | `.ttdl`, `.fbdl`, `.igdl` | ⬜ Belum |
| 4 | Queue, rate limit, audit keamanan | ⬜ Belum |
| 5 | Script instalasi, PM2, systemd, backup sesi | ⬜ Belum |

Command: `.menu` `.help` `.ping` `.runtime` `.status` `.owner` `.s` `.sa`

## Stiker dan audio

| Kirim | Hasil |
|---|---|
| Gambar (JPG, PNG, WebP) dengan caption `.s`, atau balas dengan `.s` | Stiker 512×512, transparansi dipertahankan |
| Video / GIF dengan `.s` | Stiker animasi dari maksimal 6 detik pertama |
| Balas audio dengan `.sa` | Voice note (OGG/Opus), maksimal 10 menit |
| Balas audio dengan `.sa viz` | Stiker animasi gelombang dari 6 detik pertama |

- Pesan audio WhatsApp tidak bisa diberi caption, jadi untuk audio gunakan balasan (atau kirim sebagai dokumen dengan caption `.sa`).
- `.sa viz` menghasilkan stiker gambar, bukan stiker bersuara.
- Batas ukuran file `MAX_FILE_SIZE` (bawaan 16 MB). Pekerjaan bersamaan `MAX_CONCURRENT_JOBS` (bawaan 2), satu per pengguna. Di HP kecil, set ke 1.
- Media sekali lihat yang dibalas tidak diproses.
- Stiker animasi dan HEIC belum bisa dipakai sebagai input.

## Kebutuhan

- Node.js 22.13 atau lebih baru (tes lolos di Node 22, 24, dan 26)
- pnpm 11
- FFmpeg dengan libwebp dan libopus (untuk `.s` dan `.sa`). yt-dlp baru dipakai mulai Fase 3.

## VPS (Ubuntu / Debian)

Pasang Node.js LTS (24 atau 26) lewat [nvm](https://github.com/nvm-sh/nvm) atau [nodejs.org](https://nodejs.org/en/download), lalu:

```bash
sudo apt update && sudo apt install -y git ffmpeg
npm install -g pnpm@11
git clone https://github.com/Munzir32w/ATRIA.git && cd ATRIA
cp .env.example .env && nano .env
pnpm install --frozen-lockfile
pnpm build
pnpm start          # jalankan di terminal dulu untuk menautkan WhatsApp
```

Setelah tertaut, tekan Ctrl+C lalu jalankan di background:

```bash
npm install -g pm2
pm2 start dist/index.js --name atria --stop-exit-codes 78
pm2 save && pm2 startup
pm2 logs atria      # lihat log
pm2 restart atria   # restart
pm2 stop atria      # berhenti
```

Kode keluar `78` artinya butuh tindakan manual (logout, sesi dipakai proses lain, QR tidak dipindai), jadi PM2 tidak diminta mengulang.

## Termux (Android)

Pakai Termux dari [F-Droid](https://f-droid.org/packages/com.termux/) atau GitHub.

```bash
pkg update && pkg upgrade
pkg install nodejs-lts git ffmpeg python-yt-dlp tmux
npm install -g pnpm@11
cd ~                 # jangan di /sdcard: tidak mendukung symlink
git clone https://github.com/Munzir32w/ATRIA.git && cd ATRIA
cp .env.example .env && nano .env
pnpm install --frozen-lockfile
pnpm build
```

`termux-setup-storage` hanya perlu kalau mau mengakses file di penyimpanan HP. ATRIA tidak memerlukannya.

Jalankan di dalam tmux supaya tetap hidup saat Termux ditinggal:

```bash
termux-wake-lock
tmux new -s atria
pnpm start
```

- Tinggalkan sesi: `Ctrl+b` lalu `d`. Kembali: `tmux attach -t atria`
- Berhenti: `Ctrl+C`. Restart: `Ctrl+C` lalu `pnpm start`
- Matikan optimasi baterai untuk Termux. Android 12+ kadang tetap mematikan proses latar belakang.
- Pairing code lebih praktis kalau bot dan WhatsApp ada di HP yang sama (QR tidak bisa dipindai dari layar sendiri).

## Menautkan WhatsApp

Saat pertama dijalankan, pilih:

1. **QR Code** — di HP: Perangkat Tertaut → Tautkan perangkat → pindai. QR berganti otomatis.
2. **Pairing Code** — masukkan nomor (contoh `6281234567890`), lalu di HP pilih "Tautkan dengan nomor telepon saja" dan ketik kodenya.

Sesi disimpan di `sessions/` dan dipakai lagi setelah restart. **Folder itu setara akses penuh ke akun WhatsApp**: jangan dibagikan atau di-commit.

## Konfigurasi

Lihat `.env.example`. `PREFIX` sengaja hanya dibaca dari file `.env` karena Termux sudah punya variabel `$PREFIX`.

Perintah yang dikirim dari nomor yang ditautkan sendiri juga diproses (dianggap owner), jadi bisa diuji dengan satu nomor.

Database ada di `data/atria.db` (statistik, command aktif/nonaktif, dan override konfigurasi):

```bash
sqlite3 data/atria.db "UPDATE commands SET enabled=0 WHERE name='owner'"
sqlite3 data/atria.db "INSERT OR REPLACE INTO settings VALUES ('PREFIX','!')"   # berlaku setelah restart
```

## Pengembangan

```bash
pnpm test              # semua tes
pnpm test:unit
pnpm test:integration  # sesi di disk, reconnect ke server lokal, konversi FFmpeg
pnpm typecheck
```

Tes tidak menghubungi WhatsApp. Lolos tes **bukan** bukti QR, pairing code, balas pesan, dan kirim stiker berjalan di akun asli. Tes media dilewati kalau FFmpeg tidak terpasang.

```
src/
  core/       bot, koneksi, auth, login, event pesan, lifecycle
  commands/   registry, parser, command umum dan stiker
  services/   media (unduh, deteksi format, FFmpeg), stiker, audio
  queue/      pembatas pekerjaan media
  config/     validasi .env
  database/   SQLite (node:sqlite)
  platform/   deteksi Termux dan dependency
  utils/      logger, dashboard, format
```

Menambah command: buat objek `Command`, lalu daftarkan di `src/commands/index.ts`.

## Catatan dependency

| Paket | Kegunaan |
|---|---|
| `baileys` 7.3.0 (versi dikunci) | WhatsApp Linked Devices |
| `zod`, `dotenv` | konfigurasi |
| `pino`, `pino-pretty` | log |
| `qrcode-terminal` | QR di terminal |
| `typescript` 6.0, `vitest` (dev) | build dan tes |

- SQLite memakai `node:sqlite` bawaan, tanpa modul native.
- TypeScript 6.0 dipilih (bukan 7) karena murni JavaScript, sehingga tidak bergantung pada binary per platform.
- `sharp` tidak dipasang: tidak ada binary siap pakai untuk Android. Gambar dan video diproses FFmpeg.
