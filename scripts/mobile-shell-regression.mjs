import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';

const BASE_URL = process.env.LOCAL_URL || 'http://127.0.0.1:4173/';
const STORAGE_KEY = 'quick-links-mobile-localstorage-v1';

function fixture() {
  const now = new Date().toISOString();
  const items = Array.from({ length: 90 }, (_, index) => ({
    id: 'link-' + index,
    title: 'Scrollable Link ' + index,
    url: 'https://example.com/' + index,
    projectName: index % 2 ? 'Alpha' : 'Beta',
    note: 'Long enough note ' + index,
    addedAt: now,
    updatedAt: now,
    lastClickedAt: null,
    clickCount: index % 7,
    clickHistory: [],
    archived: false,
    isFavorite: false,
    favoriteType: 'none',
    favoriteExpiry: null,
  }));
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
    items,
    projects: ['Alpha', 'Beta'],
    projectColors: {},
    promptMemos: [],
    promptCategories: ['未分類'],
  };
}

async function seed(page) {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.evaluate(({ key, value }) => {
    localStorage.setItem(key, JSON.stringify(value));
  }, { key: STORAGE_KEY, value: fixture() });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.locator('#deckTrack .card, .card-end').first().waitFor({ state: 'attached' });
  // 「思ったこと」のボタンは thoughts.js が最後に出す。準備が終わるのを待ってから位置を測る
  await page.waitForFunction(() => window.QLThoughts && !document.querySelector('#ql-thought-fab').hidden);
}

async function snapshotMobile(page) {
  return page.evaluate(() => {
    const center = document.querySelector('#center');
    const bar = document.querySelector('#bottomBar').getBoundingClientRect();
    const app = document.querySelector('#app');
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      shellHeight: app.getBoundingClientRect().height,
      bodyScroll: document.body.scrollTop,
      docScroll: document.documentElement.scrollTop,
      centerScroll: center.scrollTop,
      centerScrollHeight: center.scrollHeight,
      centerClientHeight: center.clientHeight,
      docWidth: document.documentElement.scrollWidth,
      bodyOverflow: getComputedStyle(document.body).overflow,
      appDisplay: getComputedStyle(app).display,
      centerOverflowY: getComputedStyle(center).overflowY,
      barPosition: getComputedStyle(document.querySelector('#bottomBar')).position,
      barTop: bar.top,
      barBottom: bar.bottom,
      shellClass: document.documentElement.classList.contains('keyboard-open'),
    };
  });
}

