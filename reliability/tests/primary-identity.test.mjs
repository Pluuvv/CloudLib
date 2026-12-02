import {test} from 'node:test';
import assert from 'node:assert/strict';
import {primaryIdentity} from '../primary-identity.mjs';
const image='registry:5000/student/cloudlib-app:abc@sha256:'+'a'.repeat(64);
function fixture(change=()=>{}) {
 const c={formatVersion:2,environment:'primary',target:'capstone',appOrigin:'http://cloudlib.localhost:8088',systemIdentifier:'123',kubernetes:{context:'k3d-capstone',namespace:'capstone',deployment:'cloudlib-app',namespaceUid:'ns1',server:'https://cluster',expectedImage:image}};
 const b={formatVersion:2,mode:'primary',logicalSource:'cloudlib-business',app:{image},source:{database:'capstone',host:'db',port:5432,systemIdentifier:'123'},recovery:{host:'db',port:5432,systemIdentifier:'123',appRole:'cloudlib_app',user:'cloudlib_recovery_worker',allowedDatabases:['cloudlib_restore_candidate'],tools:{psql:{command:'docker',args:['exec','capstone-postgres','psql']}}}};
 const cm={DB_URL:'jdbc:postgresql://postgres:5432/capstone',DB_USER:'cloudlib_app',QUARKUS_DATASOURCE_JDBC_VALIDATE_ON_BORROW:'true',OIDC_AUTH_SERVER_URL:'http://keycloak:8080/realms/cloudlib'};
 const pg={State:{Running:true},Config:{Labels:{'com.docker.compose.project':'cloud-capstone','com.docker.compose.service':'postgres'}},Mounts:[{Destination:'/var/lib/postgresql/data',Type:'volume'}],NetworkSettings:{Networks:{'capstone-net':{}}}};
 const worker={State:{Running:true},Config:{User:'postgres',Labels:{'com.docker.compose.project':'cloudlib-primary-recovery','com.docker.compose.service':'worker'}},Mounts:[],NetworkSettings:{Networks:{'capstone-net':{}}}};
 change({c,b,cm,pg,worker});
 const calls=[];
 const exec=async(spec,args)=>{calls.push(args);if(spec.command==='docker')return JSON.stringify([pg,worker]);const a=args.join(' ');
  if(a==='config current-context')return 'k3d-capstone';
  if(a.includes('config view'))return JSON.stringify({clusters:[{cluster:{server:'https://cluster'}}]});
  if(a.includes('get namespace'))return JSON.stringify({metadata:{uid:'ns1'}});
  if(a.includes('get deployment'))return JSON.stringify({metadata:{generation:1},status:{observedGeneration:1,availableReplicas:1},spec:{replicas:1,template:{spec:{containers:[{image,envFrom:[{configMapRef:{name:'config'}}]}]}}}});
  if(a.includes('get pods'))return JSON.stringify({items:[{metadata:{name:'app-pod'},status:{conditions:[{type:'Ready',status:'True'}]},spec:{containers:[{image}]}}]});
  if(a.includes('exec app-pod'))return 'cloudlib_app\njdbc:postgresql://postgres:5432/capstone\ntrue';
  if(a.includes('get configmap'))return JSON.stringify({data:cm});
  throw Error('Unexpected command');
 };
 return {c,b,exec,calls};
}
test('primary identity verifies actual primary deployment and worker',async()=>{
 const {c,b,exec}=fixture();assert.equal((await primaryIdentity(c,b,exec)).target,'capstone');
});
for(const [name,change]of Object.entries({
 'wrong app URL':({c})=>c.appOrigin='http://localhost:8089',
 'wrong server':({c})=>c.systemIdentifier='999',
 'wrong namespace':({c})=>c.kubernetes.namespaceUid='other',
 'wrong DB config':({cm})=>cm.DB_URL='jdbc:postgresql://postgres:5432/cloudlib_recovery',
 'admin app':({cm})=>cm.DB_USER='capstone',
 'stale pool configuration':({cm})=>delete cm.QUARKUS_DATASOURCE_JDBC_VALIDATE_ON_BORROW,
 'disabled OIDC':({cm})=>cm.QUARKUS_OIDC_ENABLED='false',
 'root worker':({worker})=>worker.Config.User='root',
 'Docker socket':({worker})=>worker.Mounts.push({Destination:'/var/run/docker.sock'}),
 'wrong network':({worker})=>worker.NetworkSettings.Networks={other:{}},
 'stopped PG':({pg})=>pg.State.Running=false,
}))test('primary identity refuses '+name,async()=>{
 const {c,b,exec,calls}=fixture(change);await assert.rejects(primaryIdentity(c,b,exec));assert.ok(!calls.some(a=>a.includes('DROP')));
});
