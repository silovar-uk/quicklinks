import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const BASE_URL = process.env.LOCAL_URL || 'http://127.0.0.1:4173/';
const RESOLVER = 'https://quicklinks-sync.silovar-uk.workers.dev/v1/metadata?**';
const MICROLINK = 'https://api.microlink.io/**';

function dayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

async function seedLinks(page, count, host = 'qa-quota.test') {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync, null, { timeout: 20000 });
  // サービスの無料枠に触れずモックで再現する
  await page.route('https://r.jina.ai/**', route => route.abort('failed'));
  await page.evaluate(({ count, host, day }) => {
    const now = new Date().toISOString();
    const items = Array.from({ length: count }, (_, i) => ({
      id: 'quota-' + i,
      url: `https://${host}/page-${i}`,
      title: host,
      description: '',
      note: 'Keep personal note ' + i,
      projectName: '未分類',
      addedAt: now,
      updatedAt: now,
      clickCount: 0,
      clickHistory: [],
      favoriteType: 'none',
    }));
    localStorage.setItem('quick-links-mobile-localstorage-v1', JSON.stringify({
      items, projects: ['未分類'], projectColors: {}, promptMemos: [], promptCategories: ['未分類'],
    }));
    localStorage.setItem('quick-links-refetch-v1', JSON.stringify({
      day, used: 20, blockedUntil: null, queue: [], pos: 0, batch: null, failed: {},
    }));
    localStorage.removeItem('quick-links-metadata-cache-v1');
  }, { count, host, day: dayKey() });
}

async function openCare(page) {
  await page.locator('#manageButton').click();
  await page.locator('#careRun').waitFor({ state: 'visible' });
}

async function readLinks(page) {
  return page.evaluate(() => (LibraryStore.read()||{}).items || []);
}

async function testQuotaFreeBulk(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  let workerCalls = 0, microlinkCalls = 0;
  try {
    await seedLinks(page, 26);
    await page.route(RESOLVER, route => {
      workerCalls += 1;
      const target = new URL(route.request().url()).searchParams.get('url');
      return route.fulfill({
        status: 200,
        headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
        body: JSON.stringify({ status: 'success', data: {
          url: target, title: 'Fetched page ' + workerCalls,
          description: 'Useful information ' + workerCalls,
          provider: 'web', descriptionSource: 'meta',
        }}),
      });
    });
    await page.route(MICROLINK, route => { microlinkCalls++; return route.abort(); });
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync, null, { timeout: 20000 });
    await openCare(page);
    await page.locator('#careRun').click();
    await page.waitForFunction(() => {
      const saved = (LibraryStore.read()||{}).items || [];
      const state = JSON.parse(localStorage.getItem('quick-links-refetch-v1') || '{}');
      return saved.length === 26 && saved.every(x => x.description.startsWith('Useful information')) && state.queue?.length === 0;
    }, null, { timeout: 20000 });
    const saved = await readLinks(page);
    assert.equal(saved.length, 26);
    assert.equal(workerCalls, 26, 'all items use quota-free Worker');
    assert.equal(microlinkCalls, 0, 'Microlink is skipped after bulk limit');
    assert(saved.every((x, i) => x.note === 'Keep personal note ' + i), 'user notes remain untouched');
    assert.match(await page.locator('#care').innerText(), /確認完了/);
    return 'PASS';
  } finally { await context.close(); }
}

