// 一覧の本体の引っ越し(localStorage → IndexedDB)で、どんな止まり方をしても記録が失われないことの確認
import assert from 'node:assert/strict';
import { chromium, webkit } from 'playwright';
const BASE = process.env.LOCAL_URL || 'http://127.0.0.1:4173/', KEY = 'quick-links-mobile-localstorage-v1', MARK = 'quick-links-library-moved-v1';
let engine, name0 = '';
const t0 = Date.now(), iso = i => new Date(t0 - i * 36e5).toISOString();
const rec = (i, x = {}) => ({ id: 'l' + i, title: '記事"' + i + '" 😀\n改行', url: 'https://qa.test/a/' + i, projectName: i % 2 ? 'しごと' : 'AI', note: 'メモ' + i, addedAt: iso(i), updatedAt: iso(i), 知らない項目: { 残す: i }, ...x });
const lib = (n, x = {}) => ({ items: Array.from({ length: n }, (_, i) => rec(i)), promptMemos: [{ id: 'p1', title: '要約', body: '本文', categoryName: '要約', createdAt: iso(1), updatedAt: iso(1) }], projects: ['しごと', 'AI', '空の引き出し'], projectColors: { AI: { bg: '#fff', text: '#000', border: '#ccc' } }, promptCategories: ['要約'], linkSort: 'recent', ...x });
const context = async init => { const c = await engine.newContext(); await c.route(u => u.origin !== new URL(BASE).origin, r => r.abort()); if (init) await c.addInitScript(init); return c; };
// アプリを動かさず、同じ場所の記憶域だけを触る
const seed = async (c, entries) => { const p = await c.newPage(); await p.goto(new URL('manifest.webmanifest', BASE).href); await p.evaluate(e => Object.entries(e).forEach(x => localStorage.setItem(...x)), entries); await p.close(); };
const boot = async (c, wait = true) => { const page = await c.newPage(), errors = []; page.on('pageerror', e => errors.push(String(e))); await page.goto(BASE); if (wait) { await page.waitForFunction(() => window.QLThoughts && window.QuickLinksSync && window.SaveGuard, null, { timeout: 25000 }); await page.waitForTimeout(150); } return { page, errors }; };
const bare = o => { const { promptMemos, promptCategories, ...x } = o; return JSON.stringify(x); }; // 廃止したプロンプトだけを除いた形
const raw = p => p.evaluate(() => LibraryStore.read());
const urls = async p => (await raw(p)).items.map(x => x.url).sort();
const get = (p, k) => p.evaluate(k => localStorage.getItem(k), k);
const add = (p, u) => p.evaluate(u => { quickSaveUrl(u, 'しごと', { direct: true }); }, u);
const idb = (p, store) => p.evaluate(store => new Promise(ok => { const r = indexedDB.open('quick-links-library', 1); r.onsuccess = () => { const q = r.result.transaction(store).objectStore(store).getAll(); q.onsuccess = () => { r.result.close(); ok(q.result); }; }; }), store);
const pass = x => console.log('PASS', name0, x);
async function all() {
try {
  { const c = await context(), old = lib(1500), text = JSON.stringify(old); await seed(c, { [KEY]: text });
    const { page, errors } = await boot(c);
    assert.equal(await page.evaluate(() => LibraryStore.mode), 'idb'); assert.equal(await get(page, KEY), null); assert.ok(await get(page, MARK));
    const now = await raw(page); const F = ['id', 'title', 'url', 'projectName', 'note', 'addedAt', 'updatedAt'], pick = l => JSON.stringify(l.map(x => F.map(k => x[k])));
    assert.ok(pick(now.items) === pick(old.items), '中身か並びが変わった'); assert.equal('promptMemos' in now, false); assert.deepEqual(old.projects.filter(x => !now.projects.includes(x)), []); assert.deepEqual(now.projectColors, old.projectColors);
    assert.ok((await idb(page, 'archive')).includes(bare(old)), '元の文字列が残っていない');
    await add(page, 'https://qa.test/new'); await page.evaluate(() => LibraryStore.settled());
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('ql-wal-')).length), 0);
    await page.reload(); await page.waitForFunction(() => window.QLThoughts); assert.equal((await raw(page)).items.length, 1501); assert.equal(await page.evaluate(() => state.items.length), 1501);
    assert.deepEqual(errors, []); await c.close(); pass('1500件の引っ越しと、そのあとの追加'); }
  { // 以前の版で引っ越しを済ませた端末:本体・引っ越しの控え・同期前の控えのどこからもプロンプトが消え、リンクは減らない
    const c = await context(); await seed(c, { [KEY]: bare(lib(30)) }); const a = await boot(c); await a.page.close();
    const p = await c.newPage(); await p.goto(new URL('manifest.webmanifest', BASE).href);
    await p.evaluate(old => new Promise((ok, ng) => { localStorage.removeItem('quick-links-prompts-purged-v1'); const r = indexedDB.open('quick-links-library', 1); r.onsuccess = () => { const t = r.result.transaction(['prompts', 'rest', 'gone', 'archive'], 'readwrite');
      t.objectStore('prompts').put(JSON.stringify(old.promptMemos[0]), 'p1'); t.objectStore('rest').put(JSON.stringify(['要約']), 'promptCategories'); t.objectStore('gone').put('x', 'prompts:p0'); t.objectStore('archive').put(JSON.stringify(old), 'old');
      t.oncomplete = () => { r.result.close(); ok(); }; t.onerror = () => ng(t.error); }; }), lib(30));
    await p.evaluate(old => new Promise((ok, ng) => { const r = indexedDB.open('quick-links-backups', 1); r.onupgradeneeded = () => r.result.createObjectStore('backups', { keyPath: 'savedAt' }); r.onsuccess = () => { const t = r.result.transaction('backups', 'readwrite'); t.objectStore('backups').put({ savedAt: '2026-01-01T00:00:00Z', data: { links: old.items, prompts: old.promptMemos, promptCategories: ['要約'] } }); t.oncomplete = () => { r.result.close(); ok(); }; t.onerror = () => ng(t.error); }; }), lib(30)); await p.close();
    const { page, errors } = await boot(c); await page.evaluate(() => QuickLinksBackups.ready); await page.waitForTimeout(200);
    assert.equal(await page.evaluate(() => state.items.length), 30); assert.deepEqual(await idb(page, 'prompts'), []);
    const all = JSON.stringify([await idb(page, 'rest'), await idb(page, 'archive'), await page.evaluate(() => QuickLinksBackups.list())]);
    assert.ok(!/要約|本文/.test(all), 'プロンプトが残っている'); const kept = (await idb(page, 'archive')).map(x => JSON.parse(x).items.length); assert.ok(kept.length >= 2 && kept.every(n => n === 30), '控えのリンクが減った');
    assert.equal(await page.evaluate(() => QuickLinksBackups.list()[0].data.links.length), 30); assert.deepEqual(errors, []); await c.close(); pass('以前のプロンプトだけが、控えからも消える'); }
  { const c = await context(), items = [rec(1), rec(1, { title: '同じID' }), rec(2, { id: undefined }), rec(3, { url: '' })]; await seed(c, { [KEY]: JSON.stringify(lib(0, { items })) });
    const { page } = await boot(c); assert.equal((await raw(page)).items.length, 4, '同じID・IDなし・URLなしの記録が減った'); await page.evaluate(() => LibraryStore.settled()); await page.reload(); await page.waitForFunction(() => window.QLThoughts); assert.equal((await raw(page)).items.length, 4, '開き直すと増える'); await c.close(); pass('壊れかけの記録も減らさない'); }
  for (const [name, init] of [['使えない', () => { Object.defineProperty(window, 'indexedDB', { value: undefined }); }], ['応答しない', () => { IDBFactory.prototype.open = () => ({}); }],
    ['中身を取り違える', () => { const g = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (v, k) { return g.call(this, k === 'l3' ? v.replace('メモ3', 'メモ') : v, k); }; }]]) {
    const c = await context(init), text = JSON.stringify(lib(20)); await seed(c, { [KEY]: text });
    const { page } = await boot(c); assert.equal(await page.evaluate(() => LibraryStore.mode), 'local', name); assert.equal(await get(page, KEY), bare(lib(20))); assert.equal(await get(page, MARK), null);
    await add(page, 'https://qa.test/new'); await page.reload(); await page.waitForFunction(() => window.QLThoughts, null, { timeout: 15000 }); assert.equal(await page.evaluate(() => state.items.length), 21); await c.close(); pass('IndexedDBが' + name + '端末では、今までの場所のまま'); }
  { const c = await context(); await seed(c, { [KEY]: JSON.stringify(lib(10)) }); const a = await boot(c); await a.page.close();
    const p = await c.newPage(); await p.addInitScript(() => { const o = IDBFactory.prototype.open; IDBFactory.prototype.open = function (n) { if (n === 'quick-links-library') throw Error('壊れた'); return o.apply(this, arguments); }; });
    await p.goto(BASE); await p.locator('#libraryBlocked').waitFor(); assert.equal(await p.evaluate(() => typeof quickSaveUrl), 'undefined', '空の一覧で始まった'); await p.close();
    const b = await boot(c); assert.equal((await raw(b.page)).items.length, 10); await c.close(); pass('引っ越し後に読めないときは、空で始めない'); }
  { // 保存した直後に閉じる:IndexedDBへの書き込みが始まらないまま終わる
    const c = await context(); await seed(c, { [KEY]: JSON.stringify(lib(10)) }); const { page } = await boot(c);
    await page.evaluate(() => { const t = IDBDatabase.prototype.transaction; IDBDatabase.prototype.transaction = function (s, m, o) { if (m === 'readwrite' && this.name === 'quick-links-library') throw Error('止まった'); return t.call(this, s, m, o); }; });
    await add(page, 'https://qa.test/killed'); await page.evaluate(() => { find('link', 'l1').note = '直した'; save(); window.QuickLinksSync.recordDeletion('links', 'l2'); state.items = state.items.filter(x => x.id !== 'l2'); save(); }); await page.close();
    const b = await boot(c), r = (await raw(b.page)).items; assert.ok(r.some(x => x.url.endsWith('/killed'))); assert.equal(r.find(x => x.id === 'l1').note, '直した'); assert.ok(!r.some(x => x.id === 'l2')); assert.equal(r.length, 10);
    await b.page.waitForTimeout(200); assert.equal(await b.page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('ql-wal-')).length), 0); await c.close(); pass('保存直後に閉じても、追加・編集・削除が残る'); }
  { const c = await context(); await seed(c, { [KEY]: JSON.stringify(lib(10)) }); const a = (await boot(c)).page, b = (await boot(c)).page;
    await Promise.all([add(a, 'https://qa.test/A'), add(b, 'https://qa.test/B')]); await a.waitForTimeout(500);
    for (const p of [a, b]) { const u = await urls(p); assert.ok(u.includes('https://qa.test/A') && u.includes('https://qa.test/B'), '2つのタブで片方が消えた'); assert.equal(await p.evaluate(() => state.items.length), 12); }
    await a.evaluate(() => { state.items = state.items.filter(x => x.id !== 'l5'); save(); }); await b.waitForTimeout(400); await add(b, 'https://qa.test/C'); await b.waitForTimeout(400);
    assert.ok(!(await urls(a)).includes('https://qa.test/a/5'), '消したものが戻った'); assert.equal((await raw(a)).items.length, 12);
    // 古い版を開いたままのタブが、丸ごと書いたあと
    await a.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, JSON.stringify(lib(0, { items: [...lib(10).items, rec(99, { url: 'https://qa.test/oldtab' })], projects: ['古いタブの引き出し'] }))]);
    await a.close(); await b.close(); const d = (await boot(c)).page, u = await urls(d);
    assert.ok(u.includes('https://qa.test/oldtab') && u.includes('https://qa.test/A') && !u.includes('https://qa.test/a/5')); assert.equal(u.length, 13); assert.ok((await raw(d)).projects.includes('古いタブの引き出し')); assert.equal(await get(d, KEY), null); await c.close(); pass('2つのタブ・古い版のタブ'); }
  { // 満杯の端末での引っ越し
    const c = await context(), old = lib(600); await seed(c, { [KEY]: JSON.stringify(old) });
    const s = await c.newPage(); await s.goto(new URL('manifest.webmanifest', BASE).href); await s.evaluate(() => { let n = 1 << 20, i = 0; while (n) { try { localStorage.setItem('zz' + i++, 'x'.repeat(n)); } catch { n >>= 1; } } }); await s.close();
    const { page } = await boot(c); assert.equal(await page.evaluate(() => LibraryStore.mode), 'idb'); assert.ok(await get(page, MARK)); await add(page, 'https://qa.test/full'); await page.reload(); await page.waitForFunction(() => window.QLThoughts);
    assert.equal((await raw(page)).items.length, 601); await page.evaluate(() => { Object.keys(localStorage).filter(k => k.startsWith('zz')).forEach(k => localStorage.removeItem(k)); resetAll(); }); await page.reload(); await page.waitForFunction(() => window.QLThoughts); assert.equal(await page.evaluate(() => state.items.length), 0); await c.close(); pass('満杯の端末・初期化'); }
} finally { await engine.close(); }
}
for (const [name, type] of [['chromium', chromium], ['webkit', webkit]]) {
  name0 = name;
  try { engine = await type.launch(); }
  catch (e) { if (process.env.CI || !/Executable doesn't exist/.test(String(e))) throw e; console.log('SKIP', name, 'が入っていません'); continue; }
  await all();
}
