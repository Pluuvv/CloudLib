# Recovery database utama

Alur aktif menggunakan aplikasi utama dan database `capstone`. Baca [panduan recovery utama](PRIMARY-RECOVERY.md). Bagian isolated/observer di bawah disimpan sebagai dokumentasi historis dan tidak lagi menjadi prasyarat demo utama.

# CloudLib recovery baseline

For the verified local demo commands, measured QS05/QS06 results and monitoring, use [the M7 demo runbook](../docs/evidence/M7/M7-Evidence-Reliability-Recovery.md).

For another team member's laptop, start with [M7 setup and scheduled backup installation](SETUP-M7.md) and the shared [private-env template](m7.env.example).

Both drill configs can set the same absolute `latestResultFile` for the observer while retaining separate `resultFile` paths (for example `database-result.json` and `pod-result.json`). Only an actual injected run updates this shared result; dry-run and pre-injection failures preserve it. The dashboard then follows QS05 or QS06 automatically. QS05 has no database RPO or restore stages.

## M7 injector-only Recovery Test (task06)

`scripts/recovery-test.ps1 -ConfigPath <absolute-drill.json> [-DryRun] [-EnvFile <private-env-file>]` runs the public test. Copy `recovery-test.config.example.json` into private runtime storage and fill every empty path/identity. Config version is 1; output version is 1 with `toolVersion`, `testRunId`, method, target, environment, timestamps, observations, individual checks, timings and limitations. It emits one JSON terminal result and writes `resultFile` atomically when storage is available. `LULUS` is exit0 only after all required checks. Failure, timeout and incomplete validation emit `GAGAL`/nonzero. `-DryRun` performs the same prerequisite gates without injection, returning `PREFLIGHT_OK`; that is not recovery acceptance. Host startup failures emit sanitized `HOST_ENTRY_FAILED`/nonzero even when Node never starts. Storage/config failure can prevent writing a result file; check the current command's stdout and exit code, not a previous result file.

The injector never starts the worker, calls restore, starts a recovery task, creates a backup, or writes a synthetic recovery signal. Database injection is exactly `DROP DATABASE cloudlib_recovery WITH (FORCE)` on the pinned PG17 system identifier. Compose project `cloudlib-recovery`, service/container identities, recovery network/volume, immutable app image, OIDC settings, app DB URL/user and loopback8089 binding are checked. A missing/empty/wrong config never falls back to the primary. Keep the dedicated worker running externally using the existing task03/04 procedure. Its heartbeat records actual maintenance-lock observations and loaded target/system identifier/logical source/app identity/candidate/interval; the injector requires fresh advancing observations. For Compose it also authenticates the actual worker-visible newest backup through the existing CLI, without requesting recovery. The host `workerConfig` is a copy of the real worker config; its container backup path remains `/run/cloudlib/backup.json`.

### Prepare real A / snapshot / B outside the injector

Use only the isolated recovery app at `http://localhost:8089`; never write these synthetic transactions to the primary. First verify the latest approved M6 application **published manifest digest**, OIDC realm/accounts and recovery clone. A local image/config ID is not proof of an approved published digest. An OIDC-disabled primary is not a valid QS05 baseline. Do not inject while the baseline/runtime prerequisites are unavailable.

Maintain two private backup configs with the same local backupDir, key, logicalSource lineage and actual recovery image/commit. The **producer** source points at the actual isolated `cloudlib_recovery` database. The **restore-only consumer** used by the worker/driver retains the original upstream source name (e.g. `capstone`) solely as the existing restore-safety exclusion; the worker never reads that source connection. Do not claim the consumer dumped primary transactions A/B. This preserves the worker's refusal of a source named `cloudlib_recovery` without allowing primary writes. The logical archive metadata must identify the real isolated app image/commit and honest clone lineage. Keep producer/consumer configs in restricted runtime storage; neither changes archive ownership or grants permission to remove an existing archive. Preserve unrelated, corrupt or incomplete entries for inspection. Test fixtures own only their unique backup subdirectory; never clean the shared backup folder to prepare a drill.

```powershell
# Load the existing private credentials for these setup processes.
node --env-file=reliability/.runtime/.env reliability/recovery-checkpoint.mjs prepare-a --config <absolute-drill.json>
node --env-file=reliability/.runtime/.env reliability/backup.mjs create --config <absolute-producer.json>
node --env-file=reliability/.runtime/.env reliability/recovery-checkpoint.mjs seal-b --config <absolute-drill.json>
scripts/recovery-test.ps1 -ConfigPath <absolute-drill.json> -EnvFile <absolute-private-env-file> -DryRun
scripts/recovery-test.ps1 -ConfigPath <absolute-drill.json> -EnvFile <absolute-private-env-file>
```

