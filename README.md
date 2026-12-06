# CyberSnake 2D Live Studio

Aplikasi produksi **Snake 2D Cyberpunk Neon (9:16)** siap *deploy* ke **GitHub Pages / Cloudflare Pages** sekaligus siap dijalankan lokal dengan **Node.js + FFmpeg** untuk **TikTok Live Connector** dan **Live RTMP Streaming**.

## Fitur Utama
- **Layar Siaran 9:16 Bersih (720×1280):** Tanpa tombol tes, tanpa label AI/bot, siap untuk siaran langsung maupun *OBS Browser Source* (`?clean=1` atau tekan `H`).
- **Gerakan Belokan 60fps Mulus Tanpa Glitch:** Menggunakan *continuous polyline* terkunci di pusat grid dengan interpolasi kepala & ekor serta animasi ekor terbakar (*dissolving ghost-tail*) saat terkena bom.
- **Mekanisme Survival Cerdas:** Tidak akan menabrak dinding/tubuh sendiri selama masih ada jalur aman; jika benar-benar kepepet, ular memilih menerobos makan bom (mengurangi panjang `-1` sampai `-6` segmen sesuai pengaturan).
- **TikTok Live Connector (`tiktok-live-connector`):** Menangkap *gift* (termasuk *combo streak* delta *real-time*), *chat*, *join*, dan jumlah penonton langsung dari akun TikTok yang sedang LIVE.
- **Live RTMP Broadcast (FFmpeg):** Menyatukan video layar 9:16 + audio BGM & SFX menjadi aliran H.264/AAC langsung ke RTMP server (TikTok, YouTube, Kick, dll).
- **Custom Video Host:** Unggah video *loop* lokal (tersimpan otomatis di IndexedDB) atau URL langsung, lengkap dengan pengaturan Zoom, Mirror, Fit, Mute, dan label badge.
- **BGM Playlist & Audio Mixer:** Unggah banyak lagu MP3/WAV/OGG, *loop playlist*, pengatur volume BGM/SFX, dan *auto-ducking* otomatis saat gift masuk.
- **Custom Trigger Gift CRUD:** Tambah, ubah, hapus, *export/import JSON* pemicu gift berdasarkan **Nama Gift** atau **Gift ID TikTok**.

---

## 1. Cara Deploy ke GitHub (GitHub Pages / Cloudflare Pages)

```bash
git init
git add .
git commit -m "Initial commit CyberSnake 2D Live Studio"
git branch -M main
git remote add origin https://github.com/USERNAME_ANDA/cybersnake-live-studio.git
git push -u origin main
```

- **GitHub Pages:** Masuk ke *Settings → Pages → Source: GitHub Actions*. Workflow `.github/workflows/deploy-pages.yml` akan otomatis memublikasikan folder `public/`.
- **Cloudflare Pages:** Hubungkan repositori GitHub, kosongkan *Build command*, lalu isi *Build output directory* dengan `public`.

> **Catatan:** Browser statis di GitHub Pages tidak dapat membuka koneksi RTMP/FFmpeg sendiri. Untuk mengaktifkan **TikTok Live Connector** dan **Live RTMP**, jalankan server bridge lokal di PC Anda (Langkah 2), lalu isi kolom **Bridge Server URL** dengan `ws://localhost:3000` (atau URL Cloudflare Tunnel `wss://...`).

---

## 2. Cara Menjalankan Mode Lengkap di PC (Live Connector + RTMP)

### Prasyarat
1. **Node.js** v18+
2. **FFmpeg** terinstall dan terdaftar di System `PATH` (cek dengan perintah `ffmpeg -version`).

### Langkah Menjalankan
```bash
npm install
npm start
```
*(Di Windows, Anda juga bisa langsung klik dua kali file `start.bat`.)*

Setelah berjalan:
- **Studio Kontrol:** `http://localhost:3000`
- **OBS / TikTok Live Studio Clean Mode:** `http://localhost:3000/?clean=1` (Resolusi: `720 × 1280`)
