# Laporan Penghasilan

Website laporan penghasilan harian tim admin: ringkasan bulanan, laporan per hari, kemarin, per minggu, per bulan, atau rentang tanggal sendiri (bisa disalin ke WhatsApp), performa admin dengan grafik peringkat dan tren, input laporan, tabel data, pengaturan admin/divisi/judul, serta login dengan username dan password.

- **Website** (`index.html`) di-host gratis di **GitHub Pages**.
- **Database** memakai **Google Sheets** lewat **Google Apps Script** (`Code.gs`), juga gratis.

Password disimpan dalam bentuk hash di Google Sheets dan dicek di server (Apps Script), bukan di browser.

---

## 1. Siapkan database (Google Sheets + Apps Script)

1. Buka spreadsheet yang mau dipakai sebagai database. Bisa langsung spreadsheet **PERKIRAAN PROFIT HARIAN** supaya data lama bisa diimpor.
2. Klik menu **Extensions → Apps Script**.
3. Hapus isi `Code.gs` yang ada, lalu tempel seluruh isi file **`Code.gs`** dari folder ini. Klik **Save** (ikon disket).
4. Di bagian atas, pilih fungsi **`setup`**, lalu klik **Run**.
   - Google akan minta izin. Pilih akun Anda → **Advanced** → **Go to … (unsafe)** → **Allow**. Peringatan ini muncul karena script dibuat sendiri, bukan dari aplikasi terverifikasi.
   - Akan muncul tab baru: `DB_LAPORAN`, `DB_ADMIN`, `DB_DIVISI`, `DB_PENGGUNA`, `DB_PENGATURAN`. Jangan ubah nama tab atau urutan kolomnya.
5. *(Opsional)* Impor data lama: pilih fungsi **`imporDesember2026`**, lalu klik **Run**. Data dari tab **DESEMBER 2026** akan masuk ke `DB_LAPORAN`, dan nama admin otomatis ditambahkan. Fungsi ini aman dijalankan ulang karena baris yang sudah ada dilewati. Untuk bulan lain, salin fungsinya dan ganti nama tabnya, misalnya `imporTab_('JANUARI 2027')`.
6. Klik **Deploy → New deployment**:
   - Klik ikon roda gigi, lalu pilih **Web app**
   - **Execute as:** *Me*
   - **Who has access:** *Anyone*
   - Klik **Deploy**, lalu salin **Web app URL** (berakhiran `/exec`).

> **Kalau nanti `Code.gs` diubah**, klik **Deploy → Manage deployments → ✏️ Edit → Version: New version → Deploy**. Kalau Anda membuat deployment baru, URL-nya ikut berubah.

## 2. Pasang website di GitHub Pages

1. Buka `index.html` dengan editor teks, cari baris ini:
   ```js
   const API_URL='';
   ```
   lalu isi dengan URL dari langkah 1.6:
   ```js
   const API_URL='https://script.google.com/macros/s/XXXXXXXX/exec';
   ```
   *(Kalau dibiarkan kosong, kolom "Alamat server" muncul di layar login dan setiap perangkat harus mengisinya sekali.)*
2. Buat repository baru di GitHub, misalnya `laporan-penghasilan`. Upload `index.html` (file lain tidak wajib).
3. Buka **Settings → Pages**. Di **Source** pilih **Deploy from a branch**, branch **main**, folder **/ (root)**, lalu **Save**.
4. Tunggu 1–2 menit. Website bisa dibuka di `https://USERNAME-GITHUB.github.io/laporan-penghasilan/`.

> Repository GitHub Pages gratis bersifat **publik**: siapa saja bisa melihat kode `index.html`, termasuk URL Apps Script. Ini aman karena semua data hanya bisa dibaca dan diubah setelah login. Tetap jangan menaruh password di dalam file.

## 3. Login pertama

- Username: **`admin`**
- Password: **`admin123`**

Setelah masuk, segera buka **Pengaturan → Akun saya → Ganti password**.

## 4. Menambah akun anggota tim

Buka **Pengaturan → Pengguna**, isi username, nama, peran, dan password, lalu klik **Tambah pengguna**. Beri tahu username dan password-nya ke orang tersebut.

| Peran | Bisa apa |
|---|---|
| Pembaca | Melihat ringkasan, laporan harian, dan data |
| Kontributor | + Mengisi, mengedit, mengimpor, dan menghapus laporan |
| Editor | + Mengubah judul website, admin, divisi, dan akun (kecuali akun pemilik) |
| Pemilik | Semua, termasuk mengatur akun pemilik |

Supaya nama admin langsung terisi di formulir saat orang itu login, buka **Pengaturan → Admin** dan pilih akunnya di kolom **Akun pengguna**.

## Catatan

- Sesi login berlaku 6 jam sejak aktivitas terakhir. Setelah itu, masuk lagi.
- Setelah 5 kali salah password, username tersebut dikunci selama 5 menit.
- Data otomatis dimuat ulang setiap 2 menit, atau klik **Muat ulang** di atas.
- Data juga bisa dilihat langsung di tab `DB_LAPORAN`. Hindari mengedit kolom `id`. Jangan mengedit tab `DB_PENGGUNA` dengan tangan.
- Kuota gratis Apps Script cukup untuk tim kecil–menengah, kira-kira puluhan ribu permintaan per hari.
