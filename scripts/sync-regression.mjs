import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';

const BASE_URL = process.env.LOCAL_URL || 'http://127.0.0.1:4173/';
const STATE_KEY = 'quick-links-mobile-localstorage-v1';
const META_KEY = 'quick-links-sync-v1';
const ENDPOINT = 'https://quicklinks-sync.test';
const ORIGIN = new URL(BASE_URL).origin;

function stateFixture() {
  const now = new Date().toISOString();
  return {
    activeTab: 'links',
    query: '',
    currentProject: 'ALL',
    currentPromptCategory: 'ALL',
    onlyFavorites: false,
    linkSort: 'recent',
    promptSort: 'popular',
    viewMode: 'rich',
    linkPage: 1,
    promptPage: 1,
    linkPerPage: 'all',
    promptPerPage: '10',
    items: [{
      id: 'sync-link-1',
      title: 'Before sync',
      url: 'https://example.com/before',
      projectName: '未分類',
      description: '',
      descriptionSource: '',
      descriptionUpdatedAt: null,
      note: '',
      addedAt: now,
      updatedAt: now,
      lastClickedAt: null,
      clickCount: 0,
      clickHistory: [],
      archived: false,
      isFavorite: false,
      favoriteType: 'none',
      favoriteExpiry: null,
    }],
    projects: ['未分類'],
    projectColors: {},
    promptMemos: [],
    promptCategories: ['未分類'],
  };
}

function syncMeta(overrides = {}) {
  const secret = Buffer.alloc(32, 7).toString('base64url');
  return {
    enabled: true,
    endpoint: ENDPOINT,
    vaultId: 'qa-vault-1234567890',
    secret,
    deviceId: 'qa-device',
    dirty: true,
    syncing: false,
    lastSyncedAt: '',
    lastError: '',
    etag: '',
    tombstones: { links: {}, prompts: {} },
    base: null,
    observed: null,
    ...overrides,
  };
}

async function openSeeded(page, meta, timeoutMs = 120) {
  await page.addInitScript(({ stateKey, metaKey, state, sync, timeout }) => {
    window.__QUICKLINKS_SYNC_TIMEOUT_MS__ = timeout;
    localStorage.setItem(stateKey, JSON.stringify(state));
    localStorage.setItem(metaKey, JSON.stringify(sync));
  }, { stateKey: STATE_KEY, metaKey: META_KEY, state: stateFixture(), sync: meta, timeout: timeoutMs });
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });await page.waitForFunction(()=>window.QLThoughts&&window.QuickLinksSync,null,{timeout:20000}).catch(()=>{});
  await page.locator('#syncButton').waitFor({ state: 'attached' });
}

async function testStaleRecovery(name, browserType) {
  const browser = await browserType.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    // 起動直後の自動同期が次の知らせで上書きしないよう、未同期の変更はなしにする
    await openSeeded(page, syncMeta({ syncing: true, dirty: false }));
    const result = await page.evaluate(metaKey => {
      const publicMeta = window.QuickLinksSync.getMeta();
      const stored = JSON.parse(localStorage.getItem(metaKey));
      return {
        publicMeta,
        storedHasSyncing: Object.prototype.hasOwnProperty.call(stored, 'syncing'),
        label: document.querySelector('#syncLabel')?.textContent || '',
      };
    }, META_KEY);

    assert.equal(result.publicMeta.syncing, false, name + ' resets stale runtime syncing state');
    assert.match(result.publicMeta.lastError, /途中で止まりました/, name + ' explains automatic recovery');
    assert.equal(result.storedHasSyncing, false, name + ' removes syncing from persistent metadata');
    assert.notEqual(result.label, '同期中…', name + ' does not stay visually stuck');
  } finally {
    await context.close();
    await browser.close();
  }
}

