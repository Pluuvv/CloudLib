import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import { resolve, join, basename } from 'node:path';
const enabled = Boolean(
  process.env.CLOUDLIB_BACKUP_TEST_PG_BIN &&
  process.env.CLOUDLIB_BACKUP_TEST_AGE &&
  process.env.CLOUDLIB_BACKUP_TEST_AGE_KEYGEN
);
const tool = (n) => join(process.env.CLOUDLIB_BACKUP_TEST_PG_BIN, n + (process.platform === 'win32' ? '.exe' : ''));
let dir,
  config,
  path,
  worker,
  logs = '';
function run(c, a, input) {
  return spawnSync(c, a, {
    input,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60000,
    ...(a.includes('start') ? { stdio: 'ignore' } : {})
  });
}
function sql(s, db = 'postgres') {
  const r = run(
    tool('psql'),
    ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-h', '127.0.0.1', '-p', '21439', '-U', 'worker_owner', '-d', db],
    s
  );
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
async function until(check, ms = 20000) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  assert.fail('deadline; sanitized worker output: ' + logs);
}
function start() {
  const p = spawn(process.execPath, ['reliability/worker.mjs', '--config', path], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  p.stdout.on('data', (d) => (logs += d));
  p.stderr.on('data', (d) => (logs += d));
  return p;
}
before(() => {
  if (!enabled) return;
  mkdirSync(resolve('reliability/.runtime/worker/tests'), { recursive: true });
  dir = mkdtempSync(resolve('reliability/.runtime/worker/tests/pg17-'));
  assert.equal(
    run(tool('initdb'), [
      '-D',
      join(dir, 'pgdata'),
      '-U',
      'worker_owner',
      '--auth=trust',
      '--no-locale',
      '--encoding=UTF8'
    ]).status,
    0
  );
  assert.equal(
    run(tool('pg_ctl'), [
      '-D',
      join(dir, 'pgdata'),
      '-l',
      join(dir, 'postgres.log'),
      '-o',
      '-h 127.0.0.1 -p 21439',
      '-w',
      'start'
    ]).status,
    0
  );
  sql(
    'CREATE ROLE cloudlib_app LOGIN; CREATE ROLE cloudlib_recovery_worker LOGIN CREATEDB CREATEROLE NOSUPERUSER; GRANT cloudlib_app TO cloudlib_recovery_worker WITH ADMIN TRUE; GRANT pg_signal_backend TO cloudlib_recovery_worker; GRANT EXECUTE ON FUNCTION pg_control_system() TO cloudlib_recovery_worker; CREATE DATABASE capstone;'
  );
  sql(
    "CREATE TABLE book(id serial PRIMARY KEY,title text); INSERT INTO book(title) VALUES('Worker snapshot'); SELECT setval('book_id_seq',42,true);",
    'capstone'
  );
  const identity = join(dir, 'identity');
  assert.equal(run(process.env.CLOUDLIB_BACKUP_TEST_AGE_KEYGEN, ['-o', identity]).status, 0);
  config = {
    formatVersion: 2, mode: 'primary',
    runtimeDir: join(dir, 'backup-work'),
    backupDir: resolve('backups', basename(dir)),
    logicalSource: 'cloudlib-business',
    app: { image: 'fixture:v7', commit: 'fixture' },
    source: { host: '127.0.0.1', port: 21439, user: 'worker_owner', database: 'capstone', systemIdentifier: sql('SELECT system_identifier FROM pg_control_system();') },
    recovery: {
      host: '127.0.0.1',
      port: 21439,
      user: 'cloudlib_recovery_worker',
      systemIdentifier: sql('SELECT system_identifier FROM pg_control_system();'),
      allowedDatabases: ['cloudlib_restore_candidate'],
      appRole: 'cloudlib_app'
    },
    encryption: {
      identityFile: identity,
      recipient: run(process.env.CLOUDLIB_BACKUP_TEST_AGE_KEYGEN, ['-y', identity]).stdout.trim()
    },
    tools: {
      psql: { command: tool('psql') },
      pg_dump: { command: tool('pg_dump') },
      pg_restore: { command: tool('pg_restore') },
      age: { command: process.env.CLOUDLIB_BACKUP_TEST_AGE },
      age_keygen: { command: process.env.CLOUDLIB_BACKUP_TEST_AGE_KEYGEN },
      tar: { command: 'tar' }
    }
  };
  const bp = join(dir, 'backup.json');
  writeFileSync(bp, JSON.stringify(config));
  const b = run(process.execPath, ['reliability/backup.mjs', 'create', '--config', bp]);
  assert.equal(b.status, 0, b.stdout);
  path = join(dir, 'worker.json');
  writeFileSync(
    path,
    JSON.stringify({
      formatVersion: 2, mode: 'primary',
      backupConfig: bp,
      stateDir: join(dir, 'state'),
      target: 'capstone',
      candidate: 'cloudlib_restore_candidate',
      intervalMs: 200,
      maxAttempts: 1
    })
  );
});
after(() => {
  worker?.kill();
  if (dir) run(tool('pg_ctl'), ['-D', join(dir, 'pgdata'), '-m', 'fast', '-w', 'stop']);
});
test(
  'already running independent worker restores a deleted database snapshot and reopens login',
  { skip: !enabled },
  async () => {
    worker = start();
    await until(() => logs.includes('healthy'));
    sql('DROP DATABASE capstone;');
    await until(
      () =>
        existsSync(join(dir, 'state', 'status.json')) &&
        JSON.parse(readFileSync(join(dir, 'state', 'status.json'))).phase === 'restore'
    );
    const appConnection = run(
      tool('psql'),
      ['-XqAt', '-h', '127.0.0.1', '-p', '21439', '-U', 'cloudlib_app', '-d', 'postgres'],
      'SELECT 1;'
    );
    assert.notEqual(appConnection.status, 0);
    await until(
      () =>
        existsSync(join(dir, 'state', 'status.json')) &&
        JSON.parse(readFileSync(join(dir, 'state', 'status.json'))).phase === 'open'
    );
    assert.equal(sql('SELECT title FROM book;', 'capstone'), 'Worker snapshot');
    assert.equal(sql("SELECT nextval('book_id_seq');", 'capstone'), '43');
    assert.equal(sql("SELECT rolcanlogin FROM pg_roles WHERE rolname='cloudlib_app';"), 't');
  }
);

test('a later deletion starts a new bounded incident after successful recovery', { skip: !enabled }, async () => {
  const previous = JSON.parse(readFileSync(join(dir, 'state', 'status.json'))).incidentId;
  sql('DROP DATABASE capstone;');
  await until(() => {
    const s = JSON.parse(readFileSync(join(dir, 'state', 'status.json')));
    return s.phase === 'open' && s.incidentId !== previous;
  });
  assert.equal(sql('SELECT title FROM book;', 'capstone'), 'Worker snapshot');
  assert.equal(JSON.parse(readFileSync(join(dir, 'state', 'status.json'))).attempt, 1);
});

test('primary backup authenticates actual source identity before dumping', {skip:!enabled}, () => {
 const wrong=structuredClone(config);wrong.source.systemIdentifier='999';wrong.recovery.systemIdentifier='999';
 const path=join(dir,'wrong-server.json');writeFileSync(path,JSON.stringify(wrong));
 const r=run(process.execPath,['reliability/backup.mjs','create','--config',path]);assert.equal(JSON.parse(r.stdout).code,'WRONG_SERVER');
});
test('primary backup producer respects drill pin lock', {skip:!enabled}, () => {
 const lock=join(config.backupDir,'.cloudlib-drill.lock');mkdirSync(lock);
 const incomplete=run(process.execPath,['reliability/backup.mjs','daily','--config',join(dir,'backup.json')]);assert.equal(JSON.parse(incomplete.stdout).code,'INVALID_DRILL_PIN');
 writeFileSync(join(lock,'pin.json'),JSON.stringify({token:'fixture-token',systemIdentifier:config.recovery.systemIdentifier}));
 const r=run(process.execPath,['reliability/backup.mjs','daily','--config',join(dir,'backup.json')]);assert.equal(JSON.parse(r.stdout).code,'DRILL_BUSY');
});
