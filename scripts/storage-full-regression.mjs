// 同期を使っていて容量がほぼ満杯の端末(旧版の記録つき)で、開いて追加し、再読み込みしても残るか
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
const B=process.env.LOCAL_URL || 'http://127.0.0.1:4173/',b=await chromium.launch(),c=await b.newContext({viewport:{width:375,height:667},hasTouch:true,isMobile:true});
await c.route(u=>u.origin!==new URL(B).origin,r=>r.abort());const p=await c.newPage();await p.goto(B);
await p.waitForFunction(() => window.QLThoughts && window.QuickLinksSync, null, { timeout: 20000 }); await p.evaluate(()=>{localStorage.clear();const items=Array.from({length:600},(_,i)=>({id:'l'+i,title:'記事'+i,url:'https://qa.test/'+i,projectName:'しごと',description:'説明'.repeat(250),addedAt:'2026-12-01T00:00:00.000Z',updatedAt:'2026-12-01T00:00:00.000Z'}));localStorage.setItem('quick-links-mobile-localstorage-v1',JSON.stringify({items,promptMemos:[],projects:['しごと']}));});
await p.reload();await p.waitForTimeout(800);
await p.evaluate(()=>{const it=(LibraryStore.read()||{}).items;const data={schemaVersion:'quick-links-sync-v1',links:it,prompts:[],thoughts:[],projects:['しごと'],promptCategories:[],projectColors:{},tombstones:{links:{},prompts:{},thoughts:{}},recovery:[],recoveryResolved:[]};
localStorage.setItem('quick-links-sync-v1',JSON.stringify({enabled:true,vaultId:'v',secret:'s',deviceId:'d',base:data,observed:data,tombstones:data.tombstones}));
let n=1<<20,i=0;while(n){try{localStorage.setItem('zz'+i++,'x'.repeat(n))}catch{n>>=1}}});
await p.reload();await p.waitForTimeout(1500);const U='https://qa.test/new';
await p.locator('#searchOpen').click();await p.locator('#mSearchInput').fill(U);await p.locator('.hand-drawers [data-url-save-to="しごと"]').click();await p.waitForTimeout(1500);
const chk=()=>p.evaluate(u=>({書けた:(LibraryStore.read()||{}).items.filter(x=>x.url===u).length,総数:state.items.length,警告:!!document.querySelector('#saveGuardBar:not([hidden])'),未同期:window.QuickLinksSync.getMeta().dirty}),U);
const want={書けた:1,総数:601,警告:false,未同期:true};
assert.deepEqual(await chk(),want);await p.reload();await p.waitForTimeout(1200);assert.deepEqual(await chk(),want,'再読み込みで消えた');
await b.close();console.log('PASS 容量がほぼ満杯の端末でも、追加したリンクが残る');