async function testTimeoutRetryAndInFlightEdit(name, browserType) {
  const browser = await browserType.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  let mode = 'hang';
  let remoteBody = null;
  let remoteEtag = '"qa-etag-0"';
  let putCount = 0;

  await page.route(ENDPOINT + '/**', async route => {
    const req = route.request();
    const requestMode = mode;
    const headers = {
      'Access-Control-Allow-Origin': ORIGIN,
      'Access-Control-Allow-Methods': 'GET,PUT,OPTIONS',
      'Access-Control-Allow-Headers': 'Authorization,Content-Type,If-Match,If-None-Match',
      'Access-Control-Expose-Headers': 'ETag',
      'Cache-Control': 'no-store',
    };
    if (req.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
      return;
    }
    if (requestMode === 'hang') {
      await new Promise(resolve => setTimeout(resolve, 1300));
      try { await route.fulfill({ status: 504, headers, body: 'late response' }); } catch (_) {}
      return;
    }
    if (req.method() === 'GET') {
      if (!remoteBody) {
        await route.fulfill({ status: 404, headers, body: 'Not found' });
      } else {
        await route.fulfill({
          status: 200,
          headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8', ETag: remoteEtag },
          body: remoteBody,
        });
      }
      return;
    }
    if (req.method() === 'PUT') {
      if (requestMode === 'slow-success') await new Promise(resolve => setTimeout(resolve, 180));
      remoteBody = req.postData() || '';
      putCount += 1;
      remoteEtag = '"qa-etag-' + putCount + '"';
      await route.fulfill({ status: 204, headers: { ...headers, ETag: remoteEtag } });
      return;
    }
    await route.fulfill({ status: 405, headers });
  });

  try {
    await openSeeded(page, syncMeta(), 1000);

    await page.click('#syncButton');
    await page.waitForFunction(() => window.QuickLinksSync.getMeta().lastError.includes('応答がありません'));
    let timedOut = await page.evaluate(() => ({
      syncing: window.QuickLinksSync.getMeta().syncing,
      label: document.querySelector('#syncLabel')?.textContent || '',
    }));
    assert.equal(timedOut.syncing, false, name + ' leaves syncing state after timeout');
    assert.equal(timedOut.label, '再同期', name + ' offers immediate retry after timeout');

    mode = 'slow-success';
    await page.click('#syncButton');
    await page.waitForFunction(() => window.QuickLinksSync.getMeta().syncing === true);

    // Change local state after syncNow() captured its snapshot. The completed request must not
    // overwrite this newer edit; it should become a queued follow-up sync instead.
    await page.evaluate(() => {
      state.items.push({
        id: 'sync-link-during-flight',
        title: 'Saved during sync',
        url: 'https://example.com/during',
        projectName: '未分類',
        description: '',
        descriptionSource: '',
        descriptionUpdatedAt: null,
        note: '',
        addedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        lastClickedAt: null,
        clickCount: 0,
        clickHistory: [],
        archived: false,
        isFavorite: false,
        favoriteType: 'none',
        favoriteExpiry: null
      });
      save();
    });

    mode = 'fresh';
    await page.waitForFunction(() => {
      const m = window.QuickLinksSync.getMeta();
      return !m.syncing && !m.dirty && !m.lastError;
    }, { timeout: 5000 });

    const success = await page.evaluate(() => ({
      meta: window.QuickLinksSync.getMeta(),
      label: document.querySelector('#syncLabel')?.textContent || '',
      keptDuringFlightEdit: state.items.some(item => item.id === 'sync-link-during-flight'),
    }));
    assert.equal(success.meta.syncing, false, name + ' successful retry finishes cleanly');
    assert.equal(success.meta.lastError, '', name + ' clears the previous timeout error');
    assert.equal(success.label, '同期済み', name + ' reports success after retry');
    assert.equal(success.keptDuringFlightEdit, true, name + ' preserves edits made while a sync is in flight');
    assert.ok(putCount >= 2, name + ' queues a follow-up write for the in-flight edit');
  } finally {
    await context.close();
    await browser.close();
  }
}

