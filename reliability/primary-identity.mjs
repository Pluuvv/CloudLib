import { validatePrimary } from './primary-contract.mjs';
const fail=code=>{throw new Error(code);};

// exec is the caller's bounded subprocess runner. Never print the returned environment.
export async function primaryIdentity(c,b,exec) {
  if(!validatePrimary(b)||c.formatVersion!==2||c.environment!=='primary'||c.target!=='capstone'||
    c.appOrigin!=='http://cloudlib.localhost:8088'||c.systemIdentifier!==b.recovery.systemIdentifier)
    fail('INVALID_PRIMARY_CONFIG');
  const k=c.kubernetes;
  if(!k||k.context!=='k3d-capstone'||k.namespace!=='capstone'||k.deployment!=='cloudlib-app'||
    !k.namespaceUid||!k.server||k.expectedImage!==b.app.image||!/@sha256:[a-f0-9]{64}$/.test(k.expectedImage))
    fail('INVALID_KUBERNETES_TARGET');
  const ctl=(...args)=>exec({command:'kubectl'},['--context',k.context,'--request-timeout=10s',...args]);
  if(await exec({command:'kubectl'},['config','current-context'])!==k.context) fail('WRONG_CONTEXT');
  const cluster=JSON.parse(await ctl('config','view','--minify','-o','json'));
  if(cluster.clusters?.[0]?.cluster?.server!==k.server)fail('WRONG_CLUSTER');
  const ns=JSON.parse(await ctl('get','namespace',k.namespace,'-o','json'));
  if(ns.metadata.uid!==k.namespaceUid)fail('WRONG_NAMESPACE');
  const d=JSON.parse(await ctl('-n',k.namespace,'get','deployment',k.deployment,'-o','json'));
  const app=d.spec.template.spec.containers[0];
  if(app.image!==k.expectedImage)fail('WRONG_APPLICATION');
  const env={};
  for(const from of app.envFrom??[])if(from.configMapRef){
    const cm=JSON.parse(await ctl('-n',k.namespace,'get','configmap',from.configMapRef.name,'-o','json'));
    Object.assign(env,cm.data);
  }
  Object.assign(env,Object.fromEntries((app.env??[]).filter(x=>x.value!==undefined).map(x=>[x.name,x.value])));
  if(env.DB_URL!=='jdbc:postgresql://postgres:5432/capstone'||env.DB_USER!=='cloudlib_app'||
    env.QUARKUS_DATASOURCE_JDBC_VALIDATE_ON_BORROW!=='true'||
    env.QUARKUS_OIDC_ENABLED==='false'||env.OIDC_ENABLED==='false'||
    env.OIDC_AUTH_SERVER_URL!=='http://keycloak:8080/realms/cloudlib') fail('WRONG_APPLICATION');
  if(d.status?.observedGeneration!==d.metadata?.generation||d.status?.availableReplicas!==d.spec.replicas)
    fail('APPLICATION_ROLLOUT_INCOMPLETE');
  const pods=JSON.parse(await ctl('-n',k.namespace,'get','pods','-l','app=cloudlib-app','-o','json'));
  const ready=pods.items.filter(p=>!p.metadata.deletionTimestamp&&p.status.conditions?.some(x=>x.type==='Ready'&&x.status==='True'));
  if(ready.length!==d.spec.replicas||ready.some(p=>p.spec.containers[0].image!==k.expectedImage))fail('APPLICATION_ROLLOUT_INCOMPLETE');
  for(const pod of ready){
    const actual=await ctl('-n',k.namespace,'exec',pod.metadata.name,'--','printenv','DB_USER','DB_URL','QUARKUS_DATASOURCE_JDBC_VALIDATE_ON_BORROW');
    if(actual.replaceAll('\r','')!=='cloudlib_app\njdbc:postgresql://postgres:5432/capstone\ntrue')fail('APPLICATION_ENV_NOT_APPLIED');
  }
  const [pg,worker]=JSON.parse(await exec({command:'docker'},['inspect','capstone-postgres','cloudlib-primary-recovery-worker']));
  const networks=Object.keys(pg.NetworkSettings.Networks);
  if(!pg.State.Running||!worker.State.Running||pg.Config.Labels?.['com.docker.compose.project']!=='cloud-capstone'||
    pg.Config.Labels?.['com.docker.compose.service']!=='postgres'||
    !pg.Mounts.some(x=>x.Destination==='/var/lib/postgresql/data'&&x.Type==='volume')||
    worker.Config.Labels?.['com.docker.compose.project']!=='cloudlib-primary-recovery'||
    worker.Config.Labels?.['com.docker.compose.service']!=='worker'||
    !Object.keys(worker.NetworkSettings.Networks).some(x=>networks.includes(x))||
    worker.Mounts.some(x=>x.Destination.includes('docker.sock'))||['','0','root'].includes(worker.Config.User))
    fail('UNSAFE_PRIMARY_TARGET');
  const spec=b.recovery.tools?.psql??b.tools.psql;
  if(spec.command!=='docker'||!spec.args?.includes('capstone-postgres'))fail('UNSAFE_PRIMARY_CONNECTION');
  return {status:'passed',namespaceUid:ns.metadata.uid,image:app.image,server:'capstone-postgres',target:'capstone'};
}
