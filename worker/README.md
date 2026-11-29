# Pekerja Asisten Otonom

Program kecil yang berjalan terus di NAS atau server rumah. Ia mengambil **misi** dari aplikasi PegawaiKu, mengerjakannya dengan Claude dan tool yang ada (riset web, Drive, presentasi, gambar, router MikroTik), lalu melapor. Aksi berisiko tidak pernah dijalankan sebelum Anda menyetujuinya.

```
Anda (HP / laptop)                Supabase (cloud)                 NAS di rumah
┌──────────────────┐  misi   ┌────────────────────┐  ambil   ┌──────────────────────┐
│ menu Asisten     │ ──────► │ auto_missions      │ ◄─────── │ pekerja (Docker)     │
│ Telegram (ops.)  │ ◄────── │ auto_runs          │ ───────► │  ├─ Claude API       │
│ Setujui / Tolak  │ setuju  │ auto_approvals     │  hasil   │  ├─ web, Drive       │
└──────────────────┘ ──────► │ auto_memory        │          │  └─ router 192.168.x │
                             └────────────────────┘          └──────────────────────┘
```

Pekerja hanya membuat koneksi **keluar** (Supabase, penyedia model, Telegram) dan ke perangkat di LAN. Tidak ada port yang dibuka ke internet.

## 1. Pasang di database (sekali)

Jalankan migrasi `supabase/migrations/0015_autopilot.sql` lewat **Pengaturan → Pembaruan**, atau tempel isinya di Supabase → SQL Editor. Migrasi ini menambah tabel misi, persetujuan, memori, agent **Arka**, dan tool baru.

## 2. Jalankan pekerja

```bash
cp worker/env.example worker/.env      # isi nilainya (lihat komentar di file)
docker compose -f worker/docker-compose.yml up -d --build
docker logs -f pegawaiku-asisten       # harus muncul: pekerja "…" mulai
```

Synology: **Container Manager → Project → Create**, pilih folder repo ini dan file `worker/docker-compose.yml`.

Tanpa Docker (butuh Node.js 22):

```bash
npm ci && npm run worker               # membaca .env.local bila ada
```

Nilai yang wajib diisi di `worker/.env`:

| Variabel | Dari mana |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase → Project Settings → API (rahasia) |
| `AUTOPILOT_ORG_ID` | Aplikasi → menu **Asisten** → "Menyiapkan pekerja" |

Kunci model (Claude) dibaca dari **Pengaturan → Kunci API** organisasi. Bila kosong, pekerja memakai `ANTHROPIC_API_KEY` dari `.env` dan memotong kredit seperti chat.

Setelah berjalan, halaman **Asisten** menampilkan "Pekerja … aktif".

## 3. Apa yang butuh persetujuan

| Jenis aksi | Contoh | Perilaku |
|---|---|---|
| Membaca | cari web, baca Drive, `GET` ke router | Langsung jalan |
| Menulis di dalam aplikasi | simpan file, buat presentasi/gambar, buat tugas, catat memori | Langsung jalan (atau minta izin bila misi diset "semua perubahan") |
| Berisiko | `POST/PATCH/DELETE` ke router, menerbitkan landing page, menghapus file/tugas, API luar | **Selalu berhenti** sampai Anda menekan Setujui |
| Tool yang tidak dikenal | — | Dianggap berisiko |

Jaminan yang ditegakkan kode dan diuji (`npm test`):

- Yang dijalankan adalah **persis** input yang tampil di kartu persetujuan.
- Aksi yang disetujui dijalankan **paling banyak sekali**, walau pekerja mati di tengah jalan.
- Aksi yang ditolak atau kedaluwarsa (72 jam) tidak dijalankan.
- Hanya owner/admin organisasi yang bisa menyetujui (ditegakkan RLS database).
- Misi yang **diusulkan** asisten tidak berjalan sebelum Anda mengaktifkannya.

## 4. Router MikroTik

Pekerja memanggil REST API RouterOS v7 lewat kunci organisasi `mikrotik` (Pengaturan → Kunci API) berformat:

```
https://192.168.10.1|asisten|KATA_SANDI
```

Saran pengamanan (contoh perintah RouterOS — sesuaikan alamat dan nama dengan jaringan Anda, jalankan di Safe Mode):

```routeros
# User khusus, bukan admin. Mulai dengan hanya-baca; tambahkan write bila ingin asisten bisa mengubah.
/user group add name=asisten-baca policy=read,api,rest-api
/user add name=asisten group=asisten-baca password="GANTI" address=192.168.50.10

# REST lewat HTTPS, hanya dari NAS
/ip service set www-ssl disabled=no address=192.168.50.10/32
/ip firewall filter add chain=input src-address=192.168.50.10 protocol=tcp dst-port=443 action=accept comment="PegawaiKu asisten"
```

Agar asisten bisa **mengubah** pengaturan (setelah Anda menyetujui tiap perubahan), beri grup dengan `write`. Sebelum perubahan pertama di setiap run, pekerja menyimpan backup (`/system backup save name=pegawaiku-TANGGAL-JAM`). Bila backup gagal, perubahan **dibatalkan**; biasanya grup user perlu tambahan policy `policy,sensitive`. Backup lama di router perlu Anda bersihkan sesekali.

