'use strict';
/*
 * core.js — 状態・保存・正規化・マージ・入出力・検索・表示の整え・束の並べ方・
 * ページ情報の取得・引き出しの整理のデータ操作。DOMは触らない。
 * 旧 app.html のscript・precision-data.js・search-shift.js・now-ui.js(RANDOMの袋の考え方)・
 * quick-add.js・quick-loading.js・category-organizer.js の中身をここへ移した。
 */

const STORAGE_KEY = 'quick-links-mobile-localstorage-v1';
const MK_KEY = 'quick-links-mekuru-v1';
const DAY = 24 * 60 * 60 * 1000;

const $ = (id) => document.getElementById(id);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function uid(prefix = 'id') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

function normalizeString(value) {
  return String(value || '').normalize('NFKC').toLowerCase().trim();
}

function normalizeSpaces(value) {
  return String(value || '').trim().replace(/\s+/g, ' ');
}

function normalizeBody(value) {
  return String(value || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
}

function formatDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  return `${date.getFullYear()}/${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getDate()).padStart(2, '0')}`;
}

function formatShortDate(value) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const monthDay = `${date.getMonth() + 1}/${date.getDate()}`;
  return date.getFullYear() === new Date().getFullYear() ? monthDay : `${date.getFullYear()}/${monthDay}`;
}

// ひらがな・カタカナを同じ文字とみなし、NFKC・小文字にそろえる(検索・強調・表示の整えで使う)
function fold(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60));
}

/* ============ 状態 ============ */

const DEFAULT_COLORS = {
  '未分類': { bg: '#f8fafc', text: '#475569', border: '#e2e8f0' }
};

const state = {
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
  linkPerPage: '10',
  promptPerPage: '10',
  items: [],
  readings: {},
  projects: ['未分類'],
  projectColors: {},
  promptMemos: [],
  promptCategories: ['未分類']
};

// A stale browser tab must not replace the entire library with its old snapshot.
let localBaseline = null;
const LOCAL_RECOVERY_KEY='quick-links-local-recovery-v1';
// Preserve raw records before normalization can discard incomplete links.
function localRecoveryRecords() {
  try {const x=JSON.parse(localStorage.getItem(LOCAL_RECOVERY_KEY)||'[]');return Array.isArray(x)?x:[];}catch(_){return [];}
}
function preserveIncompleteLinks(items) {
  if(!Array.isArray(items))return;
  const incomplete=items.filter(x=>x&&typeof x==='object'&&!x.archived&&!String(x.url||'').trim());
  if(!incomplete.length)return;
  const old=localRecoveryRecords(), keys=new Set(old.map(x=>JSON.stringify(x)));
  const next=old.slice();
  for(const record of incomplete){
    const entry={kind:'links',reason:'missing-url',record};
    const key=JSON.stringify(entry);
    if(!keys.has(key)){keys.add(key);next.push(entry);}
  }
  if(next.length!==old.length)localStorage.setItem(LOCAL_RECOVERY_KEY,JSON.stringify(next));
}
// 本体の置き場所は library-store.js(IndexedDB)。なければ今までどおり localStorage
function readRawLibrary() { return globalThis.LibraryStore ? LibraryStore.read() : JSON.parse(localStorage.getItem(STORAGE_KEY)||'null'); }
function readStoredLibrary() {
  const data=readRawLibrary();
  if (!data) return null;
  if (!Array.isArray(data.items) || (data.promptMemos!=null && !Array.isArray(data.promptMemos))) throw Error('端末データの形式が不正です');
  preserveIncompleteLinks(data.items);
  return data;
}
function librarySnapshot(data=state) {
  return JSON.parse(JSON.stringify({items:data.items || [],promptMemos:data.promptMemos || [],projects:data.projects || [],promptCategories:data.promptCategories || [],readings:data.readings || {},projectColors:data.projectColors || {}}));
}
function equalLocal(a,b) { return JSON.stringify(a)===JSON.stringify(b); }
function rebaseLocalRecords(base,local,stored) {
  const map=xs=>new Map(xs.map(x=>[x.id,x]));
  const B=map(base), L=map(local), R=map(stored), result=[];
  for(const id of new Set([...L.keys(),...R.keys()])) {
    const b=B.get(id),l=L.get(id),r=R.get(id);
    if(!l) { if(!b && r) result.push(r); continue; }
    if(!r) { if(!b || !equalLocal(l,b)) result.push(l); continue; }
    if(!b) { result.push(l); continue; }
    const item={...r};
    for(const key of new Set([...Object.keys(b),...Object.keys(l)])) {
      if(key==='phrase' && l.phrase && r.phrase && !equalLocal(l.phrase,b.phrase)) item.phrase=QLPhrases.merge(l.phrase,r.phrase);
      else if(l[key]!==undefined&&!equalLocal(l[key],b[key])) item[key]=l[key];
    }
    result.push(item);
  }
  return result;
}
function rebaseLocalNames(base,local,stored) {
  return [...new Set([...stored.filter(x=>!base.includes(x)||local.includes(x)),...local.filter(x=>!base.includes(x))])];
}
function refreshLocalLibrary() {
  const data=readStoredLibrary();
  if(!data) return false;
  const stored=librarySnapshot(data);
  if(!localBaseline) {localBaseline=stored;return false;}
  if(equalLocal(stored,localBaseline)) return false;
  state.items=normalizeLinkItems(rebaseLocalRecords(localBaseline.items,state.items,stored.items));
  state.promptMemos=normalizePromptItems(rebaseLocalRecords(localBaseline.promptMemos,state.promptMemos,stored.promptMemos));
  state.projects=normalizeProjects(rebaseLocalNames(localBaseline.projects,state.projects,stored.projects),state.items);
  state.promptCategories=normalizePromptCategories(rebaseLocalNames(localBaseline.promptCategories,state.promptCategories,stored.promptCategories),state.promptMemos);
  state.readings=mergeReadings(state.readings,stored.readings);
  state.projectColors={...stored.projectColors,...Object.fromEntries(Object.entries(state.projectColors).filter(([k,v])=>!equalLocal(v,localBaseline.projectColors[k])))};
  localBaseline=stored;
  return true;
}
function libraryPayload() {
  return {
    activeTab: state.activeTab,
    query: state.query,
    currentProject: state.currentProject,
    currentPromptCategory: state.currentPromptCategory,
    onlyFavorites: state.onlyFavorites,
    linkSort: state.linkSort,
    promptSort: state.promptSort,
    viewMode: state.viewMode,
    linkPage: state.linkPage,
    promptPage: state.promptPage,
    linkPerPage: state.linkPerPage,
    promptPerPage: state.promptPerPage,
    items: state.items.map(item=>({...item,video:normalizeVideo(item.video,item.url)})),
    projects: state.projects,
    readings: state.readings,
    projectColors: state.projectColors,
    promptMemos: state.promptMemos,
    promptCategories: state.promptCategories
  };
}
function writeLibrary(replaceFromSync) {
  if(!replaceFromSync) refreshLocalLibrary();
  // Even when applying a remote snapshot, keep incomplete raw records before replacing storage.
  const previous=readRawLibrary();
  if(previous)preserveIncompleteLinks(previous.items);
  preserveIncompleteLinks(state.items);
  const payload = libraryPayload();
  if(globalThis.LibraryStore) LibraryStore.write(payload); else localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  localBaseline=librarySnapshot(payload);
}
// 書けなかったことを黙って流さない。失敗は save-guard.js が画面に出し、内容はメモリに残っているので書き直せる
function save(replaceFromSync=false) {
  try {
    try { writeLibrary(replaceFromSync); }
    catch(error) { if(!freeMetadataCache()) throw error; writeLibrary(replaceFromSync); }
  } catch(error) {
    notifySave('quicklinks-save-failed');
    throw error;
  }
  notifySave('quicklinks-saved');
}
// 知らせに失敗しても、保存の成否には影響させない
function notifySave(name) { try { window.dispatchEvent(new CustomEvent(name)); } catch(_) {} }
// 容量が足りないときは、一覧にあるリンクのページ情報キャッシュだけを空ける(取り直せる。一覧にないURLは探す手がかりなので残す)
function freeMetadataCache() {
  try {
    const known=new Set(state.items.map(x=>canonicalUrl(x.url)));
    const all=Object.entries(pageMetadataCache), keep=all.filter(([url])=>!known.has(canonicalUrl(url)));
    if(keep.length===all.length) return false;
    localStorage.setItem(METADATA_CACHE_KEY,JSON.stringify(Object.fromEntries(keep)));
    pageMetadataCache=Object.fromEntries(keep);
    return true;
  } catch(_) { return false; }
}

function load() {
  try {
    const data = readRawLibrary();
    if (!data) return;
    preserveIncompleteLinks(data.items);
    Object.assign(state, {
      ...data,
      items: normalizeLinkItems(data.items || []),
      projects: normalizeProjects(data.projects || [], data.items || []),
      readings: mergeReadings(data.readings),
      projectColors: data.projectColors || {},
      promptMemos: normalizePromptItems(data.promptMemos || []),
      promptCategories: normalizePromptCategories(data.promptCategories || [], data.promptMemos || [])
    });
  } catch (error) {
    console.warn(error);
  }
}

function cleanName(value, fallback = '未分類') {
  return String(value || '').trim() || fallback;
}

function unionNames(stored, derived) {
  const result = [];
  [...(Array.isArray(stored) ? stored : []), ...(Array.isArray(derived) ? derived : [])].forEach(value => {
    const name = cleanName(value);
    if (!result.includes(name)) result.push(name);
  });
  if (!result.length) result.push('未分類');
  return result;
}

// precision-data.js の union版(既存の並びを保ちつつ、実データにある名前も足す)を正とする
function normalizeProjects(projects, items = state.items) {
  const derived = (Array.isArray(items) ? items : [])
    .filter(item => !item?.archived)
    .map(item => cleanName(item?.projectName));
  return unionNames(projects, derived);
}

function normalizePromptCategories(categories, memos = state.promptMemos) {
  const derived = (Array.isArray(memos) ? memos : [])
    .map(memo => cleanName(memo?.categoryName || memo?.projectName));
  return unionNames(categories, derived);
}

function normalizeLinkItems(list) {
  const now = new Date().toISOString();
  return (Array.isArray(list) ? list : [])
    .filter(item => item && String(item.url||'').trim() && !item.archived)
    .map(item => {
      const favoriteType = item.favoriteType || (item.isFavorite ? 'normal' : 'none');
      return {
        id: String(item.id || uid('link')),
        ...(item.phrase ? QLPhrases.field(item.phrase) : {}),
        title: String(item.title || '無題'),
        url: String(item.url || ''),
        projectName: String(item.projectName || '未分類').trim() || '未分類',
        description: !xPostIdentity(item.url) && youtubeNoise(item.description) ? '' : String(item.description || ''),
        descriptionSource: !xPostIdentity(item.url) && youtubeNoise(item.description) ? '' : String(item.descriptionSource || ''),
        video: normalizeVideo(item.video, item.url),
        ...(normalizeXAccount(item.xAccount,item.url) ? {xAccount:normalizeXAccount(item.xAccount,item.url)} : {}),
        descriptionUpdatedAt: item.descriptionUpdatedAt || null,
        note: String(item.note || ''),
        addedAt: item.addedAt || now,
        updatedAt: item.updatedAt || item.addedAt || now,
        lastClickedAt: item.lastClickedAt || null,
        clickCount: Number(item.clickCount || 0),
        clickHistory: Array.isArray(item.clickHistory) ? item.clickHistory : [],
        archived: false,
        isFavorite: favoriteType !== 'none' || !!item.isFavorite,
        favoriteType,
        favoriteExpiry: item.favoriteExpiry || null
      };
    });
}

function normalizePromptItems(list) {
  const now = new Date().toISOString();
  return (Array.isArray(list) ? list : [])
    .filter(memo => memo && (String(memo.title || '').trim() || String(memo.body || '').trim()))
    .map(memo => ({
      id: String(memo.id || uid('prompt')),
      title: String(memo.title || '無題のプロンプト'),
      categoryName: String(memo.categoryName || memo.projectName || '未分類').trim() || '未分類',
      body: String(memo.body || ''),
      createdAt: memo.createdAt || memo.addedAt || now,
      updatedAt: memo.updatedAt || memo.createdAt || now,
      copyCount: Number(memo.copyCount || 0),
      lastCopiedAt: memo.lastCopiedAt || null
    }));
}

function getLinkKey(item) {
  if (item.phrase) return QLPhrases.key(item.phrase);
  return [
    String(item.url || '').trim(),
    normalizeSpaces(item.title),
    normalizeSpaces(item.projectName || '未分類'),
    normalizeSpaces(item.description),
    normalizeSpaces(item.note),
    item.archived ? 'archived' : 'active'
  ].join('\u001f');
}

function getPromptKey(memo) {
  return [
    normalizeSpaces(memo.title || '無題のプロンプト'),
    normalizeBody(memo.body),
    normalizeSpaces(memo.categoryName || memo.projectName || '未分類')
  ].join('\u001f');
}

function timeValue(value) {
  const time = value ? new Date(value).getTime() : 0;
  return Number.isFinite(time) ? time : 0;
}

function pickEarlier(a, b) {
  const at = timeValue(a), bt = timeValue(b);
  if (!at) return b || a || null;
  if (!bt) return a || b || null;
  return at <= bt ? a : b;
}

function pickLater(a, b) {
  const at = timeValue(a), bt = timeValue(b);
  if (!at) return b || a || null;
  if (!bt) return a || b || null;
  return at >= bt ? a : b;
}

function pickFavoriteType(a, b) {
  const priority = { none: 0, normal: 1, temporary: 2, permanent: 3 };
  const av = String(a || 'none');
  const bv = String(b || 'none');
  return (priority[bv] || 0) > (priority[av] || 0) ? bv : av;
}

function mergeLink(base, incoming) {
  if (!base) return incoming;
  const favoriteType = pickFavoriteType(base.favoriteType, incoming.favoriteType);
  return {
    ...base,
    ...(base.phrase ? {phrase:QLPhrases.merge(base.phrase,incoming.phrase)} : {}),
    addedAt: pickEarlier(base.addedAt, incoming.addedAt),
    updatedAt: pickLater(base.updatedAt, incoming.updatedAt),
    lastClickedAt: pickLater(base.lastClickedAt, incoming.lastClickedAt),
    clickCount: Math.max(Number(base.clickCount || 0), Number(incoming.clickCount || 0)),
    clickHistory: [...new Set([...(base.clickHistory || []), ...(incoming.clickHistory || [])])].sort((a, b) => timeValue(a) - timeValue(b)),
    isFavorite: favoriteType !== 'none' || !!base.isFavorite || !!incoming.isFavorite,
    favoriteType,
    favoriteExpiry: pickLater(base.favoriteExpiry, incoming.favoriteExpiry)
  };
}

function mergePrompt(base, incoming) {
  if (!base) return incoming;
  return {
    ...base,
    createdAt: pickEarlier(base.createdAt, incoming.createdAt),
    updatedAt: pickLater(base.updatedAt, incoming.updatedAt),
    lastCopiedAt: pickLater(base.lastCopiedAt, incoming.lastCopiedAt),
    copyCount: Math.max(Number(base.copyCount || 0), Number(incoming.copyCount || 0))
  };
}