Before authentication, both preparer phases verify the isolated app service/project, sole recovery network, database user, enabled OIDC and actual 127.0.0.1:8089 to8080 publication alongside the pinned recovery PostgreSQL identity. Business HTTP requests connect to that verified IPv4 address; the original Host and OIDC redirect origin remain unchanged. The separate preparer signs in through real Keycloak Authorization Code+PKCE, creates loan A, reservation and visit, then stops. `seal-b` authenticates the selected local snapshot through read-only CLI `verify`, records its exact ID/time and all business table/tenant aggregate fingerprints, then commits loan B through the real API. It requires two available copies and refuses an existing prepared checkpoint/new seal over an already sealed checkpoint. It does not restore or start the worker. Keep this checkpoint private; it contains synthetic transaction IDs/barcodes and aggregate hashes, never tokens/passwords or raw business rows. A failed preparation may leave committed isolated transactions: inspect them before creating a new checkpoint; setup is not automatically rolled back.

`backup.mjs inspect --config <consumer> --id <id>` reauthenticates the local encrypted payload and exposes only snapshot table hashes/counts, sequence state and schema fingerprint. `verify --config <consumer> --id <id> --target cloudlib_recovery` compares the entire existing isolated DB to that payload read-only; it never creates/restores a database. Both are versioned public CLI commands; invalid/wrong targets fail closed. Before DROP the driver does not trust checkpoint pass flags: it compares the current database to authenticated snapshot hashes after projecting out only the known post-snapshot B loan and reverting that loan's copy status in the read-only query. Schema and sequence checks also gate injection. All other table changes make the baseline invalid. A must be present and B absent in that matching snapshot. After restore it requires full table/schema/sequence equality, recorded table/tenant equality, valid matching Flyway history, A present/B absent, reservation/visit presence, authenticated reads, return of A with available copy and returned history, and cross-tenant denials. B is explicitly expected loss, not a recovered transaction or a daily-backup guarantee.

RPO is failure time minus the authenticated selected `snapshotAt`, maximum86400s. Full RTO starts immediately before injection and ends only after every mandatory app/data check, maximum3600s. Missing app/business validation leaves full RTO null even if SQL recovered. `sqlRecoverySeconds` is separately labeled. Detection and backup-selection timestamps come from actual worker observations. Additive backup `stages` bracket actual age decryption, pg_restore and SQL snapshot validation; these are subprocess durations, not invented subdivisions of a combined stage. Application validation is timed separately. An unavailable measurement stays null/absent.

### QS05 verified pod deletion

`pod-test.config.example.json` uses the same public PowerShell entrypoint. Independently fill exact current context/server/namespace UID and the latest approved immutable deployment image. The external checkpoint contains `{ "formatVersion":1, "appImage":"<approved manifest image>", "loanA":{"id":<existing committed fixture loan ID>} }`. The test reads that existing committed loan through real authentication; it performs no business write to the primary. It verifies context `k3d-capstone`, namespace `capstone`, deployment `cloudlib-app`, image, available deployment generation, OIDC settings and owned ready pod. Deletion uses Kubernetes UID preconditions. A new owned pod UID with the same image must become ready, app access must return, and the committed transaction must be unchanged within120s. Existing M3 evidence is historical. Unverified/missing baseline data, old image/OIDC-disabled deployment or inaccessible cluster yields GAGAL before deletion. Current runtime failures do not constitute a successful live QS05.

### Actual Grafana / Prometheus integration

```powershell
node reliability/recovery-observer.mjs --result <absolute-result.json> --port 19090
scripts/Publish-RecoveryDashboard.ps1 -ResultPath <absolute-injected-result.json>
```

The observer defaults to loopback127.0.0.1 and exposes `/metrics` and `/result`; it never mutates the worker/application. `--listen 0.0.0.0` is an explicit opt-in only when an approved local network/firewall configuration requires it. Do not expose it merely to manufacture acceptance. Merge `grafana/prometheus-job.yml` into the **existing** Prometheus config and use a supported runtime reload when available. The current stack does not enable lifecycle HTTP reload by default; do not assume `/-/reload` works or restart a broken host as part of this ticket. Verify actual Docker Prometheus reachability to `host.docker.internal:19090`; host endpoint success alone is not scrape integration.

