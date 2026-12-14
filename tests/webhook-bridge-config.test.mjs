import test from "node:test";
import assert from "node:assert/strict";
import {readBridgeConfig} from "../scripts/lib/webhook-bridge-config.mjs";
const secret="a".repeat(64);
test("ponte opcional preserva instalações nativas ou sem WhatsApp",()=>{
 assert.equal(readBridgeConfig({}, {optional:true}),null);
 assert.equal(readBridgeConfig({OPENWA_WEBHOOK_SECRET:secret},{optional:true}),null);
});
test("configuração Docker usa as mesmas portas e segredo da ponte manual",()=>{
 const env={LEADFLOW_WEBHOOK_BIND:"127.0.0.1",OPENWA_WEBHOOK_SECRET:secret};
 assert.deepEqual(readBridgeConfig(env,{optional:true}),{bind:"127.0.0.1",port:3010,target:3000,secret});
 assert.deepEqual(readBridgeConfig({...env,LEADFLOW_DEV_PORT:"3100",LEADFLOW_WEBHOOK_PORT:"3110"}),{bind:"127.0.0.1",port:3110,target:3100,secret});
});
test("configuração incompleta ou porta conflitante interrompe a inicialização",()=>{
 assert.throws(()=>readBridgeConfig({LEADFLOW_WEBHOOK_PORT:"3010"},{optional:true}));
 assert.throws(()=>readBridgeConfig({LEADFLOW_WEBHOOK_BIND:"127.0.0.1",OPENWA_WEBHOOK_SECRET:"short"},{optional:true}));
 const env={LEADFLOW_WEBHOOK_BIND:"127.0.0.1",OPENWA_WEBHOOK_SECRET:secret};
 for(const port of ["3000","0","65536","NaN"])assert.throws(()=>readBridgeConfig({...env,LEADFLOW_WEBHOOK_PORT:port}));
});
