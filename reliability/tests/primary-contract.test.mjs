import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validatePrimary, validatePrimaryWorker, readDrillPin } from '../primary-contract.mjs';
import {mkdir,mkdtemp,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';

const config = () => ({ formatVersion: 2, mode: 'primary', logicalSource: 'cloudlib-business',
  source: { database: 'capstone', host: 'db', port: 5432, systemIdentifier: '123' },
  recovery: { host: 'db', port: 5432, systemIdentifier: '123', appRole: 'cloudlib_app',
    user: 'cloudlib_recovery_worker', allowedDatabases: ['cloudlib_restore_candidate'] } });
test('primary contract permits backup source equal to final target, only candidate restore', () => {
  assert.equal(validatePrimary(config()), true);
  validatePrimaryWorker({formatVersion:2,mode:'primary',target:'capstone',candidate:'cloudlib_restore_candidate'},config());
});
for (const [name, change] of Object.entries({
  'wrong source': c => c.source.database = 'another_database',
  'wrong server': c => c.source.systemIdentifier = '456',
  'wrong host': c => c.source.host = 'other',
  'wrong role': c => c.recovery.appRole = 'capstone',
  'admin worker': c => c.recovery.user = 'capstone',
  'primary restore allowlist': c => c.recovery.allowedDatabases.push('capstone'),
  'wrong lineage': c => c.logicalSource = 'cloudlib-recovery-clone',
})) test('rejects '+name, () => { const c=config();change(c);assert.throws(()=>validatePrimary(c),/INVALID_PRIMARY_CONFIG/); });
test('worker refuses mismatched target and legacy version', () => {
  for(const c of [{formatVersion:2,mode:'primary',target:'other',candidate:'cloudlib_restore_candidate'},
    {formatVersion:1,mode:'primary',target:'capstone',candidate:'cloudlib_restore_candidate'}])
    assert.throws(()=>validatePrimaryWorker(c,config()),/INVALID_PRIMARY_CONFIG/);
});
test('a missing drill is distinct from an incomplete or malformed drill lock', async()=>{
 const root=resolve('reliability/.runtime/pin-tests');await mkdir(root,{recursive:true});
 const dir=await mkdtemp(join(root,'case-'));assert.equal(await readDrillPin(dir),null);
 const lock=join(dir,'.cloudlib-drill.lock');await mkdir(lock);
 await assert.rejects(readDrillPin(dir),/INVALID_DRILL_PIN/);
 await writeFile(join(lock,'pin.json'),'{');await assert.rejects(readDrillPin(dir),/INVALID_DRILL_PIN/);
 await writeFile(join(lock,'pin.json'),JSON.stringify({token:'test',systemIdentifier:'123'}));
 assert.equal((await readDrillPin(dir)).token,'test');
});
