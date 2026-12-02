import {lstat,readFile} from 'node:fs/promises';
import {join} from 'node:path';
// Primary recovery is an explicit, fixed deployment contract, not an arbitrary target override.
export function validatePrimary(c) {
  if (c.formatVersion === 1 && c.mode === undefined) return false;
  const s=c.source,r=c.recovery;
  if(c.formatVersion!==2||c.mode!=='primary'||c.logicalSource!=='cloudlib-business'||
    s?.database!=='capstone'||!/^\d+$/.test(s.systemIdentifier??'')||
    s.systemIdentifier!==r?.systemIdentifier||s.host!==r.host||s.port!==r.port||
    r.appRole!=='cloudlib_app'||r.user!=='cloudlib_recovery_worker'||
    JSON.stringify(r.allowedDatabases)!==JSON.stringify(['cloudlib_restore_candidate']))
    throw new Error('INVALID_PRIMARY_CONFIG');
  return true;
}
export function validatePrimaryWorker(c,b) {
  if(!validatePrimary(b)||c.formatVersion!==2||c.mode!=='primary'||
    c.target!=='capstone'||c.candidate!=='cloudlib_restore_candidate'||c.eventLogDir!==undefined)
    throw new Error('INVALID_PRIMARY_CONFIG');
}

export async function readDrillPin(backupDir) {
  const lock=join(backupDir,'.cloudlib-drill.lock');
  let entry;
  try { entry=await lstat(lock); } catch(e) { if(e.code==='ENOENT')return null;throw e; }
  try {
    if(!entry.isDirectory()||entry.isSymbolicLink()||!(await lstat(join(lock,'pin.json'))).isFile())throw Error();
    const pin=JSON.parse(await readFile(join(lock,'pin.json'),'utf8'));
    if(typeof pin.token!=='string'||!pin.token||!/^\d+$/.test(pin.systemIdentifier??''))throw Error();
    return pin;
  } catch { throw new Error('INVALID_DRILL_PIN'); }
}