function isFavorite(item) {
  const type = item.favoriteType || (item.isFavorite ? 'normal' : 'none');
  if (type === 'none') return false;
  if (type === 'temporary' && item.favoriteExpiry && timeValue(item.favoriteExpiry) < Date.now()) return false;
  return true;
}

function getProjectColor(name) {
  const key = name || '未分類';
  if (state.projectColors[key]) return state.projectColors[key];
  if (DEFAULT_COLORS[key]) return DEFAULT_COLORS[key];
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = key.charCodeAt(i) + ((hash << 5) - hash);
  const h = Math.abs(hash) % 360;
  return { bg: `hsl(${h}, 85%, 94%)`, text: `hsl(${h}, 70%, 30%)`, border: `hsl(${h}, 60%, 84%)` };
}

/* ============ 検索・強調(ひらがな→カタカナを同じ文字とみなす) ============ */

function matchesSearch(values, q = state.query, category) {
  const terms = fold(q).split(/\s+/).filter(Boolean);
  if (!terms.length) return true;
  const haystacks = values.map(fold);
  return terms.every(term => haystacks.some(value => value.includes(term)) ||
    category?.words.some(v=>v.includes(term)) || category?.prefixes.some(v=>v.startsWith(term)));
}

function highlight(value, q = state.query) {
  const raw = String(value || '');
  const terms = fold(q).split(/\s+/).filter(Boolean);
  if (!terms.length) return escapeHtml(raw);
  const f = fold(raw);
  if (f.length !== raw.length) return escapeHtml(raw); // 長さが変わる整形(NFKC等)では強調をあきらめ、安全側に倒す
  const marks = new Array(raw.length).fill(false);
  for (const t of terms) {
    let i = f.indexOf(t);
    while (i >= 0) { for (let k = i; k < i + t.length; k++) marks[k] = true; i = f.indexOf(t, i + t.length); }
  }
  let out = '', open = false;
  for (let i = 0; i < raw.length; i++) {
    if (marks[i] && !open) { out += '<mark>'; open = true; }
    if (!marks[i] && open) { out += '</mark>'; open = false; }
    out += escapeHtml(raw[i]);
  }
  return out + (open ? '</mark>' : '');
}

function relevanceScore(values, q) {
  const [title = '', secondary = '', detail = ''] = values.map(v => fold(v));
  const terms = fold(q).split(/\s+/).filter(Boolean);
  let score = 0;
  for (const term of terms) {
    if (title === term) score += 120;
    else if (title.startsWith(term)) score += 90;
    else if (title.includes(term)) score += 65;
    if (secondary === term) score += 45;
    else if (secondary.includes(term)) score += 30;
    if (detail.includes(term)) score += 15;
  }
  return score;
}

// 推定は表示時だけ。保存するのは利用者の修正と、自動に戻した日時のみ。
const hira = s => String(s).normalize('NFKC').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0)-96));
const readingId = (kind, name) => kind + ':' + name;
const guessReading = (() => {
  const cache = new Map();
  let words;
  return name => {
    if (cache.has(name)) return cache.get(name);
    if (!words) {
      const extra = '未分類:みぶんるい 浦和:うらわ 浦和レッズ:うらわれっず 広東語:かんとんご 香港:ほんこん 筋トレ:きんとれ 日本語:にほんご 日本:にほん 将棋:しょうぎ 麻雀:まーじゃん 野球:やきゅう 動画:どうが 写真:しゃしん 生成AI:せいせいえーあい AI:えーあい 資料作成:しりょうさくせい 読書:どくしょ 読み物:よみもの 後で読む:あとでよむ あとで読む:あとでよむ 買い物:かいもの 買物:かいもの 仕事術:しごとじゅつ 仕事:しごと その他:そのた 旅行:りょこう 観戦:かんせん 新規事業:しんきじぎょう 人生:じんせい 日常:にちじょう 今日:きょう 明日:あした 市場:しじょう 人気:にんき 食べ物:たべもの 食事:しょくじ 食:しょく 本:ほん 車:くるま 家:いえ 旅:たび お金:おかね 学び:まなび 遊び:あそび 思考:しこう 推し:おし 趣味:しゅみ 暮らし:くらし 働き方:はたらきかた 使い方:つかいかた 振り返り:ふりかえり 作り方:つくりかた 引き出し:ひきだし';
      words = new Map(((typeof kanaWords === 'string' ? kanaWords : '')+' '+extra).split(' ').map(x=>x.split(':')));
    }
    const s = String(name).normalize('NFKC');
    let out = '';
    for (let i=0;i<s.length;) {
      let j=Math.min(s.length,i+12);
      while(j>i && !words.has(s.slice(i,j))) j--;
      if (j===i) out+=s[i++];
      else { out+=words.get(s.slice(i,j)); i=j; }
    }
    const result = hira(out);
    cache.set(name,result);
    return result;
  };
})();
function categoryReading(kind,name) {
  const manual = state.readings?.[readingId(kind,name)]?.value;
  return typeof manual==='string' && manual ? manual : guessReading(name);
}
// 別名と読みの更新日時は分ける。別端末で片方を直してももう片方を上書きしない。
const aliasId = (kind,name) => 'aliases:'+readingId(kind,name);
function splitAliases(text) {
  const seen=new Set();
  return String(text||'').split(/[,，、;；\n]+/).map(normalizeSpaces).filter(v=>{
    const key=candidateKey(fold(v));
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
function categoryAliases(kind,name) {
  return state.readings[aliasId(kind,name)]?.value || '';
}
const romanKana = (() => {
  const table = new Map();
  const rows = [
    ['あいうえお','a i u e o'],['かきくけこ','ka ki ku ke ko'],['さしすせそ','sa shi su se so'],
    ['たちつてと','ta chi tsu te to'],['なにぬねの','na ni nu ne no'],['はひふへほ','ha hi fu he ho'],
    ['まみむめも','ma mi mu me mo'],['やゆよ','ya yu yo'],['らりるれろ','ra ri ru re ro'],
    ['わをん','wa wo n'],['がぎぐげご','ga gi gu ge go'],['ざじずぜぞ','za ji zu ze zo'],
    ['だぢづでど','da ji zu de do'],['ばびぶべぼ','ba bi bu be bo'],['ぱぴぷぺぽ','pa pi pu pe po'],
    ['ぁぃぅぇぉゃゅょゔ','a i u e o ya yu yo vu']
  ];
  for(const [chars,rom] of rows) [...chars].forEach((c,i)=>table.set(c,rom.split(' ')[i]));
  [...'きしちにひみりぎじぢびぴ'].forEach((c,i)=>{
    const base='ky sh ch ny hy my ry gy j j by py'.split(' ')[i];
    [...'ゃゅょ'].forEach((y,j)=>table.set(c+y,base+'auo'[j]));
  });
  for (const pair of 'ふぁfa ふぃfi ふぇfe ふぉfo てぃti でぃdi しぇshe じぇje ちぇche うぃwi うぇwe うぉwo ゔぁva ゔぃvi ゔぇve ゔぉvo'.split(' ')) table.set(pair.slice(0,2),pair.slice(2));
  return value=>{
    const s=hira(value);
    let out='',double=false;
    for(let i=0;i<s.length;i++){
      if(s[i]==='っ'){double=true;continue;}
      if(s[i]==='ー'){out+='-';continue;}
      let syllable=table.get(s.slice(i,i+2));
      if(syllable)i++;
      else syllable=table.get(s[i])||s[i];
      out+=(double ? syllable[0] : '')+syllable;
      double=false;
    }
    return out;
  };
})();
const categoryTerms = (() => {
  const cache=new Map();
  return (kind,name)=>{
    const id=readingId(kind,name), reading=categoryReading(kind,name), aliases=categoryAliases(kind,name);
    const prev=cache.get(id);
    if(prev && prev.reading===reading && prev.aliases===aliases)return prev.terms;
    const words=[reading,...splitAliases(aliases)];
    const terms=new Set(words), prefixes=new Set();
    for(const word of words){
      const kana=guessReading(word), roman=romanKana(kana);
      terms.add(kana);
      prefixes.add(roman);
      prefixes.add(roman.replace(/ou/g,'o').replace(/-/g,''));
      prefixes.add(roman.replace(/sh/g,'sy').replace(/ch/g,'ty').replace(/syi/g,'si').replace(/tyi/g,'ti').replace(/tsu/g,'tu'));
    }
    // kaimono の途中の ai などを拾わないよう、ローマ字だけ前方一致。
    const entry={reading,aliases,terms:{words:[...terms].filter(Boolean).map(fold),prefixes:[...prefixes].filter(Boolean).map(fold)}};
    cache.set(id,entry);
    return entry.terms;
  };
})();
function moveCategoryInfo(kind,changes) {
  const old=state.readings;
  const next={...old}, targets=new Set(changes.values());
  for(const makeId of [readingId,aliasId]){
    for(const [from,to] of changes) {
      const src=makeId(kind,from), dst=makeId(kind,to);
      const time=Math.max(Date.now(),(old[src]?.time||0)+1,(old[dst]?.time||0)+1);
      if(old[src] && !targets.has(from)) next[src]={time,value:''};
      if(old[src] || old[dst]) next[dst]={time,value:old[src]?.value||''};
    }
  }
  state.readings=next;
}

function mergeReadings(...maps) {
  const result={};
  for (const map of maps) for(const [id,r] of Object.entries(map || {})) {
    if (!/^(?:aliases:)?(links|prompts):/.test(id) || !Number.isFinite(r?.time) || typeof r.value!=='string') continue;
    if (!result[id] || r.time>result[id].time) result[id]={time:r.time,value:r.value};
  }
  return result;
}

function searchLinks(q) {
  if (!fold(q).trim()) return [];
  return state.items
    .filter(item => !item.archived)
    .filter(item => { const v = view(item); return matchesSearch([v.title, v.by, v.desc, item.title, item.description, item.note, item.url, item.projectName, v.src], q, categoryTerms('links',item.projectName)); })
    .map(item => ({ item, score: relevanceScore([view(item).title, item.projectName, `${item.url} ${item.description || ''} ${item.note}`], q), recent: timeValue(item.lastClickedAt || item.updatedAt || item.addedAt) }))
    .sort((a, b) => b.score - a.score || b.recent - a.recent)
    .map(entry => entry.item);
}

function searchPrompts(q) {
  if (!fold(q).trim()) return [];
  return state.promptMemos
    .filter(memo => matchesSearch([memo.title, memo.body, memo.categoryName], q, categoryTerms('prompts',memo.categoryName)))
    .map(memo => ({ memo, score: relevanceScore([memo.title, memo.categoryName, memo.body], q), recent: timeValue(memo.lastCopiedAt || memo.updatedAt || memo.createdAt) }))
    .sort((a, b) => b.score - a.score || b.recent - a.recent)
    .map(entry => entry.memo);
}

/* ============ 表示の整え(保存データは変えない。計画書6章) ============ */

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^(www|m)\./, ''); } catch { return ''; }
}

const LOGIN_HOSTS = ['worksmobile.com', 'docs.google.com', 'drive.google.com', 'notion.so', 'chatgpt.com', 'aistudio.google.com'];
function isLoginHost(url) {
  const h = hostOf(url);
  return LOGIN_HOSTS.some(x => h === x || h.endsWith('.' + x));
}

