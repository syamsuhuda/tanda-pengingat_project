# Tanda Pengingat Dashboard (`tanda-pengingat-dashboard`)

Dashboard operasional berbasis Next.js App Router untuk mengotomatiskan pengingat absen harian (WIB / `Asia/Jakarta`) dan mengirim undangan jadwal/itinerary melalui Email (`.ics` kalender) serta WhatsApp (pribadi dan grup).

## Arsitektur & Alur Integrasi

```text
  [cron-job.org / GitHub Actions]
         |  POST atau GET /api/cron/attendance
         |  Header: Authorization: Bearer <CRON_SECRET>
         v
  +----------------------------------------------------+
  |  tanda-pengingat-dashboard (Next.js App Router)    |
  |  - /              : Dashboard (Kontrol Absen &     |
  |                     Undangan & Itinerary)          |
  |  - /confirm       : Halaman konfirmasi penerima    |
  |  - /api/*         : Auth, Cron, WA Proxy, Itinerary|
  +----------------------------------------------------+
     |                |                    |
     | REST API       | SMTP (port 465)    | HTTP + x-api-key
     v                v                    v
  [Upstash Redis]  [Gmail SMTP]      [tanda-wa-gateway (VPS)]
  State jadwal,    Email pengingat   Kirim pesan pribadi/grup,
  log, kontak,     & lampiran .ics   tarik daftar grup & anggota
  token & PIN
```

- **State di Upstash Redis:** Pengaturan penerima aktif, jadwal per slot, hari libur, catatan kecil, kontak tersimpan, dan 30 entri terakhir Log Aktivitas disimpan di Redis via REST API (`@upstash/redis`), dengan fallback ke env saat belum diubah dari dashboard.
- **Konfirmasi Aman (`/confirm`):** Tautan konfirmasi memakai token HMAC-SHA256 harian (`date` + `token`). Request `GET` hanya membaca status (read-only) agar link preview atau scanner email tidak memicu konfirmasi otomatis; status baru tercatat saat penerima menekan tombol konfirmasi (`POST /api/attendance/confirm`).

---

## Fitur Utama

### 1. Kontrol Absen
- **3 Slot Pengingat Otomatis (WIB) + Kirim Manual:**
  - Slot default adalah `09:00` (Pagi), `15:00` (Siang/Sore), dan `20:30` (Malam/Urgent). Jam dan status aktif tiap slot dapat diubah dari dashboard dengan validasi urutan `Pagi < Sore < Urgent`.
  - Endpoint cron `stage: "auto"` mengevaluasi jendela kirim aktif dan memakai lock di Redis agar slot yang sama tidak terkirim dua kali pada hari yang sama.
  - Pengingat juga dapat dipicu langsung kapan saja melalui modal **Kirim Pengingat Sekarang**.
- **Kanal Fleksibel & Halaman Konfirmasi Non-Teknis:**
  - Kanal pengingat dapat dipilih antara `Email`, `WhatsApp`, atau `Keduanya`.
  - Halaman `/confirm` menggunakan bahasa sehari-hari tanpa istilah teknis dan berlaku untuk tanggal hari ini atau H-1 (WIB).
- **Catatan Kecil & Rotasi Pesan WhatsApp:**
  - Catatan kecil bisa diset `Hanya hari ini` atau `Pakai terus`.
  - Pesan WhatsApp pengingat otomatis memiliki 6 variasi kalimat pembuka yang berotasi setiap hari berdasarkan tanggal WIB agar tidak terasa monoton, dipisahkan dengan pembatas garis tipis dan jeda antar-blok.
- **Jadwal Libur Dua Lapisan (WIB):**
  - Mendukung **Libur Rutin Mingguan** (Senin–Minggu) dan **Libur Tanggal Khusus/Shift**, tombol cepat liburkan hari ini/besok, serta override **Aktifkan Khusus Hari Ini** apabila hari libur rutin mendadak tetap masuk.
- **Kontrol Operasional:**
  - Mode **Jeda Bot** sementara dengan catatan jeda opsional.
  - **Log Aktivitas Terakhir** dengan filter `Semua`, `Absen`, dan `Kirim`.
  - Modal tunggal **Diagnosa Kesehatan Bot** untuk mengecek status WhatsApp Gateway, Gmail SMTP, Upstash Redis, dan ping terakhir cron scheduler.

### 2. Undangan & Itinerary
- **Dua Mode Pengiriman:**
  - `Date Itinerary`: Penerima otomatis sinkron dengan penerima aktif di Kontrol Absen; nama pengirim memakai default pasangan dan bisa diubah per undangan.
  - `Acara & Kegiatan`: Mendukung daftar kontak tersimpan per grup, input email manual, dan pengiriman ke **Grup WhatsApp**.
