// 受け入れ確認:一覧の上の書く欄(下書き・末尾のタグ・やること・取り消し・容量不足)
// 使い方: LOCAL_URL=http://127.0.0.1:4173/ node scripts/quick-composer-regression.mjs
import {chromium} from 'playwright';import assert from 'node:assert/strict';
const B=process.env.LOCAL_URL||'http://127.0.0.1:4173/',b=await chromium.launch();
for(const vp of [{width:1366,height:633},{width:390,height:844}]){
 const mob=vp.width<900,c=await b.newContext({viewport:vp,isMobile:mob,hasTouch:mob,locale:'ja-JP'});await c.route(u=>u.origin!==new URL(B).origin,r=>r.abort());const p=await c.newPage(),errs=[];p.on('pageerror',e=>errs.push(String(e)));
 const rdy=()=>p.waitForFunction(()=>window.QLThoughts&&window.QuickLinksSync),N=()=>p.evaluate(()=>JSON.parse(localStorage['quicklinks-thoughts-v1']||'[]'));
 await p.goto(B);await rdy();const I=p.locator('#ql-quick-input');
 await I.fill('下書き');await p.reload();await rdy();assert.equal(await I.inputValue(),'下書き','下書きが残る');
 await I.fill('C# の話 #1 は途中 #Web #学び');await p.locator('#ql-quick-task').click();await p.locator('#ql-quick-save').click();
 let n=await N();assert.equal(n.length,1);assert.equal(n[0].body,'C# の話 #1 は途中');assert.deepEqual(n[0].tags,['Web','学び']);assert.equal(n[0].task.status,'open');
 assert.equal(await I.inputValue(),'');await p.locator('#toast button').click();assert.equal((await N()).length,0,'取り消し');assert.match(await I.inputValue(),/C#/);
 await I.press('Control+Enter');assert.equal((await N()).length,1,'Ctrl+Enter');
 await p.locator('[data-ql-list=tasks]').click();await I.fill('やること欄'+'の長い名前'.repeat(20));await p.locator('#ql-quick-save').click();n=await N();assert.ok(n[1].task,'やることタブではタスクになる');
 await p.locator('#lib .ql-task-check').first().click();assert.equal((await N()).filter(x=>x.task?.status==='done').length,1);
 await p.locator('[data-ql-list=links]').click();assert.equal(await p.locator('#ql-quick').isVisible(),false);await p.locator('[data-ql-list=all]').click();
 await p.locator('#lib .ta-more').first().click();p.once('dialog',d=>d.accept());await p.locator('.ta-menu:popover-open .danger').click();assert.equal((await N()).length,1,'削除');
 await p.evaluate(()=>{const o=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='quicklinks-thoughts-v1')throw new DOMException('x','QuotaExceededError');return o.call(this,k,v)}});
 await I.fill('満杯');await p.locator('#ql-quick-save').click();assert.equal(await I.inputValue(),'満杯','満杯でも文字が残る');assert.equal(await p.locator('#lib .ql-thought-item').count(),1);
 // めくる:思ったことはリンクと違う濃い地・大きな字で、長いやることでもカードが広がらない
 const deck=await p.evaluate(()=>[...document.querySelectorAll('#deckTrack .ql-thought-card')].map(e=>({bg:getComputedStyle(e).backgroundColor,size:parseFloat(getComputedStyle(e.querySelector('.ql-preview-body')).fontSize),w:e.offsetWidth})));
 assert.ok(deck.length&&deck.every(d=>d.bg==='rgb(11, 24, 31)'&&d.size>=17&&d.w<=Math.min(vp.width,420)),JSON.stringify(deck));
 const small=await p.evaluate(()=>[...document.querySelectorAll('#center button,#center a')].filter(e=>e.offsetParent&&!e.textContent.trim()&&!e.getAttribute('aria-label')).length);assert.equal(small,0,'名前のないボタン');
 assert.deepEqual(errs,[]);console.log('PASS',vp.width);await c.close();}
await b.close();
