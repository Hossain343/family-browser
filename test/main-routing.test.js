const {test} = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const Module = require('node:module');

test('search submitted during router startup is opened once proxy is ready', async () => {
 const oldPlatform = process.platform;
 const originalLoad = Module._load;
 const ipc = new EventEmitter(); ipc.handle = () => {};
 const lines = new EventEmitter(), child = new EventEmitter();
 child.stdout = new EventEmitter(); child.stdin = new EventEmitter(); child.stdin.end = () => {}; child.stderr = new EventEmitter(); child.exitCode = null; child.kill = () => {};
 const app = new EventEmitter();
 app.commandLine = {appendSwitch() {}}; app.whenReady = () => Promise.resolve();
 app.getPath = () => require('node:os').tmpdir(); app.quit = () => {};
 let opened = [], proxies = [], messages = [];
 class Contents extends EventEmitter {
   send(...a) { messages.push(a); }
   setWindowOpenHandler() {} destroy() {} isDestroyed() {return false;}
   loadURL(url) {opened.push(url); return Promise.resolve();}
 }
 class Window extends EventEmitter {
   constructor() { super(); this.webContents = new Contents(); this.views = []; }
   loadFile() {} getContentSize() {return [1000,800];} isDestroyed() {return false;}
   getBrowserViews() {return this.views;} removeBrowserView() {} setBrowserView(v) {this.views=[v];}
 }
 class View {constructor() {this.webContents=new Contents();} setBounds() {}}
 const session = {fromPartition: () => ({setProxy: async (o) => proxies.push(o), setPermissionRequestHandler() {}, setPermissionCheckHandler() {}})};
 try {
  Object.defineProperty(process, 'platform', {value:'win32'});
  Module._load = function(request, ...args) {
   if(request==='electron') return {app, BrowserWindow:Window, BrowserView:View, ipcMain:ipc, session};
   if(request==='child_process') return {spawn:()=>child};
   if(request==='readline') return {createInterface:()=>lines};
   return originalLoad.call(this, request, ...args);
  };
  require('../main');
  await new Promise(resolve => setImmediate(resolve));
  ipc.emit('open', {}, 'hello world');
  assert.equal(opened.length,0);
  assert.ok(messages.some(m => m[0] === 'page-error' && m[1].includes('خودکار')));
  lines.emit('line',JSON.stringify({port:12345,adapter:'Ethernet',ip:'192.0.2.2',gateway:'192.0.2.1'}));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(proxies.length,1);
  assert.equal(proxies[0].proxyRules,'socks5://127.0.0.1:12345');
  assert.deepEqual(opened,['https://www.google.com/search?q=hello%20world']);
 } finally {
  Module._load = originalLoad;
  Object.defineProperty(process, 'platform', {value:oldPlatform});
 }
});
