// Exercise the real sandboxed preload, renderer and HTML forms in Electron on Windows CI.
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
let win;
const messages = [];
async function run() {
  ipcMain.handle('get-tabs', () => [{id:1,title:'زبانه جدید',active:true}]);
  ipcMain.handle('get-state', () => ({pins: [], recent: [], settings: {screenshots: true}}));
  ipcMain.handle('get-route-status', () => ({ready: false, message: 'test'}));
  ipcMain.handle('show-settings', () => {});
  ipcMain.on('open', (_event, value) => messages.push(value));
  win = new BrowserWindow({show: false, webPreferences: {
    preload: path.join(__dirname, '..', 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false
  }});
  win.webContents.on('preload-error', (_event, _path, error) => console.error('preload-error:', error));
  win.webContents.on('console-message', (_event, level, message) => { if (level >= 2) console.error('renderer:', message); });
  await win.loadFile(path.join(__dirname, '..', 'index.html'));
  const bridge = await win.webContents.executeJavaScript('typeof window.browser');
  if (bridge !== 'object') throw new Error('Preload bridge unavailable');
  await win.webContents.executeJavaScript(`document.querySelector('#search').value = 'button search'; document.querySelector('#search-form button').click()`);
  await waitFor(1);
  win.show(); win.focus(); win.webContents.focus();
  await win.webContents.executeJavaScript(`document.querySelector('#search').value = 'enter search'; document.querySelector('#search').focus()`);
  win.webContents.sendInputEvent({type: 'keyDown', keyCode: 'Enter'});
  win.webContents.sendInputEvent({type: 'char', keyCode: '\r'});
  win.webContents.sendInputEvent({type: 'keyUp', keyCode: 'Enter'});
  await waitFor(2);
  await win.webContents.executeJavaScript(`document.querySelector('#address').value = 'example.com'; document.querySelector('#address-form').requestSubmit()`);
  await waitFor(3);
  if (JSON.stringify(messages) !== JSON.stringify(['button search', 'enter search', 'example.com'])) throw new Error('Unexpected IPC: ' + JSON.stringify(messages));
  console.log('Electron search and address forms submit successfully');
}
async function waitFor(count) {
  const deadline = Date.now() + 3000;
  while (messages.length < count && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 20));
  if (messages.length < count) throw new Error('Form submission did not reach the main process');
}
app.whenReady().then(run).then(() => { win.destroy(); app.exit(0); }).catch(err => { console.error(err); app.exit(1); });
