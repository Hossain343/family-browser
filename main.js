const { app, BrowserWindow, BrowserView, ipcMain, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { resolveInput } = require('./navigation');
const { NavigationGate } = require('./navigation-gate');
const { testPaths } = require('./ip-test');
const { describeLoadError } = require('./browser-errors');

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
let win, view, state, file;
let tabs = [], activeTab, nextTabId = 1;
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
   for (const tab of tabs) { const pending = tab.gate.take(); if (pending) open(pending, tab); }
   if (activeTab && !activeTab.error) showPageError('');
 } catch(err) {
   setRouteStatus({ready:false,message:'مسیر روتر آماده نشد: '+err.message});
   if (activeTab?.gate.pending) showPageError('اتصال روتر آماده نشد. پس از بررسی خطای بالا، روی تلاش دوباره بزنید.');
 } finally { startingRouter = false; }
}
function showPageError(message, tab = activeTab) { if (!tab) return; tab.error = message; if (tab === activeTab && win && !win.isDestroyed()) win.webContents.send('page-error', message, !!tab.failedUrl); }
const defaults = { pins: [], recent: [], settings: { screenshots: true } };
function save() {
 const tmp = file + '.tmp';
 try { fs.writeFileSync(tmp, JSON.stringify(state)); fs.renameSync(tmp, file); }
 catch (err) { console.error('Failed to save browser data:', err); try { fs.unlinkSync(tmp); } catch {} }
}
function send() { if (win && !win.isDestroyed()) win.webContents.send('state', state); }
function layout() { if (!view || !win) return; const [w,h] = win.getContentSize(); const top = htmlFullscreen ? 0 : 112; view.setBounds({ x: 0, y: top, width: w, height: Math.max(0,h-top) }); }
function exitHtmlFullscreen() { if (!htmlFullscreen || !win || win.isDestroyed()) return; htmlFullscreen = false; if (!wasWindowFullscreen) win.setFullScreen(false); layout(); }
function broadcastTabs() {
 if (win && !win.isDestroyed()) win.webContents.send('tabs', tabs.map(t => ({id:t.id, title:t.title, active:t === activeTab})));
}
function syncPage() {
 if (!activeTab || !win || win.isDestroyed()) return;
 win.webContents.send('page', {home:!activeTab.view, url:activeTab.url});
 win.webContents.send('page-error', activeTab.error, !!activeTab.failedUrl);
 broadcastTabs();
}
function switchTab(tab) {
 if (!tab || !tabs.includes(tab) || !win || win.isDestroyed()) return;
 exitHtmlFullscreen();
 if (view && win.getBrowserViews().includes(view)) win.removeBrowserView(view);
 settingsView = null; activeTab = tab; view = tab.view;
 if (view) {win.setBrowserView(view); layout();}
 syncPage();
}
function installTabShortcuts(contents) {
 contents.on('before-input-event', (event, input) => {
  if (input.type !== 'keyDown' || !input.control || input.alt || input.meta) return;
  const key = input.key.toLowerCase();
  if (key === 't' && !input.shift) {event.preventDefault(); newTab();}
  else if (key === 'w' && !input.shift) {event.preventDefault(); closeTab(activeTab);}
  else if (key === 'tab' && tabs.length > 1) {event.preventDefault(); const i=tabs.indexOf(activeTab); switchTab(tabs[(i+(input.shift?-1:1)+tabs.length)%tabs.length]);}
 });
}
function newTab() {
 const tab = {id:nextTabId++, title:'زبانه جدید', url:'', view:null, error:'', failedUrl:'', timer:null, navigationId:0, gate:new NavigationGate()};
 tabs.push(tab); switchTab(tab); return tab;
}
function closeTab(tab) {
 if (!tab || !tabs.includes(tab)) return;
 const wasActive = tab === activeTab, index = tabs.indexOf(tab);
 if (wasActive) { exitHtmlFullscreen(); if (view && win.getBrowserViews().includes(view)) win.removeBrowserView(view); view = null; }
 tab.gate.clear(); clearTimeout(tab.timer); tab.navigationId++;
 if (tab.view && !tab.view.webContents.isDestroyed()) tab.view.webContents.destroy();
 tabs.splice(index,1);
 if (!tabs.length) newTab(); else if (wasActive) switchTab(tabs[Math.min(index,tabs.length-1)]); else broadcastTabs();
}
function home(tab = activeTab) {
 if (!tab) return;
 if (tab === activeTab) {exitHtmlFullscreen(); settingsView = null;}
 tab.navigationId++; tab.gate.clear(); clearTimeout(tab.timer);
 if (tab.view) { if (win.getBrowserViews().includes(tab.view)) win.removeBrowserView(tab.view); tab.view.webContents.destroy(); tab.view = null; }
 tab.url = ''; tab.title = 'زبانه جدید';
 if (tab === activeTab) {view = null; syncPage(); send();} else broadcastTabs();
}
function open(input, tab = activeTab) {
 if (!tab || !tabs.includes(tab)) return;
 const url = resolveInput(input); if (!url) return;
 if (!routeStatus.ready) {
  tab.gate.defer(input);
  showPageError(startingRouter ? 'در حال آماده‌سازی مسیر روتر؛ جستجوی شما پس از آماده‌شدن به‌صورت خودکار باز می‌شود.' : 'اتصال روتر آماده نیست. روی «تلاش دوباره» بزنید؛ درخواست شما نگه داشته شده است.', tab);
  return;
 }
 tab.gate.clear(); tab.failedUrl = ''; clearTimeout(tab.timer);
 const loadId = ++tab.navigationId;
 showPageError('در حال باز کردن صفحه از مسیر روتر…', tab);
 if (!tab.view) {
  const created = tab.view = new BrowserView({ webPreferences: { nodeIntegration:false, contextIsolation:true, sandbox:true, partition:'persist:browsing' } });
  if (tab === activeTab) {view = created; win.setBrowserView(view); layout();}
  installTabShortcuts(created.webContents);
  created.webContents.setWindowOpenHandler(({url}) => { if (/^https?:/i.test(url)) {const next = newTab(); open(url, next);} return {action:'deny'}; });
  created.webContents.on('will-navigate', (event, target) => { if (!/^https?:/i.test(target)) event.preventDefault(); });
  created.webContents.on('did-navigate', (_, target) => { if (tab.view === created && tabs.includes(tab)) { showPageError('',tab); record(target,tab); } });
  created.webContents.on('did-navigate-in-page', (_, target, isMain) => { if (isMain && tab.view === created) record(target,tab); });
  created.webContents.on('enter-html-full-screen', () => {
   if (view !== created || !win || win.isDestroyed()) return;
   wasWindowFullscreen = win.isFullScreen(); htmlFullscreen = true;
   if (!wasWindowFullscreen) win.setFullScreen(true); layout();
  });
  created.webContents.on('leave-html-full-screen', () => { if (view === created) exitHtmlFullscreen(); });
  created.webContents.on('did-fail-load', (_, code, description, failedURL, isMainFrame) => {
   if (!isMainFrame || code === -3 || tab.view !== created || !tabs.includes(tab)) return;
   const retryUrl = /^https?:/i.test(failedURL) ? failedURL : '';
   home(tab); tab.failedUrl = retryUrl; showPageError(describeLoadError(code, description),tab);
  });
  created.webContents.on('page-title-updated', (_, title) => {
   if (!tabs.includes(tab) || tab.view !== created) return;
   tab.title = title || 'زبانه'; broadcastTabs();
   const item = state.recent.find(x => x.url === created.webContents.getURL()); if (item) { item.title=title; save(); send(); }
  });
 }
 const loadingView = tab.view; tab.url = url; tab.title = new URL(url).hostname;
 if (tab === activeTab) syncPage(); else broadcastTabs();
 loadingView.webContents.loadURL(url).catch(err=>{ if (err.code !== 'ERR_ABORTED' && tab.view === loadingView && tab.navigationId === loadId && tabs.includes(tab)) { home(tab); tab.failedUrl = url; showPageError(describeLoadError(err.errno, err.code),tab); } });
}
function record(url, tab) {
 if (!/^https?:/i.test(url)) return;
 const previous = state.recent.find(x=>x.url===url) || state.pins.find(x=>x.url===url);
 state.recent = [{url, title: previous?.title || new URL(url).hostname, image:previous?.image || ''}, ...state.recent.filter(x=>x.url!==url)].slice(0,20);
 tab.url = url; save(); send(); if (tab === activeTab) syncPage(); clearTimeout(tab.timer);
 const current = tab.view;
 tab.timer = setTimeout(async()=> { if (!state.settings.screenshots || tab.view !== current || tab !== activeTab || current.webContents.getURL() !== url) return; try { const img = await current.webContents.capturePage(); if (tab.view !== current || tab !== activeTab || current.webContents.getURL() !== url) return; const data=img.resize({width:480}).toDataURL(); for (const list of [state.recent,state.pins]) { const item=list.find(x=>x.url===url); if(item) item.image=data; } save(); send(); } catch {} },30000);
}
const hasInstanceLock = typeof app.requestSingleInstanceLock !== 'function' || app.requestSingleInstanceLock();
if (!hasInstanceLock) app.quit();
else {
app.whenReady().then(async ()=> {
 file=path.join(app.getPath('userData'),'browser.json'); try { state=JSON.parse(fs.readFileSync(file,'utf8')); } catch { state=structuredClone(defaults); }
 win=new BrowserWindow({autoHideMenuBar:true,width:1320,height:900,minWidth:760,minHeight:560,backgroundColor:'#f7f8fc',webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 win.loadFile(path.join(__dirname,'index.html')); win.on('resize',layout); win.on('closed',()=>{for (const tab of tabs) clearTimeout(tab.timer); win=null;});
 installTabShortcuts(win.webContents);
 newTab();
 ipcMain.handle('get-state',()=>state);
 ipcMain.handle('get-tabs',()=>tabs.map(t=>({id:t.id,title:t.title,active:t===activeTab})));
 ipcMain.on('new-tab',()=>newTab());
 ipcMain.on('switch-tab',(_,id)=>switchTab(tabs.find(t=>t.id===id)));
 ipcMain.on('close-tab',(_,id)=>closeTab(tabs.find(t=>t.id===id))); 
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
 ipcMain.on('retry-page',()=>{if(activeTab?.failedUrl) open(activeTab.failedUrl)});
 ipcMain.on('open',(_,value)=>{if(typeof value==='string') open(value)});
 ipcMain.on('home',()=>{activeTab.failedUrl=''; home(); showPageError('');});
 ipcMain.on('back',()=>{if(view?.webContents.canGoBack()) view.webContents.goBack()});
 ipcMain.on('forward',()=>{if(view?.webContents.canGoForward()) view.webContents.goForward()});
 ipcMain.on('reload',()=>{ if(view) view.webContents.reload(); else if(activeTab?.failedUrl) open(activeTab.failedUrl); });
 ipcMain.on('pin',(_,url)=>{const item=state.recent.find(x=>x.url===url); if(item && !state.pins.some(x=>x.url===url)) state.pins.push({...item}); save(); send();});
 ipcMain.on('remove',(_,kind,url)=>{if(['pins','recent'].includes(kind)){state[kind]=state[kind].filter(x=>x.url!==url); save(); send();}});
 ipcMain.on('rename',(_,url,title)=>{const item=state.pins.find(x=>x.url===url); if(item && typeof title==='string' && title.trim()){item.title=title.trim().slice(0,100);save();send();}});
 ipcMain.on('settings',(_,value)=>{state.settings.screenshots=!!value;save();send();});
 ipcMain.on('clear',()=>{state.recent=[];save();send();});
});
app.on('before-quit',()=>{if(helper?.stdin) helper.stdin.end();});
app.on('window-all-closed',()=>app.quit());
}
