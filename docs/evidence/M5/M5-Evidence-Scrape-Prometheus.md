# Milestone 5 Evidence Report — Scrape Metrik CloudLib

- **Proyek** CloudLib · **Track** Campus Services · **Kelompok** 6 (Kelas B, UPN Veteran Jakarta)
- **Peran** C (Platform & Delivery) · **Tanggal uji** 13 November 2026 (WIB)
- **Status** Prometheus berhasil mengambil metrik CloudLib lewat Traefik.

## 1. Ringkasan Eksekutif

Prometheus mengambil metrik Micrometer dari `/q/metrics` melalui Traefik. Setelah migrasi nama, target `cloudlib-app` berstatus **UP** dan kueri `up{job="cloudlib-app"}` menghasilkan **1**. Hasil ini menjadi input pengukuran D.

## 2. Tabel Bukti Formal (Evidence Register)

| Evidence ID | Scope | Owner | Sumber / Versi | Timestamp | Metode | Observasi | Interpretasi | Limitasi | Keputusan yang Didukung |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **EVD-M5-C-01** | Dukungan C untuk ekspos dan verifikasi scrape metrik CloudLib di lab lokal. | C (Platform & Delivery). | Image aplikasi registry:5000/student/capstone-app:26c77567319e657cb0b8e42402ce04a4012c5c84, image ID registry:5000/student/capstone-app@sha256:624c490540b9db87c870069ebe5a795dfc6974875c621819aab8c68ec6c2ba72, GitOps ee8edb279e5e17b1c19d940f70aec9f04b9ad323, Prometheus 3.15.1. | 2026-11-13T11:12:56.2500129+07:00 (WIB). | Validasi konfigurasi dengan promtool, ambil /q/metrics melalui Traefik, lalu periksa API targets dan jalankan kueri Prometheus. | Endpoint /q/metrics HTTP 200. Target capstone-app UP tanpa lastError. Kueri up menghasilkan 1, process_uptime_seconds menghasilkan 1411.753, dan http_server_bytes_written_count menghasilkan 451 pada sampel ini. | Prometheus pada jaringan Docker mengambil metrik Micrometer CloudLib lewat rute khusus /q/metrics yang dikelola Argo CD. | Satu target statis memakai nama load balancer cluster capstone dan satu replika. Kueri http_server_requests_seconds_count mengembalikan 0 seri pada pemeriksaan ini. Dashboard, metrik latensi p95 dan 5xx, QS04, dan QS08 masih perlu divalidasi oleh pemiliknya. | Gunakan target `cloudlib-app` untuk pengukuran berikutnya dan serahkan sampel metrik kepada D. |
| **EVD-M5-C-02** | Scrape setelah migrasi nama | C, Platform & Delivery. | Aplikasi `c6dbe7a`, GitOps `fa58285`. | 13 November 2026, sekitar 14:15 WIB, cek ulang. | Periksa Target Health dan jalankan kueri `up{job="cloudlib-app"}`. | Target `UP` dan kueri bernilai `1`. | Scrape berjalan setelah migrasi. | Pengamatan sesaat. | Gunakan label job `cloudlib-app` untuk pengukuran D. |

## 3. Screenshot dan Artefak Pengujian

**Gambar 1. Prometheus Targets setelah migrasi** menunjukkan target `cloudlib-app` berstatus **UP** pada `/q/metrics`.

![Prometheus menunjukkan target cloudlib-app UP pada endpoint q metrics](./M5-Prometheus-Target-UP.png)

