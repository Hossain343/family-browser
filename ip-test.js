const { isIP } = require('node:net');
const ENDPOINT = 'https://api.ipify.org/';
async function publicIp(browse) {
 const response = await browse.fetch(ENDPOINT, {redirect:'error', cache:'no-store', signal: AbortSignal.timeout(12000)});
 if (!response.ok) throw new Error('HTTP ' + response.status);
 const text=(await response.text()).trim();
 if (!isIP(text)) throw new Error('پاسخ IP معتبر نیست');
 return text;
}
async function testPaths(systemSession, routerSession, routerReady) {
 // System first: router /32 host routes can affect all processes.
 async function result(session) {
  try {return {ip:await publicIp(session)};} catch(e) {return {error:String(e.message || e)};}
 }
 const system = await result(systemSession);
 const router = routerReady ? await result(routerSession) : {error:'اتصال روتر آماده نیست'};
 return {system,router};
}
module.exports = {testPaths,publicIp,ENDPOINT};