async function testQuotaBlockedDoesNotSkip(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  let microlinkCalls = 0, workerCalls = 0;
  try {
    await seedLinks(page, 7, 'qa-denied.test');
    await page.route(RESOLVER, route => {
      workerCalls++;
      return route.fulfill({ status: 502, body: '{"status":"error"}',
        headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' } });
    });
    await page.route('https://qa-denied.test/**', route => route.abort('failed'));
    await page.route(MICROLINK, route => { microlinkCalls++; return route.abort(); });
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync, null, { timeout: 20000 });
    await openCare(page);
    await page.locator('#careRun').click();
    await page.waitForFunction(() => {
      const rf = JSON.parse(localStorage.getItem('quick-links-refetch-v1') || '{}');
      return rf.queue?.length === 0;
    }, null, { timeout: 20000 });
    const rf = await page.evaluate(() => JSON.parse(localStorage.getItem('quick-links-refetch-v1') || '{}'));
    assert.equal(workerCalls, 7, 'every item attempts its quota-free route');
    assert.equal(microlinkCalls, 0, 'quota-limited API is not called');
    assert.deepEqual(rf.failed, {}, 'quota exhaustion must not penalize each item for six hours');
    assert((await readLinks(page)).every(x => x.description === ''), 'unavailable information stays empty');
    return 'PASS';
  } finally { await context.close(); }
}

async function testPauseResume(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  try {
    await seedLinks(page, 12, 'qa-pause.test');
    await page.route(RESOLVER, async route => {
      await new Promise(resolve => setTimeout(resolve, 120));
      const target = new URL(route.request().url()).searchParams.get('url');
      return route.fulfill({ status: 200,
        headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
        body: JSON.stringify({ status: 'success', data: {
          url: target, title: 'Pause QA', description: 'Resume QA complete',
          descriptionSource: 'meta',
        }}),
      });
    });
    await page.route(MICROLINK, route => route.abort());
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync, null, { timeout: 20000 });
    await openCare(page);
    await page.locator('#careRun').click();
    await page.locator('#carePause').click();
    await page.waitForFunction(() => {
      const rf = JSON.parse(localStorage.getItem('quick-links-refetch-v1') || '{}');
      return rf.queue?.length === 12 && document.querySelector('#careRun')?.disabled === false;
    }, null, { timeout: 15000 });
    await page.locator('#careRun').click();
    await page.waitForFunction(() => {
      const rf = JSON.parse(localStorage.getItem('quick-links-refetch-v1') || '{}');
      const data = (LibraryStore.read()||{});
      return rf.queue?.length === 0 && data.items?.length === 12 && data.items.every(x => x.description === 'Resume QA complete');
    }, null, { timeout: 20000 });
    return 'PASS';
  } finally { await context.close(); }
}

async function testCompleteMetadataCache(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  let workerCalls = 0, microlinkCalls = 0;
  const url = 'https://qa-metadata-cache.test/abc';
  try {
    await page.route(RESOLVER, route => {
      workerCalls++;
      return route.fulfill({ status: 200,
        headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
        body: JSON.stringify({ status: 'success', data: {
          url, title: 'Cached Title', description: 'Cached Description', descriptionSource: 'meta',
        }}),
      });
    });
    await page.route(MICROLINK, route => { microlinkCalls++; return route.abort(); });
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync, null, { timeout: 20000 });
    const first = await page.evaluate(url => fetchPageMetadata(url), url);
    const second = await page.evaluate(url => fetchPageMetadata(url), url);
    assert.equal(first.status, 'complete');
    assert.equal(second.cacheHit, true, 'repeated metadata loads from the cache');
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync, null, { timeout: 20000 });
    const third = await page.evaluate(url => fetchPageMetadata(url), url);
    assert.equal(third.cacheHit, true, 'cache survives a reload');
    assert.equal(workerCalls, 1, 'complete metadata makes one Worker call');
    assert.equal(microlinkCalls, 0);
    return 'PASS';
  } finally { await context.close(); }
}

async function testReaderGetsRealMetadata(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  let readerCalls = 0, microlinkCalls = 0;
  try {
    await seedLinks(page, 1, 'qa-reader.test');
    await page.route(RESOLVER, route => route.fulfill({
      status: 404, headers: { 'content-type': 'text/plain', 'access-control-allow-origin': '*' }, body: 'Not found'
    }));
    await page.route('https://qa-reader.test/**', route => route.abort('failed'));
    await page.route('https://r.jina.ai/**', route => {
      readerCalls++;
      return route.fulfill({
        status: 200, headers: { 'content-type': 'text/plain', 'access-control-allow-origin': '*' },
        body: 'Title: Reader Recovery\n\nURL Source: https://qa-reader.test/page-0\n\nMarkdown Content:\nAn article introduction that carries enough meaningful information to describe the page even when its HTML cannot be fetched directly.'
      });
    });
    await page.route(MICROLINK, route => { microlinkCalls++; return route.abort(); });
    await page.reload({ waitUntil: 'domcontentloaded' }); await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync, null, { timeout: 20000 });
    await openCare(page);
    await page.locator('#careRun').click();
    await page.waitForFunction(() => {
      const saved = (LibraryStore.read()||{}).items || [];
      return saved.length === 1 && saved[0].description.includes('article introduction');
    }, null, { timeout: 20000 });
    const saved = await readLinks(page);
    assert.equal(saved[0].title, 'Reader Recovery');
    assert.equal(saved[0].descriptionSource, 'reader-body');
    assert.equal(readerCalls, 1, 'new Reader route actually processes the URL');
    assert.equal(microlinkCalls, 0, 'Reader success works without Microlink');
    return 'PASS';
  } finally { await context.close(); }
}