The dashboard JSON is `grafana/recovery-test.json`, title **M7 - Recovery Test**, datasource UID `prometheus`. The publishing script uses private `CLOUDLIB_GRAFANA_USER`/`CLOUDLIB_GRAFANA_PASSWORD` environment variables, refuses an unrelated UID collision, refreshes only its marked owned dashboard and posts actual injection/completion annotations with run UUID, independent incident ID, target, method, environment and terminal status. A failed API operation is nonzero and never claimed as publication. The JSON's live annotation list is where actual full run identities appear; a measured start-time gauge and structured `/result` preserve correlation without per-run Prometheus labels. No static/synthetic marker is supplied as real evidence.

Metric labels are bounded target/method/environment/check/stage values; run UUIDs never become persistent time-series labels. `up` means observer scrape only. `cloudlib_drill_app_ready` probes only the named tested target and is absent for SQL fixtures. `cloudlib_drill_check` is1 passed,0 failed,-1 unavailable. Full RTO is absent when incomplete, while SQL timing has a separate metric. RTO/RPO goal and injection/completion timestamps are explicit. Native fixture results always remain labeled `native-sql-fixture` and GAGAL for full business acceptance. The existing healthy primary job is never substituted for a failed recovery target.

Native public coverage uses real loopback PG17 at20439, real age, an already-running independent worker and the public PowerShell process; use the existing backup-tool environment variables and run `node --test --test-concurrency=1 reliability/tests/recovery-test.test.mjs reliability/tests/recovery-host.test.mjs`. Missing tools visibly skip the PG suite and are not acceptance. Live Compose/Keycloak, current-baseline pod deletion, actual Prometheus scrape and rendered Grafana are verified separately in the linked M7 runbook. Dry-run results use `<resultFile>.preflight.json` and preserve the latest actual injection result used by monitoring.

Run from the CloudLib application checkout on the Windows lab host. The lab image is promoted by Gitea Actions and Argo CD. The recovery app uses the same registry digest and runs on a dedicated Docker Compose project.

## Provision the local lab

1. Confirm the current application source from `origin/main`, the current Gitea application revision, and the GitOps revision Argo CD is running. The lab uses the `cloudlib-app` repository and the `overlays/dev` path in `capstone-gitops`.
2. Create `reliability/.runtime/.env` with five independent random values. Keep the directory accessible only to the lab operator and the local system account. The directory is excluded from Git and the application image build.

   ```dotenv
   CLOUDLIB_RECOVERY_OWNER_PASSWORD=
   CLOUDLIB_RECOVERY_APP_PASSWORD=
   CLOUDLIB_PETUGAS_PASSWORD=
   CLOUDLIB_MAHASISWA_PASSWORD=
   CLOUDLIB_ADMIN_PASSWORD=
   ```

3. With the lab Keycloak already running, provision a new CloudLib realm and three synthetic accounts. This command requires the locally managed Keycloak administrator credentials in the infrastructure environment file and is intended for an absent realm.

   ```powershell
   node --env-file=../../infrastructure/.env --env-file=reliability/.runtime/.env reliability/provision-keycloak.mjs
   ```

   The fixture accounts authenticate through the public frontend client using Authorization Code with S256 PKCE. The local browser issuer is `http://localhost:8081/realms/cloudlib`. The team pod reaches Keycloak at `http://keycloak:8080/realms/cloudlib`. The recovery container reaches it at `http://host.docker.internal:8081/realms/cloudlib`. Both backends require the exact browser issuer and API audience and use their internal JWKS path.

## Create and validate the recovery copy

```powershell
docker compose --env-file reliability/.runtime/.env -f reliability/compose.yaml up -d --wait postgres
node reliability/baseline.mjs clone cloudlib-recovery-postgres
```

The clone reads the complete `capstone` business database through `pg_dump` in read-only mode and streams it to an empty `cloudlib_recovery` database on PostgreSQL 17. It requires the recovery project, network, volume, and database identity. The recovery app login owns the imported app objects. Before promotion, start the candidate on the recovery copy and check Flyway validation and readiness.