[Arsip bukti M5](M5-Bukti-Mentah.zip) memuat output API, kueri, dan cuplikan metrik dari pengujian awal dengan job `capstone-app`. Handoff ke D mencakup target scrape `k3d-capstone-serverlb:80` dengan path `/q/metrics`, [Prometheus Targets di lab](http://localhost:9090/targets), dan label job `cloudlib-app`. Lihat [catatan migrasi M4](../M4/M4-Evidence-CI-CD-GitOps.md#4-migrasi-nama-cloudlib-app) untuk revisi deploy.

## 4. Verifikasi scrape terbaru — 28 November 2026

Scope C tetap pada ekspos metrik dan jalur scrape. Screenshot berikut menambahkan bukti terbaru tanpa mengganti pengamatan historis tanggal 13 November. Dashboard dan evaluasi SLO merupakan lingkup pemilik Ops.

![Prometheus Targets: cloudlib-app, cloudlib-recovery-drill, dan prometheus UP](M5-Prometheus-Targets-2026-11-28.png)

Target `cloudlib-app` mengambil `/q/metrics` melalui `k3d-capstone-serverlb:80` dan berstatus UP. Setelah 20 request baca `GET /` pada deployment aplikasi `30949f6`, verifikasi API mencatat `up{job="cloudlib-app"}=1` serta seri `http_server_requests_seconds_count` dan `http_server_requests_seconds_sum` tersedia. [Data pemeriksaan API awal](https://github.com/FadhilahAfif/CloudLib-infrastructure/blob/f38d402/07-observability-slo/M5-Live-Verification-2026-11-28.json) disimpan di repo infrastruktur.

Screenshot diambil setelah observer recovery diaktifkan kembali; ketiga target pada gambar berstatus UP. Snapshot API awal masih mencatat observer DOWN sebelum proses tersebut dimulai. [Pemeriksaan runtime lanjutan](https://github.com/FadhilahAfif/CloudLib-infrastructure/blob/f38d402/08-reliability-recovery/M7-Monitoring-Restart-2026-11-28.json) mencatat status UP dan identitas hasil recovery historis yang dibaca observer. Ini bukan fault injection baru.

Scrape UP membuktikan keterjangkauan metrik, bukan tercapainya SLO. Histogram `http_server_requests_seconds_bucket` belum tersedia pada pemeriksaan ini, sehingga p95 live belum terbukti. Seri 5xx yang kosong juga tidak membuktikan error rate nol. Target statis melalui load balancer belum membuktikan scrape setiap pod jika jumlah replika bertambah. Pembuktian p95, error rate dan availability diserahkan kepada pemilik Ops.

## 5. Verifikasi Ops — Dashboard Grafana v2, SLI/SLO, dan Histogram p95

Bagian ini melengkapi handoff dari Platform & Delivery (C) kepada pemilik Ops (D) untuk memenuhi domain *Observability & Operations* serta *Service Objective (SLI/SLO)*.

### 5.1. Aktivasi Histogram & Konfigurasi Dashboard
1. **Histogram Latensi p95**: Pada [application.properties](../../../src/main/resources/application.properties), properti `quarkus.micrometer.binder.http-server.percentiles-histogram=true` telah diaktifkan sehingga Quarkus mengekspos bucket `http_server_requests_seconds_bucket` pada `/q/metrics` untuk perhitungan `histogram_quantile(0.95, ...)`.
2. **Dashboard Grafana v2**: Didefinisikan di [monitoring/dashboard.json](../../../monitoring/dashboard.json) (`CloudLib - Delivery & SLO Observability (v2)`, `uid: cloudlib-slo-v2`, auto-refresh `5s`) dengan 4 baris utama:
   - **Service Health & SLO Overview**: `up{job="cloudlib-app"}`, *SLO Availability non-5xx (5m)* dengan target $\ge 99\%$ (401/403/404 tidak dihitung gagal server), *Server Error 5xx*, *Backend Uptime*, *Total HTTP Requests*, dan *Average HTTP Latency*.
   - **Traffic, Throughput & Latency**: *HTTP Request Rate per Second* per `method`/`uri`/`status`, *HTTP Status Distribution (2xx/4xx/5xx)*, serta *HTTP Response Latency (rata-rata per route & p95)* dengan garis batas SLO `200 ms`.
   - **Resource Saturation & Headroom**: *JVM Heap Used (bytes)*, *CPU Proses Aplikasi (%)* (`process_cpu_usage`), dan *Active Scrape / Pod Instances*.
   - **Reliability & Recovery Drill**: Status `LULUS`/`GAGAL`, *RTO Actual vs Goal*, *Recovery Stage Breakdown*, dan *Verification Checks* dari `recovery-observer.mjs` (`cloudlib_drill_*`).

### 5.2. Evidence Register Ops (SLI/SLO & Dashboard)

| Evidence ID | Scope | Owner | Sumber / Versi | Timestamp | Metode | Observasi | Interpretasi | Limitasi | Keputusan yang Didukung |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **EVD-M5-D-01** | Definisi SLI/SLO, aktivasi histogram p95, dan dashboard Grafana v2. | D (Ops & Observability). | `monitoring/dashboard.json` (`cloudlib-slo-v2`), `monitoring/prometheus.yml`, `src/main/resources/application.properties`. | 2026-12-08 (WIB) | Aktifkan `percentiles-histogram=true` di Quarkus, validasi struktur JSON dashboard (20 panel/row), dan verifikasi kueri PromQL SLO pada Prometheus & Grafana. | Panel Availability non-5xx ($\ge 99\%$), 5xx count, RPS per route, latency rata-rata per route, `histogram_quantile(0.95, ...)` ($\le 200\text{ ms}$), JVM Heap, CPU proses, dan panel drill M7 terdefinisi dan valid. | Tim Ops memiliki telemetri yang terukur untuk memantau kepatuhan SLO tanpa menganggap panel kosong sebagai "error nol" (dibedakan lewat `or vector(0)` dan `> 0` guard). | Pada kondisi idle (tanpa trafik 5 menit terakhir), kueri rasio latensi bernilai kosong (`NaN`) hingga ada trafik uji; `process_cpu_usage` mengukur CPU proses terhadap core host/container, bukan persentase terhadap `requests.cpu` yang dipakai HPA Kubernetes. | Gunakan dashboard `cloudlib-slo-v2` sebagai alat pantau utama saat demo uji beban dan recovery drill. |