for (const [name, browserType] of [['chromium', chromium], ['webkit', webkit]]) {
  await testStaleRecovery(name, browserType);
  await testTimeoutRetryAndInFlightEdit(name, browserType);
}

console.log(JSON.stringify({ syncRecovery: 'PASS', engines: ['chromium', 'webkit'] }, null, 2));

async function testRecoveryButton(name,browserType){
  const browser=await browserType.launch({headless:true});
  const context=await browser.newContext({viewport:{width:390,height:844}});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',e=>errors.push(String(e)));
  const records=Array.from({length:24},(_,i)=>({kind:'links',reason:'missing-url',record:{id:'qa-missing-'+i,description:i===23?'':'Example recovered description '+i,addedAt:'2026-12-07T00:00:00Z'}}));
  try {
    await page.addInitScript(({state,records})=>{
      if(sessionStorage.getItem('qa-recovery-seeded'))return;
      sessionStorage.setItem('qa-recovery-seeded','yes');
      localStorage.setItem('quick-links-mobile-localstorage-v1',JSON.stringify(state));
      localStorage.setItem('quick-links-local-recovery-v1',JSON.stringify(records));
    },{state:stateFixture(),records});
    await page.goto(BASE_URL,{waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.QLThoughts&&window.QuickLinksSync,null,{timeout:20000}).catch(()=>{});
    await page.waitForFunction(()=>window.QuickLinksSync&&window.QLThoughts);
    await page.evaluate(()=>{U.view='manage';render();});
    await page.locator('#recoveryManageButton').click();
    await page.locator('#syncModalBody [role=status]').waitFor();
    assert.match(await page.locator('#syncModalBody [role=status]').innerText(),/仮復帰 24件/);
    const stored=()=>page.evaluate(()=>(LibraryStore.read()||{}).items);
    assert.equal((await stored()).length,25);
    // 仮復帰した記録は「復元待ち」の引き出しへ移り、元の一覧には残らない。だから、もう一度の一括復帰は押せない
    assert.equal(await page.locator('#recoveryRestoreAll').isDisabled(),true);
    assert.match(await page.locator('#recoveryRestoreAll').innerText(),/0件/);
    assert.equal(await page.locator('[data-recovery-row]').count(),0);
    await page.locator('#recoveryShowList').click();
    assert.match(await page.locator('#libTitle').innerText(),/復元待ち/);
    assert.match(await page.locator('#libCount').innerText(),/24件/);
    await page.reload({waitUntil:'domcontentloaded'});await page.waitForFunction(()=>window.QLThoughts&&window.QuickLinksSync,null,{timeout:20000}).catch(()=>{});
    assert.equal((await stored()).length,25);
    await page.waitForFunction(()=>window.QuickLinksSync&&window.QLThoughts);
    await page.evaluate(()=>{U.view='manage';render();});
    // 全部を一覧へ戻したあとは、管理に復元のボタンを出さない。引き出しの「GPTで一括URL復元」からは開ける
    await page.locator('#manageSync button').first().waitFor();
    assert.equal(await page.locator('#recoveryManageButton').count(),0);
    await page.evaluate(()=>window.QuickLinksSync.showRecoveryBatch());await page.locator('#recoveryBatchBack').click();
    assert.match(await page.locator('#syncModalBody').innerText(),/仮復帰済み 24件/);
    const initial=(await stored()).find(x=>x.id==='qa-missing-0');
    // 仮復帰した1件は、引き出しの「復元詳細」(#recovery=…)から開いて直す
    const hash=new URL(initial.url).hash;
    assert.match(hash,/^#recovery=/);
    const detail=await context.newPage();
    detail.on('pageerror',e=>errors.push(String(e)));
    await detail.goto(new URL(hash,BASE_URL).href,{waitUntil:'domcontentloaded'});await detail.waitForFunction(()=>window.QLThoughts&&window.QuickLinksSync,null,{timeout:20000}).catch(()=>{});
    await detail.locator('[data-recovery-row]').waitFor();
    assert.equal(await detail.locator('[data-recovery-row]').count(),1);
    await detail.locator('[data-recovery-url="0"]').fill('https://example.com/restored');
    await detail.locator('[data-recover-one="0"]').click();
    const final=await stored();
    assert.equal(final.length,25);
    assert.equal(final.find(x=>x.id===initial.id).url,'https://example.com/restored');
    assert.match(await detail.locator('#syncModalBody [role=status]').innerText(),/完全復帰 1件/);
    assert.deepEqual(errors,[]);
    console.log(name+' one-click recovery: PASS (24, repeat, drawer, reload, upgrade)');
  }finally{await context.close();await browser.close();}
}
for(const [name,type] of [['chromium',chromium],['webkit',webkit]])await testRecoveryButton(name,type);

async function testRecoveryDuringSync(name,browserType){
  const browser=await browserType.launch({headless:true});
  const contexts=await Promise.all([browser.newContext({viewport:{width:390,height:844}}),browser.newContext()]);
  let remoteBody=null, remoteEtag='"initial"',writes=0,hold=false,release;
  const headers={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET,PUT,OPTIONS','Access-Control-Allow-Headers':'Authorization,Content-Type,If-Match,If-None-Match','Access-Control-Expose-Headers':'ETag','Cache-Control':'no-store'};
  const routeHandler=async route=>{
    const req=route.request();
    if(req.method()==='OPTIONS')return route.fulfill({status:204,headers});
    if(req.method()==='GET')return route.fulfill({status:remoteBody?200:404,headers:{...headers,'Content-Type':'application/json',ETag:remoteEtag},body:remoteBody||'not found'});
    if(req.method()==='PUT'){
      if(hold){hold=false;await new Promise(resolve=>{release=resolve;});}
      remoteBody=req.postData();remoteEtag='"write-'+(++writes)+'"';
      return route.fulfill({status:204,headers:{...headers,ETag:remoteEtag}});
    }
    return route.fulfill({status:405,headers});
  };
  try{
    for(const c of contexts)await c.route(ENDPOINT+'/**',routeHandler);
    const a=await contexts[0].newPage(),b=await contexts[1].newPage();
    const records=Array.from({length:24},(_,i)=>({kind:'links',reason:'missing-url',record:{id:'sync-missing-'+i,description:'QA description '+i,addedAt:'2026-12-07T00:00:00Z'}}));
    const initial=stateFixture(), seed=syncMeta({dirty:true});
    await a.addInitScript(({initial,seed,records})=>{if(sessionStorage.getItem('qa-sync-recovery'))return;sessionStorage.setItem('qa-sync-recovery','1');localStorage.setItem('quick-links-mobile-localstorage-v1',JSON.stringify(initial));localStorage.setItem('quick-links-sync-v1',JSON.stringify(seed));localStorage.setItem('quick-links-local-recovery-v1',JSON.stringify(records));},{initial,seed,records});
    hold=true;
    await a.goto(BASE_URL,{waitUntil:'domcontentloaded'});await a.waitForFunction(()=>window.QLThoughts&&window.QuickLinksSync,null,{timeout:20000}).catch(()=>{});
    await a.waitForFunction(()=>window.QuickLinksSync.getMeta().syncing);
    // A click while the first remote write is active must still persist all local records.
    await a.evaluate(()=>{U.view='manage';render();});
    await a.locator('#recoveryManageButton').click();
    assert.equal(await a.evaluate(()=>(LibraryStore.read()||{}).items.length),25);
    // The route may still be encrypting or getting the remote state.
    for(let i=0;i<100&&!release;i++)await new Promise(r=>setTimeout(r,20));
    assert.ok(release,'first PUT is waiting');
    release();
    await a.waitForFunction(()=>{const m=window.QuickLinksSync.getMeta();return !m.syncing&&!m.dirty&&!m.lastError;},null,{timeout:12000});
    assert.ok(writes>=2,'local recovery triggers a second write');
    const second={...initial,items:[{...initial.items[0],id:'independent-device-link',url:'https://example.com/independent'}]};
    await b.addInitScript(({second,seed})=>{localStorage.setItem('quick-links-mobile-localstorage-v1',JSON.stringify(second));localStorage.setItem('quick-links-sync-v1',JSON.stringify({...seed,deviceId:'qa-other'}));},{second,seed});
    await b.goto(BASE_URL,{waitUntil:'domcontentloaded'});await b.waitForFunction(()=>window.QLThoughts&&window.QuickLinksSync,null,{timeout:20000}).catch(()=>{});
    // Pairing bootstrap uses exact URLs; the independent device has a different URL.
    await b.waitForFunction(()=>{const m=window.QuickLinksSync.getMeta();return !m.syncing&&!m.dirty&&!m.lastError&&state.items.length===26;},null,{timeout:12000});
    assert.equal(await b.evaluate(()=>state.items.filter(x=>x.url.includes('#recovery=')).length),24);
    await a.reload({waitUntil:'domcontentloaded'});await a.waitForFunction(()=>window.QLThoughts&&window.QuickLinksSync,null,{timeout:20000}).catch(()=>{});
    await a.waitForFunction(()=>!!window.QuickLinksSync);
    await a.evaluate(()=>window.QuickLinksSync.syncNow());
    assert.equal(await a.evaluate(()=>state.items.length),26);
    console.log(name+' recovery during sync + second device: PASS');
  }finally{if(release)release();for(const c of contexts)await c.close();await browser.close();}
}
for(const [name,type] of [['chromium',chromium],['webkit',webkit]])await testRecoveryDuringSync(name,type);

// 廃止したプロンプト:同期済みの端末も、開くだけで共有側から消しにいく。リンクは減らない
async function testPromptPurge(name,browserType){
  const browser=await browserType.launch({headless:true}),context=await browser.newContext();
  let writes=0;const headers={'Access-Control-Allow-Origin':ORIGIN,'Access-Control-Allow-Methods':'GET,PUT,OPTIONS','Access-Control-Allow-Headers':'Authorization,Content-Type,If-Match,If-None-Match','Access-Control-Expose-Headers':'ETag'};
  try{
    await context.route(ENDPOINT+'/**',async route=>{const m=route.request().method();if(m==='PUT')writes++;return route.fulfill(m==='GET'?{status:404,headers,body:'not found'}:{status:204,headers:{...headers,ETag:'"purged"'}});});
    const page=await context.newPage(),prompts=[{id:'p1',title:'要約',body:'秘密の本文',categoryName:'X'}],state={...stateFixture(),promptMemos:prompts,promptCategories:['X']};
    const base={schemaVersion:'quick-links-sync-v1',links:state.items,prompts,thoughts:[],projects:['未分類'],promptCategories:['X'],projectColors:{},readings:{},tombstones:{links:{},prompts:{},thoughts:{}}};
    await openSeeded(page,syncMeta({dirty:false,base}),5000);
    await page.waitForFunction(()=>{const m=window.QuickLinksSync.getMeta();return m.lastSyncedAt&&!m.dirty&&!m.lastError;},null,{timeout:12000});
    const r=await page.evaluate(()=>({links:state.items.length,gone:Object.keys(window.QuickLinksSync.getMeta().tombstones.prompts),left:JSON.stringify({...localStorage}).includes('秘密の本文')||JSON.stringify(LibraryStore.read()).includes('秘密の本文')}));
    assert.ok(writes>=1);assert.deepEqual(r,{links:stateFixture().items.length,gone:['p1'],left:false});
    console.log(name+' prompt purge: PASS');
  }finally{await context.close();await browser.close();}
}
for(const [name,type] of [['chromium',chromium],['webkit',webkit]])await testPromptPurge(name,type);
