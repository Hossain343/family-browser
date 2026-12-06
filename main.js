const { app, BrowserWindow, BrowserView, ipcMain, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { resolveInput } = require('./navigation');
let win, view, timer, state, file;
const defaults = { pins: [], recent: [], settings: { screenshots: true } };
function save() { fs.writeFileSync(file, JSON.stringify(state)); }
function send() { if (win && !win.isDestroyed()) win.webContents.send('state', state); }
function layout() { if (!view || !win) return; const [w,h] = win.getContentSize(); view.setBounds({ x: 0, y: 104, width: w, height: Math.max(0,h-104) }); }
function home() { clearTimeout(timer); if (view) { win.removeBrowserView(view); view.webContents.destroy(); view = null; } win.webContents.send('page', { home:true }); send(); }
function open(input) {
 const url = resolveInput(input); if (!url) return;
 if (!view) {
  view = new BrowserView({ webPreferences: { nodeIntegration:false, contextIsolation:true, sandbox:true, partition:'persist:browsing' } });
  win.setBrowserView(view); layout();
  view.webContents.setWindowOpenHandler(({url}) => { if (/^https?:/i.test(url)) open(url); return {action:'deny'}; });
  view.webContents.on('will-navigate', (event, target) => { if (!/^https?:/i.test(target)) event.preventDefault(); });
  view.webContents.on('did-navigate', (_, target) => record(target));
  view.webContents.on('did-navigate-in-page', (_, target, isMain) => { if (isMain) record(target); });
  view.webContents.on('page-title-updated', (_, title) => { const item = state.recent.find(x => x.url === view?.webContents.getURL()); if (item) { item.title=title; save(); send(); } });
 }
 view.webContents.loadURL(url).catch(()=>{});
}
function record(url) {
 if (!/^https?:/i.test(url)) return;
 const previous = state.recent.find(x=>x.url===url) || state.pins.find(x=>x.url===url);
 state.recent = [{url, title: previous?.title || new URL(url).hostname, image:previous?.image || ''}, ...state.recent.filter(x=>x.url!==url)].slice(0,20);
 save(); send(); win.webContents.send('page', {home:false,url}); clearTimeout(timer);
 const current = view;
 timer = setTimeout(async()=> { if (!state.settings.screenshots || view !== current || current.webContents.getURL() !== url) return; try { const img = await current.webContents.capturePage(); if (view !== current || current.webContents.getURL() !== url) return; const data=img.resize({width:480}).toDataURL(); for (const list of [state.recent,state.pins]) { const item=list.find(x=>x.url===url); if(item) item.image=data; } save(); send(); } catch {} },30000);
}
app.whenReady().then(()=> {
 file=path.join(app.getPath('userData'),'browser.json'); try { state=JSON.parse(fs.readFileSync(file,'utf8')); } catch { state=structuredClone(defaults); }
 win=new BrowserWindow({width:1320,height:900,minWidth:760,minHeight:560,backgroundColor:'#f7f8fc',webPreferences:{preload:path.join(__dirname,'preload.js'),contextIsolation:true,nodeIntegration:false,sandbox:true}});
 win.loadFile('index.html'); win.on('resize',layout); win.on('closed',()=>{clearTimeout(timer); win=null;});
 ipcMain.handle('get-state',()=>state);
 ipcMain.on('open',(_,value)=>{if(typeof value==='string') open(value)});
 ipcMain.on('home',()=>home());
 ipcMain.on('back',()=>{if(view?.webContents.canGoBack()) view.webContents.goBack()});
 ipcMain.on('forward',()=>{if(view?.webContents.canGoForward()) view.webContents.goForward()});
 ipcMain.on('reload',()=>view?.webContents.reload());
 ipcMain.on('pin',(_,url)=>{const item=state.recent.find(x=>x.url===url); if(item && !state.pins.some(x=>x.url===url)) state.pins.push({...item}); save(); send();});
 ipcMain.on('remove',(_,kind,url)=>{if(['pins','recent'].includes(kind)){state[kind]=state[kind].filter(x=>x.url!==url); save(); send();}});
 ipcMain.on('rename',(_,url,title)=>{const item=state.pins.find(x=>x.url===url); if(item && typeof title==='string' && title.trim()){item.title=title.trim().slice(0,100);save();send();}});
 ipcMain.on('settings',(_,value)=>{state.settings.screenshots=!!value;save();send();});
 ipcMain.on('clear',()=>{state.recent=[];save();send();});
});
app.on('window-all-closed',()=>app.quit());
