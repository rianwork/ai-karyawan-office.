# AI Karyawan Office — Enterprise Edition (fondasi v2.0)

Peningkatan ini melanjutkan starter sebelumnya, mempertahankan UI awal, dan menambahkan backend berbasis Express, PostgreSQL, autentikasi berbasis cookie, role Owner/Manager/Staff, profil karyawan AI, proyek/tugas, persetujuan Owner, audit log, serta orkestrasi teks multi-agent.

## Status implementasi
- [x] Struktur starter dipertahankan pada `public/`.
- [x] API key AI hanya dibaca backend dari environment.
- [x] PostgreSQL schema dan migration awal.
- [x] Bootstrap Owner satu kali dengan token.
- [x] Login/logout dengan cookie HttpOnly, SameSite=Strict, JWT.
- [x] Role Owner, Manager, Staff pada endpoint.
- [x] Pengelolaan anggota dasar; Owner membuat Manager/Staff, Manager hanya Staff.
- [x] Profil karyawan AI.
- [x] CRUD dasar proyek dan tugas (buat/list, ubah status tugas).
- [x] Approval workflow; hanya Owner dapat menyetujui/menolak.
- [x] Audit log; hanya Owner dapat membaca.
- [x] Orkestrasi berurutan 1-5 agent, menyimpan hasil run.
- [x] Rate limit, Helmet, validasi input dasar, batas JSON.
- [x] Tes unit RBAC dan validasi.
- [ ] UI frontend belum dihubungkan ke seluruh endpoint Enterprise.
- [ ] Multi-tenant hardening/RLS, refresh-token rotation, password reset, undangan anggota, backup/restore, observability, dan deployment production belum dikerjakan.
- [ ] Integrasi sosial media belum diaktifkan; approval hanya menyimpan keputusan, bukan menjalankan aksi eksternal.

## Kebutuhan
- Node.js 20+
- PostgreSQL 14+
- Akun OpenRouter (opsional untuk fitur AI; gunakan model gratis yang tersedia)

## Instalasi lokal
```bash
npm install
cp .env.example .env
```
Edit `.env`. Buat database dan user PostgreSQL, contoh:
```sql
CREATE USER ai_office WITH PASSWORD 'GANTI_PASSWORD_KUAT';
CREATE DATABASE ai_office OWNER ai_office;
```
Atur `DATABASE_URL`, `JWT_SECRET` (minimal 32 karakter acak), dan `BOOTSTRAP_TOKEN` yang panjang. Jangan gunakan nilai contoh di produksi.

Jalankan migration dan server:
```bash
npm run db:migrate
npm start
```
Buka `http://localhost:3000`.

## Bootstrap Owner pertama
Kirim `POST /api/auth/bootstrap` dengan JSON:
```json
{
  "fullName": "Nama Owner",
  "email": "owner@example.com",
  "password": "password-minimal-12-karakter",
  "organizationName": "Nama Perusahaan",
  "bootstrapToken": "nilai-BOOTSTRAP_TOKEN-dari-env"
}
```
Bootstrap hanya berhasil jika belum ada user. Setelah Owner pertama dibuat, hapus `BOOTSTRAP_TOKEN` dari environment dan restart server. Login melalui `POST /api/auth/login`.

## API ringkas
- `GET /api/health`
- `POST /api/auth/bootstrap`, `/api/auth/login`, `/api/auth/logout`
- `GET /api/auth/me`
- `GET/POST /api/users` (Owner/Manager; Manager hanya dapat membuat Staff)
- `GET/POST /api/employees`
- `GET/POST /api/projects`
- `GET/POST /api/tasks`, `PATCH /api/tasks/:id`
- `GET/POST /api/approvals`, `POST /api/approvals/:id/review`
- `POST /api/orchestrations`
- `GET /api/audit-logs` (Owner only)

Semua endpoint selain health/bootstrap/login memerlukan sesi. Cookie sesi HttpOnly dan SameSite=Strict. Jika memakai reverse proxy, atur `TRUST_PROXY=true`; aktifkan `COOKIE_SECURE=true` di HTTPS.

## AI gratis
1. Buat API key di https://openrouter.ai/
2. Isi `OPENROUTER_API_KEY` pada `.env` server.
3. Isi `OPENROUTER_MODEL` dengan `openrouter/free` atau ID model `:free` yang saat itu tersedia di katalog provider.
4. Jangan pernah memasukkan API key ke file `public/`, HTML, JavaScript browser, atau repository.

Model gratis memiliki kuota, rate limit, dan ketersediaan yang dapat berubah. Periksa katalog resmi: https://openrouter.ai/collections/free-models dan dokumentasi: https://openrouter.ai/docs.

## Integrasi yang membutuhkan akun, kredensial, dan izin
- TikTok / TikTok Shop: developer app, OAuth, scopes, review/eligibility dan izin publikasi.
- Instagram/Facebook: Meta app, Business account, OAuth, permissions dan App Review sesuai endpoint.
- YouTube: Google Cloud project, YouTube Data API, OAuth consent dan scopes.
- Telegram: bot token dari BotFather dan persetujuan pemilik chat/grup.
- Email/Google Workspace: OAuth dan scopes minimum.
- Penyimpanan media: akun object storage dan kredensial server.
Tidak ada integrasi tersebut yang dianggap aktif sebelum konfigurasi dan tes nyata berhasil.

## Keamanan dan batasan
- API key disimpan di server environment. `.env` tidak boleh di-commit.
- Gunakan HTTPS, secret manager, firewall, backup terenkripsi, monitoring, dan rotasi secret untuk produksi.
- JWT cookie memiliki masa berlaku terbatas; belum ada refresh rotation atau UI manajemen sesi.
- Endpoint bootstrap perlu token kuat; hapus token setelah penggunaan.
- Belum ada CSRF token eksplisit; SameSite=Strict dan origin check adalah mitigasi awal, bukan pengganti audit keamanan.
- `DATABASE_SSL=true` mengaktifkan TLS dengan verifikasi sertifikat default Node.
- Audit log mencatat event aplikasi penting, tetapi belum immutable/WORM.
- Orkestrasi multi-agent berurutan dan berbasis teks; belum ada queue, retry policy, budget guard, tool execution, atau isolasi sandbox.
- Persetujuan Owner belum memicu publikasi/pembayaran/pesan. Integrasi eksternal harus dibuat sebagai worker terpisah dengan validasi approval dan idempotency.
- Tidak ada klaim deployment/public hosting. Aplikasi hanya berjalan lokal setelah disiapkan dan dites pada lingkungan Anda.

## Tes
```bash
npm test
```
Tes saat ini mencakup helper RBAC dan validasi email/password. Tes integrasi database/API memerlukan PostgreSQL yang berjalan dan belum diklaim lulus.
