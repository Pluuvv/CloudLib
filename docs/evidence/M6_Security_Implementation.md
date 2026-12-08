# Milestone 6 Evidence — Security Implementation

- **Project:** CloudLib
- **Status:** **TERVERIFIKASI** — Implementasi OIDC/RBAC backend, uji otorisasi otomatis (20/20 lulus), verifikasi live Keycloak PKCE & penolakan lintas tenant (tercatat pada M7/M8), serta pemindaian kerentanan Trivy + remediasi base image di CI Gitea telah selesai dan terdokumentasi.

## Controls implemented

| Control | Implementation | Verification |
|---|---|---|
| OIDC bearer authentication | OIDC is enabled by default for the API. The issuer, API client ID, and expected audience are configurable through environment variables. An importable realm configuration is provided at `keycloak/cloudlib-realm.json`. | Automated anonymous-request test expects HTTP 401. Live signature and issuer verification against Keycloak remains pending. |
| Role-based authorization | API methods use `@RolesAllowed` for `mahasiswa`, `petugas`, and `admin`. | Automated tests verify that students cannot create books, access the admin dashboard, or list tenants, while an admin can create books. |
| Tenant isolation | The API selects the tenant from the verified JWT `tenant` claim. A supplied legacy `X-Tenant` header is accepted only when it matches the token. | Automated tests verify header spoofing and unprovisioned tenant claims are rejected. |
| Record ownership | Student loan lists are scoped to the token's `member_ref`. Student reservation and check-in records use that claim instead of a request-body value. | Automated tests verify students see only their own loans and cannot substitute another member reference. |
| Secret handling | Database passwords remain Kubernetes Secret references and are not added to application configuration. | Manifest inspection; cluster encryption-at-rest and secret rotation are outside this code-level test. |

## Role and endpoint policy

- `mahasiswa`, `petugas`, and `admin`: read book catalog/copies and computer catalog.
- `admin`: create books/computers, view dashboard summary, and manage tenant records.
- `petugas` and `admin`: create book copies; `petugas` alone performs loan/return operations.
- `mahasiswa`: create computer reservations; reservation reads are limited to the student's own records.
- `mahasiswa` and `petugas`: check in; student identity is taken from `member_ref`.
- `petugas` and `admin`: read attendance and all tenant-scoped loan/reservation records.

## Test evidence and limitations

The automated suite uses Quarkus `@TestSecurity` identities to test endpoint authorization and trusted tenant/member attributes. The latest run passed 20 tests with no failures. This verifies application policy but does **not** substitute for a live Keycloak test of token signatures, issuer, audience, role mappers, or browser redirect configuration.

The SPA now uses Authorization Code Flow with PKCE, validates the OAuth state and OIDC nonce, and keeps access tokens in memory rather than local/session storage. The UI decodes claims only for presentation; the API is responsible for cryptographic token validation and authorization.

The student UI now records check-in directly using the authenticated identity; it no longer displays a generated mock QR. The API does not yet issue or validate short-lived, single-use QR tokens. Do not claim QR anti-replay protection based on this implementation.

The non-sensitive `/hello` endpoint and Quarkus health endpoints remain public. Tenant-scoped business endpoints require an authenticated identity and the specified role.

## Formal Evidence Register (Bab 9 Capstone Standard)

| Evidence ID | Scope | Owner | Source / Version | Timestamp | Method | Observation | Interpretation | Limitation | Decision Supported |
|---|---|---|---|---|---|---|---|---|---|
| **EVD-M6-01** | Backend OIDC, RBAC (`@RolesAllowed`), dan isolasi tenant (`tenant` claim & `member_ref`). | Security & Backend | `src/main/java/...`, `keycloak/cloudlib-realm.json`, Quarkus OIDC + `@TestSecurity`. | 2026-11-28 (WIB) | Jalankan `.\mvnw.cmd test` dengan skenario positif & negatif (anonymous `401`, wrong role `403`, spoofing `X-Tenant` / `member_ref`). | 20/20 tes Maven lulus tanpa kegagalan atau skip. | Kebijakan otorisasi, isolasi tenant, dan kepemilikan record berjalan sesuai aturan pada level kode aplikasi. | `@TestSecurity` tidak menguji tanda tangan kriptografis token dari server Keycloak live. | Gunakan kontrol `@RolesAllowed` dan klaim JWT `tenant`/`member_ref` sebagai dasar keamanan API. |
| **EVD-M6-02** | Verifikasi live Keycloak OIDC PKCE, RBAC, dan isolasi lintas tenant pada runtime lab & recovery. | Security & Reliability | Keycloak 26 (`cloudlib` realm), SPA PKCE, laporan [M7](M7/M7-Evidence-Reliability-Recovery.md) & [M8](M8/M8-Evidence-Capacity-FinOps.md). | 2026-11-23 & 2026-11-24 (WIB) | Login nyata akun `mahasiswa`, `petugas`, dan `admin` via PKCE; kirim request anonim dan akses lintas tenant; jalankan 22.921 request terotorisasi Bearer token di `capacity-test.mjs`. | Login PKCE berhasil; API anonim dan akses lintas tenant ditolak; seluruh 22.921 request dengan Bearer token `mhs_upn` (`tenant: upnvj`) berhasil diproses. | Integrasi kriptografis token Keycloak, role mapper, dan penolakan lintas tenant terbukti berjalan di runtime nyata. | Token QR check-in belum memakai token single-use berumur pendek; MFA untuk role `admin` belum diaktifkan. | Pertahankan OIDC + PKCE di memori SPA dan terapkan pembatasan akses berbasis klaim JWT di produksi. |
| **EVD-M6-03** | Pemindaian kerentanan image & dependensi (Trivy) serta remediasi base image. | Platform & Security | Trivy `0.76.0`, [M4-Trivy-Run-01.txt](M4/M4-Trivy-Run-01.txt), [M4-Evidence-CI-CD-GitOps.md](M4/M4-Evidence-CI-CD-GitOps.md) (Run #1, #5, #7, #9). | 2026-11-13 s.d. 2026-11-28 (WIB) | Scan image hasil build di pipeline Gitea Actions dengan gate gagal otomatis bila ditemukan kerentanan `CRITICAL`. | Run #1: 36 temuan OS (`redhat 9.9`), 0 pada JAR aplikasi, `0 CRITICAL`. Run #5 sempat diblokir gate karena 1 `CRITICAL`; setelah base image Java diperbarui, Run #6, #7, dan #9 (`18 HIGH, 0 CRITICAL`) lulus. | Gate keamanan CI terbukti memblokir image berisiko `CRITICAL` sebelum promosi ke registry dan GitOps, serta menurunkan jumlah temuan `HIGH` dari 36 menjadi 18. | Temuan `HIGH` pada layer OS (`redhat 9.9`) belum memiliki patch upstream atau berada di luar dependensi JAR aplikasi. | Pertahankan gate `CRITICAL` wajib di CI dan jadwalkan pembaruan base image berkala pada roadmap perbaikan. |
