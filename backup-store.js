// 同期前の控えの置き場所。localStorage(約5MB)を空けるため、IndexedDB に置く。
// 書いたら読み戻して同じ内容か確かめ、確かめられたときだけ「書けた」とする。だめなら呼び出し側が今までどおり localStorage に書く。
(() => {
  const DB = 'quick-links-backups', STORE = 'backups', KEEP = 3, WAIT = 4000;
  const LEGACY = ['quick-links-sync-last-good-v1', 'quick-links-sync-previous-good-v1'];
  let cache = [];
  const valid = x => !!x?.savedAt && Array.isArray(x?.data?.links);
  // 廃止したプロンプトを控えにも残さない
  const strip = x => {
    const d = x.data, had = !!(d.prompts?.length || d.promptCategories?.length || d.recovery?.some?.(r => r?.kind === 'prompts'));
    delete d.prompts; delete d.promptCategories;
    if (Array.isArray(d.recovery)) d.recovery = d.recovery.filter(r => r?.kind !== 'prompts');
    return had;
  };
  const limit = p => new Promise((ok, ng) => { const t = setTimeout(() => ng(Error('IndexedDB timeout')), WAIT); p.then(v => { clearTimeout(t); ok(v); }, e => { clearTimeout(t); ng(e); }); });
  const open = () => new Promise((ok, ng) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'savedAt' });
    r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); r.onblocked = () => ng(Error('IndexedDB blocked'));
  });
  async function run(mode, work) {
    const db = await open();
    try {
      return await new Promise((ok, ng) => {
        const tx = db.transaction(STORE, mode); let out;
        tx.oncomplete = () => ok(out); tx.onabort = tx.onerror = () => ng(tx.error || Error('IndexedDB aborted'));
        work(tx.objectStore(STORE), v => { out = v; });
      });
    } finally { db.close(); }
  }
  const readAll = () => run('readonly', (s, set) => { const r = s.getAll(); r.onsuccess = () => set(r.result); });
  const newest = list => list.filter(valid).sort((a, b) => String(b.savedAt).localeCompare(String(a.savedAt)));
  async function put(entries) {
    await run('readwrite', s => entries.forEach(e => s.put(e)));
    const all = newest(await readAll());
    for (const e of entries) {
      const back = all.find(x => x.savedAt === e.savedAt);
      if (!back || JSON.stringify(back) !== JSON.stringify(e)) throw Error('控えを読み戻せませんでした');
    }
    cache = all.slice(0, KEEP);
    const old = all.slice(KEEP);
    if (old.length) await run('readwrite', s => old.forEach(e => s.delete(e.savedAt))).catch(() => {});
  }
  async function add(entry) {
    try { await limit(put([JSON.parse(JSON.stringify(entry))])); return true; }
    catch (e) { console.warn('backup store failed', e); return false; }
  }
  // 以前の控えの引っ越し。読み戻せたものだけを、元の場所から消す
  async function migrate() {
    const found = [];
    for (const key of LEGACY) {
      let raw = localStorage.getItem(key);
      if (!raw) continue;
      try { const x = JSON.parse(raw); if (valid(x)) { if (strip(x)) localStorage.setItem(key, raw = JSON.stringify(x)); found.push({ key, raw, x }); } } catch { /* 壊れた控えには触らない */ }
    }
    if (found.length) await put(found.map(f => f.x));
    else cache = newest(await readAll()).slice(0, KEEP);
    for (const f of found) if (cache.some(x => x.savedAt === f.x.savedAt) && localStorage.getItem(f.key) === f.raw) localStorage.removeItem(f.key);
  }
  async function purge() {
    const had = (await readAll()).filter(x => valid(x) && strip(x));
    if (!had.length) return;
    await run('readwrite', s => had.forEach(x => s.put(x)));
    cache = newest(await readAll()).slice(0, KEEP);
  }
  const ready = limit(Promise.resolve().then(migrate).then(purge)).then(() => true, e => { console.warn('backup migration failed', e); return false; });
  window.QuickLinksBackups = { add, list: () => cache.slice(), ready };
})();