async function testXPostRepair(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  const postUrl = 'https://x.com/example/status/1234567890';
  const sharedUrl = postUrl + '?a=share&s=46';
  const error = "JavaScript is not available. We’ve detected that JavaScript is disabled in this browser. Please enable JavaScript or switch to a supported browser to continue using x.com.";
  const expected = '投稿の本文です。\n次の段落 & 内容。';
  let embedCalls = 0, workerCalls = 0;
  try {
    await seedLinks(page, 1);
    await page.evaluate(({ sharedUrl, error }) => {
      const key = 'quick-links-mobile-localstorage-v1';
      const current = JSON.parse(localStorage.getItem(key));
      Object.assign(current.items[0], {url: sharedUrl, title: 'X', description:error});
      localStorage.setItem(key, JSON.stringify(current));
      localStorage.setItem('quick-links-metadata-cache-v4', JSON.stringify({
        [sharedUrl]:{savedAt:new Date().toISOString(),data:{url:sharedUrl,title:'X',description:error}}
      }));
    }, {sharedUrl,error});
    await page.route('https://publish.x.com/oembed?**', route => {
      embedCalls++;
      const endpoint = new URL(route.request().url());
      assert.equal(endpoint.searchParams.get('url'), postUrl);
      assert.equal(endpoint.searchParams.get('omit_script'), 'true');
      return route.fulfill({
        status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
        body: JSON.stringify({url:postUrl, author_name:'Example', html:
          '<blockquote class="twitter-tweet"><p lang="ja">投稿の本文です。<br>次の段落 &amp; 内容。 <a href="https://t.co/photo">pic.twitter.com/photo</a></p>— Example (@example)</blockquote>'})
      });
    });
    await page.route(RESOLVER, route => { workerCalls++; return route.abort(); });
    await page.reload({waitUntil:'domcontentloaded'}); await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync, null, { timeout: 20000 });
    const beforeRepair = await page.evaluate(() => view(state.items[0]));
    assert.equal(beforeRepair.sourceLabel, 'X・@example');
    assert.equal(beforeRepair.by, '@example');
    await openCare(page);
    await page.locator('#careRun').click();
    await page.waitForFunction(expected => {
      const saved = (LibraryStore.read()||{}).items || [];
      return saved.length === 1 && saved[0].description === expected;
    }, expected, {timeout:20000});
    const [saved] = await readLinks(page);
    assert.equal(saved.url, sharedUrl);
    assert.equal(saved.title, 'Example (@example) on X: "投稿の本文です。 次の段落 & 内容。"');
    assert.equal(saved.descriptionSource, 'x-oembed-post');
    const afterRepair = await page.evaluate(() => view(state.items[0]));
    assert.equal(afterRepair.sourceLabel, 'X・Example');
    assert.equal(afterRepair.by, 'Example(@example)');
    assert.equal(saved.note, 'Keep personal note 0');
    assert.equal(embedCalls, 1);
    assert.equal(workerCalls, 0);
    return 'PASS';
  } finally { await context.close(); }
}