Push the reviewed application revision to local Gitea `main` after validating compatibility. Keep the GitOps OIDC ConfigMap in `capstone-gitops`. Gitea builds, tests, and scans the image before promoting it. Confirm Argo CD reports the promoted revision as Synced and Healthy. From the pod image ID, obtain the digest and set `CLOUDLIB_BASELINE_IMAGE=localhost:5001/student/cloudlib-app@sha256:<digest>` in the private runtime environment file. Then start the recovery application with that digest.

```powershell
docker compose --env-file reliability/.runtime/.env -f reliability/compose.yaml up -d --wait app
node --env-file=reliability/.runtime/.env --test reliability/test/baseline-cli.test.mjs reliability/test/baseline-http.test.mjs

$env:CLOUDLIB_TEST_ORIGIN = 'http://localhost:8089'
$env:CLOUDLIB_TEST_TRANSACTIONS = '1'
node --env-file=reliability/.runtime/.env --test reliability/test/baseline-http.test.mjs
node reliability/baseline.mjs inventory cloudlib-recovery-postgres
```

The first HTTP run checks the lab without writing business records. The recovery run adds a synthetic loan and return, reservation, and visit. Keep only aggregate SQL counts, migration status, timestamps, image identifiers, and HTTP outcomes in evidence. Record the Keycloak and PostgreSQL versions in use.

The recovery PostgreSQL container uses the `cloudlib-recovery-net` network and `cloudlib-recovery-pgdata` volume. Its database owner is `cloudlib_recovery_owner` and the application uses `cloudlib_recovery_app`. PostgreSQL is reachable through the recovery network or `docker exec`. The recovery app binds to Windows loopback on port 8089.

To stop the drill without removing the recovery data, run `docker compose --env-file reliability/.runtime/.env -f reliability/compose.yaml stop`. To roll back the lab release, revert the image-promotion commit in the GitOps repository, push it to the local GitOps main branch, and verify Argo CD has restored the previous healthy revision. The primary PostgreSQL volume is outside this procedure.

## Local encrypted backup CLI (formatVersion 1)

The current M7 session stores encrypted business database backups in the application's `backups/` directory. This local mode requires PostgreSQL 17 tools, Node 22 or later, age/age-keygen and tar. It needs no Google, OAuth or rclone setup. A backup on the same drive cannot recover a lost drive or laptop; off-host storage is deferred. Keycloak data, PostgreSQL roles, role passwords and application configuration are outside this logical database archive.

