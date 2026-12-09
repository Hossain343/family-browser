const $=s=>document.querySelector(s), send=(...args)=>window.browser.send(...args); let state, current='';
function node(tag, cls, text){const el=document.createElement(tag); if(cls) el.className=cls; if(text) el.textContent=text; return el;}
function drawList(id,items,kind){const root=$(id);root.replaceChildren(); if(!items.length){let e=node('div','empty'); const icon=node('span','empty-icon',kind==='pins'?'☆':'↗'); const label=node('span','empty-copy',kind==='pins'?'سایت‌های مورد علاقه‌ات را اینجا پین کن':'سایت‌هایی که باز می‌کنی اینجا دیده می‌شوند'); e.append(icon,label);root.append(e);return} for(const item of items){const card=node('article','card');const preview=node('button','preview');preview.title='باز کردن '+item.title;if(item.image){const img=node('img');img.src=item.image;img.alt='';preview.append(img)}else{preview.append(node('span','placeholder',new URL(item.url).hostname.slice(0,1).toUpperCase()))}preview.onclick=()=>send('open',item.url);const info=node('div','card-info');const title=node('strong','',item.title);const host=node('span','host',new URL(item.url).hostname);const actions=node('div','actions');const edit=node('button','',kind==='pins'?'✎':'☆');edit.title=kind==='pins'?'ویرایش نام':'پین کردن';edit.setAttribute('aria-label',edit.title+' '+item.title);edit.onclick=()=>{if(kind==='pins'){const name=prompt('نام سایت',item.title);if(name)send('rename',item.url,name)}else send('pin',item.url)};const remove=node('button','','×');remove.title='حذف';remove.setAttribute('aria-label','حذف '+item.title);remove.onclick=()=>send('remove',kind,item.url);actions.append(edit,remove);info.append(title,host,actions);card.append(preview,info);root.append(card)}}
function render(s){state=s;drawList('#pins',s.pins,'pins');drawList('#recent',s.recent,'recent');$('#screenshots').checked=s.settings.screenshots}
window.browser.getState().then(render);window.browser.onState(render);window.browser.onPage(p=>{current=p.url||'';$('#address').value=current;$('#home-page').hidden=!p.home});
$('#address-form').onsubmit=e=>{e.preventDefault();send('open',$('#address').value)};$('#search-form').onsubmit=e=>{e.preventDefault();send('open',$('#search').value)};for(const id of ['home','back','forward','reload']) $('#'+id).onclick=()=>send(id);
$('#pin-current').onclick=()=>{if(current)send('pin',current)};$('#settings').onclick=()=>{send('home');$('#dialog').showModal()};$('#close').onclick=()=>$('#dialog').close();$('#screenshots').onchange=e=>send('settings',e.target.checked);$('#clear').onclick=()=>{if(confirm('تاریخچه پاک شود؟'))send('clear')};$('#add').onclick=()=>{const url=prompt('آدرس سایت را وارد کنید');if(url)send('open',url)};

function showRouteStatus(v){ const el=$('#route-status'); el.textContent=v.message; el.className=v.ready?'ready':'error'; }
window.browser.getRouteStatus().then(showRouteStatus); window.browser.onRouteStatus(showRouteStatus);

$('#retry-router').onclick=()=>send('retry-router'); window.browser.onPageError((message,retry)=>{ $('#page-error').textContent=message; $('#page-error-box').hidden=!message; $('#retry-page').hidden=!retry; });
$('#retry-page').onclick=()=>send('retry-page');

$('#test-ip').onclick=async()=>{
 const button=$('#test-ip'), output=$('#ip-result'); button.disabled=true; output.textContent='در حال بررسی…';
 try {const r=await window.browser.testIp(); output.textContent='مسیر سیستم (VPN احتمالی): '+(r.system.ip || 'خطا: '+r.system.error)+' | مسیر روتر: '+(r.router.ip || 'خطا: '+r.router.error)+' — نتیجه به‌تنهایی تضمین مسیر نیست.';}
 catch(e){output.textContent='خطا در تست: '+e.message;} finally {button.disabled=false;}
};
