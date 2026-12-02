# Recovery database utama CloudLib

Alur aktif menggunakan deployment Kubernetes `capstone/cloudlib-app`, URL `http://cloudlib.localhost:8088`, database `capstone` pada `capstone-postgres`, dan worker `cloudlib-primary-recovery-worker`. Tidak memerlukan aplikasi/PostgreSQL recovery terpisah atau observer port 19090.

## Persiapan laptop

1. Pastikan lab utama dan OIDC berfungsi, PostgreSQL 17, Node.js 22+, client PostgreSQL 17, age/age-keygen, tar, Docker dan kubectl tersedia.
2. Buat konfigurasi privat dari contoh backup/worker/recovery-test versi 2. Simpan di `reliability/.runtime/primary/`, isi path absolut, namespace UID/context/server, system identifier PostgreSQL dan image digest/commit yang benar-benar berjalan. Jangan menyalin nilai privat laptop lain. Source dan recovery connection menunjuk server utama yang sama; source database `capstone`, logical source `cloudlib-business`.
3. Ambil backup baseline tervalidasi sebelum migrasi role. Jalankan `provision-primary.sql` melalui owner hanya setelah server/database diverifikasi. Atur password unik secara privat. Role aplikasi `cloudlib_app` bukan superuser/CREATEDB/CREATEROLE; worker `cloudlib_recovery_worker` memiliki hak maintenance terbatas yang diperlukan skrip. Role admin `capstone` tetap terpisah.
4. Konfigurasi GitOps aktif harus memakai `DB_USER: cloudlib_app`, password aplikasi dalam Secret, dan `QUARKUS_DATASOURCE_JDBC_VALIDATE_ON_BORROW: "true"`. Validasi koneksi saat dipinjam mencegah pool pada beberapa pod memakai koneksi mati setelah DROP. Ada biaya validasi tiap peminjaman koneksi. Deploy dan verifikasi login/data melalui URL utama.
5. Konfigurasi backup host memakai tools yang dapat mencapai server utama. Pada lab ini koneksi tools memakai `docker exec -i -e PGPASSWORD -e PGOPTIONS capstone-postgres <tool>`; tidak ada password di argumen. Identitas server sumber diperiksa sebelum dump. Worker container memakai tools native dan koneksi TCP, tanpa Docker socket.
6. Konfigurasi container berada di `.runtime/primary/container/{backup.json,worker.json,identity}`. Backup dir container `/backups`, transient dir `/tmp/cloudlib-backup`, state worker `/var/lib/cloudlib-worker`, target `capstone`, candidate `cloudlib_restore_candidate`, interval 1000 ms. Host/container harus menunjuk arsip dan image yang sama. Batasi ACL direktori/kunci pada operator dan SYSTEM; pastikan file mewarisi izin direktori dan benar-benar dapat dibaca operator/container.
7. Isi `.runtime/.env` dengan variabel contoh primary dan akun fixture OIDC yang memang sudah disiapkan tim. `CLOUDLIB_PRIMARY_NETWORK` harus nama network PostgreSQL existing, bukan network baru. Jangan mengubah claim/password pengguna existing untuk memaksa tes lulus.

```powershell
docker compose --env-file reliability/.runtime/.env -f reliability/compose.primary.yaml up -d --build
```

Backup harian tetap memakai installer/scheduler existing (20.00 WIB, retensi tujuh hari). Arahkan konfigurasi task ke backup primary versi 2. Pada laptop demo, task existing masih membaca `.runtime/worker/host-backup.json`; isinya sudah dimigrasi ke kontrak primary. Jangan membuat task duplikat.

## Demo

Jalankan dari root repo aplikasi. Selama demo, hentikan penulisan pengguna lain: seluruh perubahan sesudah snapshot bisa hilang. Simpan backup baseline sebelum transaksi fixture.

