import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const BASE_URL = process.env.LOCAL_URL || 'http://127.0.0.1:4173/';

async function prepare(context) {
  await context.route('https://quicklinks-sync.silovar-uk.workers.dev/v1/metadata?**', route => route.fulfill({
    status: 502,
    headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
    body: JSON.stringify({ status: 'error', error: 'qa_resolver_failure' }),
  }));
  await context.route('https://qa-universal.test/**', async route => {
    await new Promise(resolve => setTimeout(resolve, 900));
    await route.fulfill({
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8', 'access-control-allow-origin': '*' },
      body: '<!doctype html><html><head><title>Universal Input QA</title><meta name="description" content="Universal input metadata"></head><body>QA</body></html>',
    });
  });
  await context.route('https://api.microlink.io/**', route => route.fulfill({
    status: 200,
    headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
    body: JSON.stringify({ status: 'success', data: {} }),
  }));
}

async function reset(page) {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => {
    localStorage.removeItem('quick-links-mobile-localstorage-v1');
    localStorage.removeItem('quick-links-mekuru-v1');
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  const isMobile = await page.evaluate(() => matchMedia('(max-width: 899px)').matches);
  await page.locator(isMobile ? '#bottomAdd' : '#addButton').waitFor({ state: 'visible' });
}

async function storedLinks(page) {
  return page.evaluate(() => JSON.parse(localStorage.getItem('quick-links-mobile-localstorage-v1') || '{}').items || []);
}

async function paste(page, selector, value) {
  await page.locator(selector).focus();
  await page.locator(selector).evaluate((el, text) => {
    el.setSelectionRange(0, el.value.length);
    const data = new DataTransfer(); data.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, value);
}
async function waitSheet(page) { await page.locator('#linkSheet[open]').waitFor(); }
async function closeLink(page) {
  await page.locator('#linkSheet .sheet-head [data-close]').click();
  await page.locator('#linkSheet').waitFor({ state: 'hidden' });
}
async function desktop(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  await prepare(context);
  const page = await context.newPage();
  try {
    await reset(page);
    const search = page.locator('#searchInput');
    const url = 'https://qa-universal.test/page';
    await paste(page, '#searchInput', url);
    await waitSheet(page);
    assert.equal(await page.locator('#fUrl').inputValue(), url);
    assert.equal((await storedLinks(page)).length, 0, 'pasting a URL opens the classification sheet without saving');
    await closeLink(page);
    assert.equal(await search.inputValue(), url, 'cancel preserves desktop search input');
    assert.equal((await storedLinks(page)).length, 0, 'cancel creates no link');

    await search.press('Enter');
    await waitSheet(page);
    assert.equal((await storedLinks(page)).length, 0, 'Enter opens the sheet, not a quick-save');
    await page.locator('#fCat').fill('QA分類');
    await page.locator('#fCat').press('Enter');
    await page.locator('#fSave').click();
    await page.waitForFunction(u => (JSON.parse(localStorage.getItem('quick-links-mobile-localstorage-v1') || '{}').items || []).some(x => x.url === u), url);
    const saved = (await storedLinks(page)).filter(x => x.url === url);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].projectName, 'QA分類');
    assert.equal(saved[0].note, '');
    assert.equal(await search.inputValue(), '');

    await paste(page, '#searchInput', url);
    await waitSheet(page);
    assert.equal(await page.locator('#linkSheetTitle').innerText(), 'リンクを編集');
    await closeLink(page);
    assert.equal((await storedLinks(page)).length, 1, 'duplicate paste does not add a link');

    await search.fill('qa-universal.test');
    assert.equal(await page.locator('[data-url-intent]').count(), 0);
    await search.fill('https://qa-universal.test/with-context memo');
    assert.equal(await page.locator('[data-url-intent]').count(), 0);
    await search.fill('https://qa-universal.test/detail #QA分類');
    await search.press('Enter');
    await waitSheet(page);
    assert.equal(await page.locator('#fUrl').inputValue(), 'https://qa-universal.test/detail');
    assert.match(await page.locator('#fSave').innerText(), /QA分類/);
    assert.equal((await storedLinks(page)).length, 1, 'explicit category still needs confirmation');
    await closeLink(page);
    await search.fill('https://qa-universal.test/anchor#section');
    await page.locator('[data-url-detail-save]').click();
    await waitSheet(page);
    assert.equal(await page.locator('#fUrl').inputValue(), 'https://qa-universal.test/anchor#section');
    await closeLink(page);
    await search.fill('https://qa-universal.test/ime');
    await search.evaluate(el => { const e = new KeyboardEvent('keydown', {key:'Enter', bubbles:true, cancelable:true}); Object.defineProperty(e,'keyCode',{get:()=>229}); el.dispatchEvent(e); });
    assert.equal(await page.locator('#linkSheet[open]').count(), 0, 'IME confirmation stays in search');
    return 'PASS';
  } finally { await context.close(); }
}
async function mobile(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await prepare(context);
  const page = await context.newPage();
  try {
    await reset(page);
    await page.locator('#searchOpen').click();
    const url = 'https://qa-universal.test/mobile';
    await paste(page, '#mSearchInput', url);
    await waitSheet(page);
    assert.equal((await storedLinks(page)).length, 0);
    assert.equal(await page.locator('#searchSheet[open]').count(), 0);
    await closeLink(page);
    await page.locator('#searchOpen').click();
    await page.locator('#mSearchInput').fill(url);
    await page.locator('#mSearchInput').press('Enter');
    await waitSheet(page);
    assert.equal((await storedLinks(page)).length, 0, 'mobile Enter waits for category');
    await page.locator('#fTags [data-name="未分類"]').click();
    await page.waitForFunction(u => (JSON.parse(localStorage.getItem('quick-links-mobile-localstorage-v1') || '{}').items || []).some(x => x.url === u), url);
    assert.equal((await storedLinks(page)).find(x => x.url === url).projectName, '未分類');
    return 'PASS';
  } finally { await context.close(); }
}
const browser = await chromium.launch({ headless: true });
try {
  const result = {
    desktop: await desktop(browser),
    mobile: await mobile(browser),
  };
  console.log('universal input regression:', result);
} finally {
  await browser.close();
}
