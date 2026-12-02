import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync,mkdirSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {spawnSync} from 'node:child_process';
test('terminal explains pre-injection failure; Json mode remains machine readable',()=>{
 const root=resolve('reliability/.runtime/terminal-tests');mkdirSync(root,{recursive:true});
 const dir=mkdtempSync(join(root,'case-')),path=join(dir,'config.json');
 writeFileSync(path,JSON.stringify({formatVersion:2,method:'database-loss',environment:'primary',target:'wrong',appOrigin:'http://cloudlib.localhost:8088'}));
 const run=(...flags)=>spawnSync('powershell.exe',['-NoProfile','-File','scripts/recovery-test.ps1','-ConfigPath',path,'-DryRun',...flags],{encoding:'utf8',windowsHide:true});
 const human=run();assert.equal(human.status,1);assert.match(human.stdout,/HASIL: GAGAL/);assert.match(human.stdout,/INVALID_CONFIG/);assert.match(human.stdout,/Database belum dihapus/);assert.doesNotMatch(human.stdout,/"observations"/);
 const machine=run('-Json');assert.equal(machine.status,1);const result=JSON.parse(machine.stdout);assert.equal(result.code,'INVALID_CONFIG');assert.equal(result.injectedAt,null);assert.equal(machine.stderr,'');
});