async function testXNewSaveAndRefetch(browser) {
  const context = await browser.newContext({viewport:{width:390,height:844}, reducedMotion:'reduce'});
  const page = await context.newPage();
  const postUrl = 'https://x.com/example/status/444';
  const sharedUrl = postUrl+'?a=share&s=46';
  const originalBody = '新規追加で取得する投稿本文。';
  const updatedBody = '再取得で更新した投稿の本文。';
  let officialCalls=0, publicCalls=0;
  try {
    await page.goto(BASE_URL,{waitUntil:'domcontentloaded'}); await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync, null, { timeout: 20000 });
    await page.route('https://publish.x.com/oembed?**', async route => {
      officialCalls++;
      assert.equal(new URL(route.request().url()).searchParams.get('url'),postUrl);
      // Simulate the mobile-browser failure of the primary endpoint.
      return route.abort('failed');
    });
    await page.route('https://api.fxtwitter.com/**', async route => {
      publicCalls++;
      assert.equal(route.request().url(),'https://api.fxtwitter.com/example/status/444');
      const body = publicCalls === 1 ? originalBody : updatedBody;
      await new Promise(resolve=>setTimeout(resolve,300));
      return route.fulfill({status:200,headers:{'content-type':'application/json','access-control-allow-origin':'*'},
        body:JSON.stringify({code:200,tweet:{id:'444',url:postUrl,text:body,author:{name:publicCalls === 1 ? 'Example' : 'Renamed account',protected:false}}})});
    });
    // Save before either provider returns. The save flow must not cancel it.
    await page.evaluate(url=>{openLinkSheet({url,initialCat:'未分類'});$('fNote').value='自分メモ';void saveLink();},sharedUrl);
    await page.waitForFunction(body=>{
      const saved=(LibraryStore.read()||{}).items||[];
      return saved.length===1 && saved[0].description===body;
    },originalBody,{timeout:15000});
    const [saved] = await readLinks(page);
    assert.equal(saved.url,sharedUrl);
    assert.match(saved.title,/新規追加で取得する投稿本文/);
    assert.equal(saved.descriptionSource,'x-fxtwitter-post');
    assert.equal(saved.note,'自分メモ');
    assert.equal(saved.xAccount.name,'Example');
    assert.equal(officialCalls,1);
    assert.equal(publicCalls,1);
    await page.evaluate(id=>{openLinkSheet({mode:'edit',id});void refetchInSheet();},saved.id);
    await page.locator('#dTitle').waitFor({state:'visible'});
    assert(await page.locator('#dTitle').isChecked(),'refetch selects the title even when the old one is valid');
    assert(await page.locator('#dDescription').isChecked(),'refetch selects the body');
    assert(await page.locator('#dXAccount').isChecked(),'refetch selects the account name by default');
    assert.match(await page.locator('#fPageKicker').innerText(),/Renamed account/);
    assert.equal(await page.locator('#dApply').count(),0,'no separate apply step');
    assert.match(await page.locator('#fTitle').inputValue(),/再取得で更新した投稿の本文/);
    assert.equal(await page.locator('#fDescription').inputValue(),updatedBody);
    assert.equal((await readLinks(page))[0].description,originalBody,'draft is not yet saved');
    await page.locator('#dTitle').uncheck();
    assert.equal(await page.locator('#fTitle').inputValue(),saved.title);
    await page.locator('#dTitle').check();
    await page.locator('#dDescription').uncheck();
    assert.equal(await page.locator('#fDescription').inputValue(),originalBody);
    await page.locator('#dDescription').check();
    await page.locator('#fSave').click();
    await page.waitForFunction(body=>{
      const [saved]=(LibraryStore.read()||{}).items||[];
      return saved && saved.description===body && saved.title.includes(body);
    },updatedBody);
    const [updated]=await readLinks(page);
    assert.equal(updated.note,'自分メモ');
    assert.equal(updated.xAccount.name,'Renamed account');
    assert.equal(updated.url,sharedUrl);
    assert.equal(publicCalls,2);
    return 'PASS';
  } finally {await context.close();}
}

async function testXFailedSave(browser) {
  const context = await browser.newContext({viewport:{width:390,height:844}, reducedMotion:'reduce'});
  try {
    const page = await context.newPage();
    const url = 'https://x.com/example/status/445';
    let available = false;
    await page.route('https://publish.x.com/**', route => route.abort());
    await page.route('https://api.fxtwitter.com/**', route => available
      ? route.fulfill({headers:{'access-control-allow-origin':'*'},json:{code:200,tweet:{
          id:'445',url,text:'復旧した投稿本文',author:{name:'Example'}}}})
      : route.abort());
    await page.goto(BASE_URL); await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync, null, { timeout: 20000 });
    await page.evaluate(url=>{
      openLinkSheet({url,initialCat:'未分類'});
      $('fNote').value='残すメモ';
      return saveLink();
    },url);
    assert.equal((await readLinks(page)).length,0);
    assert(await page.locator('#xRetrySave').isVisible());
    available = true;
    await page.locator('#xRetrySave').click();
    await page.locator('#linkSheet').waitFor({state:'hidden'});
    await page.reload(); await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync, null, { timeout: 20000 });
    const links = await readLinks(page);
    assert.equal(links.length,1);
    assert.equal(links[0].description,'復旧した投稿本文');
    assert.equal(links[0].note,'残すメモ');
    assert.equal(links[0].xAccount.name,'Example');
    return 'PASS';
  } finally {await context.close();}
}

const browser = await chromium.launch({ headless: true });
try {
  const results = {
    bulkWithQuotaExhausted: await testQuotaFreeBulk(browser),
    blockedPagesStillChecked: await testQuotaBlockedDoesNotSkip(browser),
    pauseResume: await testPauseResume(browser),
    sevenDayCompleteCache: await testCompleteMetadataCache(browser),
    readerFallbackAfterWorker404: await testReaderGetsRealMetadata(browser),
    xPostBodyRepair: await testXPostRepair(browser),
    xFailedSave: await testXFailedSave(browser),
    xNewSaveAndRefetch: await testXNewSaveAndRefetch(browser),
  };
  console.log(JSON.stringify({ metadataFallbackRegression: 'PASS', results }, null, 2));
} finally { await browser.close(); }
