const { app, BrowserWindow, BrowserView, ipcMain, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { resolveInput } = require('./navigation');
const { NavigationGate } = require('./navigation-gate');
const { testPaths } = require('./ip-test');
const { describeLoadError } = require('./browser-errors');
const navigationGate = new NavigationGate();
const { spawn } = require('child_process');
const readline = require('readline');
// Disable connection paths Chromium could otherwise use outside its SOCKS proxy.
app.commandLine.appendSwitch('disable-quic');
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-features', 'AsyncDns,DnsOverHttps');
app.commandLine.appendSwitch('disable-webrtc');
app.commandLine.appendSwitch('force-webrtc-ip-handling-policy', 'disable_non_proxied_udp');
let helper, routeStatus = {ready:false, message:'در حال آماده‌سازی مسیر روتر…'};
function setRouteStatus(value) { routeStatus = value; if (win && !win.isDestroyed()) win.webContents.send('route-status', value); }
async function startRouter() {
 if (process.platform !== 'win32') throw new Error('اتصال روتر فقط در ویندوز پشتیبانی می‌شود.');
 const exe = app.isPackaged ? path.join(process.resourcesPath,'family-router.exe') : path.join(__dirname,'router-bin','family-router.exe');
 const child = helper = spawn(exe, [], {windowsHide:true, stdio:['pipe','pipe','pipe'], env:{...process.env, FAMILY_ROUTER_JOURNAL:path.join(app.getPath('userData'),'vpnshare-reference-routes.log')}});
 child.stdin.on('error',()=>{});
 let stderr = ''; child.stderr.on('data', b => { stderr = (stderr + b.toString()).slice(-3000); });
 const info = await new Promise((resolve,reject)=>{
   const lines=readline.createInterface({input:child.stdout});
   const timeout=setTimeout(()=>{child.kill();reject(new Error('زمان آماده‌سازی مسیر روتر تمام شد.'));},20000);
   child.once('error',err=>{clearTimeout(timeout);reject(err)});
   child.once('exit',()=>{clearTimeout(timeout);reject(new Error(stderr || 'برنامه اتصال روتر اجرا نشد.'));});
   lines.once('line',line=>{clearTimeout(timeout);try{resolve(JSON.parse(line))}catch(e){reject(e)}});
 });
 if (child !== helper || child.exitCode !== null) throw new Error('برنامه اتصال روتر متوقف شد.');
 if (!Number.isInteger(info.port) || info.port < 1 || info.port > 65535) throw new Error('پاسخ نامعتبر از برنامه اتصال روتر');
 const browse = session.fromPartition('persist:browsing');
 await browse.setProxy({mode:'fixed_servers',proxyRules:`socks5://127.0.0.1:${info.port}`,proxyBypassRules:'<-loopback>'});
 if (child !== helper || child.exitCode !== null) throw new Error('برنامه اتصال روتر متوقف شد.');
 // Fullscreen is allowed only for the currently displayed web page. Other
 // permissions (camera, microphone, notifications, etc.) remain denied.
 browse.setPermissionRequestHandler((wc,permission,callback)=>callback(permission === 'fullscreen' && !!view && wc === view.webContents));
 browse.setPermissionCheckHandler((wc,permission)=>permission === 'fullscreen' && !!view && wc === view.webContents);
 setRouteStatus({ready:true,message:`کارت انتخاب شد: ${info.adapter} · ${info.ip} · روتر ${info.gateway} (اتصال اینترنت هنوز بررسی نشده)`});
 child.once('exit',()=>{if(child === helper) setRouteStatus({ready:false,message:'اتصال روتر متوقف شد؛ مرور مسدود است.'});});
}
let win, view, timer, state, file, failedUrl = '';
let navigationId = 0;
let settingsView = null;
let htmlFullscreen = false, wasWindowFullscreen = false;
let startingRouter = false;
function stopHelper(child) {
 if (!child || child.exitCode !== null || child.signalCode != null) return Promise.resolve();
 return new Promise(resolve => {
  const timer = setTimeout(() => { child.kill(); resolve(); }, 5000);
  child.once('exit', () => { clearTimeout(timer); resolve(); });
  if (child.stdin) child.stdin.end(); else { child.kill(); }
 });
}
async function retryRouter() {
 if (startingRouter) return;
 startingRouter = true;
 const old = helper; helper = null; await stopHelper(old);
 setRouteStatus({ready:false,message:'در حال آماده‌سازی مسیر روتر…'});
 try {
   await startRouter();
   startingRouter = false;
   const pending = navigationGate.take();
   if (pending) open(pending); else showPageError('');
 } catch(err) {
   setRouteStatus({ready:false,message:'مسیر روتر آماده نشد: '+err.message});
   if (navigationGate.pending) showPageError('اتصال روتر آماده نشد. پس از بررسی خطای بالا، روی تلاش دوباره بزنید.');
 } finally { startingRouter = false; }
}
function showPageError(message) { if (win && !win.isDestroyed()) win.webContents.send('page-error', message, !!failedUrl); }
const defaults = { pins: [], recent: [], settings: { screenshots: true } };
function save() {
 const tmp = file + '.tmp';
 try { fs.writeFileSync(tmp, JSON.stringify(state)); fs.renameSync(tmp, file); }
 catch (err) { console.error('Failed to save browser data:', err); try { fs.unlinkSync(tmp); } catch {} }
}
function send() { if (win && !win.isDestroyed()) win.webContents.send('state', state); }
function layout() { if (!view || !win) return; const [w,h] = win.getContentSize(); const top = htmlFullscreen ? 0 : 78; view.setBounds({ x: 0, y: top, width: w, height: Math.max(0,h-top) }); }
function exitHtmlFullscreen() { if (!htmlFullscreen || !win || win.isDestroyed()) return; htmlFullscreen = false; if (!wasWindowFullscreen) win.setFullScreen(false); layout(); }
function home() { exitHtmlFullscreen(); settingsView = null; navigationId++; navigationGate.clear(); clearTimeout(timer); if (view) { if (win.getBrowserViews().includes(view)) win.removeBrowserView(view); view.webContents.destroy(); view = null; } win.webContents.send('page', { home:true }); send(); }
function open(input) {
 const url = resolveInput(input); if (!url) return;
 if (!routeStatus.ready) {
  navigationGate.defer(input);
  showPageError(startingRouter ? 'در حال آماده‌سازی مسیر روتر؛ جستجوی شما پس از آماده‌شدن به‌صورت خودکار باز می‌شود.' : 'اتصال روتر آماده نیست. روی «تلاش دوباره» بزنید؛ درخواست شما نگه داشته شده است.');
  return;
 }
 navigationGate.clear();
 failedUrl = ''; clearTimeout(timer);
 const loadId = ++navigationId;
 showPageError('در حال باز کردن صفحه از مسیر روتر…');
 if (!view) {
  view = new BrowserView({ webPreferences: { nodeIntegration:false, contextIsolation:true, sandbox:true, partition:'persist:browsing' } });
  win.setBrowserView(view); layout();
  view.webContents.setWindowOpenHandler(({url}) => { if (/^https?:/i.test(url)) open(url); return {action:'deny'}; });
  view.webContents.on('will-navigate', (event, target) => { if (!/^https?:/i.test(target)) event.preventDefault(); });
  view.webContents.on('did-navigate', (_, target) => { if (view && !win.isDestroyed()) { showPageError(''); record(target); } });
  view.webContents.on('did-navigate-in-page', (_, target, isMain) => { if (isMain) record(target); });
  const created = view;
  view.webContents.on('enter-html-full-screen', () => {
   if (view !== created || !win || win.isDestroyed()) return;
   wasWindowFullscreen = win.isFullScreen(); htmlFullscreen = true;
   if (!wasWindowFullscreen) win.setFullScreen(true);
   layout();
  });
  view.webContents.on('leave-html-full-screen', () => { if (view === created) exitHtmlFullscreen(); });
  view.webContents.on('did-fail-load', (_, code, description, failedURL, isMainFrame) => {
   if (!isMainFrame || code === -3 || view !== created) return;
   const retryUrl = /^https?:/i.test(failedURL) ? failedURL : '';
   home(); failedUrl = retryUrl;
   showPageError(describeLoadError(code, description));
  });
  view.webContents.on('page-title-updated', (_, title) => { const item = state.recent.find(x => x.url === view?.webContents.getURL()); if (item) { item.title=title; save(); send(); } });
 }
 const loadingView = view;
 win.webContents.send('page', {home:false, url});
 loadingView.webContents.loadURL(url).catch(err=>{ if (err.code !== 'ERR_ABORTED' && view === loadingView && navigationId === loadId) { home(); failedUrl = url; showPageError(describeLoadError(err.errno, err.code)); } });
}
function record(url) {
 if (!/^https?:/i.test(url)) return;
 const previous = state.recent.find(x=>x.url===url) || state.pins.find(x=>x.url===url);
 state.recent = [{url, title: previous?.title || new URL(url).hostname, image:previous?.image || ''}, ...state.recent.filter(x=>x.url!==url)].slice(0,20);
 save(); send(); win.webContents.send('page', {home:false,url}); clearTimeout(timer);
 const current = view;
 timer = setTimeout(async()=> { if (!state.settings.screenshots || view !== current || current.webContents.getURL() !== url) return; try { const img = await current.webContents.capturePage(); if (view !== current || current.webContents.getURL() !== url) return; const data=img.resize({width:480}).toDataURL(); for (const list of [state.recent,state.pins]) { const item=list.find(x=>x.url===url); if(item) item.image=data; } save(); send(); } catch {} },30000);
}
const hasInstanceLock = typeof app.requestSingleInstanceLock !== 'function' || app.requestSingleInstanceLock();
if (!hasInstanceLock) app.quit();
else {
app.whenReady().then(async ()=> {
 file=path.join(app.getPath('userData'),'browser.json'); try { state=JSON.parse(fs.readFileSync(file,'utf8')); } catch { state=structuredClone(defaults); }
 win=new BrowserWindow({autoHideMenuBar:true,width:1320,height:900,minWidth:760,minHeight:560,backgroundColor:'#f7f8fc',webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 win.loadFile(path.join(__dirname,'index.html')); win.on('resize',layout); win.on('closed',()=>{clearTimeout(timer); win=null;});
 ipcMain.handle('get-state',()=>state);
 ipcMain.handle('get-route-status',()=>routeStatus);
 ipcMain.handle('show-settings', event => {
  if (!win || event.sender !== win.webContents) throw new Error('unauthorized');
  if (view && win.getBrowserViews().includes(view)) {
   settingsView = view;
   win.removeBrowserView(view);
  }
 });
 ipcMain.on('hide-settings', event => {
  if (!win || event.sender !== win.webContents) return;
  if (settingsView && view === settingsView && !view.webContents.isDestroyed()) {
   win.setBrowserView(view); layout();
  }
  settingsView = null;
 });
 ipcMain.handle('test-ip',async (event)=>{
  if (event.sender !== win.webContents) throw new Error('unauthorized');
  const sys = session.fromPartition('ip-test-system');
  await sys.setProxy({mode:'system'});
  return testPaths(sys,session.fromPartition('persist:browsing'),routeStatus.ready);
 });
 retryRouter();
 ipcMain.on('retry-router',()=>retryRouter());
 ipcMain.on('retry-page',()=>{if(failedUrl) open(failedUrl)});
 ipcMain.on('open',(_,value)=>{if(typeof value==='string') open(value)});
 ipcMain.on('home',()=>{failedUrl=''; home(); showPageError('');});
 ipcMain.on('back',()=>{if(view?.webContents.canGoBack()) view.webContents.goBack()});
 ipcMain.on('forward',()=>{if(view?.webContents.canGoForward()) view.webContents.goForward()});
 ipcMain.on('reload',()=>{ if(view) view.webContents.reload(); else if(failedUrl) open(failedUrl); });
 ipcMain.on('pin',(_,url)=>{const item=state.recent.find(x=>x.url===url); if(item && !state.pins.some(x=>x.url===url)) state.pins.push({...item}); save(); send();});
 ipcMain.on('remove',(_,kind,url)=>{if(['pins','recent'].includes(kind)){state[kind]=state[kind].filter(x=>x.url!==url); save(); send();}});
 ipcMain.on('rename',(_,url,title)=>{const item=state.pins.find(x=>x.url===url); if(item && typeof title==='string' && title.trim()){item.title=title.trim().slice(0,100);save();send();}});
 ipcMain.on('settings',(_,value)=>{state.settings.screenshots=!!value;save();send();});
 ipcMain.on('clear',()=>{state.recent=[];save();send();});
});
app.on('before-quit',()=>{if(helper?.stdin) helper.stdin.end();});
app.on('window-all-closed',()=>app.quit());
}
