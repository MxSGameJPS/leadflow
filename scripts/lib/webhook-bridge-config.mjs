// Shared configuration for standalone and supervised bridge startup.
export function readBridgeConfig(env,{optional=false}={}){
 const bind=env.LEADFLOW_WEBHOOK_BIND?.trim();
 // A native OpenWA installation may use a direct webhook with a secret only.
 // Opt into the bridge by defining its bind address (or explicit port).
 if(optional&&!bind&&!env.LEADFLOW_WEBHOOK_PORT)return null;
 const port=Number(env.LEADFLOW_WEBHOOK_PORT||3010),target=Number(env.LEADFLOW_DEV_PORT||3000),secret=env.OPENWA_WEBHOOK_SECRET;
 const validPort=n=>Number.isInteger(n)&&n>=1&&n<=65535;
 if(!bind||typeof secret!=="string"||secret.length<32||!validPort(port)||!validPort(target)||port===target)throw Error("Configure LEADFLOW_WEBHOOK_BIND, LEADFLOW_WEBHOOK_PORT e OPENWA_WEBHOOK_SECRET. Use apenas interface privada e firewall.");
 return {bind,port,target,secret};
}