**Sertifikat.** Sertifikat buatan router tidak dipercaya Node.js. Jangan mematikan verifikasi TLS; ekspor sertifikatnya dan pasang sebagai CA tepercaya:

1. Di router: buat sertifikat dengan subject-alt-name `IP:192.168.10.1`, pasang ke `www-ssl`, lalu ekspor (`/certificate export-certificate …`).
2. Salin file `.crt` ke `worker/certs/router.crt`.
3. Aktifkan bagian `NODE_EXTRA_CA_CERTS` dan `volumes` di `worker/docker-compose.yml`, lalu `up -d` lagi.

Switch Ruijie dan HSAirPo tidak punya API resmi, jadi tidak dikendalikan pekerja. Simpan dokumentasi port dan VLAN-nya di Drive project; misi "Cek kesehatan jaringan" membandingkannya dengan keadaan router.

## Tab Jaringan

Pekerja yang sama mengisi tab **Jaringan** di aplikasi (butuh migrasi `0016_network.sql`):

- **Router MikroTik**: tiap menit membaca resource, interface beserta laju unduh/unggah, lease DHCP, dan pengguna hotspot. Pemantauan hanya memakai `GET`.
- **Switch, AP, NAS, NVR**: tidak punya API, jadi dicek hidup/matinya lewat koneksi TCP ke port manajemennya, ditambah tanda "terlihat router" dari tabel ARP. Pengaturannya tetap lewat halaman perangkat masing-masing.
- **Perintah dari web** (hanya owner/admin): backup, hidupkan/matikan interface, tetapkan alamat DHCP, putuskan pengguna hotspot. Daftarnya tertutup; pekerja menolak jenis lain. Mematikan interface selalu didahului backup, dan dibatalkan bila backup gagal. Perintah yang menunggu lebih dari 10 menit tidak dijalankan.

Untuk perintah, user REST di router butuh policy `write` (dan biasanya `policy,sensitive` untuk backup). Dengan user hanya-baca, pemantauan tetap berjalan dan perintah gagal dengan pesan dari router.

## Tab NAS

Pekerja yang sama mengisi tab **NAS** (butuh migrasi `0017_nas.sql`). Semua bagian hanya membaca; isi file tidak pernah dikirim keluar NAS.

| Bagian | Sumber | Yang perlu disiapkan |
|---|---|---|
| Kesehatan (suhu, disk, RAID, kipas, CPU, memori, pembaruan DSM) | SNMP | DSM → Control Panel → Terminal & SNMP → **SNMP**: aktifkan, sebaiknya SNMPv3. Isi `NAS_SNMP_HOST` dan `NAS_SNMP_USER` / `_AUTH_PASS` / `_PRIV_PASS` di `worker/.env` |
| Docker (status, health, CPU, memori, jumlah restart) | `docker-proxy` | Sudah ada di `docker-compose.yml`: proxy hanya mengizinkan GET, pekerja tidak memegang socket Docker |
| Penyimpanan, indeks file, file kembar, cari file | Folder yang di-mount di `/nas/<nama>` | Tambahkan baris `- /volume1/<Folder>:/nas/<Folder>:ro` di `docker-compose.yml`. Selalu `:ro` |

**Izin baca (Synology).** Shared folder Synology memakai ACL (`drwxrwxrwx+`). Pengguna bawaan container (`node`, uid 1000) tidak dikenal DSM sehingga indeks berisi 0 file dan `ls /nas/<Folder>` di dalam container memberi `Permission denied`. Jalankan pekerja sebagai akun DSM yang punya akses ke folder itu: cari uid/gid-nya dengan `id <akun>` lewat SSH (mis. `uid=1027 gid=100(users)`), lalu aktifkan baris `user: "<uid>:<gid>"` di `docker-compose.yml` dan jalankan `docker compose -f worker/docker-compose.yml up -d`. Pekerja sekarang bisa membaca (dan, untuk mount tanpa `:ro`, memindah) semua yang bisa diakses akun itu, jadi pilih akun yang aksesnya secukupnya.

**Indeks file** berjalan 2 menit setelah pekerja menyala lalu tiap `NAS_INDEX_HOURS` (default 6 jam). Putaran pertama bisa berjam-jam untuk NAS berukuran terabyte; berikutnya hanya file yang berubah yang dibaca. Folder sistem (`@eaDir`, `#recycle`, `#snapshot`) dan berkas tersembunyi dilewati. Yang disimpan di database: nama, lokasi, ukuran, tanggal, jenis, dan sidik jari isi (sha256).

**File kembar** dideteksi dua tahap: sidik jari cepat (ukuran + 64 KiB awal + 64 KiB akhir) untuk semua file, lalu sha256 penuh hanya untuk calon kembar. Belum ada yang dipindah atau dihapus.

Asisten bisa memakai `nas_overview` dan `nas_search` (hanya membaca), mis. "cari file kontrak 2025" atau "container mana yang sering restart?".