- **Multi-Sesi WIB & Lampiran Kalender `.ics`:**
  - Mendukung satu atau banyak sesi (hingga 15 sesi, termasuk jadwal lintas tengah malam `+1 hari`), lokasi, link Google Maps, serta catatan per sesi.
  - Untuk kanal Email, melampirkan file `.ics` (gabungan atau terpisah per sesi) dengan pilihan alarm `15`, `30`, atau `60` menit sebelum mulai.
- **Integrasi Grup WhatsApp & Anti-Ban Pacing:**
  - Menarik daftar grup dan daftar anggota langsung dari `tanda-wa-gateway` melalui proxy API server-side (dengan cooldown refresh 15 detik di UI dan pencocokan nama anggota secara lokal terhadap kontak tersimpan di Redis).
  - Dibatasi maksimal **5 grup per kiriman** demi keamanan akun.
  - Mendukung 3 mode mention per grup: **Tanpa Tag** (default), **Tag Semua**, atau **Pilih Anggota** (selective mention).
  - Pengiriman ke beberapa target WhatsApp dijalankan **berurutan** (`for...of`) dengan jeda acak **2.500–4.000 ms** antar target untuk mengurangi risiko spam filter.

---

## Tech Stack

- **Framework:** Next.js `15.5` (App Router), React `19`, TypeScript (`strict: true`)
- **Styling & UI:** Tailwind CSS v4, Lucide React
- **Validasi:** Zod (`3.24`)
- **Database / State:** Upstash Redis (`@upstash/redis` REST API)
- **Email & Kalender:** Nodemailer (`10.6`) via Gmail SMTP (`smtp.gmail.com`, port `465`, TLS) + generator `.ics`
- **WhatsApp:** HTTP client server-side ke `tanda-wa-gateway`

---

## Environment Variables

Salin `.env.example` menjadi `.env.local` untuk development lokal, atau masukkan seluruh variabel berikut di Vercel Project Settings. Jangan pernah memberi prefix `NEXT_PUBLIC_` pada secret atau API key.

### Auth & Keamanan

| Variabel | Wajib | Keterangan |
| --- | --- | --- |
| `APP_PIN_HASH` | Ya | Hash SHA-256 hex (64 karakter) dari PIN login dashboard |
| `SESSION_SECRET` | Ya | Secret acak minimal 32 karakter untuk tanda tangan session cookie |
| `CRON_SECRET` | Ya | Token minimal 32 karakter untuk header `Authorization: Bearer` endpoint cron |
| `HMAC_SECRET` | Ya | Secret acak minimal 32 karakter untuk token tautan `/confirm` |

### Upstash Redis

| Variabel | Wajib | Keterangan |
| --- | --- | --- |
| `UPSTASH_REDIS_REST_URL` | Ya | URL REST API database Upstash Redis (bukan `redis://`) |
| `UPSTASH_REDIS_REST_TOKEN` | Ya | Token REST API Upstash Redis |

### Gmail SMTP

| Variabel | Wajib | Keterangan |
| --- | --- | --- |
| `GMAIL_USER` | Ya | Alamat Gmail pengirim (contoh: `pengirim@gmail.com`) |
| `GMAIL_APP_PASSWORD` | Ya | Google App Password 16 karakter (bukan password akun Google biasa) |

### Default Penerima & Pengirim

| Variabel | Wajib | Keterangan |
| --- | --- | --- |
| `SENDER_NAME` | Ya | Nama pengirim bawaan untuk email/WA dan properti `ORGANIZER` pada `.ics` |
| `PARTNER_NAME` | Ya | Nama panggilan penerima bawaan sebelum diubah dari dashboard |
| `PARTNER_EMAIL` | Ya | Email penerima bawaan sebelum diubah dari dashboard |
| `MY_EMAIL` | Ya | Alamat email untuk menerima eskalasi saat tahap `urgent` dipicu |

### WhatsApp Gateway

| Variabel | Wajib | Keterangan |
| --- | --- | --- |
| `WA_GATEWAY_URL` | Opsional | Base URL layanan `tanda-wa-gateway` (contoh: `https://wa-gateway.domain-anda.com`) |
| `WA_API_KEY` | Opsional | API key untuk header `x-api-key` ke `tanda-wa-gateway` (wajib jika `WA_GATEWAY_URL` diisi) |

### App URL

| Variabel | Wajib | Keterangan |
| --- | --- | --- |
| `APP_URL` | Opsional | URL publik aplikasi tanpa trailing slash (contoh: `https://proyek-anda.vercel.app`). Jika kosong di Vercel, fallback ke `VERCEL_PROJECT_PRODUCTION_URL`, `VERCEL_URL`, atau `http://localhost:3000`. |

---

## Setup Lokal & Deploy

### 1. Setup Lokal

1. Instal dependensi dan generate secret keamanan:
   ```bash
   npm install
   npm run secrets:generate
   ```
   Untuk langsung menentukan PIN awal (misalnya `123456`):
   ```bash
   node scripts/generate-secrets.mjs 123456
   ```
