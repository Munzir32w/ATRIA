# 🌸 ATRIA

Bot WhatsApp berbasis [Baileys](https://github.com/WhiskeySockets/Baileys) dengan TypeScript. Satu codebase untuk VPS Linux dan Termux.

> Baileys bukan klien resmi WhatsApp. Akun yang dipakai bot bisa diblokir, jadi pakai nomor cadangan.

## Status

| Fase | Isi | Status |
|---|---|---|
| 1 | Koneksi (QR / pairing code), sesi, reconnect, dashboard, command umum | ✅ Pairing code sudah jalan di WhatsApp asli. QR belum diuji |
| 2 | `.s`, `.sa` | ✅ `.sa vn` sudah jalan di WhatsApp asli. Stiker bersuara baru diuji otomatis |
| 3 | `.ttdl`, `.fbdl`, `.igdl` | ✅ Sudah jalan di pemakaian asli |
| 4 | Rate limit, audit keamanan (antrean media sudah ada) | 🟡 Batas command sudah ada, audit menyeluruh belum |
| 5 | Script instalasi, PM2, systemd, backup sesi | ⬜ Belum |

Command: `.menu` `.help` `.ping` `.runtime` `.status` `.owner` `.s` `.sa` `.ttdl` `.fbdl` `.igdl` `.ai` `.aiv`. Khusus pemilik: `.tessuara` `.stickerlist` `.stickerinfo` `.stickercount` `.stickersearch`

`.menu <kategori>` menampilkan satu kategori. Selain pemilik, tiap pengguna dibatasi 10 command per 30 detik.

## AI (`.ai`)

| Kirim | Hasil |
|---|---|
| `.ai <pertanyaan>` | Jawaban AI, diawali `~Atria` |
| Balas pesan teks ATRIA | Obrolan lanjutan, tanpa perlu `.ai` |
| `.ai reset` | Lupakan riwayat obrolanmu di chat itu |
| `.ai status` · `.ai provider` · `.ai test` · `.ai usage` | Khusus owner |
| `.ai mode priority` · `smart` · `manual <nama>` | Khusus owner |

ATRIA pasif: di grup ia tidak pernah menjawab tanpa `.ai` atau balasan ke pesannya. Balasan ke stiker atau media kiriman bot tidak memicu AI, dan pesan yang kamu ketik sendiri dari akun bot tidak dianggap pesan ATRIA.

### Mengisi API key

Cukup satu dari [Groq](https://console.groq.com/keys), [OpenRouter](https://openrouter.ai/keys), atau [Gemini](https://aistudio.google.com/apikey). Perintah ini tidak menampilkan key di layar dan tidak menyimpannya di riwayat shell (ganti `GROQ` sesuai penyedia):

```bash
read -rsp "Tempel API key lalu Enter: " K && echo "AI_GROQ_API_KEY=$K" >> .env && unset K
```

Lalu restart bot. Penyedia, model, prioritas, timeout, dan batas token diatur di `.env` (lihat `.env.example`).

- **Fallback:** timeout, rate limit, server error, key salah, kuota habis, atau model tidak tersedia membuat bot pindah ke penyedia berikutnya, paling banyak 3 per pertanyaan. Penyedia yang gagal dijeda sementara.
- **Mode:** `priority` sesuai urutan `AI_PROVIDERS`, `smart` mendahulukan yang tercepat, `manual` hanya satu penyedia.
- **Riwayat:** hanya di memori, terpisah per chat dan pengirim, kedaluwarsa 30 menit, hilang saat restart.
- **Batas:** 5 pertanyaan per menit per pengirim.
- **Privasi:** teks pertanyaan dan pesan yang dibalas dikirim ke penyedia AI. Paket gratis sebagian penyedia memakai data untuk melatih model, jadi jangan kirim hal rahasia.

## Suara dan stiker reaksi (`.aiv`)

`.aiv <pertanyaan>`: ATRIA menjawab dengan voice note, lalu satu stiker sesuai ekspresinya.

Pasang TTS sekali di server (Linux, Python 3.10-3.14, unduhan model sekitar 440 MB):

```bash
apt install -y python3-venv
sh scripts/setup-tts.sh
```

Belum dipasang atau gagal: jawaban dikirim sebagai teks, stiker tetap dikirim. Kode dan link selalu dikirim sebagai teks. Termux belum didukung untuk TTS.

- Suara: ditiru dari `assets/voice/atria.wav` (dibuat dengan ElevenLabs voice design). Ganti file itu untuk mengganti suara, lalu restart bot. Pemilik bisa membandingkan sumber suara dengan `.tessuara`.
- Stiker: taruh gambar transparan di `assets/atria-reactions/<ekspresi>/`, lalu restart. Ekspresi: happy, laughing, angry, sad, confused, thinking, surprised, shy, neutral, smug.
- Command pemilik: `.stickerlist`, `.stickerinfo <pack-id>`, `.stickercount`, `.stickersearch <ekspresi>`. Ini katalog internal bot, bukan pack yang terpasang di WhatsApp.
- Model: [anak10thn/pocket-tts-indonesian](https://huggingface.co/anak10thn/pocket-tts-indonesian) (CC-BY-4.0), berbasis Kyutai Pocket TTS.

## Mancing dan pet

Hasilnya diundi website [ATRIA Play](https://atria-play.hatchable.site). Isi kuncinya di `.env` server (tempel sendirian, lalu restart):

```bash
read -rsp "ATRIA_PLAY_KEY: " K && echo "ATRIA_PLAY_KEY=$K" >> .env && unset K
```

| Command | Fungsi |
|---|---|
| `.mancing` | Memancing (jeda 30 detik); hasil dikirim dengan link berisi kartu ikan |
| `.inventory` (`.tas`, `.inv`) | Ikan di tas, maksimal 100 |
| `.jual <nomor>` · `.jual semua` · `.kunci <nomor>` | Menjual dan mengunci ikan |
| `.koleksi` | Spesies yang pernah ditangkap |
| `.gacha` | Mengundi pet: pertama gratis, lalu 🪙100 (jeda 60 detik, maksimal 30 pet) |
| `.petku` · `.pilihpet <nomor>` · `.pet` · `.namapet <nama>` | Mengurus pet |
| `.makan` · `.lepas <nomor>` | Memberi makan (🪙10, +10 XP, tiap 6 jam) dan melepas pet |
| `.saldo` (`.koin`) · `.top` (`.leaderboard`) | Koin kamu dan peringkatnya |

Nomor ikan dan pet tetap, tidak bergeser setelah dijual atau dilepas. Angka permainan ada di `src/services/game/rules.ts`.

## Manajemen grup

Khusus admin grup (pemilik bot selalu boleh). Yang bertanda \* juga butuh akun bot jadi admin. Semua fitur otomatis **mati** sampai dinyalakan di grup itu.

| Command | Fungsi |
|---|---|
| `.tagall` · `.hidetag <pesan>` | Mention semua anggota (jeda 1 menit) |
| `.groupinfo` (semua anggota) · `.linkgroup`\* · `.revoke`\* | Info dan link undangan |
| `.welcome` · `.goodbye` `on/off/set <teks>/reset` | Kode: `{user}` `{grup}` `{jumlah}` |
| `.antilink on/kick/off/allow <domain>/remove <domain>`\* | Hapus link dari anggota |
| `.antispam on [jumlah] [detik]/off`\* | Bawaan 6 pesan per 5 detik |
| `.setname`\* · `.setdesc`\* · `.promote`\* · `.demote`\* · `.kick`\* · `.add`\* · `.mute`\* · `.unmute`\* | Kelola grup |

## Utilitas

| Command | Fungsi | Layanan |
|---|---|---|
| `.calc` · `.qr` · `.readqr` · `.toimg` | Kalkulator, QR, stiker ke gambar | lokal |
| `.translate` (`.tr`) · `.define` | Terjemahan dan arti kata | penyedia AI yang sudah diatur |
| `.weather` (`.cuaca`) | Cuaca 3 hari | Open-Meteo |
| `.shortlink` · `.ssweb` | Link pendek, screenshot web | is.gd, thum.io |
| `.tourl` | Media jadi link **publik** 24 jam | Litterbox |
| `.tts` · `.stt` | Teks ke suara, suara ke teks | pocket-tts lokal, Groq Whisper |
| `.remind 10m/2j/1hari/14:30 <pesan>` · `list` · `hapus <id>` | Pengingat | lokal |

## Permainan dan sosial

- Game: `.truth` `.dare` `.fact` `.quote` `.joke` `.motivation` `.quiz` `.mathquiz` `.family100` `.suit` `.ship` `.tictactoe`. Jawaban kuis dikirim sebagai pesan biasa; `.quiz nyerah` untuk menyerah. Soal ada di `assets/games/*.json` dan bisa diedit tanpa restart.
- Sosial: `.profile` `.level` (`.rank`) `.daily` `.streak` `.rep` `.afk` `.top [koin|xp]` (`.leaderboard`).
- Satu dompet 🪙 untuk mancing, pet, hadiah harian, dan game (koin dari game maksimal 🪙200 per hari). XP didapat dari memakai command (paling cepat tiap menit), `.daily`, dan game.

## Status user dan limit harian

| Status | Limit per hari | Cara |
|---|---|---|
| Gratis | 10 | bawaan |
| VIP | 100 | `.addvip @user` atau nomor |
| VVIP | tidak terbatas | `.addvvip @user` |
| Dev | tidak terbatas | pemilik bot |

`.delvip` mengembalikan ke Gratis. Yang memakai limit: `.ai` `.aiv` `.img` `.s` `.sa`, semua downloader, `.translate` `.define` `.weather` `.shortlink` `.ssweb` `.toimg` `.tourl` `.readqr` `.tts` `.stt`, `.w` `.husbu`, dan `.rpgm translate`. Menu, game, sosial, grup, `.calc`, dan `.qr` gratis. Yang gagal tidak memotong limit.

`.bot off` / `.bot on` (pemilik, di grup) mematikan atau menyalakan bot di grup itu.

## Waifu, gambar, dan RPGM

- `.w` (waifu) dan `.husbu`: karakter dari AniList; klaim dengan reaksi ♥️ dalam 5 menit. Hanya karakter yang tercatat berumur 18+. Daftar: `.waifulist` `.husbulist`.
- `.img <deskripsi>`: Cloudflare Workers AI; isi `CLOUDFLARE_ACCOUNT_ID` dan `CLOUDFLARE_API_TOKEN`. Permintaan seksual ditolak.
- `.rpgm translate [id|en|es|fr|de]`: kirim ZIP game RPG Maker 2000/2003 sebagai dokumen dengan caption itu, atau balas dokumennya. `.rpgm status`, `.rpgm batal`. Teks game dikirim ke Google/Microsoft lewat endpoint tidak resmi. Bawaan hanya pemilik (`RPGM_ACCESS=all` untuk semua).

Stiker (`.s`, `.sa`) otomatis dipotong tengah menjadi 1:1.

## Download YouTube

`.ytdl <link>` (`.yt`) mengirim video, `.ytmp3 <link>` (`.yta`) mengirim MP3 sebagai dokumen. Maksimal 1 jam dan 50 MB (`MAX_DOWNLOAD_SIZE`); siaran langsung ditolak.

Butuh yt-dlp terbaru (binary resmi `yt-dlp_linux`, atau `pip install -U "yt-dlp[default]"`); Node yang menjalankan bot dipakai sebagai mesin JavaScript-nya. YouTube kadang meminta verifikasi untuk IP server, dan bot tidak memakai cookie akun.

## Stiker dan audio

| Kirim | Hasil |
|---|---|
| Gambar (JPG, PNG, WebP) dengan caption `.s`, atau balas dengan `.s` | Stiker 512×512, transparansi dipertahankan |
| Video / GIF dengan `.s` | Stiker animasi dari maksimal 6 detik pertama |
| Video dengan caption `.sa`, atau balas video dengan `.sa` | **Stiker bersuara**: animasi dan suara videonya, maksimal 30 detik |
| Balas audio dengan `.sa` | Stiker bersuara dengan animasi gelombang, maksimal 30 detik |
| Balas audio/video dengan `.sa vn` | Voice note, maksimal 10 menit |

- Bot mencoba 512 px 20 fps dulu, lalu turun mengikuti urutan Ryzumi-WABot-V2: 512/15, 384/12, 320/10, 256/8, 224/6 fps (terakhir 4 dan 3 fps).
- Frame kembar dibuang. Video yang seluruh layarnya terus bergerak tetap harus diturunkan fps-nya supaya muat di 950 KB (di atas 1 MB WhatsApp hanya menampilkan frame pertama); bot menuliskan hasil yang dipakai.
- Suara disimpan stereo; sumber mono tetap terdengar mono.
- Gambar stiker bersuara boleh sampai 950 KB; suaranya Opus stereo 96 kbps. Batas ukuran mengikuti [Ryzumi-WABot-V2](https://github.com/ShirokamiRyzen/Ryzumi-WABot-V2) (MIT).
- Stiker bersuara hanya tampil di WhatsApp versi baru. Versi lama tidak menampilkan pesannya, suaranya hilang kalau diteruskan, dan tidak bisa dikirim ke status atau saluran.
- Pesan audio WhatsApp tidak bisa diberi caption, jadi untuk audio gunakan balasan.
- Media sekali lihat yang dibalas tidak diproses. Stiker animasi dan HEIC belum bisa dipakai sebagai input.

## Pratinjau link repo

Di WhatsApp, pratinjau link dibuat oleh pengirim. Untuk link repo di `.menu`, bot mengambil judul dan gambar dari halaman GitHub lalu menyimpannya selama 1 jam. Link lain tidak diberi pratinjau, supaya bot tidak membuka alamat yang diketik pengguna.

## Downloader

| Command | Singkatan | Contoh link |
|---|---|---|
| `.ttdl <link>` | `.tt` | `tiktok.com/@user/video/…`, `vt.tiktok.com/…` |
| `.fbdl <link>` | `.fb` | `facebook.com/watch/?v=…`, `/reel/…`, `/share/…`, `fb.watch/…` |
| `.igdl <link>` | `.ig` | `instagram.com/reel/…`, `/p/…` |

Link juga bisa diambil dari pesan yang dibalas. Hanya video publik: tanpa login dan tanpa cookie, jadi sebagian konten (terutama Instagram) bisa ditolak platformnya. Slideshow foto belum didukung, dan dari satu postingan berisi banyak video hanya yang pertama diambil. Unduh hanya konten yang boleh kamu pakai.

Batas: `MAX_DOWNLOAD_SIZE` (bawaan 50 MB). `MAX_FILE_SIZE` (bawaan 16 MB) untuk media yang dikirim ke bot. `MAX_CONCURRENT_JOBS` (bawaan 2, satu per pengguna; di HP kecil set ke 1).

## Kebutuhan

- Node.js 22.13 atau lebih baru (tes lolos di Node 22, 24, dan 26)
- pnpm 11
- FFmpeg dengan libwebp, libopus, dan libx264 (untuk stiker, audio, dan video)
- yt-dlp versi terbaru (untuk downloader)

## VPS (Ubuntu / Debian)

Pasang Node.js LTS (24 atau 26) lewat [nvm](https://github.com/nvm-sh/nvm) atau [nodejs.org](https://nodejs.org/en/download), lalu:

```bash
sudo apt update && sudo apt install -y git ffmpeg curl
sudo curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux -o /usr/local/bin/yt-dlp
sudo chmod a+rx /usr/local/bin/yt-dlp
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

## Memperbarui

```bash
cd ~/ATRIA
git pull
pnpm install --frozen-lockfile
pnpm build
```

Lalu restart bot (sesi tersimpan, tidak perlu menautkan ulang). Kalau jalan di tmux, buka terminal baru: `tmux kill-session -t atria`, lalu `tmux new -s atria` dan `pnpm start`. Perbarui yt-dlp secara berkala dengan `sudo yt-dlp -U` (Termux: `pkg upgrade python-yt-dlp`); platform sering berubah.

## Menautkan WhatsApp

Saat pertama dijalankan, pilih:

1. **QR Code** — di HP: Perangkat Tertaut → Tautkan perangkat → pindai. QR berganti otomatis.
2. **Pairing Code** — masukkan nomor (contoh `6281234567890`), lalu di HP pilih "Tautkan dengan nomor telepon saja" dan ketik kodenya.

Sesi disimpan di `sessions/` dan dipakai lagi setelah restart. **Folder itu setara akses penuh ke akun WhatsApp**: jangan dibagikan atau di-commit.

## Konfigurasi

Lihat `.env.example`. `PREFIX` sengaja hanya dibaca dari file `.env` karena Termux sudah punya variabel `$PREFIX`.

Perintah yang dikirim dari nomor yang ditautkan sendiri juga diproses (dianggap owner), jadi bisa diuji dengan satu nomor.

Database ada di `data/atria.db` (statistik, command aktif/nonaktif, dan override konfigurasi). Saat skema berubah, salinan lama disimpan dulu sebagai `data/atria.db.v<versi>.bak`:

```bash
sqlite3 data/atria.db "UPDATE commands SET enabled=0 WHERE name='owner'"
sqlite3 data/atria.db "INSERT OR REPLACE INTO settings VALUES ('PREFIX','!')"   # berlaku setelah restart
```

## Pengembangan

```bash
pnpm test              # semua tes
pnpm test:unit
pnpm test:integration  # sesi di disk, reconnect, FFmpeg, yt-dlp ke server lokal
pnpm typecheck
```

Tes tidak menghubungi WhatsApp. Lolos tes **bukan** bukti QR, pairing code, balas pesan, dan kirim stiker berjalan di akun asli. Tes media dan unduhan dilewati kalau FFmpeg atau yt-dlp tidak terpasang.

```
src/
  core/       bot, koneksi, auth, login, event pesan, lifecycle
  commands/   registry, parser, command umum, stiker, downloader, ai
  services/   media (deteksi format, FFmpeg), stiker, audio, downloader, ai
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
