# CyberSnake 2D Live Studio (Siap Build `.exe` di GitHub)

Isi ZIP ini langsung berada di **root** (tanpa folder pembungkus ganda) agar langsung diproses **GitHub Actions** menjadi file **`.exe`** Windows (Installer & Portable).

## Cara Upload ke GitHub Agar Otomatis Jadi `.exe`

1. **Ekstrak ZIP ini** ke satu folder kosong.
2. **Upload seluruh isi folder ke repo GitHub** (pastikan semua file & folder termasuk `.github`, `build`, `public`, `electron-main.js`, `package.json`, dan `server.js` ikut ter-upload di halaman utama repo):
   - **Cara paling pasti (lewat Git/CMD di dalam folder hasil ekstrak):**
     ```bash
     git init
     git add -A
     git commit -m "Build EXE"
     git branch -M main
     git remote add origin https://github.com/USERNAME/NAMA-REPO.git
     git push -u origin main --force
     ```
   - **Jika upload lewat Web GitHub (*Add file → Upload files*):** seret semua file & folder sekaligus (`package.json`, `electron-main.js`, `server.js`, `public`, `build`, dan folder `.github`).
3. **Buka tab `Actions`** di GitHub — proses **Build Windows EXE** otomatis berjalan (± 2–4 menit).
4. **Unduh `.exe`:** Setelah centang hijau, ambil file `.exe` dari **Actions → Artifacts (`CyberSnake-2D-Live-Studio-Windows-EXE`)** atau langsung dari menu **Releases** di halaman utama repo.
