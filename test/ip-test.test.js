const {test}=require('node:test');const assert=require('node:assert/strict');const {testPaths,ENDPOINT}=require('../ip-test');
test('system runs before router and errors stay separate',async()=>{
 const calls=[]; const ok={fetch:async(url,opts)=>{calls.push(['system',url,opts.redirect]); return {ok:true,text:async()=>'203.0.113.5'};}};
 const fail={fetch:async()=>{calls.push(['router']);throw Error('failed');}};
 const r=await testPaths(ok,fail,true);assert.equal(r.system.ip,'203.0.113.5');assert.equal(r.router.error,'failed');assert.deepEqual(calls,[['system',ENDPOINT,'error'],['router']]);
});
test('router test never runs unless ready',async()=>{
 const ok={fetch:async()=>({ok:true,text:async()=>'192.0.2.1'})};let called=false;
 const r=await testPaths(ok,{fetch:async()=>{called=true;}},false);
 assert.equal(called,false);assert.ok(r.router.error);
});