async function assertThoughtFab(page,label){
  const box=await page.locator('#ql-thought-fab').boundingBox();
  const bar=await page.locator('#bottomBar').boundingBox();
  assert.ok(box&&bar,label+' FAB and navigation are visible');
  assert.ok(box.width>=56&&box.height>=48,label+' touch target is large');
  assert.ok(box.x+box.width<=bar.x+bar.width&&box.x>=bar.x,label+' no horizontal overflow');
  assert.ok(box.y+box.height<=bar.y-5,label+' stays above navigation');
  const topmost=await page.locator('#ql-thought-fab').evaluate(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))});
  assert.equal(topmost,true,label+' is not obstructed');
  return box;
}
async function testMobile(engineName, browserType, width) {
  const browser = await browserType.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width, height: 844 } });
  const page = await context.newPage();
  const pageErrors = [];
  page.on('pageerror', error => pageErrors.push(String(error)));

  try {
    await seed(page);
    let before = await snapshotMobile(page);
    const fabBefore=await assertThoughtFab(page,engineName+' '+width+' initial');

    assert.equal(before.bodyOverflow, 'hidden', engineName + ' body does not scroll');
    assert.equal(before.appDisplay, 'grid', engineName + ' app uses grid shell');
    assert.equal(before.centerOverflowY, 'auto', engineName + ' #center owns vertical scrolling');
    assert.notEqual(before.barPosition, 'fixed', engineName + ' bottom bar is not fixed');
    assert.ok(before.centerScrollHeight > before.centerClientHeight, engineName + ' fixture is scrollable');
    assert.ok(Math.abs(before.barBottom - before.innerHeight) <= 2, engineName + ' bar sits at visible bottom');
    assert.ok(before.docWidth <= before.innerWidth, engineName + ' has no horizontal page overflow');

    // Safari can retain the keyboard-sized visualViewport measurement after dismissal.
    // The resting shell must fill the viewport even when that dialog measurement is stale.
    await page.evaluate(() => document.documentElement.style.setProperty('--shell-h', '420px'));
    const staleKeyboard = await snapshotMobile(page);
    assert.ok(Math.abs(staleKeyboard.barBottom - staleKeyboard.innerHeight) <= 2,
      engineName + ' stale keyboard height does not leave a blank area below the bar');
    assert.ok(Math.abs(staleKeyboard.shellHeight - staleKeyboard.innerHeight) <= 2,
      engineName + ' resting shell follows the CSS viewport, not dialog measurements');

    await page.locator('#center').evaluate(node => { node.scrollTop = 1200; });
    await page.waitForTimeout(80);
    let afterScroll = await snapshotMobile(page);

    assert.ok(afterScroll.centerScroll > 500, engineName + ' #center scrolls deeply');
    assert.equal(afterScroll.bodyScroll, 0, engineName + ' body scroll remains zero');
    assert.equal(afterScroll.docScroll, 0, engineName + ' document scroll remains zero');
    assert.ok(Math.abs(afterScroll.barTop - before.barTop) <= 1, engineName + ' bar top is stable while #center scrolls');
    const fabAfter=await assertThoughtFab(page,engineName+' scrolled');
    assert.ok(Math.abs(fabAfter.y-fabBefore.y)<=1,engineName+' FAB stays reachable while scrolling');
    await page.locator('#ql-thought-fab').click();
    await page.locator('#ql-thought-dialog').waitFor({state:'visible'});
    assert.equal(await page.locator('#ql-thought-input').evaluate(el=>document.activeElement===el),true,engineName+' editor immediately focused');
    const body='FAB capture '+engineName+' '+width;
    await page.locator('#ql-thought-input').fill(body);
    await page.locator('#ql-save').click();
    await page.locator('#ql-thought-dialog').waitFor({state:'hidden'});
    const notes=await page.evaluate(()=>JSON.parse(localStorage.getItem('quicklinks-thoughts-v1')||'[]'));
    assert.equal(notes.filter(n=>n.body===body).length,1,engineName+' one saved thought');
    await page.locator('#manageButton').click();
    await assertThoughtFab(page,engineName+' management');
    await page.locator('#ql-thought-fab').click();
    await page.locator('#ql-cancel').click();
    assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem('quicklinks-thoughts-v1')||'[]').length),notes.length,engineName+' cancel does not save');
    await page.locator('#manageButton').click();
    await page.locator('[data-seg="prompts"]').click();
    await assertThoughtFab(page,engineName+' prompts');
    await page.locator('[data-seg="links"]').click();
    assert.ok(await page.locator('#bottomAdd').isVisible(),engineName+' link save remains accessible');
    assert.ok(await page.locator('#searchOpen').isVisible(),engineName+' search remains accessible');

    await page.setViewportSize({ width, height: 760 });
    await page.waitForTimeout(150);
    const shrunk = await snapshotMobile(page);
    await assertThoughtFab(page,engineName+' smaller viewport');
    assert.ok(Math.abs(shrunk.barBottom - shrunk.innerHeight) <= 2, engineName + ' bar follows smaller viewport');
    assert.equal(shrunk.bodyScroll, 0, engineName + ' body remains fixed after viewport shrink');

    await page.setViewportSize({ width, height: 844 });
    await page.waitForTimeout(150);
    const restored = await snapshotMobile(page);
    assert.ok(Math.abs(restored.barBottom - restored.innerHeight) <= 2, engineName + ' bar follows restored viewport');
    assert.equal(restored.bodyScroll, 0, engineName + ' body remains fixed after restore');
    assert.ok(restored.docWidth <= restored.innerWidth, engineName + ' restored viewport has no horizontal overflow');

    // URL/JSON registration: visible bounds, viewport recovery and top-layer copy feedback.
    await page.evaluate(() => {
      Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
        readText:async()=>'',writeText:async text=>{
          await new Promise(resolve=>setTimeout(resolve,150));
          window.__copiedPrompt=text;
        }
      }});
    });
    async function assertSaveBounds(selector){
      await page.locator(selector).waitFor({state:'visible'});
      await page.waitForTimeout(180);
      const m=await page.locator(selector).evaluate(el=>{
        const d=el.getBoundingClientRect(), h=el.querySelector('.sheet-head').getBoundingClientRect();
        const b=el.querySelector('.sheet-body'), r=b.getBoundingClientRect();
        const vv=window.visualViewport;
        return {top:d.top,bottom:d.bottom,viewportTop:vv?.offsetTop||0,
          viewportBottom:(vv?.offsetTop||0)+(vv?.height||innerHeight),
          headBottom:h.bottom,bodyTop:r.top,bodyHeight:r.height,
          overflow:b.scrollWidth-b.clientWidth,after:getComputedStyle(b,'::after').content};
      });
      assert.ok(Math.abs(m.top-m.viewportTop)<=2,selector+' aligned at top '+JSON.stringify(m));
      assert.ok(Math.abs(m.bottom-m.viewportBottom)<=2,selector+' fills visible viewport '+JSON.stringify(m));
      assert.ok(m.headBottom<=m.bodyTop+1&&m.bodyHeight>0,selector+' header/body do not overlap');
      assert.ok(m.overflow<=2,selector+' no horizontal overflow');
      assert.equal(m.after,'none',selector+' no synthetic spacer');
    }
    await page.locator('#bottomAdd').click();
    await assertSaveBounds('#linkSheet');
    await page.locator('#linkCopyJsonPrompt').click();
    await page.locator('#linkCopyJsonPrompt[data-copy-state="success"]').waitFor();
    assert.match(await page.evaluate(()=>window.__copiedPrompt),/QuickLinks/);
    assert.match(await page.locator('#linkCopyFeedback').textContent(),/ChatGPT/);
    await page.locator('#fUrl').focus();
    await page.setViewportSize({width,height:390});
    await assertSaveBounds('#linkSheet');
    await page.locator('#fUrl').blur();
    await page.setViewportSize({width,height:844});
    await assertSaveBounds('#linkSheet');
    await page.locator('#jsonLinkOpen').click();
    await assertSaveBounds('#jsonLinkSheet');
    await page.evaluate(()=>{navigator.clipboard.writeText=async()=>{throw new Error('denied')}});
    await page.locator('#jsonCopyJsonPrompt').click();
    await page.locator('#jsonCopyJsonPrompt[data-copy-state="error"]').waitFor();
    assert.ok(await page.locator('#jsonPromptFallback').isVisible(),'manual copy field is shown on denial');
    assert.match(await page.locator('#jsonPromptFallback').inputValue(),/QuickLinks/);
    await page.locator('#jsonLinkSheet .sheet-head [data-close]').click();
    await page.locator('#jsonLinkSheet').waitFor({state:'hidden'});
    for(let i=0;i<5;i++){
      await page.locator('#bottomAdd').click();
      await assertSaveBounds('#linkSheet');
      await page.locator('#linkSheet .sheet-head [data-close]').click();
      await page.locator('#linkSheet').waitFor({state:'hidden'});
    }
    assert.deepEqual(pageErrors, [], engineName + ' has no page errors');
    return { engine: engineName, width, status: 'PASS', shellHeight: restored.shellHeight };
  } finally {
    await context.close();
    await browser.close();
  }
}