2. Salin file contoh environment lalu isi nilainya:
   ```bash
   cp .env.example .env.local
   ```
3. Jalankan server development:
   ```bash
   npm run dev
   ```
   Buka `http://localhost:3000` (otomatis diarahkan ke `/login`).
4. Verifikasi sebelum deploy:
   ```bash
   npm run typecheck
   npm run verify:ics
   npm run build
   ```

### 2. Deploy ke Vercel

1. Hubungkan repositori ke Vercel.
2. Tambahkan seluruh environment variable pada bagian **Settings > Environment Variables**.
3. Deploy proyek; `POST /api/itinerary/send` menggunakan `maxDuration = 60` agar pengiriman berurutan ke beberapa grup WhatsApp dengan jeda aman tidak terkena timeout default.

### 3. Konfigurasi `cron-job.org`

Aplikasi mengandalkan trigger eksternal ke endpoint `/api/cron/attendance`:

- **URL:** `https://<domain-vercel-anda>/api/cron/attendance`
- **Method:** `POST` (endpoint juga menerima `GET` dengan query `?stage=auto`)
- **Headers:**
  - `Authorization: Bearer <CRON_SECRET>`
  - `Content-Type: application/json`
- **Body JSON (untuk `POST`):**
  ```json
  {"stage":"auto"}
  ```
- **Interval yang disarankan:** `Every 1 minute` atau `Every 5 minutes` agar jam kirim custom per menit (`00`–`59` WIB) berjalan tepat waktu dan status scheduler di Diagnosa Kesehatan Bot tetap hijau.

### 4. Integrasi dengan `tanda-wa-gateway`

Dashboard berkomunikasi dengan `tanda-wa-gateway` secara server-side melalui `src/lib/whatsapp.ts` menggunakan header `x-api-key: <WA_API_KEY>`:
- `GET /health` — cek status koneksi bot (digunakan di Diagnosa Kesehatan Bot).
- `GET /groups` (dan `?refresh=1`) — ambil daftar grup WhatsApp yang diikuti bot.
- `GET /groups/:groupId/participants` — ambil daftar anggota grup untuk fitur Pilih Anggota.
- `POST /send` — kirim pesan teks ke nomor pribadi (`628xxx`) atau grup (`...@g.us`) dengan dukungan `mentionAll` dan `mentions`.

---

## Struktur Folder Ringkas

```text
src/
├── app/
│   ├── api/
│   │   ├── attendance/      # Status, jadwal, libur, jeda, pesan, penerima, trigger manual, confirm
│   │   ├── auth/            # Login, logout, ubah/reset PIN via OTP
│   │   ├── contacts/        # CRUD kontak tersimpan (Redis)
│   │   ├── cron/attendance/ # Endpoint smart dispatcher untuk cron eksternal
│   │   ├── dashboard/       # Snapshot status dashboard
│   │   ├── health/          # Pengecekan & diagnosa sistem
│   │   ├── itinerary/send/  # Pengirim undangan Email (.ics) & WhatsApp (pribadi/grup)
│   │   └── whatsapp/        # Proxy status, tes kirim, daftar grup, & anggota grup
│   ├── confirm/             # Halaman konfirmasi absen penerima (non-teknis)
│   ├── login/               # Halaman login PIN
│   └── page.tsx             # Entry dashboard utama
├── components/
│   ├── dashboard/           # AttendanceTab, ItineraryTab, WhatsAppGroupPicker, modal & card
│   └── ui/                  # Komponen UI dasar (PIN input, TimePicker 24h)
└── lib/
    ├── cron-attendance.ts   # Logika dispatcher cron & lock harian
    ├── email-templates.ts   # Template email pengingat & itinerary
    ├── env.ts               # Validasi env server-side (Zod)
    ├── ics.ts               # Generator kalender .ics (RFC 5545, konversi WIB -> UTC)
    ├── itinerary-copy.ts    # Preset & generator pesan pembuka itinerary
    ├── mailer.ts            # Pengirim email via Gmail SMTP
    ├── security.ts          # Session cookie, scrypt/SHA-256 PIN, HMAC token
    ├── store.ts             # Layer baca/tulis Upstash Redis & log aktivitas
    ├── timezone.ts          # Helper waktu WIB & resolusi jadwal/libur
    ├── validators.ts        # Skema validasi request API (Zod)
    ├── whatsapp-templates.ts# Template pesan WA absen (rotasi 6 variasi) & itinerary
    └── whatsapp.ts          # HTTP client ke tanda-wa-gateway
scripts/
├── generate-secrets.mjs     # Generator APP_PIN_HASH, SESSION_SECRET, CRON_SECRET, HMAC_SECRET
└── verify-ics-timezone.ts   # Skrip verifikasi konversi WIB -> UTC dan format .ics
```