```powershell
# Persiapan A -> backup -> B dan dry-run. Tidak menghapus database.
.\scripts\prepare-primary-recovery.ps1

$config = (Resolve-Path .\reliability\.runtime\primary\recovery-test.json).Path
$privateEnv = (Resolve-Path .\reliability\.runtime\.env).Path

# Pemeriksaan ulang tanpa injeksi.
.\scripts\recovery-test.ps1 -ConfigPath $config -EnvFile $privateEnv -DryRun

# Hanya lanjut setelah PREFLIGHT_OK. Benar-benar DROP database utama.
.\scripts\recovery-test.ps1 -ConfigPath $config -EnvFile $privateEnv

# Opsional: keluaran JSON untuk otomasi.
.\scripts\recovery-test.ps1 -ConfigPath $config -EnvFile $privateEnv -DryRun -Json
```

Terminal menampilkan lima tahap, SQL DROP, hasil LULUS/GAGAL, RTO/RPO dan path hasil. JSON lengkap disimpan di `.runtime/primary/database-result.json`; dry-run memakai `.preflight.json` dan tidak menimpa hasil injeksi terakhir. Checkpoint sekali pakai; panggil preparer lagi setelah LULUS untuk demo berikutnya.

## Cara pemulihan dan pembatasannya

Worker memakai koneksi maintenance ke database `postgres`. Setelah server terautentikasi cocok dan katalog mengonfirmasi `capstone` hilang, worker mengambil lock, memblokir login role aplikasi dan memutus koneksinya, memulihkan snapshot ke candidate, memeriksa tabel/sequence/schema, memastikan target masih hilang, rename candidate menjadi `capstone`, lalu membuka login. Tidak ada DROP utama di worker. Koneksi aplikasi tetap memakai URL/nama DB yang sama; recovery normal tidak bergantung restart pod manual.

Candidate adalah database sementara pada server utama yang sama. Tidak pernah overwrite target existing. PostgreSQL mati/timeout atau HTTP 500 saja tidak memicu restore. Restore parsial, candidate existing, identitas salah atau worker terputus memerlukan inspeksi operator.

Preparer membuat `.cloudlib-drill.lock/pin.json` sebelum A, mengizinkan satu backup producer memakai token privat, lalu mem-pin snapshot setelah A. Scheduler versi 2 menolak pembuatan/retensi saat lock aktif; worker menggunakan snapshot yang dipin untuk drill. Sesudah LULUS injector melepas pin milik run tersebut. Kegagalan mempertahankan checkpoint/lock untuk inspeksi; jangan menghapusnya hanya agar pengujian bisa diulang. Persiapan yang gagal mungkin sudah membuat transaksi; jangan jalankan ulang tanpa memeriksa.

Jika hasil gagal sesudah injeksi, simpan JSON dan cocokkan status worker, selectedBackupId, ketersediaan data, role login dan kandidat. Selesaikan/validasi insiden dahulu. Jika perlu pemulihan manual, gunakan candidate dan verifikasi yang sama, bukan restore ke database existing. Backup baseline pra-fixture tersedia pada `.runtime/primary/baseline.json`; menggunakannya juga menghilangkan semua perubahan sesudah snapshot baseline.

Tes lulus memerlukan kehilangan DB dan dampak aplikasi teramati, data tenant/schema/sequence/migrasi sesuai snapshot, A kembali/B hilang, login nyata, reservasi/kunjungan, pengembalian buku dan penolakan lintas tenant. Full RTO dihitung sampai seluruh pemeriksaan selesai; SQL restore saja tidak cukup. Target RTO <=1 jam, RPO <=24 jam. Backup lokal satu drive tidak melindungi kehilangan laptop/volume; belum ada PITR/failover.

## Monitoring dan stack lama

Prometheus hanya memiliki dua target: `cloudlib-app` dan `prometheus`. Hasil RTO/RPO tersedia di terminal/JSON, bukan endpoint recovery. Observer tidak dijalankan. Stack isolated lama dipensiunkan sesudah primary acceptance; volume dan bukti lama dipertahankan sebagai sejarah, bukan dependensi demo aktif.