// タイトルがURLのまま(=まだ情報を取得していない)かどうか
// ブロック画面は「記事タイトル/説明」として保存しない。
const SUSPICIOUS_TITLE_RE = /^(?:ログイン|Sign in|Log in|Just a moment\.{0,3}|403 Forbidden|404 Not Found|Access Denied|Attention Required|Request blocked\b|ERROR:\s*The request could not be satisfied|The request could not be satisfied)/i;
// X's JavaScript fallback is an error page, never a post body.
function isXJavascriptError(value) {
  const t = String(value || '').replace(/\s+/g, ' ').trim();
  return /^JavaScript is not available[.!]?$/i.test(t) ||
    /^(?:JavaScript is not available[.!]?\s*)?(?:We[’']ve detected that JavaScript is disabled in this browser|Please enable JavaScript or switch to a supported browser to continue using (?:x|twitter)\.com)/i.test(t);
}
function looksBlockedDescription(value) {
  const text = String(value || '').trim();
  return isXJavascriptError(text) || /^(?:Request blocked\b|The request could not be satisfied\b|We can't connect to the server\b)/i.test(text)
    && /(?:CloudFront|too much traffic|configuration error|can't connect to the server)/i.test(text.slice(0,1000));
}
function looksSuspicious(data) {
  return SUSPICIOUS_TITLE_RE.test(String(data?.title || '').trim()) ||
    looksBlockedDescription(data?.title) || looksBlockedDescription(data?.description);
}
function xGenericTitle(title, url) {
  const t = String(title || '').trim(), handle = xPostIdentity(url)?.handle || xProfileHandle(url);
  return !t || t.toLowerCase() === hostOf(url).toLowerCase() || /^https?:\/\//i.test(t) || looksSuspicious({title:t}) ||
    /^(?:X|Twitter|(?:mobile\.)?(?:x|twitter)\.com|Xの投稿|無題)(?:\s*\/\s*X)?$/i.test(t) ||
    (!!handle && t.toLowerCase() === '@' + handle.toLowerCase());
}
function xAccountTitleFallback(title, url) {
  const handle = xPostIdentity(url)?.handle;
  return handle && xGenericTitle(title, url) ? '@' + handle : title;
}
function looksPlaceholder(title, url) {
  const t = String(title || '').trim();
  return !t || t === hostOf(url) || /^https?:\/\//i.test(t) || looksSuspicious({ title:t }) ||
    (!!xPostIdentity(url) && (xGenericTitle(t,url) || /^.+\s*\(@[A-Za-z0-9_]+\)\s*on X$/i.test(t) || /^X(?:ユーザー)?の.+?さん(?:\s*\/\s*X)?$/i.test(t))) ||
    (!!myEssaysArticleRoute(url) && /^My Essays(?:\s*[|｜-]\s*thinking archive)?$/i.test(t));
}

const AI_HOSTS = ['chatgpt.com', 'chat.openai.com', 'claude.ai', 'gemini.google.com', 'aistudio.google.com', 'notebooklm.google.com', 'perplexity.ai'];
// コピーの次へ:保存済みリンクのうち、AI系ホストで最も多く開いた1件
function bestAiLink() {
  return state.items
    .filter(item => !item.archived && AI_HOSTS.includes(hostOf(item.url)))
    .sort((a, b) => Number(b.clickCount || 0) - Number(a.clickCount || 0))[0] || null;
}

const GENERIC_DESC = [/^作成した動画を友だち、家族、世界中の人たちと共有/, /^Enjoy the videos and music you love/i, /^Discover and share/i];

function recoverySearchUrl(item) {
  const title=String(item?.title||'').replace(/^【元URL未特定】\s*/,'').trim();
  const description=String(item?.description||'').trim().slice(0,3500);
  const prompt=['以下の保存記録から、元のWebページ・記事・動画のURLをWeb検索で特定してください。候補のタイトル・URL・一致する根拠を示し、特定できない場合は不明と明記してください。',title?'タイトル：'+title:'',description?'保存時の説明：'+description:''].filter(Boolean).join('\n\n');
  return 'https://chatgpt.com/?prompt='+encodeURIComponent(Array.from(prompt).map(c=>c.length===1 && /[\uD800-\uDFFF]/.test(c)?'�':c).join(''));
}
function sourceOf(url) {
  const h = hostOf(url), u = String(url);
  if (h === 'silovar-uk.github.io' && /^https:\/\/silovar-uk\.github\.io\/quicklinks\/#recovery=/.test(u)) return {src:'復元待ち',kind:'deep'};
  if (/^(?:mobile\.)?(?:x\.com|twitter\.com)$/i.test(h)) return { src: 'X', kind: 'quick' };
  if (/youtu\.?be/.test(h)) return u.includes('/shorts/') ? { src: 'ショート', kind: 'quick' } : { src: '動画', kind: 'deep' };
  if (h === 'note.com') return { src: 'note', kind: 'deep' };
  if (h === 'speakerdeck.com') return { src: 'スライド', kind: 'deep' };
  if (isLoginHost(url) || /github\.com$|^tools\./.test(h)) return { src: 'ツール', kind: 'tool' };
  return { src: '記事', kind: 'deep' };
}

// Legacy records encode the author in the automatically generated title.
function xTitleParts(title,url) {
  let handle = xPostIdentity(url)?.handle || xProfileHandle(url), name = '', m;
  title = String(title || '').trim();
  if (looksBlockedDescription(title)) title = '';
  if ((m = title.match(/^X(?:ユーザー)?の(.+?)さん(?:[:：]\s*「([\s\S]*?)」?)?(?:\s*\/\s*X)?\s*$/))) {
    name = m[1]; title = m[2] || '';
  } else if ((m = title.match(/^(.+?)\s*\(@([A-Za-z0-9_]{1,15})\)\s*on X(?::\s*"([\s\S]*?)"?)?(?:\s*\/\s*X)?\s*$/i))) {
    name = m[1]; handle = m[2]; title = m[3] || '';
  } else if ((m = title.match(/^(.+?)\s+on X:\s*"([\s\S]*?)"?\s*$/i))) {
    name = m[1]; title = m[2] || '';
    if (!handle && /^@[A-Za-z0-9_]{1,15}$/.test(name)) handle = name.slice(1);
  } else if ((m = title.match(/^Xの投稿[:：]\s*([\s\S]*)$/))) {
    title = m[1];
  } else if (xGenericTitle(title, url)) {
    title = '';
  }
  name = xDisplayName(name, handle);
  return {title,name,handle};
}
// 保存データはそのまま。表示するときだけ、Xの自動タイトルなどを整える
function view(item) {
  if (item.phrase) return {title:item.title,desc:item.description,sourceLabel:'例文',kind:'quick',src:'例文',by:''};
  let title = String(item.title || '').trim(), by = '', desc = String(item.note || visiblePageDescription(item) || '').trim(), m;
  const s = sourceOf(item.url);
  let sourceLabel = s.src;
  if (s.src === 'X') {
    const parsed = xTitleParts(title,item.url);
    title = parsed.title;
    const account = normalizeXAccount(item.xAccount,item.url);
    const {name,handle} = account || parsed;
    by = name ? name + (handle ? '(@' + handle + ')' : '') : handle ? '@' + handle : '';
    if (by) sourceLabel = 'X・' + cleanText(name || '@' + handle, 24);
    // 自分メモは本文として扱わない。本文なしでもURLから投稿者を表示する。
    const postText = xPostIdentity(item.url) ? visiblePageDescription(item) : '';
    if (postText) {
      // Auto-generated headings contain only a preview. Preserve separately edited titles.
      const auto = !title || title !== String(item.title || '').trim() ||
        cleanText(postText) === cleanText(title) || cleanText(postText,100) === cleanText(title);
      const customTitle = auto ? '' : title;
      return {title:customTitle || postText, postText, customTitle, by, ...s, sourceLabel,
        desc:String(item.note || '').trim()};
    }
    if (!title) title = visiblePageDescription(item) || by;
  } else if (s.src === '動画' || s.src === 'ショート') {
    title = title.replace(/\s*-\s*YouTube\s*$/, '');
    by = normalizeVideo(item.video,item.url)?.channel || '';
  } else if (s.src === 'note' && (m = title.match(/^(.+)[|｜]([^|｜]+)$/))) { title = m[1]; by = m[2]; }
  else if (s.src === 'スライド') title = title.replace(/\s*-\s*Speaker Deck\s*$/, '');
  if (!item.note && GENERIC_DESC.some(re => re.test(desc))) desc = '';
  const ft = fold(title).replace(/\s/g, ''), fd = fold(desc).replace(/\s/g, '');
  if (fd && ft && (fd === ft || fd.startsWith(ft.slice(0, 24)) || ft.startsWith(fd.slice(0, 24)))) desc = fd.length > ft.length + 12 ? desc : '';
  return { title: title || hostOf(item.url), by, desc, ...s, sourceLabel };
}

function agoText(days) {
  if (days < 1) return '今日';
  if (days < 2) return '昨日';
  if (days < 60) return `${days}日前`;
  if (days < 365) return `${Math.floor(days / 30)}か月前`;
  return `${Math.floor(days / 365)}年前`;
}

function ageDays(item) { return Math.max(0, Math.floor((Date.now() - timeValue(item.addedAt)) / DAY)); }

// memは束のmem対応表({id: 何か月前か})。渡されなければ「ちょうど◯か月前の今日」は出さない
function reasonOf(item, mem) {
  const k = mem && mem[item.id];
  if (k) return { text: k === 12 ? 'ちょうど1年前の今日に保存' : `ちょうど${k}か月前の今日に保存`, hot: true };
  const c = Number(item.clickCount || 0);
  return { text: `${agoText(ageDays(item))}に保存・${c ? `${c}回開いた` : 'まだ開いていない'}`, hot: false };
}

/* ============ めくる束(計画書5章) ============ */

function dayKey(t = Date.now()) {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function hashStr(s) {
  let h = 2166136261;
  for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// シード付きの疑似乱数(同じシードなら同じ値。カードごとの固定乱数に使う)
function rngFromSeed(seed) {
  return () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// 端末だけの束の位置・見せた時刻(同期しない。save()を経由しない)。
// decks[key] = { order:[id...], pos } の形で並びそのものを覚えるため、
// 保存のたびに束を組み直したり、再読み込みで今日の続きが崩れたりしない。
const MK = { day: dayKey(), decks: {}, shown: {} };
(function loadMK() {
  try {
    const saved = JSON.parse(localStorage.getItem(MK_KEY) || 'null');
    if (saved && saved.day === dayKey()) { MK.decks = saved.decks || {}; MK.shown = saved.shown || {}; }
  } catch { /* 壊れていれば無視して束を作り直す */ }
})();

function saveMK() {
  try {
    const cutoff = Date.now() - 30 * DAY;
    Object.keys(MK.shown).forEach(id => { if (MK.shown[id] < cutoff) delete MK.shown[id]; });
    localStorage.setItem(MK_KEY, JSON.stringify({ day: dayKey(), decks: MK.decks, shown: MK.shown }));
  } catch { /* 保存できなくても束は動く */ }
}

function deckLinkCount(item) { return Number(item.clickCount || 0); }

function passesDrawer(item, drawer, kind) {
  if (drawer === 'UNOPENED' && deckLinkCount(item) > 0) return false;
  if (drawer === 'FAV' && !isFavorite(item)) return false;
  if (!['ALL', 'UNOPENED', 'FAV'].includes(drawer) && (item.projectName || '未分類') !== drawer) return false;
  const k = item.phrase ? 'quick' : sourceOf(item.url).kind;
  if (kind === 'quick' && k !== 'quick') return false;
  if (kind === 'deep' && k !== 'deep') return false;
  return true;
}

function deckWeight(item, t) {
  if (item.phrase) return item.phrase.rating === 'again' ? 6 : item.phrase.rating === 'known' ? 0.3 : 1;
  const age = (t - timeValue(item.addedAt)) / DAY;
  const opened = deckLinkCount(item) > 0;
  const tool = sourceOf(item.url).kind === 'tool';
  const shownAt = MK.shown[item.id];
  const shownRecently = shownAt && t - shownAt < 14 * DAY && dayKey(shownAt) !== dayKey(t);
  return (1 + Math.min(age, 180) / 45) * (opened ? 0.6 : 1.6) * (shownRecently ? 0.25 : 1) * (tool ? 0.3 : 1);
}

// 「ちょうど◯か月前の今日」:1・2・3・6・12か月前の同じ日付に保存したものを、各月1枚・合わせて3枚まで。
// 同じ日に複数あれば、日付から作った乱数で1枚選ぶ(束の並びとは別の固定シード)
function memoriesOf(pool, t) {
  const out = [];
  for (const k of [1, 2, 3, 6, 12]) {
    if (out.length >= 3) break;
    const d = new Date(t);
    d.setMonth(d.getMonth() - k);
    const dKey = dayKey(d.getTime());
    const hits = pool.filter(item => dayKey(timeValue(item.addedAt)) === dKey);
    if (hits.length) {
      const idx = Math.floor(rngFromSeed(hashStr(dayKey(t) + '|' + k))() * hits.length);
      out.push([hits[idx], k]);
    }
  }
  return out;
}

// 今日の束の並び・位置を返す。すでにあれば持っている並びをそのまま使い、
// 消えた項目だけを間引き、新規保存・同期項目は末尾に追加して現在の位置を保つ。
function deck(drawer, kind) {
  const key = `${drawer}|${kind}`;
  const t = Date.now();
  const poolIds = new Set(state.items.filter(item => !item.archived && passesDrawer(item, drawer, kind)
    && !(drawer === 'ALL' && item.phrase?.rating === 'known' && dayKey(item.phrase.ratedAt) !== dayKey(t) && t - item.phrase.ratedAt < 7 * DAY)).map(item => item.id));
  let entry = MK.decks[key];
  if (entry) {
    const filtered = entry.order.filter(id => poolIds.has(id));
    const orderedIds=new Set(entry.order);
    const added=[...poolIds].filter(id=>!orderedIds.has(id));
    if (filtered.length !== entry.order.length || added.length) {
      entry.order = [...filtered,...added];
      entry.pos = Math.min(entry.pos, Math.max(0, entry.order.length - 1));
      Object.keys(entry.mem || {}).forEach(id => { if (!poolIds.has(id)) delete entry.mem[id]; });
      saveMK();
    }
  } else {
    const pool = state.items.filter(item => poolIds.has(item.id));
    const mem = memoriesOf(pool, t);
    const memIds = new Set(mem.map(([item]) => item.id));
    const rest = pool.filter(item => !memIds.has(item.id))
      .map(item => ({ id: item.id, k: Math.pow(rngFromSeed(hashStr(dayKey(t) + '|' + key + '|' + item.id))(), 1 / deckWeight(item, t)) }))
      .sort((a, b) => b.k - a.k)
      .map(x => x.id);
    const order = [...mem.map(([item]) => item.id), ...rest];
    entry = { order, pos: 0, mem: Object.fromEntries(mem.map(([item, k]) => [item.id, k])) };
    MK.decks[key] = entry;
    saveMK();
  }
  return { key, order: entry.order, pos: entry.pos, mem: entry.mem || {} };
}

function deckSetPos(key, pos) {
  const entry = MK.decks[key];
  if (!entry) return;
  entry.pos = Math.max(0, Math.min(entry.order.length - 1, pos));
  saveMK();
}

function markShown(id) {
  if (!id) return;
  MK.shown[id] = Date.now();
  saveMK();
}

// 削除:束は組み直さず、その1枚だけを抜く(位置を保つ)。deckKeyの束にidがあれば一緒に間引く
function letGoLink(id, deckKey) {
  const idx = state.items.findIndex(item => item.id === id);
  if (idx < 0) return null;
  const [item] = state.items.splice(idx, 1);
  window.QuickLinksSync?.recordDeletion('links',item.id);
  state.projects = normalizeProjects(state.projects, state.items);
  let deckSnapshot = null;
  const entry = MK.decks[deckKey];
  if (entry) {
    const at = entry.order.indexOf(id);
    if (at >= 0) {
      entry.order.splice(at, 1);
      const prevPos = entry.pos;
      entry.pos = Math.min(entry.pos, Math.max(0, entry.order.length - 1));
      deckSnapshot = { deckKey, at, prevPos };
    }
  }
  save();
  saveMK();
  return { item, index: idx, deck: deckSnapshot };
}

// letGoLink()の巻き戻し。同じ場所・同じ束の位置へ戻す
function restoreLetGo(snapshot) {
  if (!snapshot) return;
  const index = Math.min(Math.max(snapshot.index, 0), state.items.length);
  // A published tombstone may still exist on another device. Restore as a fresh record.
  if(window.QuickLinksSync?.getMeta().enabled) snapshot.item={...snapshot.item,id:uid('link'),updatedAt:new Date().toISOString()};
  state.items.splice(index, 0, snapshot.item);
  state.projects = normalizeProjects(state.projects, state.items);
  if (snapshot.deck) {
    const entry = MK.decks[snapshot.deck.deckKey];
    if (entry) {
      entry.order.splice(Math.min(snapshot.deck.at, entry.order.length), 0, snapshot.item.id);
      entry.pos = snapshot.deck.prevPos;
    }
  }
  save();
  saveMK();
}

/* ============ 保存(URL周り)。quick-add.js を移した ============ */

function extractFirstUrl(text) {
  const value = String(text || '').trim();
  if (!value) return '';
  const httpMatch = value.match(/https?:\/\/[^\s<>'"（）()\[\]{}]+/i);
  if (httpMatch) return httpMatch[0].replace(/[.,;:!?、。]+$/, '');
  const wwwMatch = value.match(/www\.[^\s<>'"（）()\[\]{}]+/i);
  if (wwwMatch) return `https://${wwwMatch[0].replace(/[.,;:!?、。]+$/, '')}`;
  return '';
}

function normalizeQuickUrl(value) {
  let raw = String(value || '').trim();
  if (!raw) throw new Error('URLを入力してください');
  raw = extractFirstUrl(raw) || raw;
  if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
  const parsed = new URL(raw);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('http / https のURLを入力してください');
  // ChatGPT経由で付く紹介元パラメータだけ除去し、ほかのクエリは維持する。
  for (const [key, value] of [...parsed.searchParams]) {
    if (key === 'utm_source' && value === 'chatgpt.com') parsed.searchParams.delete(key, value);
  }
  return parsed.href;
}

function exactInputUrl(value) {
  const raw = String(value || '').trim();
  if (!raw || /\s/.test(raw) || !/^(https?:\/\/|www\.)/i.test(raw)) return '';
  try { return normalizeQuickUrl(raw); }
  catch { return ''; }
}

function canonicalUrl(value) {
  try {
    const url = new URL(normalizeQuickUrl(value));
    // Hash-router paths identify separate pages; ordinary in-page anchors do not.
    const videoId = youtubeVideoId(url.href);
    if (videoId) return 'https://www.youtube.com/watch?v=' + videoId;
    const article = myEssaysArticleRoute(url.href);
    if (article) { url.pathname = '/myessays/'; url.hash = '#/essay/' + encodeURIComponent(article.id) + '?lang=' + article.lang; }
    else if (!(url.origin==='https://silovar-uk.github.io' && url.pathname==='/quicklinks/' && url.hash.startsWith('#recovery=')) && !/^#(?:!\/|\/)/.test(url.hash)) url.hash = '';
    return url.href;
  } catch { return ''; }
}

function findDuplicate(url) {
  const key = canonicalUrl(url);
  if (!key) return null;
  return state.items.find(item => !item.phrase && canonicalUrl(item.url) === key) || null;
}

function cleanText(value, max = 0) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return max > 0 && text.length > max ? `${text.slice(0, max)}…` : text;
}

function safeHttpUrl(value) {
  try { const url = new URL(String(value || '')); return ['http:', 'https:'].includes(url.protocol) ? url.href : ''; }
  catch { return ''; }
}

const DIRECT_FETCH_TIMEOUT = 6500;
const RESOLVER_TIMEOUT = 9000;
const MICROLINK_TIMEOUT = 9000;
const METADATA_RESOLVER_ENDPOINT = 'https://quicklinks-sync.silovar-uk.workers.dev/v1/metadata';
const MICROLINK_ENDPOINT = 'https://api.microlink.io/';
const X_OEMBED_ENDPOINT = 'https://publish.x.com/oembed';
const X_PUBLIC_POST_ENDPOINT = 'https://api.fxtwitter.com/';
const READER_ENDPOINT = 'https://r.jina.ai/';
const READER_TIMEOUT = 16000;
let readerBlockedUntil = 0;
let resolverUnavailableUntil = 0;

function meta(doc, selectors) {
  for (const selector of selectors) {
    const el = doc.querySelector(selector);
    const value = el?.getAttribute('content') || el?.textContent || '';
    if (String(value).trim()) return String(value).trim();
  }
  return '';
}

// 取得の中止は、呼び出し側(ui.js)が持つ AbortController の signal をそのまま渡す。window.fetch は差し替えない
async function withTimeoutSignal(ms, signal, run) {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, ms);
  const onAbort = () => controller.abort();
  if (signal) { if (signal.aborted) controller.abort(); else signal.addEventListener('abort', onAbort); }
  try {
    return await run(controller.signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    if (!error.code) error.code = timedOut ? 'timeout' : 'network';
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

function youtubeNoise(value) {
  const t=String(value||'').replace(/[’‘]/g,"'").replace(/\s+/g,' ').trim();
  return /(?:videos you watch may be added to (?:the )?tv[' ]s watch history|influence tv recommendations|to avoid this, cancel and sign in to youtube|sign in to confirm (?:that )?you[' ]re not a bot|before you continue to youtube|動画の視聴履歴がテレビ|テレビの視聴履歴に追加|テレビのおすすめ動画に影響|ログインして.*ロボットではない|enjoy the videos and music you love|作成した動画を友だち、家族、世界中の人たちと共有)/i.test(t) || /^(?:sign in|log in|watch later|share|copy link|play video|ログイン|後で見る|共有|リンクをコピー|動画を再生)[.!。]?\s*$/i.test(t);
}

function parseDurationSeconds(value) {
  if (typeof value==='number') return Number.isFinite(value)&&value>0&&value<=604800?Math.floor(value):null;
  const m=String(value||'').match(/^P(?:(\d+)D)?T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if(!m)return null;
  const n=Number(m[1]||0)*86400+Number(m[2]||0)*3600+Number(m[3]||0)*60+Number(m[4]||0);
  return n>0&&n<=604800?n:null;
}

function normalizeVideo(value, url) {
  const id = youtubeVideoId(url);
  if (!id || !value || value.id !== id) return null;
  const stamp = Date.parse(value.fetchedAt || '');
  if (!Number.isFinite(stamp) || stamp + 30*86400000 <= Date.now()) return null;
  let thumbnailUrl = '';
  try { const u=new URL(value.thumbnailUrl); if(u.protocol==='https:' && /(?:^|\.)(?:ytimg\.com|youtube\.com)$/.test(u.hostname)) thumbnailUrl=u.href; } catch {}
  const durationSeconds = parseDurationSeconds(value.durationSeconds);
  const channel = cleanText(value.channel,160);
  const publishedAt = Number.isFinite(Date.parse(value.publishedAt||'')) ? String(value.publishedAt).slice(0,32) : null;
  const chapters=(Array.isArray(value.chapters)?value.chapters:[]).filter(c=>Number.isInteger(c?.seconds)&&c.seconds>=0&&(!durationSeconds||c.seconds<durationSeconds)&&typeof c.title==='string'&&c.title.trim()).slice(0,40).map(c=>({seconds:c.seconds,title:cleanText(c.title,160)}));
  return {id,channel,thumbnailUrl,durationSeconds,publishedAt,chapters,source:cleanText(value.source,60),fetchedAt:new Date(stamp).toISOString()};
}
function mergeVideoMetadata(previous,incoming,url) {
  const a=normalizeVideo(previous,url), b=normalizeVideo(incoming,url);
  if(!b)return a;
  if(!a)return b;
  // Do not extend the freshness of older fields using a partial fetch.
  if(a.source==='youtube-api' && b.source!=='youtube-api')return a;
  return b.durationSeconds || !a.durationSeconds ? b : a;
}
function hasVideoDetails(value,url) {
  const v=normalizeVideo(value,url);
  return !!(v && (v.channel || v.durationSeconds || v.thumbnailUrl));
}
function needsVideoRepair(item) {
  return !!youtubeVideoId(item.url) && !normalizeVideo(item.video,item.url);
}
function formatVideoDuration(value) {
  const seconds=parseDurationSeconds(value);
  if(!seconds)return '';
  const h=Math.floor(seconds/3600), m=Math.floor(seconds%3600/60), s=seconds%60;
  return h ? h+':'+String(m).padStart(2,'0')+':'+String(s).padStart(2,'0') : m+':'+String(s).padStart(2,'0');
}
function visiblePageDescription(item) {
  const desc=normalizeFetchedDescription(item.url,item.description);
  return desc && (isVerifiedXPostDescription(item) || !needsDescriptionRepair(desc,item.title)) ? desc : '';
}
function descriptionNoise(value) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  if (!text || youtubeNoise(text) || looksBlockedDescription(text)) return true;
  if (/^(?:シェア|この記事を(?:シェア|共有)|共有する|SNSで共有|関連記事|おすすめ記事|目次|パンくず|メニュー|ページトップ|ホーム(?:\s*[|｜>›»]|$)|プライバシーポリシー|クッキー設定|公開日[:：]|更新日[:：]|share(?:\s+(?:this|on|via|article|page)|\s*[:：]|$)|related articles|navigation|cookie settings|all rights reserved)/i.test(text)) return true;
  if (/^(?:\[[^\]]*\]\s*\([^)]*\)\s*|https?:\/\/\S+\s*)+$/i.test(text)) return true;
  if (/^(?:\s|[.,:：・…\-–—|｜#*()[\]<>])+$/u.test(text)) return true;
  return /(?:https?:\/\/\S+\s*){3,}/i.test(text) && text.replace(/https?:\/\/\S+/gi,'').trim().length < 45;
}

function descriptionScore(value, title = '') {
  if (descriptionNoise(value)) return 0;
  const text = String(value).trim();
  if (title && text.replace(/\s/g,'') === String(title).replace(/\s/g,'')) return 1;
  if (/^(?:公式サイト(?:です)?[。.]?|公式ホームページ(?:です)?[。.]?|official (?:website|site)[.]?)$/i.test(text)) return 1;
  return 20 + Math.min(40, Math.floor(text.length / 4)) + (/[。！？.!?]/.test(text) ? 8 : 0) + (/\d/.test(text) ? 4 : 0) - (/\]\s*\(https?:\/\//i.test(text) ? 15 : 0);
}

function chooseDescription(candidates, title = '') {
  let best = '', score = 0;
  for (const candidate of candidates) {
    const next = String(candidate || '').trim();
    const rank = descriptionScore(next,title);
    if (rank > score) { best = next; score = rank; }
  }
  return best;
}

function needsDescriptionRepair(value, title = '') {
  return descriptionScore(value,title) < 10 || looksBlockedDescription(value);
}

function normalizeFetchedDescription(url, value) {
  if (xPostIdentity(url)) {
    const body = String(value || '').replace(/\r\n?/g, '\n').trim();
    return looksBlockedDescription(body) ? '' : body;
  }
  const description = cleanText(value, 1000);
  const source = sourceOf(url);
  if ((source.src === '動画' || source.src === 'ショート') && GENERIC_DESC.some(re => re.test(description))) return '';
  return descriptionNoise(description) ? '' : description;
}

function mergeFetchedMetadata(base, incoming, fallbackUrl) {
  const nextUrl = safeHttpUrl(incoming?.url) || base?.url || fallbackUrl;
  const title = cleanText(incoming?.title, 240);
  const description = normalizeFetchedDescription(nextUrl, incoming?.description);
  const previousDescription = normalizeFetchedDescription(nextUrl, base?.description);
  const useIncoming = descriptionScore(description, title || base?.title) > descriptionScore(previousDescription, base?.title || title);
  let domain = incoming?.domain || '';
  try { if (!domain) domain = new URL(nextUrl).hostname.replace(/^www\./i, ''); } catch { domain = ''; }
  return {
    url: nextUrl,
    title: (xPostIdentity(fallbackUrl) && looksPlaceholder(base?.title, fallbackUrl) ? title || base?.title : base?.title || title),
    domain: base?.domain || domain,
    description: useIncoming ? description : previousDescription,
    source: [base?.source, incoming?.source].filter(Boolean).join('+') || 'unknown',
    provider: incoming?.provider || base?.provider || '',
    descriptionSource: useIncoming ? (incoming?.descriptionSource || incoming?.source || '') : (base?.descriptionSource || ''),
    confidence: useIncoming ? (incoming?.confidence || '') : (base?.confidence || ''),
    video: mergeVideoMetadata(base?.video,incoming?.video,fallbackUrl || nextUrl)
  };
}

function hasMetadata(data) {
  return !!(String(data?.title || '').trim() || String(data?.description || '').trim());
}

function isVerifiedXPostDescription(item) {
  return !!(xPostIdentity(item?.url) && /^(?:x-oembed-post|x-fxtwitter-post)$/.test(item?.descriptionSource || '') &&
    normalizeFetchedDescription(item.url, item.description) && !looksSuspicious({description:item.description}));
}
function needsLinkDescriptionRepair(item) {
  if (item?.phrase) return false;
  if (xPostIdentity(item?.url)) return !isVerifiedXPostDescription(item);
  return needsDescriptionRepair(item?.description, item?.title);
}
function hasCompleteMetadata(data) {
  return !!(String(data?.title || '').trim() && (isVerifiedXPostDescription(data) || !needsDescriptionRepair(data?.description, data?.title)));
}

// 完全取得したページだけを7日間再利用。キャッシュはこの端末だけに保存し、同期対象にはしない。
const METADATA_CACHE_KEY = 'quick-links-metadata-cache-v4';
const METADATA_CACHE_TTL = 7 * DAY;
let pageMetadataCache = {};
try {
  const stored = JSON.parse(localStorage.getItem(METADATA_CACHE_KEY) || '{}');
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) pageMetadataCache = stored;
} catch { /* 保存済みキャッシュの破損は取得動作を妨げない */ }

function readPageMetadataCache(url) {
  const entry = pageMetadataCache[url];
  if (!entry || timeValue(entry.savedAt) + METADATA_CACHE_TTL <= Date.now() || !hasCompleteMetadata(entry.data) || looksSuspicious(entry.data)) return null;
  // Older X cache entries may contain a generic title/preview. Only reuse
  // verified post text with a content-based title for this public post.
  if (xPostIdentity(url) && (!isVerifiedXPostDescription(entry.data) || looksPlaceholder(entry.data.title,url))) return null;
  return entry.data;
}

function writePageMetadataCache(url, data) {
  if (!hasCompleteMetadata(data) || looksSuspicious(data)) return;
  pageMetadataCache[url] = { data, savedAt: new Date().toISOString() };
  const now = Date.now();
  pageMetadataCache = Object.fromEntries(Object.entries(pageMetadataCache)
    .filter(([, entry]) => timeValue(entry?.savedAt) + METADATA_CACHE_TTL > now && hasCompleteMetadata(entry?.data))
    .sort((a, b) => timeValue(b[1].savedAt) - timeValue(a[1].savedAt))
    .slice(0, 150));
  try { localStorage.setItem(METADATA_CACHE_KEY, JSON.stringify(pageMetadataCache)); }
  catch { /* キャッシュが書けなくても保存・取得は使える */ }
}

function metadataFetchResult(data, reason = null) {
  const status = hasCompleteMetadata(data) ? 'complete' : hasMetadata(data) ? 'partial' : 'unavailable';
  return status === 'unavailable'
    ? { ok: false, status, reason: reason || 'network' }
    : { ok: true, status, data, reason };
}

function youtubeVideoId(value) {
  try {
    const u = new URL(String(value || ''));
    const h = u.hostname.replace(/^www\./i, '').toLowerCase();
    let id = '';
    if (h === 'youtu.be') {
      id = u.pathname.split('/').filter(Boolean)[0] || '';
    } else if (h === 'youtube.com' || h.endsWith('.youtube.com')) {
      if (u.pathname === '/watch') id = u.searchParams.get('v') || '';
      else {
        const m = u.pathname.match(/^\/(?:shorts|live|embed)\/([^/?#]+)/i);
        id = m?.[1] || '';
      }
    }
    return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : '';
  } catch {
    return '';
  }
}

function youtubeCanonicalUrl(value) {
  const id = youtubeVideoId(value);
  return id ? `https://www.youtube.com/watch?v=${id}` : String(value || '');
}

async function fetchYouTubeOEmbedMetadata(url, { signal } = {}) {
  const videoId = youtubeVideoId(url);
  if (!videoId) throw new Error('YouTube動画URLではありません');
  return withTimeoutSignal(5000, signal, async innerSignal => {
    const endpoint = new URL('https://www.youtube.com/oembed');
    endpoint.searchParams.set('url', `https://www.youtube.com/watch?v=${videoId}`);
    endpoint.searchParams.set('format', 'json');
    const response = await fetch(endpoint.href, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/json' },
      signal: innerSignal
    });
    if (!response.ok) throw new Error('YouTube oEmbed HTTP ' + response.status);
    const payload = await response.json();
    const title = cleanText(payload?.title, 240);
    if (!title) throw new Error('YouTubeタイトルを取得できませんでした');
    return {
      url: youtubeCanonicalUrl(url),
      title,
      domain: 'youtube.com',
      description: '',
      source: 'youtube-oembed',
      provider: 'YouTube',
      author: cleanText(payload?.author_name, 160),
      video: { id:videoId, channel:cleanText(payload?.author_name,160), thumbnailUrl:payload?.thumbnail_url || '', source:'youtube-oembed', fetchedAt:new Date().toISOString() }
    };
  });
}

async function fetchNoembedMetadata(url, { signal } = {}) {
  const canonical = youtubeCanonicalUrl(url);
  if (!youtubeVideoId(canonical)) throw new Error('YouTube動画URLではありません');
  return withTimeoutSignal(5500, signal, async innerSignal => {
    const endpoint = new URL('https://noembed.com/embed');
    endpoint.searchParams.set('url', canonical);
    const response = await fetch(endpoint.href, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      signal: innerSignal
    });
    if (!response.ok) throw new Error('Noembed HTTP ' + response.status);
    const payload = await response.json();
    const title = cleanText(payload?.title, 240);
    if (!title || payload?.error) throw new Error(payload?.error || 'Noembedでタイトルを取得できませんでした');
    return {
      url: canonical,
      title,
      domain: 'youtube.com',
      description: '',
      source: 'noembed',
      provider: String(payload?.provider_name || 'YouTube'),
      author: cleanText(payload?.author_name, 160),
      video: {id:youtubeVideoId(canonical),channel:cleanText(payload?.author_name,160),thumbnailUrl:payload?.thumbnail_url || '',source:'noembed',fetchedAt:new Date().toISOString()}
    };
  });
}

// Jina Reader は無料キー無しで公開ページをMarkdown化できる。フロントからのCORSを稼働確認済み。
// 機密URLを第三者へ送らないよう、セッション等を含むクエリや内向きホストは除外。
function isSafePublicReaderUrl(value) {
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return false;
    if (isLoginHost(url.href) || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (/^(?:127|10|0|192\.168|169\.254)\./.test(host) || /^172\.(?:1[6-9]|2[0-9]|3[01])\./.test(host)) return false;
    for (const key of url.searchParams.keys()) {
      if (/(?:token|access_key|api_key|auth|session|password|signature|signed|oauth|secret|credential)/i.test(key)) return false;
    }
    return true;
  } catch { return false; }
}

// Use only the public post identity; never send share/query parameters to the embed API.
function xPostIdentity(value) {
  try {
    const u = new URL(String(value || ''));
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password ||
        !/^(?:(?:www|m|mobile)\.)?(?:x\.com|twitter\.com)$/i.test(u.hostname)) return null;
    const match = u.pathname.match(/^\/(?:i\/(?:web\/)?status|([A-Za-z0-9_]{1,15})\/status)\/(\d+)(?:\/(?:photo|video)\/\d+)?\/?$/i);
    if (!match) return null;
    const handle = match[1] || '';
    return { id: match[2], handle, url: 'https://x.com/' + (handle ? handle + '/status/' : 'i/web/status/') + match[2] };
  } catch { return null; }
}

// Profile URLs in verified API responses (and saved profile links) can
// recover the account identity when the post permalink uses /i/web/status.
function xProfileHandle(value) {
  try {
    const u = new URL(String(value || ''));
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password ||
        !/^(?:(?:www|m|mobile)\.)?(?:x\.com|twitter\.com)$/i.test(u.hostname)) return '';
    const handle = u.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/?$/)?.[1] || '';
    return /^(?:home|explore|i|search|notifications|messages|settings|compose|intent|share|login|logout|about|privacy|tos|help|download|hashtag)$/i.test(handle) ? '' : handle;
  } catch { return ''; }
}
function xDisplayName(value, handle) {
  const name = cleanText(value, 100);
  return /^(?:X|Twitter|Xの投稿|(?:x|twitter)\.com)$/i.test(name) ||
    (handle && name.toLowerCase() === '@' + handle.toLowerCase()) ? '' : name;
}

// The account is independent from an editable title, and bound to its post ID.
function normalizeXAccount(value,url) {
  const post = xPostIdentity(url);
  if (!post || !value || String(value.postId || '') !== post.id) return null;
  const handle = /^[A-Za-z0-9_]{1,15}$/.test(value.handle || '') ? value.handle : '';
  const name = xDisplayName(value.name,handle);
  if (!name && !handle) return null;
  return {postId:post.id,name,handle,fetchedAt:Number.isFinite(Date.parse(value.fetchedAt || '')) ? new Date(value.fetchedAt).toISOString() : null};
}
function xAccountForItem(item) {
  const post=xPostIdentity(item?.url);
  if (!post) return null;
  const saved=normalizeXAccount(item.xAccount,item.url);
  if(saved) return saved;
  const {name,handle}=xTitleParts(item.title,item.url);
  return normalizeXAccount({postId:post.id,name,handle},item.url);
}
function mergeXAccount(previous,incoming,url) {
  const old=normalizeXAccount(previous,url), next=normalizeXAccount(incoming,url);
  if (!next) return old;
  if (old?.fetchedAt && (!next.fetchedAt || Date.parse(old.fetchedAt) > Date.parse(next.fetchedAt))) return old;
  // A handle-only or partial response is not evidence that the display name vanished.
  return {...next,name:next.name || old?.name || '',handle:next.handle || old?.handle || ''};
}
function xAccountFromMetadata(data,url) {
  if (!isVerifiedXPostDescription(data) || xPostIdentity(data.url)?.id !== xPostIdentity(url)?.id) return null;
  return normalizeXAccount(data.xAccount,url) || xAccountForItem(data);
}
function xAccountLabel(account) {
  if (!account) return '';
  return account.name ? account.name + (account.handle ? '(@'+account.handle+')' : '') : account.handle ? '@'+account.handle : '';
}
function sameXAccount(a,b) {
  return (a?.postId || '') === (b?.postId || '') && (a?.name || '') === (b?.name || '') && (a?.handle || '') === (b?.handle || '');
}

function makeXPostMetadata(originalUrl, returned, name, text, source) {
  const post = xPostIdentity(originalUrl);
  if (!post || !returned || returned.id !== post.id) return null;
  const description = normalizeFetchedDescription(originalUrl, text);
  if (!description || looksBlockedDescription(description)) return null;
  const handle = returned.handle || post.handle;
  const author = xDisplayName(name, handle);
  const preview = cleanText(description, 100);
  const title = author && handle ? author + ' (@' + handle + ') on X: "' + preview + '"' :
    (author || handle) ? (author || '@' + handle) + ' on X: "' + preview + '"' : 'Xの投稿: ' + preview;
  return { url: originalUrl, title, description, domain: 'x.com', source,
    xAccount: normalizeXAccount({postId:post.id,name:author,handle,fetchedAt:new Date().toISOString()},originalUrl),
    provider: source === 'x-oembed' ? 'X Publish' : 'FxEmbed', descriptionSource: source + '-post', confidence: 'high' };
}

function parseXEmbedMetadata(payload, originalUrl) {
  const post = xPostIdentity(originalUrl);
  const returned = xPostIdentity(payload?.url);
  if (!post || !returned || returned.id !== post.id || typeof payload?.html !== 'string') return null;
  // Parse as an inert document; never render the third-party HTML or run widget scripts.
  const doc = new DOMParser().parseFromString(payload.html, 'text/html');
  const body = doc.querySelector('blockquote.twitter-tweet p');
  if (!body) return null;
  for (const br of body.querySelectorAll('br')) br.replaceWith('\n');
  // Pure media references are not the post text, but ordinary links remain.
  for (const a of body.querySelectorAll('a')) {
    if (/^pic\.twitter\.com\/\S+$/i.test(String(a.textContent || '').trim())) a.remove();
  }
  return makeXPostMetadata(originalUrl, {...returned, handle: xProfileHandle(payload.author_url) || returned.handle}, payload.author_name, body.textContent, 'x-oembed');
}

async function fetchXEmbedMetadata(url, { signal, force = false } = {}) {
  const post = xPostIdentity(url);
  if (!post) return null;
  return withTimeoutSignal(RESOLVER_TIMEOUT, signal, async innerSignal => {
    const endpoint = new URL(X_OEMBED_ENDPOINT);
    endpoint.searchParams.set('url', post.url);
    endpoint.searchParams.set('omit_script', 'true');
    endpoint.searchParams.set('hide_thread', 'true');
    const response = await fetch(endpoint.href, { method: 'GET', credentials: 'omit',
      cache: force ? 'no-store' : 'default', referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' }, signal: innerSignal });
    if (!response.ok) throw new Error('X oEmbed HTTP ' + response.status);
    const data = parseXEmbedMetadata(await response.json(), url);
    if (!data) throw new Error('x_post_metadata_not_found');
    return data;
  });
}

function parseXPublicPostMetadata(payload, originalUrl) {
  const post = xPostIdentity(originalUrl);
  const tweet = payload?.tweet || payload?.status;
  const returned = xPostIdentity(tweet?.url);
  // Never substitute another post, an error, or a protected account's content.
  if (Number(payload?.code) !== 200 || !post || !returned || String(tweet?.id) !== post.id ||
      returned.id !== post.id || tweet?.author?.protected === true || typeof tweet?.text !== 'string') return null;
  const handle = /^[A-Za-z0-9_]{1,15}$/.test(tweet.author?.screen_name || '') ? tweet.author.screen_name : returned.handle;
  return makeXPostMetadata(originalUrl, {...returned, handle}, tweet.author?.name, tweet.text, 'x-fxtwitter');
}

async function fetchXPublicPostMetadata(url, {signal, force = false} = {}) {
  const post = xPostIdentity(url);
  if (!post) return null;
  return withTimeoutSignal(RESOLVER_TIMEOUT, signal, async innerSignal => {
    const endpoint = new URL((post.handle || 'i') + '/status/' + post.id, X_PUBLIC_POST_ENDPOINT);
    const response = await fetch(endpoint.href, {method:'GET', credentials:'omit',
      cache:force?'no-store':'default', referrerPolicy:'no-referrer', headers:{Accept:'application/json'}, signal:innerSignal});
    if (!response.ok) throw new Error('X public post HTTP ' + response.status);
    const data = parseXPublicPostMetadata(await response.json(), url);
    if (!data) throw new Error('x_post_metadata_not_found');
    return data;
  });
}

// For a deliberate refresh, try the public JSON author record first, rather
// than an old cached embed. If a provider has text but no name, try the other.
async function fetchXPostMetadata(url, {signal,force=false} = {}) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort',abort,{once:true});
  const primary = force ? fetchXPublicPostMetadata : fetchXEmbedMetadata;
  const secondary = force ? fetchXEmbedMetadata : fetchXPublicPostMetadata;
  const options={signal:controller.signal,force};
  let timer, beginFallback, started = false, partial=null;
  const accept = data => {
    if (data?.xAccount?.name) return data;
    if (data) partial=partial || data;
    beginFallback();
    throw Error('x_author_name_missing');
  };
  const fallback = new Promise((resolve,reject) => {
    beginFallback = () => {
      if (started) return;
      started = true;
      secondary(url,options).then(accept).then(resolve,reject);
    };
    timer = setTimeout(beginFallback,force ? 1500 : 700);
  });
  const first = primary(url,options).then(accept).catch(error => {
    beginFallback();
    throw error;
  });
  try {
    return await Promise.any([first,fallback]);
  } catch (error) {
    if (partial && !signal?.aborted) return partial;
    throw error;
  } finally {
    clearTimeout(timer);
    abort();
    signal?.removeEventListener('abort',abort);
  }
}

function parseReaderMetadata(text, fallbackUrl) {
  const raw = String(text || '').slice(0, 150000);
  if (!raw || /^(?:error|request failed|internal server error|access denied)\b/i.test(raw.trim())) return null;
  const firstPage = raw.slice(0, 4000);
  // Reader が CloudFront のブロック画面をMarkdown化して返す場合がある。
  if (/^Title:\s*(?:Request blocked\b|ERROR:\s*The request could not be satisfied|The request could not be satisfied)/im.test(firstPage) ||
      (/(?:^|\n)(?:Request blocked\.?|The request could not be satisfied)(?:\s|$)/im.test(firstPage) &&
       /(?:CloudFront|We can't connect to the server|too much traffic|configuration error)/i.test(firstPage))) return null;
  const titleMatch = raw.match(/^Title:\s*(.+)$/im);
  const title = cleanText(titleMatch?.[1] || '', 240);
  let body = raw.split(/\nMarkdown Content:\s*\n/i)[1] || '';
  if (!body) body = raw.split(/\nContent:\s*\n/i)[1] || '';
  if (isXJavascriptError(title) || isXJavascriptError(body)) return null;
  const urlObj = new URL(fallbackUrl);
  const isXPost = /^(?:www\.)?(?:x\.com|twitter\.com)$/i.test(urlObj.hostname)
    && /\/status\/[0-9]+/.test(urlObj.pathname);
  // X は先頭にログイン誘導が混じるため、公開投稿の見出しから投稿本文を拾う。
  const xPost = isXPost
    ? cleanText(body.match(/^#\s+.+?\s+on X:\s*["“](.+)["”]\s*$/mi)?.[1] || '', 550)
    : '';
  const paragraphs = body.split(/\n\s*\n+/).map(block => {
    const links = (block.match(/\[[^\]]*\]\([^)]+\)/g) || []).length;
    if (/^\s*#{1,6}\s+[^\n]+\s*$/.test(block)) return { plain: '', links };
    const plain = cleanText(block
      .replace(/^#{1,6}\s+/gm, '')
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]*)\]\([^)]+\)/g, '$1')
      .replace(/<[^>]+>/g, '')
      .replace(/^[>*\-•]+\s*/gm, ''), 900);
    return { plain, links };
  }).filter(({ plain, links }) => plain.length >= 45
    && links <= 2
    && !descriptionNoise(plain)
    && !/^(?:navigation|目次|menu|cookie|privacy policy|sign in|log in|sign up|login|関連記事|おすすめ記事|著作権|ホーム|all rights reserved)/i.test(plain)
    && !/^(?:https?:\/\/|\|)/.test(plain));
  const description = cleanText(xPost || chooseDescription(paragraphs.slice(0, 4).map(p => p.plain), title), 550);
  if ((!title && !description) || looksSuspicious({ title, description })) return null;
  return {
    url: fallbackUrl, title, description, domain: hostOf(fallbackUrl),
    source: 'jina-reader', provider: 'Jina Reader',
    descriptionSource: description ? (xPost ? 'reader-post' : 'reader-body') : 'none',
    confidence: description ? 'medium' : 'low'
  };
}

async function fetchReaderMetadata(url, { signal } = {}) {
  if (!isSafePublicReaderUrl(url)) throw Object.assign(new Error('reader_skipped_sensitive'), { code: 'private' });
  if (Date.now() < readerBlockedUntil) throw Object.assign(new Error('reader_cooldown'), { code: 'reader_rate' });
  return withTimeoutSignal(READER_TIMEOUT, signal, async innerSignal => {
    const endpoint = READER_ENDPOINT + url;
    const response = await fetch(endpoint, {
      method: 'GET', mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer',
      headers: { Accept: 'text/plain' }, signal: innerSignal
    });
    if (response.status === 429) {
      readerBlockedUntil = Date.now() + 60 * 1000;
      throw Object.assign(new Error('reader_rate'), { code: 'reader_rate' });
    }
    if (!response.ok) throw new Error('Reader HTTP ' + response.status);
    const data = parseReaderMetadata(await response.text(), url);
    if (!data) throw new Error('reader_metadata_not_found');
    return data;
  });
}

// Same-origin metadata snapshots for public note articles that upstream services block.
// This works without a Worker deployment or third-party quotas; uncached articles
// continue through the normal retrieval pipeline.
function bundledNoteKey(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !/^(?:www\.)?note\.com$/i.test(url.hostname)) return '';
    return url.pathname.match(/^\/[^/]+\/n\/(n[0-9a-f]{10,20})\/?$/i)?.[1] || '';
  } catch { return ''; }
}

async function fetchBundledNoteMetadata(url, { signal } = {}) {
  const key = bundledNoteKey(url);
  if (!key) return null;
  return withTimeoutSignal(2500, signal, async innerSignal => {
    const response = await fetch('./metadata-cache/' + key + '.json', {
      method: 'GET', credentials: 'omit', cache: 'no-store',
      referrerPolicy: 'no-referrer', signal: innerSignal
    });
    if (!response.ok) return null;
    const data = await response.json();
    if (data?.key !== key || !data?.title || !data?.description) return null;
    return {
      url, title: cleanText(data.title, 240), description: cleanText(data.description, 1000),
      domain: hostOf(url), provider: 'note', source: 'verified-note-cache',
      descriptionSource: String(data.descriptionSource || 'verified-note-cache'),
      confidence: 'high'
    };
  });
}

async function fetchResolverMetadata(url, { signal } = {}) {
  if (Date.now() < resolverUnavailableUntil) throw new Error('resolver_not_deployed');
  return withTimeoutSignal(RESOLVER_TIMEOUT, signal, async innerSignal => {
    const endpoint = new URL(METADATA_RESOLVER_ENDPOINT);
    endpoint.searchParams.set('url', url);
    const response = await fetch(endpoint.href, {
      method: 'GET',
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
      headers: { Accept: 'application/json' },
      signal: innerSignal
    });
    if (response.status === 404 && !(response.headers.get('content-type') || '').includes('application/json')) {
      // 404 + text/plain = デプロイ中のWorkerにメタデータ用ルートがない。
      // URL固有の404(JSON)とは区別し、連続して待たせない。
      resolverUnavailableUntil = Date.now() + 15 * 60 * 1000;
      throw new Error('resolver_not_deployed');
    }
    if (!response.ok) throw new Error('resolver HTTP ' + response.status);
    const payload = await response.json();
    if (payload?.status !== 'success' || !payload?.data) throw new Error(payload?.error || 'ページ情報を取得できませんでした');
    const data = payload.data;
    if (looksSuspicious(data)) throw new Error('resolver_blocked_page');
    const finalUrl = safeHttpUrl(data.url) || url;
    let domain = '';
    try { domain = new URL(finalUrl).hostname.replace(/^www\./i, ''); } catch { domain = hostOf(url); }
    return {
      url: finalUrl,
      title: cleanText(data.title, 240) || domain,
      domain,
      description: normalizeFetchedDescription(finalUrl, data.description),
      source: 'resolver',
      provider: String(data.provider || ''),
      descriptionSource: String(data.descriptionSource || ''),
      confidence: String(data.confidence || ''),
      video: normalizeVideo(data.video,url)
    };
  });
}

async function fetchDirectMetadata(url, { signal } = {}) {
  return withTimeoutSignal(DIRECT_FETCH_TIMEOUT, signal, async innerSignal => {
    const response = await fetch(url, { method: 'GET', mode: 'cors', credentials: 'omit', cache: 'no-store', redirect: 'follow', referrerPolicy: 'no-referrer', signal: innerSignal });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const contentType = response.headers.get('content-type') || '';
    if (!/text\/html|application\/xhtml\+xml/i.test(contentType)) throw new Error('HTMLではありません');
    const html = await response.text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const finalUrl = response.url || url;
    const domain = new URL(finalUrl).hostname.replace(/^www\./i, '');
    return {
      url: finalUrl,
      title: cleanText(meta(doc, ['meta[property="og:title"]', 'meta[name="twitter:title"]', 'title']), 240) || domain,
      domain,
      description: chooseDescription([
        ...['meta[name="description"]', 'meta[property="og:description"]', 'meta[name="twitter:description"]', 'meta[itemprop="description"]'].map(selector => normalizeFetchedDescription(finalUrl, meta(doc, [selector]))),
        ...Array.from(doc.querySelectorAll('article p, main p')).filter(el => !el.closest('nav, header, footer, aside, [role="navigation"]')).slice(0, 15).map(el => normalizeFetchedDescription(finalUrl, el.textContent)).filter(text => text.length >= 45).slice(0, 4)
      ], meta(doc, ['meta[property="og:title"]', 'title'])),
      source: 'direct'
    };
  });
}

async function fetchMicrolinkMetadata(url, { signal } = {}) {
  return withTimeoutSignal(MICROLINK_TIMEOUT, signal, async innerSignal => {
    const endpoint = new URL(MICROLINK_ENDPOINT);
    endpoint.searchParams.set('url', url);
    endpoint.searchParams.set('meta.title', 'true');
    endpoint.searchParams.set('meta.description', 'true');
    // normalized description が空・定型文でも、同じ1リクエスト内で本文/microdataを保険として拾う。
    // YouTube は itemprop=description、一般記事は article/main の先頭段落を優先する。
    endpoint.searchParams.set('data.quickDescription.0.selector', 'meta[itemprop="description"]');
    endpoint.searchParams.set('data.quickDescription.0.attr', 'content');
    endpoint.searchParams.set('data.quickDescription.1.selector', '[itemprop="description"]');
    endpoint.searchParams.set('data.quickDescription.1.attr', 'text');
    endpoint.searchParams.set('data.quickDescription.2.selector', 'article p');
    endpoint.searchParams.set('data.quickDescription.2.attr', 'text');
    endpoint.searchParams.set('data.quickDescription.3.selector', 'main p');
    endpoint.searchParams.set('data.quickDescription.3.attr', 'text');
    endpoint.searchParams.set('filter', 'url,title,description,quickDescription');
    const response = await fetch(endpoint.href, { method: 'GET', credentials: 'omit', referrerPolicy: 'no-referrer', headers: { Accept: 'application/json' }, signal: innerSignal });
    if (response.status === 429) {
      const resetHeader = response.headers.get('x-rate-limit-reset');
      let resetAt = null;
      if (resetHeader) {
        const n = Number(resetHeader);
        resetAt = Number.isFinite(n) ? (n > 1e12 ? n : n * 1000) : (Date.parse(resetHeader) || null);
      }
      const rateError = new Error('rate limited');
      rateError.code = 'rate'; rateError.resetAt = resetAt;
      throw rateError;
    }
    if (!response.ok) throw new Error('metadata HTTP ' + response.status);
    const payload = await response.json();
    if (payload?.status !== 'success' || !payload?.data) throw new Error(payload?.message || 'ページ情報を取得できませんでした');
    const data = payload.data;
    const finalUrl = safeHttpUrl(data.url) || url;
    const domain = new URL(finalUrl).hostname.replace(/^www\./i, '');
    const normalizedDescription = normalizeFetchedDescription(finalUrl, data.description);
    const extractedDescription = normalizeFetchedDescription(finalUrl, data.quickDescription);
    return {
      url: finalUrl,
      title: cleanText(data.title, 240) || domain,
      domain,
      description: chooseDescription([normalizedDescription, extractedDescription], data.title),
      source: extractedDescription && descriptionScore(extractedDescription, data.title) > descriptionScore(normalizedDescription, data.title) ? 'microlink-extract' : 'microlink'
    };
  });
}

/* ---------- ページ情報の取り直しの枠(quick-links-refetch-v1。同期しない) ---------- */
const REFETCH_KEY = 'quick-links-refetch-v1';
const REFETCH_DAILY_LIMIT = 20; // Microlinkの一括利用だけを制限。ほかの取得経路は止めない

function refetchDayKey(t = Date.now()) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function loadRefetchState() {
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(REFETCH_KEY) || 'null'); } catch { /* 壊れていれば作り直す */ }
  const failed = { ...(saved?.failed || {}) };
  const cutoff = Date.now() - 6 * 60 * 60 * 1000; // 一時的な取得失敗は6時間後に再試行できる
  Object.keys(failed).forEach(id => { if (timeValue(failed[id]) < cutoff) delete failed[id]; });
  const today = refetchDayKey();
  if (!saved) return { day: today, used: 0, blockedUntil: null, queue: [], pos: 0, batch: null, failed };
  const newDay = saved.day !== today;
  return {
    day: today,
    used: newDay ? 0 : Number(saved.used || 0),
    blockedUntil: newDay && timeValue(saved.blockedUntil) <= Date.now() ? null : (saved.blockedUntil || null),
    queue: Array.isArray(saved.queue) ? saved.queue : [],
    pos: Number(saved.pos || 0),
    batch: Array.isArray(saved.batch) ? saved.batch : null,
    failed
  };
}
const RF = loadRefetchState();
function saveRF() { try { localStorage.setItem(REFETCH_KEY, JSON.stringify(RF)); } catch { /* 保存できなくても手入れは動く */ } }
function refreshRefetchDay() {
  const today = refetchDayKey();
  if (RF.day === today) return;
  RF.day = today;
  RF.used = 0;
  if (timeValue(RF.blockedUntil) <= Date.now()) RF.blockedUntil = null;
  saveRF();
}
function refetchBlocked() {
  refreshRefetchDay();
  return !!(RF.blockedUntil && Date.now() < timeValue(RF.blockedUntil));
}
function markFetchFailed(id) { if (id) { RF.failed[id] = new Date().toISOString(); saveRF(); } }
function endOfTodayIso() { const d = new Date(); d.setHours(23, 59, 59, 999); return d.toISOString(); }

// { ok:true, data } か { ok:false, reason:'timeout'|'rate'|'network'|'login'|'suspicious' } を返す。
// signalがabortされたら例外をそのまま投げる(呼び出し側で無視させる)。bulk:trueはまとめて取り直すときの枠を守る
// Resolve article routes from their public data instead of scraping the SPA shell.
function myEssaysArticleRoute(value) {
  try {
    const u = new URL(value);
    if (u.hostname !== 'silovar-uk.github.io') return null;
    const share = u.pathname.match(/^\/myessays\/share\/([A-Za-z0-9_-]+)(?:\.(en|es))?\.html$/);
    const match = /^\/myessays\/(?:index\.html)?$/.test(u.pathname) ? u.hash.match(/^#\/essay\/([^?]+)(?:\?(.*))?$/) : null;
    if (!match && !share) return null;
    const id = decodeURIComponent((share || match)[1]);
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,199}$/.test(id)) return null;
    const lang = share ? share[2] : new URLSearchParams(match[2] || '').get('lang');
    return { id, lang: lang === 'en' || lang === 'es' ? lang : 'ja', base: new URL('/myessays/', u.origin) };
  } catch { return null; }
}

function parseArticleMetadata(markdown) {
  const match = String(markdown).replace(/^\uFEFF/, '').match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!match) return {};
  const data = {};
  for (const line of match[1].split(/\r?\n/)) {
    const m = line.match(/^(id|title|subtitle|abstract):\s*(.*)$/);
    if (!m) continue;
    try { data[m[1]] = JSON.parse(m[2]); }
    catch { data[m[1]] = m[2].replace(/^['"]|['"]$/g, ''); }
  }
  return data;
}

async function fetchPublicArticleMetadata(url, { signal } = {}) {
  const route = myEssaysArticleRoute(url);
  if (!route) return null;
  return withTimeoutSignal(12000, signal, async innerSignal => {
    const get = async (path, json = true) => {
      const res = await fetch(new URL(path, route.base).href, {signal: innerSignal, cache: 'no-store', credentials: 'omit'});
      if (!res.ok) throw new Error('article HTTP ' + res.status);
      return json ? res.json() : res.text();
    };
    let record;
    if (route.lang !== 'ja') {
      try {
        const versions = await get('data/versions-index.json');
        const path = (versions.articles?.[route.id] || versions[route.id])?.[route.lang + '-mix'];
        if (typeof path === 'string' && /^(english|spanish)-mix\/[a-zA-Z0-9_-]+\.md$/.test(path)) {
          const candidate = parseArticleMetadata(await get(path, false));
          if (candidate.id === route.id && candidate.title) record = candidate;
        }
      } catch (e) { if (innerSignal.aborted) throw e; }
    }
    if (!record) {
      try {
        const catalog = await get('data/catalog.json');
        record = catalog.essays?.find(x => x.id === route.id && x.title);
      } catch (e) { if (innerSignal.aborted) throw e; }
    }
    // New articles can be present in the index before the generated catalog is rebuilt.
    if (!record) {
      const index = await get('data/index.json');
      const paths = (index.essays || []).filter(p => typeof p === 'string' && /^essays\/[a-zA-Z0-9_-]+\.md$/.test(p));
      const path = paths.find(p => p.endsWith('/' + route.id + '.md') || p.endsWith('-' + route.id + '.md'));
      if (path) {
        const candidate = parseArticleMetadata(await get(path, false));
        if (candidate.id === route.id) record = candidate;
      }
    }
    if (!record?.title) throw new Error('article_metadata_not_found');
    return { url, title: cleanText(record.title, 240), description: cleanText(record.abstract || record.subtitle, 1000),
      domain: hostOf(url), provider: 'My Essays', source: 'article-catalog', descriptionSource: 'article-catalog', confidence: 'high' };
  });
}

// Other applications may publish a same-origin link-metadata.json next to the SPA.
// Schema: {"version":1,"routes":{"#/article/example":{"title":"...","description":"..."}}}.
// Only exact route matches count; never substitute a different article.
async function fetchRouteManifestMetadata(url, {signal} = {}) {
  const u = new URL(url);
  if (u.origin !== location.origin || !/^#(?:!\/|\/)/.test(u.hash)) return null;
  return withTimeoutSignal(5000, signal, async innerSignal => {
    const endpoint = new URL('link-metadata.json', u);
    const res = await fetch(endpoint.href, {signal:innerSignal, credentials:'omit', cache:'no-store'});
    if (!res.ok) return null;
    const manifest = await res.json();
    if (manifest.version !== 1 || !Object.hasOwn(manifest.routes || {}, u.hash)) return null;
    const entry = manifest.routes[u.hash];
    if (typeof entry?.title !== 'string' || !entry.title.trim()) return null;
    return {url, title:cleanText(entry.title,240), description:cleanText(entry.description,1000), domain:hostOf(url),
      source:'route-manifest', descriptionSource:'route-manifest', confidence:'high'};
  });
}

async function fetchPageMetadata(url, { signal, bulk = false, force = false } = {}) {
  if (isLoginHost(url)) return { ok: false, status: 'unavailable', reason: 'login' };
  if (!force) {
    const cached = readPageMetadataCache(url);
    if (cached) return { ok: true, status: 'complete', data: cached, cacheHit: true };
  }

  // A post is not a generic web page: use only its verified public post body.
  // Both providers receive the canonical public identity, not the share query.
  if (xPostIdentity(url)) {
    try {
      const data = await fetchXPostMetadata(url, { signal, force });
      if (isVerifiedXPostDescription(data) && !looksSuspicious(data) && hasCompleteMetadata(data)) {
        writePageMetadataCache(url, data);
        return metadataFetchResult(data);
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
    // Generic HTML can be login/navigation text or a Javascript error page.
    return {ok:false,status:'unavailable',reason:'network'};
  }

  // A known article must never be silently replaced with the site's homepage.
  if (myEssaysArticleRoute(url)) {
    try {
      const data = await fetchPublicArticleMetadata(url, { signal });
      if (hasCompleteMetadata(data)) writePageMetadataCache(url, data);
      return metadataFetchResult(data);
    } catch (error) {
      if (signal?.aborted) throw error;
      return {ok:false, status:'unavailable', reason:error?.code === 'timeout' ? 'timeout' : 'network'};
    }
  }
  try {
    const data = await fetchRouteManifestMetadata(url, {signal});
    if (hasMetadata(data)) {
      if (hasCompleteMetadata(data)) writePageMetadataCache(url, data);
      return metadataFetchResult(data);
    }
  } catch (error) { if (signal?.aborted) throw error; }

  let best = { url, title: '', domain: hostOf(url), description: '', source: '' };
  const conclude = (reason = null) => {
    if (xPostIdentity(url) && looksPlaceholder(best.title, url) && !best.description) best.title = '';
    const result = metadataFetchResult(best, reason);
    if (result.status === 'complete') writePageMetadataCache(url, best);
    return result;
  };
  let lastReason = 'network';
  const youtubeId = youtubeVideoId(url);
  const metadataUrl = youtubeId ? youtubeCanonicalUrl(url) : url;

  if (youtubeId) {
    try {
      const youtube = await fetchYouTubeOEmbedMetadata(metadataUrl, { signal });
      if (!looksSuspicious(youtube)) best = mergeFetchedMetadata(best, youtube, url);
    } catch (error) {
      if (signal?.aborted) throw error;
      lastReason = error?.code === 'timeout' ? 'timeout' : 'network';
    }
    if (!best.title) {
      try {
        const noembed = await fetchNoembedMetadata(metadataUrl, { signal });
        if (!looksSuspicious(noembed)) best = mergeFetchedMetadata(best, noembed, url);
      } catch (error) {
        if (signal?.aborted) throw error;
        lastReason = error?.code === 'timeout' ? 'timeout' : 'network';
      }
    }
  }

  if (bundledNoteKey(metadataUrl)) {
    try {
      const bundled = await fetchBundledNoteMetadata(metadataUrl, { signal });
      if (bundled && !looksSuspicious(bundled)) {
        best = mergeFetchedMetadata(best, bundled, url);
        if (hasCompleteMetadata(best)) return conclude();
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      // Missing snapshots never prevent the regular resolver and Reader attempts.
    }
  }

  try {
    const resolver = await fetchResolverMetadata(metadataUrl, { signal });
    if (!looksSuspicious(resolver)) {
      best = mergeFetchedMetadata(best, resolver, url);
      if (hasCompleteMetadata(best)) return conclude();
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    lastReason = error?.code === 'timeout' ? 'timeout' : 'network';
  }

  // A video must never use whole-page Reader paragraphs or generic Microlink text.
  if (youtubeId) return conclude(lastReason);

  // YouTube本体はブラウザからのHTML取得がCORS等で失敗しやすい。
  // oEmbedでタイトルを先に確保したYouTubeだけは、無駄な直fetchを飛ばしてresolver/Microlinkへ任せる。
  if (!youtubeId) {
    try {
      const direct = await fetchDirectMetadata(url, { signal });
      if (!looksSuspicious(direct)) {
        best = mergeFetchedMetadata(best, direct, url);
        if (hasCompleteMetadata(best)) return conclude();
      }
    } catch (error) {
      if (signal?.aborted) throw error;
      lastReason = error?.code === 'timeout' ? 'timeout' : 'network';
    }
  }

  // 稼働確認できたキー不要のReaderで公開ページのタイトルと本文冒頭を補う。
  // HTML取得できない場合も、ここから別経路で成功する可能性がある。
  try {
    const reader = await fetchReaderMetadata(metadataUrl, { signal });
    if (!looksSuspicious(reader)) {
      best = mergeFetchedMetadata(best, reader, url);
      if (hasCompleteMetadata(best)) return conclude();
    }
  } catch (error) {
    if (signal?.aborted) throw error;
    lastReason = error?.code === 'timeout' ? 'timeout' : 'network';
  }

  // Microlinkの残枠とは独立して、Readerまでで取れた情報は反映する。
  if (refetchBlocked() || (bulk && RF.used >= REFETCH_DAILY_LIMIT)) return conclude('rate');

  // タイムアウトやネットワークエラーも消費として数え、失敗ループで再試行しない。
  RF.used += 1;
  saveRF();
  try {
    const microlink = await fetchMicrolinkMetadata(metadataUrl, { signal });
    if (!looksSuspicious(microlink)) best = mergeFetchedMetadata(best, microlink, url);
    return conclude();
  } catch (error) {
    if (signal?.aborted) throw error;
    if (error?.code === 'rate') {
      RF.blockedUntil = error.resetAt ? new Date(error.resetAt).toISOString() : endOfTodayIso();
      saveRF();
      return conclude('rate');
    }
    return conclude(error?.code === 'network' ? 'network' : 'timeout');
  }
}

function careCandidates() {
  const cutoff = Date.now() - 6 * 60 * 60 * 1000;
  const excluded = new Set(Object.keys(RF.failed || {}).filter(id => timeValue(RF.failed[id]) >= cutoff));
  const active = state.items.filter(item => !item.phrase && !item.archived && sourceOf(item.url).src !== '復元待ち');
  const need = active.filter(item => (needsVideoRepair(item) || needsLinkDescriptionRepair(item) || looksPlaceholder(item.title, item.url) || (myEssaysArticleRoute(item.url) && item.descriptionSource !== 'article-catalog')) && !excluded.has(item.id));
  return {
    fetchable: need.filter(item => !isLoginHost(item.url)),
    login: need.filter(item => isLoginHost(item.url)),
    noDescription: active.filter(item => needsLinkDescriptionRepair(item) || needsVideoRepair(item)).length,
    placeholder: active.filter(item => looksPlaceholder(item.title, item.url)).length
  };
}

/* ============ プロンプトの「最近・久しぶり」(app.html を移した) ============ */

function shouldShowPromptReuse() {
  return !state.query.trim();
}

function getRecentPrompts() {
  if (!shouldShowPromptReuse()) return [];
  return state.promptMemos
    .filter(memo => timeValue(memo.lastCopiedAt) > 0)
    .sort((a, b) => timeValue(b.lastCopiedAt) - timeValue(a.lastCopiedAt))
    .slice(0, 3);
}

function getDormantPrompt(recent = []) {
  if (!shouldShowPromptReuse()) return null;
  const recentIds = new Set(recent.map(memo => memo.id));
  const minimumAge = 60 * DAY;
  const now = Date.now();
  const candidates = state.promptMemos
    .filter(memo => {
      const lastCopied = timeValue(memo.lastCopiedAt);
      return Number(memo.copyCount || 0) >= 2 && lastCopied > 0 && now - lastCopied >= minimumAge && !recentIds.has(memo.id);
    })
    .map(memo => {
      const daysSinceUse = Math.floor((now - timeValue(memo.lastCopiedAt)) / DAY);
      const score = daysSinceUse + Math.log2(Number(memo.copyCount || 0) + 1) * 45;
      return { memo, daysSinceUse, score };
    })
    .sort((a, b) => b.score - a.score || b.daysSinceUse - a.daysSinceUse || Number(b.memo.copyCount || 0) - Number(a.memo.copyCount || 0));
  const shortlist = candidates.slice(0, 3);
  if (!shortlist.length) return null;
  const dayIndex = Math.floor(now / DAY) % shortlist.length;
  return shortlist[dayIndex];
}

function formatTimeAway(days) {
  if (days >= 365) return `${Math.floor(days / 365)}年ぶり`;
  if (days >= 60) return `${Math.floor(days / 30)}か月ぶり`;
  return `${days}日ぶり`;
}

/* ============ 引き出しの整理(category-organizer.js のデータ操作を移した) ============ */

function notifyContentChanged(reason) {
  window.dispatchEvent(new CustomEvent('quicklinks-content-changed', { detail: { reason } }));
}

const organizerConfig = {
  links: {
    label: '引き出し',
    names: () => [...new Set((state.projects || []).map(v => cleanName(v)))],
    count: name => state.items.filter(item => !item.archived && (item.projectName || '未分類') === name).length
  },
  prompts: {
    label: 'カテゴリ',
    names: () => [...new Set((state.promptCategories || []).map(v => cleanName(v)))],
    count: name => state.promptMemos.filter(memo => (memo.categoryName || '未分類') === name).length
  }
};

function candidateKey(name) {
  return String(name || '').normalize('NFKC').toLowerCase().replace(/[\s　・･._\-_/\\]+/g, '').trim();
}

/* ============ 引き出しのおすすめ(題名・説明に名前が含まれる引き出しと、同じサイトをいつも入れている引き出し) ============ */
const NAME_SEP = '\\s・･._\\-/／\\\\&,、|｜()（）「」';
const VAGUE_NAME_PARTS = new Set(['その他', 'ソノ他', 'ソノホカ', 'ホカ', 'ナド', 'etc', 'misc', 'other', 'others'].map(fold));
const isLatinChar = ch => /[a-z0-9]/.test(ch || '');
// 名前(または区切った一部)が文中に出てくるか。区切りの有無は問わないが、語の途中の一致は拾わない(AIとmail、本と日本)
function nameMatcher(part) {
  const chars = [...fold(part).replace(new RegExp(`^[${NAME_SEP}]+|[${NAME_SEP}]+$`, 'gu'), '')];
  if (!chars.length) return null;
  const body = chars.filter(ch => !new RegExp(`[${NAME_SEP}]`, 'u').test(ch));
  if (body.length === 1 && !/\p{Script=Han}/u.test(body[0])) return null; // かな・英数の1文字は手がかりにならない
  let source = '', prev = '', gap = false;
  for (const ch of chars) {
    if (new RegExp(`[${NAME_SEP}]`, 'u').test(ch)) { gap = true; continue; }
    if (prev && (gap || !(isLatinChar(prev) && isLatinChar(ch)))) source += `[${NAME_SEP}]*`;
    source += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    prev = ch; gap = false;
  }
  const single = body.length === 1;
  const before = single ? '(?<![\\p{Script=Han}々0-9])' : isLatinChar(body[0]) ? '(?<![a-z0-9])' : '';
  const after = single ? '(?![\\p{Script=Han}々0-9])' : isLatinChar(body.at(-1)) ? '(?![a-z0-9])' : '';
  return { re: new RegExp(before + source + after, 'u'), size: body.length };
}
const nameMatcherCache = new Map();
function nameMatchers(name) {
  if (nameMatcherCache.has(name)) return nameMatcherCache.get(name);
  const whole = nameMatcher(name), list = whole ? [{ ...whole, whole: true }] : [];
  const parts = String(name).split(new RegExp(`[${NAME_SEP}]+`, 'u')).filter(Boolean);
  if (parts.length > 1) parts.forEach(part => {
    if (VAGUE_NAME_PARTS.has(fold(part)) || /^[ぁ-ゖー]{1,2}$/.test(part)) return;
    const m = nameMatcher(part);
    if (m) list.push({ ...m, whole: false });
  });
  if (VAGUE_NAME_PARTS.has(fold(name))) list.length = 0;
  nameMatcherCache.set(name, list);
  return list;
}
// 同じサイトか。Xとnoteは書き手ごとに中身が違うので、まず書き手で見て、なければサイト全体で見る
function siteKeys(url) {
  const host = hostOf(url);
  if (!host) return [];
  let first = '';
  try { first = new URL(url).pathname.split('/')[1]?.toLowerCase() || ''; } catch { /* 読めないURL */ }
  const site = host === 'twitter.com' ? 'x.com' : host;
  const owner = ['x.com', 'note.com'].includes(site) && first && !['i', 'n', 'home', 'search', 'hashtag'].includes(first) ? `${site}/${first}` : '';
  return owner ? [owner, site] : [site];
}
// 同じサイトを2件以上、しかも半分以上そこへ入れているときだけ、その引き出しを返す(ばらばらなサイトでは推さない)
function usualDrawer(url, excludeId = null) {
  for (const key of siteKeys(url)) {
    const tally = new Map();
    let total = 0;
    for (const item of state.items) {
      const name = item.projectName || '未分類';
      if (item.archived || item.id === excludeId || !isSuggestableDrawer(name) || !siteKeys(item.url).includes(key)) continue;
      tally.set(name, (tally.get(name) || 0) + 1); total++;
    }
    const [top] = [...tally].sort((a, b) => b[1] - a[1]);
    if (top && top[1] >= 2 && top[1] * 2 >= total) return top[0];
  }
  return '';
}
function isSuggestableDrawer(name) {
  return !!String(name || '').trim() && name !== '未分類' && !String(name).startsWith('復元待ち');
}
// 返すのは強い順。題名 > 説明、名前まるごと > 一部。同じサイトの実績は、その間に入り、重なれば足し合わせる
function suggestDrawers({ url = '', title = '', description = '', excludeId = null, exclude = '' } = {}) {
  const inTitle = fold(title), inDescription = fold(description);
  const usual = usualDrawer(url, excludeId);
  const names = [...new Set([...organizerConfig.links.names(), ...state.items.filter(i => !i.archived).map(i => i.projectName)])];
  return names.filter(name => isSuggestableDrawer(name) && name !== exclude).map(name => {
    let score = 0, why = '', size = 0;
    for (const m of nameMatchers(name)) {
      const t = m.re.test(inTitle), d = !t && m.re.test(inDescription);
      const s = t ? (m.whole ? 100 : 70) : d ? (m.whole ? 45 : 30) : 0;
      if (s > score || (s && s === score && m.size > size)) { score = s; size = m.size; why = t ? 'タイトルに一致' : '説明に一致'; }
    }
    if (name === usual) { score += 35; why ||= '同じサイト'; }
    return { name, why, score, size };
  }).filter(x => x.score).sort((a, b) => b.score - a.score || b.size - a.size || a.name.localeCompare(b.name, 'ja'));
}
// 出ている札は動かさない(押そうとした札が入れ替わらないように)。空いたところへ、あとから分かったものを足す
function keepSuggestions(shown, next, limit = 3) {
  const kept = shown.map(s => next.find(n => n.name === s.name)).filter(Boolean);
  return [...kept, ...next.filter(n => !kept.includes(n))].slice(0, limit);
}

function similarPairs(kind) {
  const names = organizerConfig[kind].names();
  const groups = new Map();
  names.forEach(name => {
    const key = candidateKey(name);
    if (!key) return;
    const list = groups.get(key) || [];
    list.push(name);
    groups.set(key, list);
  });
  return [...groups.values()].filter(list => list.length > 1);
}

function replaceName(list, oldName, newName) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach(value => { const name = value === oldName ? newName : value; if (!out.includes(name)) out.push(name); });
  if (!out.includes(newName)) out.push(newName);
  return out.length ? out : ['未分類'];
}

function mergeName(list, fromName, toName) {
  const out = [];
  (Array.isArray(list) ? list : []).forEach(value => { if (value === fromName) return; if (!out.includes(value)) out.push(value); });
  if (!out.includes(toName)) out.push(toName);
  return out.length ? out : ['未分類'];
}

function restoreName(list, name, index) {
  const out = [...new Set(Array.isArray(list) ? list : [])];
  if (out.includes(name)) return out;
  const at = Number.isInteger(index) && index >= 0 ? Math.min(index, out.length) : out.length;
  out.splice(at, 0, name);
  return out.length ? out : ['未分類'];
}

function performRename(kind, oldName, newName) {
  moveCategoryInfo(kind,new Map([[oldName,newName]]));
  if (kind === 'links') {
    state.items.forEach(item => { if ((item.projectName || '未分類') === oldName) item.projectName = newName; });
    if (state.projectColors[oldName] && !state.projectColors[newName]) state.projectColors[newName] = state.projectColors[oldName];
    delete state.projectColors[oldName];
    if (state.currentProject === oldName) state.currentProject = newName;
    state.projects = replaceName(state.projects, oldName, newName);
  } else {
    state.promptMemos.forEach(memo => { if ((memo.categoryName || '未分類') === oldName) memo.categoryName = newName; });
    if (state.currentPromptCategory === oldName) state.currentPromptCategory = newName;
    state.promptCategories = replaceName(state.promptCategories, oldName, newName);
  }
  save();
  notifyContentChanged(kind === 'links' ? 'project-rename' : 'prompt-category-rename');
}

// 統合前の状態を返す。undoMerge にそのまま渡せば元に戻せる
function performMerge(kind, fromName, toName, { quiet = false } = {}) {
  if (!fromName || !toName || fromName === toName) return null;
  const snapshot = {
    kind, fromName, toName, affectedIds: [],
    previousCurrent: kind === 'links' ? state.currentProject : state.currentPromptCategory,
    hadFromColor: false, fromColor: null,
    sourceIndex: kind === 'links' ? state.projects.indexOf(fromName) : state.promptCategories.indexOf(fromName)
  };
  if (kind === 'links') {
    snapshot.affectedIds = state.items.filter(item => !item.archived && (item.projectName || '未分類') === fromName).map(item => item.id);
    snapshot.hadFromColor = Object.prototype.hasOwnProperty.call(state.projectColors || {}, fromName);
    snapshot.fromColor = snapshot.hadFromColor ? JSON.parse(JSON.stringify(state.projectColors[fromName])) : null;
    const ids = new Set(snapshot.affectedIds);
    state.items.forEach(item => { if (ids.has(item.id)) item.projectName = toName; });
    delete state.projectColors[fromName];
    if (state.currentProject === fromName) state.currentProject = toName;
    state.projects = mergeName(state.projects, fromName, toName);
  } else {
    snapshot.affectedIds = state.promptMemos.filter(memo => (memo.categoryName || '未分類') === fromName).map(memo => memo.id);
    const ids = new Set(snapshot.affectedIds);
    state.promptMemos.forEach(memo => { if (ids.has(memo.id)) memo.categoryName = toName; });
    if (state.currentPromptCategory === fromName) state.currentPromptCategory = toName;
    state.promptCategories = mergeName(state.promptCategories, fromName, toName);
  }
  if (!quiet) {
    save();
    notifyContentChanged(kind === 'links' ? 'project-merge' : 'prompt-category-merge');
  }
  return snapshot;
}

function undoMerge(snapshot, { quiet = false } = {}) {
  if (!snapshot) return;
  const ids = new Set(snapshot.affectedIds || []);
  if (snapshot.kind === 'links') {
    state.items.forEach(item => { if (ids.has(item.id) && (item.projectName || '未分類') === snapshot.toName) item.projectName = snapshot.fromName; });
    if (snapshot.hadFromColor) state.projectColors[snapshot.fromName] = snapshot.fromColor; else delete state.projectColors[snapshot.fromName];
    if (snapshot.previousCurrent === snapshot.fromName && state.currentProject === snapshot.toName) state.currentProject = snapshot.fromName;
    state.projects = restoreName(state.projects, snapshot.fromName, snapshot.sourceIndex);
  } else {
    state.promptMemos.forEach(memo => { if (ids.has(memo.id) && (memo.categoryName || '未分類') === snapshot.toName) memo.categoryName = snapshot.fromName; });
    if (snapshot.previousCurrent === snapshot.fromName && state.currentPromptCategory === snapshot.toName) state.currentPromptCategory = snapshot.fromName;
    state.promptCategories = restoreName(state.promptCategories, snapshot.fromName, snapshot.sourceIndex);
  }
  if (quiet) return;
  save();
  notifyContentChanged(snapshot.kind === 'links' ? 'project-merge-undo' : 'prompt-category-merge-undo');
}

// いくつかを1つにまとめる・空のものを消す。保存は最後に1回だけ。返り値を undoOrganize に渡せば元に戻せる
function mergeCategories(kind, fromNames, toName) {
  const target = String(toName || '').trim();
  const names = organizerConfig[kind].names();
  const from = [...new Set(fromNames)].filter(n => n !== target && names.includes(n));
  if (!target || !from.length) return null;
  const created = !names.includes(target);
  const merges = from.map(n => performMerge(kind, n, target, { quiet: true }));
  save();
  notifyContentChanged(kind === 'links' ? 'project-merge' : 'prompt-category-merge');
  return { type: 'merge', kind, toName: target, created, merges, moved: merges.reduce((n, m) => n + m.affectedIds.length, 0) };
}
function deleteEmptyCategories(kind, names) {
  const key = kind === 'links' ? 'projects' : 'promptCategories';
  const removed = [...new Set(names)].filter(n => state[key].includes(n) && organizerConfig[kind].count(n) === 0)
    .map(name => ({ name, index: state[key].indexOf(name), color: kind === 'links' ? state.projectColors[name] : undefined }))
    .sort((a, b) => a.index - b.index);
  if (!removed.length) return null;
  const gone = new Set(removed.map(r => r.name));
  state[key] = state[key].filter(n => !gone.has(n));
  if (!state[key].length) state[key] = ['未分類'];
  if (kind === 'links') gone.forEach(n => { delete state.projectColors[n]; });
  save();
  notifyContentChanged(kind === 'links' ? 'project-delete-empty' : 'prompt-category-delete-empty');
  return { type: 'delete', kind, removed };
}
function undoOrganize(done) {
  if (!done) return;
  const key = done.kind === 'links' ? 'projects' : 'promptCategories';
  if (done.type === 'merge') {
    done.merges.slice().reverse().forEach(m => undoMerge(m, { quiet: true }));
    // まとめるときに作った名前は、空に戻ったら一緒に片づける
    if (done.created && organizerConfig[done.kind].count(done.toName) === 0) state[key] = state[key].filter(n => n !== done.toName);
  } else done.removed.forEach(r => {
    state[key] = restoreName(state[key], r.name, r.index);
    if (r.color) state.projectColors[r.name] = r.color;
  });
  save();
  notifyContentChanged('organize-undo');
}

function deleteEmptyCategory(kind, name) {
  const c = organizerConfig[kind];
  if (c.count(name) !== 0) return false;
  if (kind === 'links') {
    state.projects = (state.projects || []).filter(v => v !== name);
    delete state.projectColors[name];
    if (!state.projects.length) state.projects = ['未分類'];
  } else {
    state.promptCategories = (state.promptCategories || []).filter(v => v !== name);
    if (!state.promptCategories.length) state.promptCategories = ['未分類'];
  }
  save();
  notifyContentChanged(kind === 'links' ? 'project-delete-empty' : 'prompt-category-delete-empty');
  return true;
}

/* ============ 入出力(app.html を移した) ============ */

function exportData() {
  const activeItems = state.items.filter(item => !item.archived).map(item => ({ ...item, archived: false }));
  const activeProjects = normalizeProjects(state.projects, activeItems);
  const activeProjectColors = Object.fromEntries(Object.entries(state.projectColors || {}).filter(([name]) => activeProjects.includes(name)));
  const activePromptCategories = normalizePromptCategories(state.promptCategories, state.promptMemos);
  const backup = {
    schemaVersion: 'quick-links-backup-v2',
    exportedAt: new Date().toISOString(),
    source: 'quick-links-mobile-localstorage-html',
    readings: state.readings,
    quickLinks: { items: activeItems, projects: activeProjects, projectColors: activeProjectColors, currentSortMode: state.linkSort, showArchived: false, floatingSearchEnabled: false },
    promptMemos: { items: state.promptMemos, categories: activePromptCategories },
    thoughts: { items: window.QLThoughts?.exportNotes?.() || [] },
    recovery: window.QuickLinksSync?.exportRecovery?.() || localRecoveryRecords()
  };
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const date = new Date().toISOString().slice(0, 10);
  a.href = url; a.download = `quick_links_mobile_backup_${date}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

function normalizeImportedQuickLinks(raw) {
  if (Array.isArray(raw)) return raw;
  if (Array.isArray(raw?.quickLinks?.items)) return raw.quickLinks.items;
  if (Array.isArray(raw?.items)) return raw.items;
  return [];
}
function normalizeImportedPrompts(raw) {
  if (Array.isArray(raw?.promptMemos?.items)) return raw.promptMemos.items;
  if (Array.isArray(raw?.promptMemos)) return raw.promptMemos;
  return [];
}
function normalizeImportedProjects(raw, importedLinks) {
  if (Array.isArray(raw?.quickLinks?.projects)) return raw.quickLinks.projects;
  if (Array.isArray(raw?.projects)) return raw.projects;
  return (importedLinks || []).map(item => item.projectName || '未分類');
}
function normalizeImportedProjectColors(raw) { return raw?.quickLinks?.projectColors || raw?.projectColors || {}; }
function normalizeImportedPromptCategories(raw, importedPrompts) {
  if (Array.isArray(raw?.promptMemos?.categories)) return raw.promptMemos.categories;
  if (Array.isArray(raw?.promptCategories)) return raw.promptCategories;
  return (importedPrompts || []).map(memo => memo.categoryName || memo.projectName || '未分類');
}

function importFromText(text, mode = 'merge') {
  const raw = JSON.parse(text);
  const rawLinks=normalizeImportedQuickLinks(raw);
  preserveIncompleteLinks(rawLinks);
  const importedLinks = normalizeLinkItems(rawLinks);
  const importedPrompts = normalizePromptItems(normalizeImportedPrompts(raw));
  const importedThoughts = Array.isArray(raw?.thoughts?.items) ? raw.thoughts.items :
    (Array.isArray(raw?.thoughts) ? raw.thoughts : null);
  const importedProjects = normalizeImportedProjects(raw, importedLinks);
  const importedColors = normalizeImportedProjectColors(raw);
  const importedPromptCategories = normalizeImportedPromptCategories(raw, importedPrompts);

  if (!importedLinks.length && !importedPrompts.length && !importedProjects.length && !importedPromptCategories.length && !importedThoughts?.length) {
    return { linkAdd: 0, linkMerge: 0, promptAdd: 0, promptMerge: 0, empty: true };
  }

  if (mode === 'replace') {
    refreshLocalLibrary();
    const nextIds=new Set(importedLinks.map(x=>x.id)), nextPromptIds=new Set(importedPrompts.map(x=>x.id));
    state.items.filter(x=>!nextIds.has(x.id)).forEach(x=>window.QuickLinksSync?.recordDeletion('links',x.id));
    state.promptMemos.filter(x=>!nextPromptIds.has(x.id)).forEach(x=>window.QuickLinksSync?.recordDeletion('prompts',x.id));
    state.items = importedLinks;
    state.projects = normalizeProjects(importedProjects, importedLinks);
    state.readings = mergeReadings(raw.readings);
    state.projectColors = importedColors || {};
    state.promptMemos = importedPrompts;
    state.promptCategories = normalizePromptCategories(importedPromptCategories, importedPrompts);
    state.currentProject = 'ALL';
    state.currentPromptCategory = 'ALL';
    if (importedThoughts) window.QLThoughts?.importNotes?.(importedThoughts, 'replace');
    save();
    return { linkAdd: importedLinks.length, linkMerge: 0, promptAdd: importedPrompts.length, promptMerge: 0,
      thoughtAdd: importedThoughts?.length || 0, replaced: true };
  }

  refreshLocalLibrary();
  let linkAdd = 0, linkMerge = 0, promptAdd = 0, promptMerge = 0;
  const linkIndex = new Map();
  state.items.forEach((item, index) => linkIndex.set(getLinkKey(item), index));
  importedLinks.forEach(item => {
    const key = getLinkKey(item);
    if (linkIndex.has(key)) { const idx = linkIndex.get(key); state.items[idx] = mergeLink(state.items[idx], item); linkMerge++; }
    else { const collision=state.items.some(x=>x.id===item.id)||window.QuickLinksSync?.getMeta().tombstones?.links?.[item.id];const restored=collision?{...item,id:uid('link'),updatedAt:new Date().toISOString()}:item;state.items.push(restored); linkIndex.set(key, state.items.length - 1); linkAdd++; }
  });
  const promptIndex = new Map();
  state.promptMemos.forEach((memo, index) => promptIndex.set(getPromptKey(memo), index));
  importedPrompts.forEach(memo => {
    const key = getPromptKey(memo);
    if (promptIndex.has(key)) { const idx = promptIndex.get(key); state.promptMemos[idx] = mergePrompt(state.promptMemos[idx], memo); promptMerge++; }
    else { state.promptMemos.push(memo); promptIndex.set(key, state.promptMemos.length - 1); promptAdd++; }
  });
  if (importedThoughts) window.QLThoughts?.importNotes?.(importedThoughts, 'merge');
  state.projects = normalizeProjects([...state.projects, ...importedProjects], state.items);
  state.readings = mergeReadings(state.readings,raw.readings);
  state.projectColors = { ...(state.projectColors || {}), ...(importedColors || {}) };
  state.promptCategories = normalizePromptCategories([...state.promptCategories, ...importedPromptCategories], state.promptMemos);
  save();
  return { linkAdd, linkMerge, promptAdd, promptMerge, thoughtAdd:importedThoughts?.length || 0 };
}

function dedupe() {
  const linkMap = new Map(); const newLinks = []; let removedLinks = 0;
  state.items.forEach(item => {
    const key = getLinkKey(item);
    if (linkMap.has(key)) { const idx = linkMap.get(key); newLinks[idx] = mergeLink(newLinks[idx], item); removedLinks++; }
    else { linkMap.set(key, newLinks.length); newLinks.push(item); }
  });
  const promptMap = new Map(); const newPrompts = []; let removedPrompts = 0;
  state.promptMemos.forEach(memo => {
    const key = getPromptKey(memo);
    if (promptMap.has(key)) { const idx = promptMap.get(key); newPrompts[idx] = mergePrompt(newPrompts[idx], memo); removedPrompts++; }
    else { promptMap.set(key, newPrompts.length); newPrompts.push(memo); }
  });
  if (!removedLinks && !removedPrompts) return { removedLinks: 0, removedPrompts: 0 };
  const keptLinks=new Set(newLinks.map(x=>x.id)), keptPrompts=new Set(newPrompts.map(x=>x.id));
  state.items.filter(x=>!keptLinks.has(x.id)).forEach(x=>window.QuickLinksSync?.recordDeletion('links',x.id));
  state.promptMemos.filter(x=>!keptPrompts.has(x.id)).forEach(x=>window.QuickLinksSync?.recordDeletion('prompts',x.id));
  state.items = newLinks; state.promptMemos = newPrompts;
  state.projects = normalizeProjects(state.projects, state.items);
  state.promptCategories = normalizePromptCategories(state.promptCategories, state.promptMemos);
  save();
  return { removedLinks, removedPrompts };
}

function resetAll() {
  // A device-only reset must never become a shared deletion.
  window.QuickLinksSync?.disconnect();
  if(globalThis.LibraryStore) LibraryStore.clear(); else localStorage.removeItem(STORAGE_KEY);
  localBaseline=null;
  localStorage.removeItem(MK_KEY);
  window.QLThoughts?.importNotes?.([], 'replace');
  Object.assign(state, {
    activeTab: 'links', query: '', currentProject: 'ALL', currentPromptCategory: 'ALL', onlyFavorites: false,
    linkSort: 'recent', promptSort: 'popular', viewMode: 'rich', linkPage: 1, promptPage: 1, linkPerPage: '10', promptPerPage: '10',
    items: [], projects: ['未分類'], projectColors: {}, promptMemos: [], promptCategories: ['未分類']
  });
}

/* ============ render・toast・save の橋渡し ============ */
// 実際の描画・通知は ui.js が上書きする。ここでは同じ名前を function宣言 として先に確保するだけ
// (sync.js が save を包み直せるように const にはしない)
function render() { /* ui.js が上書きする */ }
function toast(_message, _options) { /* ui.js が上書きする */ }

load();
if(globalThis.LibraryStore && LibraryStore.read()) LibraryStore.adopt(libraryPayload());
localBaseline=librarySnapshot(state);
