// 一覧の本体の置き場所。localStorage(約5MB)から IndexedDB へ移した。
//
// 書くとき : 変わった記録だけの「差分」を localStorage に同期で書く(ここで保存は確定) → IndexedDB に写す → 差分を消す。
//            途中でアプリが閉じても、次に開いたとき残った差分から続きを写す。
// 引っ越し : 全件を写して読み戻し、すべて一致したときだけ元を消す。元の文字列は archive にもそのまま残す。
//            一致しない・IndexedDB が使えないときは、今までどおり localStorage を使う(mode: 'local')。
// 読み込み : IndexedDB は非同期なので、読み終えてから <script data-boot> を順に動かす。
(() => {
  const KEY = 'quick-links-mobile-localstorage-v1', MARK = 'quick-links-library-moved-v1', REV = 'quick-links-library-rev', WAL = 'ql-wal-';
  const DB = 'quick-links-library', STORES = ['links', 'prompts', 'rest', 'gone', 'meta', 'archive'], KINDS = ['links', 'rest'];
  // 廃止したプロンプト。読み書きせず、残っていれば起動時に消す(置き場所の名前だけは、版を変えずに済むよう残す)
  const DROPPED = ['promptMemos', 'promptCategories', 'currentPromptCategory', 'promptSort', 'promptPage', 'promptPerPage'], PURGED = 'quick-links-prompts-purged-v1';
  const strip = data => { let had = false; for (const k of DROPPED) if (data && k in data) { delete data[k]; had = true; } return had; };
  const tab = Math.random().toString(36).slice(2, 8), seen = new Set();
  const empty = () => ({ links: new Map(), rest: new Map() });
  let mode = 'local', mem = empty(), pending = [], flushing = false, seq = 0, seenRev = null, version = 0, retry = null;

  /* ---------- 形の変換 ---------- */
  // 同じIDの記録があっても、まとめて1件にしない(消さない)
  function keyed(list) {
    const out = new Map(), count = new Map();
    for (const x of list || []) {
      const id = String(x?.id ?? ''), n = count.get(id) || 0; count.set(id, n + 1);
      out.set(n || !id ? `${id}\u0000${n}` : id, JSON.stringify(x));
    }
    return out;
  }
  function split(data) {
    const rest = new Map();
    for (const [k, v] of Object.entries(data)) if (k !== 'items' && !DROPPED.includes(k) && v !== undefined) rest.set(k, JSON.stringify(v));
    return { links: keyed(data.items), rest };
  }
  const list = map => JSON.parse('[' + [...map.values()].join(',') + ']');
  function join(m) {
    if (!m.links.size && !m.rest.size) return null;
    const out = {};
    for (const [k, v] of m.rest) if (!DROPPED.includes(k)) out[k] = JSON.parse(v);
    out.items = list(m.links);
    return out;
  }
  function parse(raw) {
    const x = JSON.parse(raw);
    if (!Array.isArray(x?.items)) throw Error('端末データの形式が不正です');
    return x;
  }
  const stripped = raw => { try { const x = JSON.parse(raw); return strip(x) ? JSON.stringify(x) : raw; } catch { return raw; } };
  function diff(a, b) {
    const op = {}; let any = false;
    for (const kind of KINDS) {
      const put = {}, del = [];
      for (const [k, v] of b[kind]) if (a[kind].get(k) !== v) { put[k] = v; any = true; }
      for (const k of a[kind].keys()) if (!b[kind].has(k)) { del.push(k); any = true; }
      op[kind] = { put, del };
    }
    return any ? op : null;
  }
  function applyOp(m, op) {
    let changed = false;
    for (const kind of KINDS) {
      for (const [k, v] of Object.entries(op[kind]?.put || {})) if (m[kind].get(k) !== v) { m[kind].set(k, v); changed = true; }
      for (const k of op[kind]?.del || []) if (m[kind].delete(k)) changed = true;
    }
    return changed;
  }
  const equal = (a, b) => KINDS.every(k => a[k].size === b[k].size && [...a[k]].every(([id, v]) => b[k].get(id) === v));

  /* ---------- IndexedDB ---------- */
  const open = () => new Promise((ok, ng) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => STORES.forEach(s => r.result.createObjectStore(s));
    r.onsuccess = () => ok(r.result); r.onerror = () => ng(r.error); r.onblocked = () => ng(Error('IndexedDB blocked'));
  });
  async function tx(modeName, work) {
    const db = await open();
    try {
      return await new Promise((ok, ng) => {
        let t; try { t = db.transaction(STORES, modeName, { durability: 'strict' }); } catch { t = db.transaction(STORES, modeName); }
        const out = {}; t.oncomplete = () => ok(out); t.onabort = t.onerror = () => ng(t.error || Error('IndexedDB aborted'));
        try { work(name => t.objectStore(name), out); } catch (e) { try { t.abort(); } catch { /* 閉じている */ } ng(e); }
      });
    } finally { db.close(); }
  }
  async function readAll() {
    const got = await tx('readonly', (s, out) => [...KINDS, 'gone'].forEach(kind => {
      const k = s(kind).getAllKeys(), v = s(kind).getAll();
      k.onsuccess = () => { out[kind + 'K'] = k.result; }; v.onsuccess = () => { out[kind] = v.result; };
      if (kind === 'gone') { const o = s('meta').get('order'); o.onsuccess = () => { out.order = o.result; }; }
    }));
    const m = { order: got.order }; for (const kind of [...KINDS, 'gone']) m[kind] = new Map(got[kind + 'K'].map((k, i) => [k, got[kind][i]]));
    return m;
  }
  // 並び順。失っても日付順に並ぶだけなので、差分には書かない
  const putOrder = (s, m) => s('meta').put({ links: [...m.links.keys()] }, 'order');
  function putOp(s, op) {
    for (const kind of KINDS) {
      for (const [k, v] of Object.entries(op[kind]?.put || {})) { s(kind).put(v, k); if (kind !== 'rest') s('gone').delete(kind + ':' + k); }
      for (const k of op[kind]?.del || []) { s(kind).delete(k); if (kind !== 'rest') s('gone').put(new Date().toISOString(), kind + ':' + k); }
    }
  }
  // 複数のタブが同時に写さないように。止まったタブが鍵を握ったままでも、待ち続けない
  async function locked(work) {
    if (!navigator.locks?.request) return work();
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 1500);
    let started = false;
    try { return await navigator.locks.request('quicklinks-library', { signal: stop.signal }, () => { started = true; clearTimeout(timer); return work(); }); }
    catch (e) { if (started) throw e; return work(); }
    finally { clearTimeout(timer); }
  }

  /* ---------- 差分 ---------- */
  const walKeys = () => Object.keys(localStorage).filter(k => k.startsWith(WAL)).sort();
  function readWal(key) { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } }
  function pull() { // ほかのタブが書いて、まだ知らない差分
    let changed = false;
    for (const key of walKeys()) if (!seen.has(key)) { seen.add(key); const op = readWal(key); if (op) changed = applyOp(mem, op) || changed; }
    if (changed) version++;
    return changed;
  }
  function log(next) {
    const op = diff(mem, next);
    if (!op) { mem = next; return; }
    const key = `${WAL}${Date.now().toString(36)}-${String(seq++).padStart(6, '0')}-${tab}`;
    localStorage.setItem(key, JSON.stringify(op)); // 書けなければここで例外。呼び出し側が画面で知らせる
    seen.add(key); mem = next; version++;
    try { seenRev = key; localStorage.setItem(REV, key); } catch { /* 気づくのが遅れるだけ */ }
    pending.push({ key, op }); void flush();
  }
  // 読み込み時の整形(抜けた項目を補うなど)を反映する。元の記録からいつでも作り直せる内容なので、差分は書かず裏で写すだけ。
  // こうしないと、最初の保存の差分が全件ぶんになり、満杯の端末で書けない
  function adopt(payload) {
    if (mode !== 'idb') return;
    const op = diff(mem, split(payload));
    if (!op) return;
    // 整形で落ちた記録(URLなしなど)は、ここでは消さない。ただしIDを振り直した記録は、元のIDなしの方を残すと開くたびに増える
    KINDS.forEach(kind => { op[kind].del = op[kind].del.filter(k => k.startsWith('\u0000') && (kind !== 'links' || String(JSON.parse(mem[kind].get(k))?.url || '').trim())); });
    applyOp(mem, op); version++;
    pending.push({ soft: true, op }); void flush();
  }
  async function flush() {
    if (flushing || mode !== 'idb') return;
    flushing = true; clearTimeout(retry);
    try {
      while (pending.length) {
        const batch = pending.slice();
        await locked(async () => {
          const live = batch.filter(o => o.soft || localStorage.getItem(o.key) !== null); // 別のタブが写し終えたものは飛ばす
          if (live.length) await tx('readwrite', s => { live.forEach(o => putOp(s, o.op)); putOrder(s, mem); });
          batch.forEach(o => { if (!o.soft) localStorage.removeItem(o.key); });
        });
        pending.splice(0, batch.length);
      }
    } catch (e) { console.warn('library flush failed', e); retry = setTimeout(flush, 3000); } // 差分は残っているので失われない
    finally { flushing = false; }
  }
  const announce = () => window.dispatchEvent(new CustomEvent('quicklinks-store-external'));
  // 眠っていたタブは知らせを取りこぼすので、戻ってきたときに読み直す
  async function resume() {
    if (mode !== 'idb' || pending.length || localStorage.getItem(REV) === seenRev) return;
    const at = version, rev = localStorage.getItem(REV);
    try {
      const all = order(await readAll());
      if (at !== version || pending.length) return;
      walKeys().forEach(k => { const op = readWal(k); seen.add(k); if (op) applyOp(all, op); });
      seenRev = rev;
      const next = { links: all.links, rest: all.rest };
      if (!equal(mem, next)) { mem = next; version++; announce(); }
    } catch (e) { console.warn('library resume failed', e); }
  }

  /* ---------- 起動 ---------- */
  function order(m) {
    const by = (map, field, ids) => {
      const at = new Map((ids || []).map((id, i) => [id, i])), fresh = [], known = [];
      for (const [k, v] of map) at.has(k) ? known.push([k, v, at.get(k)]) : fresh.push([k, v, Date.parse(JSON.parse(v)?.[field]) || 0]);
      return new Map([...fresh.sort((a, b) => b[2] - a[2]), ...known.sort((a, b) => a[2] - b[2])].map(([k, v]) => [k, v]));
    };
    return { ...m, links: by(m.links, 'addedAt', m.order?.links) };
  }
  async function moveIn(raw, all, run) {
    const next = split(parse(raw)), had = all.links.size;
    await tx('readwrite', s => {
      const at = new Date().toISOString();
      s('archive').put(stripped(raw), `${at} localStorage`);
      if (had) s('archive').put(JSON.stringify(join(all)), `${at} IndexedDB`);
      for (const kind of KINDS) { s(kind).clear(); for (const [k, v] of next[kind]) s(kind).put(v, k); }
      putOrder(s, next);
    });
    const back = await readAll();
    if (!equal(next, back)) throw Error('写した内容が一致しませんでした');
    if (run.stop) throw Error('時間切れ');
    try { localStorage.setItem(MARK, new Date().toISOString()); } catch { /* 満杯。元を消したあとで書く */ }
    localStorage.removeItem(KEY);
    if (!localStorage.getItem(MARK)) localStorage.setItem(MARK, new Date().toISOString());
    return back;
  }
  // 引っ越しのあとに、古い版を開いたままのタブが書いたもの。足りない記録と新しい記録だけを取り込む
  async function mergeOld(raw, all, run) {
    let old; try { old = split(parse(raw)); } catch { return all; }
    const op = { links: { put: {}, del: [] }, rest: { put: {}, del: [] } };
    const time = v => Date.parse(JSON.parse(v)?.updatedAt) || 0;
    for (const [k, v] of old.links) {
      const cur = all.links.get(k);
      if (cur === undefined ? !all.gone.has('links:' + k) : cur !== v && time(v) > time(cur)) op.links.put[k] = v;
    }
    if (!all.rest.size) for (const [k, v] of old.rest) op.rest.put[k] = v;
    else {
      const a = JSON.parse(all.rest.get('projects') || '[]'), b = JSON.parse(old.rest.get('projects') || '[]');
      if (b.some(x => !a.includes(x))) op.rest.put.projects = JSON.stringify([...new Set([...a, ...b])]);
    }
    await tx('readwrite', s => { s('archive').put(stripped(raw), `${new Date().toISOString()} old-tab`); putOp(s, op); });
    if (run.stop) throw Error('時間切れ');
    localStorage.removeItem(KEY);
    return readAll();
  }
  // 廃止したプロンプトを、本体と引っ越しの控えの両方から消す。リンクには触れない
  const purge = () => tx('readwrite', s => {
    s('prompts').clear(); DROPPED.forEach(k => s('rest').delete(k));
    s('gone').getAllKeys().onsuccess = e => e.target.result.forEach(k => { if (String(k).startsWith('prompts:')) s('gone').delete(k); });
    if (localStorage.getItem(PURGED)) return; // 控えは大きいので、見直すのは1回だけ
    s('archive').openCursor().onsuccess = e => { const c = e.target.result; if (!c) return; const next = stripped(c.value); if (next !== c.value) c.update(next); c.continue(); };
  }).then(() => { try { localStorage.setItem(PURGED, '1'); } catch { /* 次に開いたとき、もう一度見直すだけ */ } }, e => console.warn('prompt purge failed', e));
  const prepare = run => locked(async () => {
    let all = await readAll();
    const raw = localStorage.getItem(KEY), moved = localStorage.getItem(MARK);
    const has = all.links.size || all.gone.size; // まだ何も入っていなければ、そのまま写す
    if (raw !== null) all = moved && has ? await mergeOld(raw, all, run) : await moveIn(raw, all, run);
    else if (!moved) localStorage.setItem(MARK, new Date().toISOString());
    const keys = walKeys(), ops = keys.map(readWal).filter(Boolean); // 前回、写しきれなかった差分
    if (ops.length) { await tx('readwrite', s => ops.forEach(op => putOp(s, op))); all = await readAll(); }
    if (run.stop) throw Error('時間切れ');
    keys.forEach(k => { seen.add(k); localStorage.removeItem(k); });
    seenRev = localStorage.getItem(REV);
    const m = order(all); mem = { links: m.links, rest: m.rest }; mode = 'idb';
    await purge();
  });
  function attempt(ms) {
    const run = { stop: false };
    return new Promise((ok, ng) => {
      const t = setTimeout(() => { run.stop = true; ng(Error('IndexedDB timeout')); }, ms);
      prepare(run).then(v => { clearTimeout(t); ok(v); }, e => { clearTimeout(t); ng(e); });
    });
  }
  function blocked() {
    const el = document.createElement('div');
    el.id = 'libraryBlocked'; el.setAttribute('role', 'alert');
    el.style.cssText = 'position:fixed;inset:0;z-index:999;display:grid;place-content:center;gap:16px;padding:24px;background:#fff;color:#1b1b1b;text-align:center;line-height:1.8';
    el.innerHTML = '<b>一覧を読み込めませんでした</b><span>リンクを消したわけではありません。開き直してください。<br>サイトのデータは削除しないでください。</span><button type="button" style="min-height:44px;font-size:16px">開き直す</button>';
    el.querySelector('button').onclick = () => location.reload();
    document.body.appendChild(el);
  }
  async function boot() {
    const moved = localStorage.getItem(MARK);
    try { await attempt(moved ? 8000 : 5000); }
    catch (first) {
      console.warn('library store', first);
      // まだ引っ越していなければ、今までの場所のまま動く。引っ越したあとは、空の一覧で始めない
      if (localStorage.getItem(MARK)) {
        try { await attempt(8000); } catch (e) { console.warn('library store', e); blocked(); return false; }
      }
    }
    return true;
  }
  const scripts = [...document.querySelectorAll('script[data-boot]')];
  scripts.forEach(s => document.head.appendChild(Object.assign(document.createElement('link'), { rel: 'preload', as: 'script', href: s.getAttribute('src') })));
  const ready = boot().then(ok => {
    if (ok) scripts.forEach(s => document.body.appendChild(Object.assign(document.createElement('script'), { src: s.getAttribute('src'), async: false })));
    return ok;
  });

  window.addEventListener('storage', e => {
    if (mode !== 'idb' || !e.key?.startsWith(WAL) || !e.newValue || seen.has(e.key)) return;
    seen.add(e.key);
    try { if (applyOp(mem, JSON.parse(e.newValue))) { version++; announce(); } } catch { /* 戻ったときに読み直す */ }
  });
  ['focus', 'pageshow'].forEach(t => window.addEventListener(t, () => { void resume(); void flush(); }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { void resume(); void flush(); } });

  window.LibraryStore = {
    ready,
    get mode() { return mode; },
    read() {
      if (mode === 'local') { const raw = localStorage.getItem(KEY); if (!raw) return null; const x = JSON.parse(raw); if (strip(x)) localStorage.setItem(KEY, JSON.stringify(x)); return x; }
      pull(); return join(mem);
    },
    write(payload) { if (mode === 'local') localStorage.setItem(KEY, JSON.stringify(payload)); else log(split(payload)); },
    adopt,
    clear() { if (mode === 'local') localStorage.removeItem(KEY); else { pull(); log(empty()); } },
    settled: async () => { while (pending.length || flushing) await new Promise(r => setTimeout(r, 20)); }
  };
})();