### Aksi NAS (tahap 2, butuh migrasi `0018_nas_actions.sql`)

| Aksi | Dari mana | Yang terjadi |
|---|---|---|
| Pindahkan salinan kembar | Tombol di bagian File kembar, atau usulan Asisten (`nas_propose` kind `kembar`) | Isi dicek ulang (sha256), lalu salinan selain yang dipilih dipindah ke `<folder>/_Duplikat/…`. Folder `_Duplikat` tidak diindeks |
| Kelompokkan file | Usulan Asisten (`nas_propose` kind `kelompokkan`, maks 500 file per usulan) | File dipindah sesuai daftar; indeks ikut diperbarui |
| Kembalikan | Tombol pada aksi yang selesai | Semua pemindahan aksi itu dibalik |
| Restart container | Tombol di tabel Docker | Lewat `docker-proxy` dengan `ALLOW_RESTARTS=1`; pekerja sendiri tidak bisa direstart dari web |

Aturan yang ditegakkan kode dan diuji (`tests/nas-actions.test.ts`): tidak ada yang dihapus; tujuan yang sudah ada tidak ditimpa; lokasi harus di dalam shared folder yang di-mount (tanpa `..`, symlink, atau folder sistem); usulan Asisten tidak berjalan sebelum owner/admin menekan Setujui (juga ditegakkan RLS); aksi restart yang menunggu lebih dari 15 menit dan aksi lain lebih dari 7 hari tidak dijalankan.

Supaya pekerja bisa memindah file, mount folder **tanpa** `:ro`. Biarkan `:ro` pada folder yang hanya ingin dipantau.

### NetKu (butuh migrasi `0019_netku.sql` dan NetKu ≥ 1.10.0)

Kalau NetKu berjalan di NAS yang sama, pekerja bisa menarik datanya tiap menit. Data itu tampil di bagian **NetKu** di tab Jaringan, dan Arka bisa membacanya dengan alat `netku_overview`. Isinya:
- semua perangkat di jaringan: nama, IP, VLAN, vendor, perangkat baru, yang diblokir, serta AP WiFi dan sinyalnya;
- AP dan switch Ruijie;
- beban router dan trafik WAN.

Tahap ini **hanya membaca**. Blokir MAC, nama panggilan, dan IP tetap masih diatur dari halaman NetKu.

1. Di NetKu, buka **Pengaturan → API untuk aplikasi lain → Buat token baca**. Salin token `nk_…` (token hanya tampil sekali).
2. Di `worker/.env`, isi `NETKU_URL=http://192.168.50.10:8088` dan `NETKU_TOKEN=nk_…`, lalu buat ulang container pekerja.
3. Log pekerja menulis `NetKu: terhubung`. Kalau token salah atau NetKu masih versi lama, log dan tab Jaringan menjelaskan penyebabnya.

NetKu tetap tidak dibuka ke internet. Yang menghubunginya hanya pekerja, dari dalam jaringan rumah.

## 5. Persetujuan lewat Telegram (opsional)

1. Buat bot lewat **@BotFather**, salin token-nya.
2. Kirim pesan apa saja ke bot itu, lalu cari `chat.id` Anda (mis. lewat **@userinfobot**).
3. Simpan di Pengaturan → Kunci API → Telegram dengan format `TOKEN|CHAT_ID`.

Pekerja lalu mengirim setiap permintaan persetujuan dengan tombol **Setujui / Tolak**, serta laporan selesai/gagal. Kirim `/misi <perintah>` ke bot untuk memberi pekerjaan baru dari HP. Hanya chat dengan `CHAT_ID` tersebut yang dilayani.

## 6. Belajar kebiasaan

- Semua pegawai AI membaca tabel `auto_memory` di setiap chat dan misi.
- Templat **Belajar kebiasaan saya** (tiap malam) membaca pesan Anda 7 hari terakhir, mencatat preferensi yang stabil, dan mengusulkan misi rutin.
- Anda bisa melihat, menghapus, dan menambah catatan di menu **Asisten**. Kata sandi dan kunci ditolak masuk memori.

## 7. Batasan yang perlu diketahui

- Asisten membaca halaman web. Halaman bisa berisi teks yang mencoba mengarahkan AI. Aksi berisiko tetap tertahan di persetujuan, jadi **baca kartu persetujuan sebelum menekan Setujui**.
- Aksi "menulis di dalam aplikasi" berjalan tanpa izin secara default. Pakai mode "semua perubahan" untuk misi yang ingin Anda awasi penuh.
- Kunci `service_role` memberi akses penuh ke database. Simpan `worker/.env` hanya di NAS dan isi `AUTOPILOT_ORG_ID`.
- Setiap run memakai token model. Interval misi rutin dibatasi minimal 30 menit.

## Variabel lain

Lihat `worker/env.example`: `AUTOPILOT_MODEL`, `AUTOPILOT_POLL_SECONDS`, `AUTOPILOT_PROJECT_ID`, `AUTOPILOT_ROUTER_BACKUP`, `AUTOPILOT_WORKER_NAME`.
