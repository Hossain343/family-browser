// Real Electron UI + BrowserView + Chromium SOCKS path, using a local fake proxy.
// This test does not verify the real router, DNS, VPN or public Google.
const net = require('net');
const { PassThrough } = require('stream');
const { EventEmitter, once } = require('events');
const { app, BrowserWindow } = require('electron');
const childProcess = require('child_process');
let observedHost, observedPath;
const sockets = new Set();
const proxy = net.createServer(socket => {
  sockets.add(socket); socket.on('close', () => sockets.delete(socket));
  let stage = 0, buffer = Buffer.alloc(0);
  socket.on('data', data => {
    buffer = Buffer.concat([buffer, data]);
    if (stage === 0) {
      if (buffer.length < 2 || buffer.length < 2 + buffer[1]) return;
      buffer = buffer.subarray(2 + buffer[1]); socket.write(Buffer.from([5,0])); stage = 1;
    }
    if (stage === 1) {
      if (buffer.length < 5) return;
      const typ = buffer[3], n = typ === 3 ? 1 + buffer[4] : typ === 1 ? 4 : 16;
      if (buffer.length < 4+n+2) return;
      observedHost = typ === 3 ? buffer.subarray(5,5+buffer[4]).toString() : 'unexpected-ip';
      buffer = buffer.subarray(4+n+2);
      if (observedHost === 'unavailable.test') { socket.end(Buffer.from([5,4,0,1,0,0,0,0,0,0])); stage=3; return; }
      socket.write(Buffer.from([5,0,0,1,0,0,0,0,0,0])); stage = 2;
    }
    if (stage === 2 && buffer.includes(Buffer.from('\r\n\r\n'))) {
      observedPath = buffer.toString().split('\r\n')[0];
      const body = '<!doctype html><title>Integration page</title><h1>ROUTED PAGE CONTENT</h1>';
      socket.end(`HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`);
      stage = 3;
    }
  });
});
async function waitFor(fn, label) {
 const until = Date.now()+15000;
 while(Date.now()<until) { const result=await fn(); if(result) return result; await new Promise(r=>setTimeout(r,50)); }
 throw Error('Timed out: '+label);
}
(async () => {
 await new Promise(resolve => proxy.listen(0, '127.0.0.1', resolve));
 // Replace only the helper process; the production main process and proxy config remain real.
 childProcess.spawn = () => {
   const child = new EventEmitter(); child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough(); child.exitCode = null; child.kill = ()=>{};
   setTimeout(() => child.stdout.write(JSON.stringify({port:proxy.address().port,adapter:'test',ip:'192.0.2.2',gateway:'192.0.2.1'})+'\n'),100);
   return child;
 };
 require('../main.js');
 await app.whenReady();
 const window = await waitFor(()=>BrowserWindow.getAllWindows()[0], 'window');
 await waitFor(async()=>{ try {return await window.webContents.executeJavaScript('document.querySelector("#route-status").className === "ready"');}catch{return false;} }, 'router');
 await window.webContents.executeJavaScript(`document.querySelector('#search').value='http://example.test/hello'; document.querySelector('#search-form button').click()`);
 const view = await waitFor(()=>window.getBrowserViews()[0], 'view attached');
 await waitFor(async()=> {try {return (await view.webContents.executeJavaScript('document.body && document.body.innerText')).includes('ROUTED PAGE CONTENT');} catch {return false;}}, 'page content');
 if (observedHost !== 'example.test' || !observedPath.startsWith('GET /hello ')) throw Error(`Wrong proxy request: ${observedHost} ${observedPath}`);
 const bar = await window.webContents.executeJavaScript('document.querySelector("#address-form").getBoundingClientRect().height > 0');
 if (!bar || view.getBounds().y !== 112) throw Error('Toolbar not visible above site');
 // Simulate the site's Fullscreen API with a user gesture, then exit it.
 await view.webContents.executeJavaScript(`document.documentElement.requestFullscreen()`, true);
 await waitFor(()=>window.isFullScreen() && view.getBounds().y === 0,'video fullscreen');
 await view.webContents.executeJavaScript(`document.exitFullscreen()`);
 await waitFor(()=>!window.isFullScreen() && view.getBounds().y === 112,'exit fullscreen');
 // A second tab gets its own live BrowserView; switching preserves the first page.
 await window.webContents.executeJavaScript(`document.querySelector('#new-tab').click()`);
 await waitFor(async()=>await window.webContents.executeJavaScript(`document.querySelectorAll('.tab').length===2`),'new tab');
 if (window.getBrowserViews().length !== 0) throw Error('New tab should start on the home page');
 await window.webContents.executeJavaScript(`document.querySelector('#search').value='http://second.test/two'; document.querySelector('#search-form').requestSubmit()`);
 const second = await waitFor(()=>window.getBrowserViews()[0], 'second view');
 await waitFor(async()=>{try{return (await second.webContents.executeJavaScript('document.body.innerText')).includes('ROUTED PAGE CONTENT')}catch{return false}},'second page');
 await window.webContents.executeJavaScript(`document.querySelectorAll('.tab-select')[0].click()`);
 await waitFor(()=>window.getBrowserViews()[0]===view,'first tab restored');
 if (!(await view.webContents.executeJavaScript('document.body.innerText')).includes('ROUTED PAGE CONTENT')) throw Error('First tab lost its page');
 await window.webContents.executeJavaScript(`document.querySelectorAll('.tab-close')[1].click()`);
 await waitFor(async()=>await window.webContents.executeJavaScript(`document.querySelectorAll('.tab').length===1`),'second tab closed');
 await window.webContents.executeJavaScript(`document.querySelector('#settings').click()`);
 await waitFor(async()=>window.webContents.executeJavaScript(`document.querySelector('#dialog').open`),'settings opened');
 if (window.getBrowserViews().length !== 0) throw Error('Page view obscures settings');
 await window.webContents.executeJavaScript(`document.querySelector('#close').click()`);
 await waitFor(()=>window.getBrowserViews().includes(view),'same page restored');
 if (!((await view.webContents.executeJavaScript('document.body.innerText')).includes('ROUTED PAGE CONTENT'))) throw Error('Opening settings lost the page');
 await window.webContents.executeJavaScript(`document.querySelector('#address').value='http://unavailable.test/'; document.querySelector('#address-form').requestSubmit()`);
 await waitFor(async()=>{try{return await window.webContents.executeJavaScript(`!document.querySelector('#page-error-box').hidden && !document.querySelector('#retry-page').hidden`)}catch{return false;}},'visible network error and retry');
 const errorText=await window.webContents.executeJavaScript(`document.querySelector('#page-error').textContent`);
 if (/10061|router TCP connection failed/.test(errorText)) throw Error('stale helper log exposed as page failure');
 console.log('BrowserView rendered a proxied page, preserved toolbar and showed a retryable error');
 for(const s of sockets) s.destroy(); proxy.close(); app.exit(0);
})().catch(err=>{console.error(err); for(const s of sockets) s.destroy(); proxy.close(); app.exit(1);});