async function testDesktop() {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();

  try {
    await seed(page);
    const data = await page.evaluate(() => ({
      bodyOverflow: getComputedStyle(document.body).overflow,
      appDisplay: getComputedStyle(document.querySelector('#app')).display,
      railOverflowY: getComputedStyle(document.querySelector('#rail')).overflowY,
      centerOverflowY: getComputedStyle(document.querySelector('#center')).overflowY,
      docScrollsFully: document.documentElement.scrollHeight <= window.innerHeight + 2,
    }));

    assert.equal(await page.locator('#ql-thought-fab').isVisible(),false,'desktop keeps existing controls');
    assert.notEqual(data.bodyOverflow, 'hidden', 'desktop keeps the page from being clipped');
    assert.equal(data.appDisplay, 'grid', 'desktop keeps the header/desk grid shell');
    assert.equal(data.railOverflowY, 'auto', 'desktop rail scrolls on its own');
    assert.equal(data.centerOverflowY, 'auto', 'desktop center scrolls on its own');
    assert.equal(data.docScrollsFully, true, 'desktop page itself does not need to scroll (rail/center do)');
    return { desktop: 'PASS' };
  } finally {
    await context.close();
    await browser.close();
  }
}

const results = [];
for (const width of [375, 390, 430]) {
  results.push(await testMobile('chromium', chromium, width));
}
results.push(await testMobile('webkit', webkit, 390));
const desktop = await testDesktop();

console.log(JSON.stringify({ mobileShell: 'PASS', results, desktop }, null, 2));