Copy `backup.config.example.json` into ignored `reliability/.runtime/backup/config.json` and fill the empty placeholders. Use absolute paths for `backupDir` (this checkout's `backups/`), `runtimeDir` (a private working subdirectory), and `encryption.identityFile`. Pin the actual application image digest/commit. Read `recovery.systemIdentifier` using `SELECT system_identifier FROM pg_control_system();` only after independently verifying the recovery container, project, network and volume identities described above. Do not substitute the primary server identity. The source connection is read-only during backup; the recovery connection must have administrative rights to create a separate candidate database and assume the existing application role.

Create a fresh identity with `age-keygen -o <private-identity-path>` and derive its public recipient using `age-keygen -y <private-identity-path>`. Store only that public recipient in config. On Linux, restrict runtime/key directories to mode 0700 and identity/config files to 0600. On Windows, restrict the runtime/key directory ACL to the current user and SYSTEM before running; POSIX modes alone do not restrict Windows ACLs. Keep plaintext runtime outside `backups/`. An independent private-key copy is advised, handled by the user without putting the key in chat or Git. Current prepared machine credentials and identities remain private and are not required for teammates to configure their own local run.

Passwords are optional environment references (`passwordEnv`), never literal command-line arguments or config password values. Standard `PGPASSFILE` also works. Connection fields are `host`, `port`, `user`, and source `database`. Tool entries have `{ "command": "absolute-or-PATH-program", "args": [] }`; `args` are a fixed, nonsecret command prefix. Defaults in the sample use ordinary Linux/Windows binaries. Optional `source.tools.psql`/`source.tools.pg_dump` and `recovery.tools.psql`/`recovery.tools.pg_dump`/`recovery.tools.pg_restore` override global tools for endpoints in separate containers. For example, a source psql entry may be `{ "command": "docker", "args": ["exec", "-i", "-u", "postgres", "-e", "PGOPTIONS", "capstone-postgres", "psql"] }`; use its own `pg_dump` prefix too, and recovery prefixes must address only `cloudlib-recovery-postgres`. Omit `passwordEnv` for an approved local trust connection; if Docker needs a password, prefix `-e PGPASSWORD` to forward the environment value without placing it in arguments. Tool paths must never depend on the private `.scratch` directory in shared config.

```powershell
$config = (Resolve-Path reliability/.runtime/backup/config.json).Path
node --env-file=reliability/.runtime/.env reliability/backup.mjs create --config $config
node reliability/backup.mjs list --config $config
node --env-file=reliability/.runtime/.env reliability/backup.mjs restore --config $config --id <backupId> --target cloudlib_recovery_verify
```

Every command emits one JSON object on stdout. Exit 0 is `{ "formatVersion":1, "status":"ok", "command":"create|list|restore", ... }`. Exit 2 covers `USAGE`, `INVALID_CONFIG`, `UNSAFE_TARGET` or `KEY_MISMATCH`; other operational/integrity failures exit 1 with `{ "formatVersion":1, "status":"error", "code":"..." }`. Subprocess output and credentials are suppressed. Consumers must require both exit 0 and `status:ok`.

`create` returns `backup`; `list` returns `backups`, newest snapshot first, verifying each candidate's checksum, age authentication and dump readability on every invocation. It ignores incomplete/orphan archives and snapshots older than `maxAgeHours` (default/max 24). Other corruption fails the command closed. `restore` rejects an expired snapshot. Seven-day retention is independent of this freshness cutoff; a scheduler owns retention. Metadata fields are `formatVersion`, `backupId`, `logicalSource`, `snapshotAt`, `startedAt`, `endedAt`, `pgMajor`, `appImage`, `appCommit`, `schemaFingerprint`, `sizeBytes`, `sha256`, `archiveName`, `localVerifiedAt`, `localPublishedAt`. The last two timestamps separately record readback verification and final publication. There is no off-host verification field. Snapshot time, rather than dump completion time, is the RPO reference.

`create` holds an exported, read-only repeatable-read PostgreSQL snapshot shared by pg_dump, all application table row fingerprints and schema inventory. The archive includes every tenant, Flyway history, table relationships and sequence state. Because sequences are not MVCC, it rejects sequence drift observed across the dump. Detailed row hashes and sequence values are inside the age-encrypted payload; public metadata contains only the schema fingerprint. Only encrypted files are staged in `backups/`; their exclusive partial file is read back, checksum-checked, fully decrypted and inspected before same-directory atomic rename. The final JSON marker publishes the backup last. This works when `backupDir` and `runtimeDir` are separate Linux mounts. Interrupted partial/orphan files are never usable. The CLI removes its own plaintext working directory in all outcomes; an abrupt process kill can leave plaintext in the restricted runtime directory for operator cleanup.

Restore requires an explicit allowlisted candidate named `cloudlib_recovery_verify`, `cloudlib_recovery_candidate`, or `cloudlib_recovery_candidate_<suffix>`. It never overwrites an existing database, restores into `capstone`, or restores into the configured source database. The fully authenticated payload and pinned PostgreSQL 17 recovery system identifier are checked before candidate creation. It restores transactionally with exit-on-error/no-owner/no-privileges, and validates table contents, schema and sequences against the encrypted snapshot inventory. The candidate database remains owned by the recovery administrator; application objects are owned by `recovery.appRole`. That existing role must be non-superuser and distinct from the recovery administrator. The CLI does not create roles, set passwords or change their LOGIN/NOLOGIN state. A successful restore grants CONNECT to the application role only after verification; failures leave a fenced candidate and do not drop it automatically. `restore` additionally returns `target`, `restoredAt` and `verified:{tables,sequences,data:true,schema:true}`. This SQL verification does not claim HTTP/application acceptance.

The recovery worker must fence the application/Flyway and maintain its independent incident lock, call restore into the absent candidate, inspect success, then separately promote/rename and open the intended recovery database. A successful candidate restore is not permission to modify the primary database. Worker-owned LOGIN/NOLOGIN fencing is preserved by this CLI. Reprovision runtime roles and app/OIDC settings using the baseline guide before attempting authenticated circulation checks against a restored candidate.

Integration tests use an independently initialized loopback-only PG17 cluster, real age and files under `backups/<test-run>/`. Set `CLOUDLIB_BACKUP_TEST_PG_BIN`, `CLOUDLIB_BACKUP_TEST_AGE`, `CLOUDLIB_BACKUP_TEST_AGE_KEYGEN` to installed tool paths, then run `node --test reliability/tests/backup.test.mjs`. Missing tool settings skip these tests visibly; a skipped run is not acceptance evidence. They cover synthetic SQL data fidelity and fail-closed boundaries. Actual CloudLib backup, final-image authenticated circulation and RTO/RPO acceptance still require the live isolated baseline.

## Independent recovery worker (formatVersion 1)

`node reliability/worker.mjs --config <absolute-worker.json>` runs continuously without a test harness. Copy `worker.config.example.json` and the backup configuration into restricted runtime storage. The worker config references that existing backup contract; no second archive implementation exists. Set `recovery.user` to the dedicated recovery login, `recovery.appRole` to the exclusive isolated app login, and pin the independently verified PostgreSQL system identifier. The final target is exactly `cloudlib_recovery`; candidate must be allowlisted by the backup config. A source named `cloudlib_recovery` is refused: configure the original business source identity. Worker needs no source database password.

`provision-worker.sql` describes the required isolated recovery privileges; run it only against that server, then provision a private password. It grants database creation, app-role administration/SET ROLE, backend termination and control-system identity inspection. It does not grant superuser or primary-server access. The app login must be dedicated exclusively to this recovery application because NOLOGIN fences all connections for that role, including startup/Flyway. Existing sessions for that role are terminated. Normal application roles must have no CREATEDB privilege.

The worker authenticates the maintenance database and checks PostgreSQL 17 plus system identifier before catalog absence detection or mutation. Existing databases, including empty databases, never authorize a restore. HTTP errors are not recovery signals. A session advisory lock `(173204,3)` on the pinned maintenance server serializes workers; the same session rechecks absence, fences login and promotes the verified candidate. If that session dies, promotion cannot proceed. The worker calls the public backup CLI `list` and `restore`, requires exit0/status:ok plus data/schema verification, compares pinned app image/commit, and renames only into the absent final target. It reopens login only after verified promotion.

`stateDir/status.json` is an atomically replaced persistent incident record, outside the restored database. Share this directory between instances; keep its storage across restarts. Fields include formatVersion, target, phase, incidentId, attempt, triggerChannel (`reconcile`), detectedAt, fencedAt, pickBackupAt, decryptStartedAt, restoreStartedAt, restoreCompletedAt, basicValidationAt, promotedAt, openedAt, failedAt, selectedBackupId, snapshotAt, code and requiresOperator. Decrypt/restore start timestamps bracket the delegated CLI operation; the CLI does not report individual internal stage completion. Logs are JSON copies of these records and contain no subprocess stderr, passwords or row contents. `metrics.prom` contains bounded, label-free `cloudlib_recovery_data_ready` (1 only for worker-verified open) and `cloudlib_recovery_attempts`. Healthy existing databases are observed but never claimed verified/data-ready by the worker. Neither SQL validation nor app readiness claims real-auth business acceptance.

Failure after incident admission is deliberately terminal/fenced after one attempt, within maxAttempts (1–5). Invalid/stale/missing backups, candidate conflicts, failed validation and interrupted nonterminal records require operator inspection. On restart an incomplete record becomes `INTERRUPTED` and keeps NOLOGIN; an existing/partial candidate is never replayed or dropped. A crash after promotion but before recorded opening remains fenced. Operator must verify candidate/target state and archive independently before clearing the private status record and restoring login; do not blindly delete state to retry. There is no automatic cleanup of uncertain plaintext/candidates. Maintenance/authentication/server-pin failures before lock ownership emit an error log and data-ready=0 metric, preserve the last durable incident record, and retry periodically without database mutation.

The Compose worker builds `worker.Dockerfile`, runs as the PostgreSQL OS user, mounts backups read-only, reads only its worker/backup config and age identity, and has no Docker socket. Private runtime config must use ordinary container tool commands and paths `/backups`, `/run/cloudlib/identity`, `/var/lib/cloudlib-worker/backup-work`; do not include host Docker-exec prefixes. Provision bind files readable only by the worker's mapped UID; the state volume is writable by that UID. Supply only `CLOUDLIB_RECOVERY_WORKER_PASSWORD` through the private Compose environment, never the whole lab environment. Start it with the existing isolated Compose project. The app restart policy allows startup retries after fencing. A local backup on the same drive has the previously documented storage limits.

Native public-process tests run with the same three tool settings as backup tests: `node --test reliability/tests/worker.test.mjs`. Fixture tests never authorize deleting primary databases. Actual Compose drills and authenticated acceptance must be recorded separately.

### PostgreSQL candidate log signals (ticket04)

Set optional absolute `eventLogDir` in worker JSON to the dedicated isolated PostgreSQL JSON-log directory; the container example uses `/var/log/cloudlib`. The worker reads only regular `.json` files in that directory, refuses symbolic links, and never reads PGDATA, the Docker socket, or a host log tree. Compose mounts only the isolated `pglogs` volume read-only and grants supplemental GID70 for the pinned Alpine server's postgres group. A fixed-path PostgreSQL startup wrapper initializes that directory with mode0750; files use0640. The worker remains its existing nonroot user. Windows ignores PostgreSQL file modes: restrict the native fixture/runtime directory ACL to its owner and SYSTEM. Do not use a primary/shared server log directory.

`logging_collector=on`, `log_destination=jsonlog` and `log_statement=ddl` apply only to the isolated recovery server. Raw DDL can include sensitive values: it stays within that restricted volume, never worker stdout/status/evidence. Compose cycles UTC hourly filenames (24 slots) with time-based truncation. This bounds routine retention by slots, not bytes within a busy hour; provision disk capacity and manage operational retention separately. No worker deletion or host log maintenance is performed.

The reader checks every100ms, limits each pass to64 filenames and256KiB per file, and discards records over64KiB. Startup seeks to existing file ends; new files and detected truncations are consumed from the beginning. Rotation/reconnection and unusually large statements may miss candidates; this is why authenticated startup and periodic reconciliation remain mandatory. Reader availability transitions appear as sanitized `log_stream` records. A missing/unreadable directory never disables reconciliation.

Only a single anchored `DROP DATABASE [IF EXISTS] cloudlib_recovery [WITH (FORCE)]` statement is a candidate. The exact quoted name is also accepted. Unknown targets, embedded strings, comments/multiple statements and unsupported spellings fall back to reconciliation. The stream is an untrusted hint: even a matching failed/unauthorized command cannot authorize restore. Records older than60s or over5s in the future are ignored. Candidate reception records only `receivedEventAt` and the PostgreSQL `sourceEventAt`; the latter is a server log timestamp, not an externally measured injection timestamp.

An early candidate schedules catalog checks every200ms for at most30s from first reception. Duplicates coalesce without extending that bound. Every check authenticates the maintenance connection, verifies the pinned system identifier/major version and acquires the same session advisory lock as reconciliation. Only exact catalog absence enters the existing fencing, backup selection, bounded persistent incident and restore/promotion path. If a DROP completes beyond30s, periodic reconciliation detects the loss. Default reconciliation interval is10s, independent of daily backup schedules; `intervalMs` must be at least100ms. Recovery duration and busy/failed maintenance queries can extend actual observation latency.

Incident status now records actual `triggerChannel` (`event` or `reconcile`), `lossConfirmedAt` and `recoveryStartedAt`, plus event timestamps only for event-admitted incidents. `detectedAt` is retained for compatibility. Test injection timestamps come from the external fixture around its administrative SQL; the worker cannot truthfully infer injection time. A stale or duplicate candidate over a healthy database performs observation only; no restore or retry-budget reset occurs. Compose deployment and full application acceptance remain OPEN until the host filesystem issue permits an actual isolated runtime proof.
## Daily Windows local backup (ticket05)

`daily` reuses `create` and its verified encrypted publication. After a successful create it authenticates retained archive/metadata pairs, removes owned snapshots older than seven days, and always preserves the newest valid snapshot. A failed create deletes nothing. Only exact CloudLib IDs, the configured logical source, authenticated snapshot identity, regular files and the canonical configured backup directory qualify. Corrupt, incomplete, orphan, linked and unrelated files are retained for inspection; they never become the newest valid backup. Retention is independent of the existing `list`/`restore` 24-hour cutoff. These are seven-day rule fixtures, not seven days of observed operations.

```powershell
$config = (Resolve-Path reliability/.runtime/backup/config.json).Path
node reliability/backup.mjs daily --config $config
node reliability/backup.mjs health --config $config
powershell.exe -NoProfile -File scripts/Install-CloudLibBackupTask.ps1 -ConfigPath $config -EnvFile (Resolve-Path reliability/.runtime/.env).Path
```

The installer registers `CloudLib-DailyLocalBackup` for the current Windows interactive user with least privilege and no password storage. It refuses to overwrite any existing task, including a name collision. To reinstall, inspect that exact task's source (`CloudLib.Backup.Task05`) and actions, explicitly unregister that owned task, then rerun the installer. `-DefinitionOnly` writes XML without installation. Optional `-EnvFile <absolute-private-env-file>` uses Node's env-file loading, and `-NodePath` pins an installed Node executable. Private environment values never enter task arguments, XML or logs. Do not rely on a terminal's transient environment: provision private env-file/PGPASSFILE configuration for the scheduled identity. The existing backup runtime/key ACL must permit only that user and SYSTEM; use the same interactive account that can access Docker Desktop and the local backup directory.

`-XmlPath` is optional and defaults to `backup-task.xml` beside the private configuration. When `source.passwordEnv` is configured, `-EnvFile` is required and must contain that non-empty variable. The installer checks the file without printing its values before writing a definition or registering a task; it does not test database connectivity or create a backup.

The fixed UTC daily boundary is `13:00:00Z` = 20:00 Asia/Jakarta/WIB, independent of the host timezone. Settings enable `StartWhenAvailable`, `WakeToRun`, battery operation and `IgnoreNew`. Missed runs may be queued by Windows (typically a ten-minute delay). Wake-to-run cannot turn on a powered-off laptop. InteractiveToken requires the user to be logged in; Docker Desktop, its engine/database, keys and storage must also be available. No Codex chat or worker process is required. The installer does not repair Docker or alter the primary database.

`backup-status.json` in `backupDir` is atomically replaced after daily attempts and explicit `health` checks. It records `checkedAt`, `lastAttempt:{status,at,code?}`, authenticated `lastValid` metadata, `ageHours`, `rpoMet` and rejected IDs. Age uses authenticated `snapshotAt`, never dump completion or filesystem mtime. `rpoMet` is an observation at `checkedAt`; refresh with `health` before relying on a stored value. `health` returns exit0/status:ok when inspection succeeds even if its nested `health.rpoMet` is false or its historical lastAttempt failed. It reauthenticates archives, including stale ones, so a missing/corrupt archive cannot remain valid through cached status. Check `rejected` separately. No valid archive means `lastValid:null`, `ageHours:null`, `rpoMet:false`.

`scripts/Invoke-CloudLibBackup.ps1` requires both CLI exit0 and status:ok, returns that failure exit to Task Scheduler, and appends sanitized results to `backup-runs.jsonl`. A task being started is never backup success. Inspect both `Get-ScheduledTaskInfo`/LastTaskResult and local status/logs. Unavailable configuration or storage may prevent writing local status/logs; the task still fails nonzero. Logs contain no database rows, private keys, passwords or subprocess stderr. The append-only run log requires operator disk-capacity monitoring; archive retention does not rotate this log.

`create`, `daily` and `health` share an atomic `.cloudlib-backup.lock` directory in the canonical backup folder, so independent manual and scheduled calls cannot overlap. Its `owner.json` exposes only PID, start time and command. Contenders return nonzero `BACKUP_BUSY`; scheduled attempts persist that result in the run log. **Abrupt termination or power loss during a backup can leave this lock and private transient plaintext behind.** Catchup then remains blocked until an operator verifies no backup process is active, inspects the restricted runtime, and removes only this owned lock. Do not delete an active lock or blindly replay an interrupted backup. This conservative crash limitation is intentional; the implementation does not automatically reclaim uncertain locks.

Verify native fixtures using the same PostgreSQL/age environment variables as the backup suite:

```powershell
node --test --test-concurrency=1 reliability/tests/backup.test.mjs reliability/tests/schedule.test.mjs
powershell.exe -NoProfile -File reliability/tests/schedule-definition.ps1 -ConfigPath $config -EnvFile (Resolve-Path reliability/.runtime/.env).Path
```

The scheduler suite uses real PG17 on loopback port19439, real age/files, unique temporary Task Scheduler registrations, actual successful/failed task executions, a manual/daily process race, aged authenticated archives and junction/incomplete-file boundaries. It removes only its owned temporary tasks. Actual missed-run observation is a separate native fixture: disable a unique one-off time trigger across its due time, include an EndBoundary after the observation window, enable it with StartWhenAvailable, and observe LastRunTime/LastTaskResult without calling Run. Keep that distinct from merely inspecting the configured policy.

Actual CloudLib backup success depends on the live Docker source; native fixture success does not establish it. Local storage on the same drive cannot protect against drive/laptop loss. Drive/off-host transport remains deferred.
