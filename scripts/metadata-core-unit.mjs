import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const store = new Map();
const now = new Date();
const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
store.set('quick-links-refetch-v1', JSON.stringify({
  day, used: 20, blockedUntil: null, queue: ['persisted-id'], pos: 0, batch: null, failed: {},
}));

let resolverCalls = 0, microlinkCalls = 0, readerCalls = 0, bundledCalls = 0, xEmbedCalls = 0, xPublicCalls = 0;
const xUrl = 'https://x.com/example/status/1234567890';
const alternateXUrl = 'https://x.com/example/status/333';
const xError = "JavaScript is not available. We’ve detected that JavaScript is disabled in this browser. Please enable JavaScript or switch to a supported browser to continue using x.com.";
const xFixtureHtml = '<blockquote class="twitter-tweet"><p>実際の本文です。<br>続きの文章です。 <a href="https://t.co/example">pic.twitter.com/example</a></p>— Example</blockquote>';
// Node's VM has no DOMParser; the browser regression uses the real DOM. This
// minimal fixture double exercises selection, line break handling and media removal.
class FixtureDOMParser {
  parseFromString(html, mime) {
    assert.equal(mime, 'text/html');
    assert.equal(html, xFixtureHtml);
    let separator = '', media = 'pic.twitter.com/example';
    const br = { replaceWith: value => { separator = value; } };
    const anchor = { get textContent() { return media; }, remove() { media = ''; } };
    const body = {
      querySelectorAll: sel => sel === 'br' ? [br] : sel === 'a' ? [anchor] : [],
      get textContent() { return '実際の本文です。' + separator + '続きの文章です。 ' + media; },
    };
    return { querySelector: selector => selector === 'blockquote.twitter-tweet p' ? body : null };
  }
}
const fakeFetch = async (rawUrl, options={}) => {
  const url = String(rawUrl);
  if (url.startsWith('https://publish.x.com/oembed?')) {
    xEmbedCalls++;
    const endpoint = new URL(url);
    assert.equal(endpoint.searchParams.get('omit_script'), 'true');
    assert.equal(endpoint.searchParams.get('hide_thread'), 'true');
    if (endpoint.searchParams.get('url') === xUrl) {
      return Response.json({url:xUrl, author_name:'Example', html:xFixtureHtml});
    }
    assert(['https://x.com/example/status/222',alternateXUrl].includes(endpoint.searchParams.get('url')));
    return new Response('Unavailable', {status:404});
  }
  if (url.startsWith('https://api.fxtwitter.com/')) {
    xPublicCalls++;
    if (url === 'https://api.fxtwitter.com/example/status/1234567890') {
      assert.equal(options.cache,'no-store','explicit refresh bypasses HTTP cache');
      return Response.json({code:200,tweet:{id:'1234567890',url:xUrl,text:'実際の本文です。\n続きの文章です。',author:{name:'Renamed account',screen_name:'example'}}});
    }
    if (url === 'https://api.fxtwitter.com/example/status/333') return Response.json({code:200,tweet:{id:'333',url:alternateXUrl,text:'別経路から取得した投稿本文。',author:{name:'Example',protected:false}}});
    return new Response('Unavailable',{status:404});
  }
  if (url === './metadata-cache/n6c5e0426eb7b.json') {
    bundledCalls++;
    return Response.json({
      key: 'n6c5e0426eb7b',
      title: 'Verified note title',
      description: 'Verified note article excerpt',
      descriptionSource: 'verified-note-article'
    });
  }
  if (url.startsWith('https://quicklinks-sync.silovar-uk.workers.dev/v1/metadata?')) {
    resolverCalls += 1;
    const target = new URL(url).searchParams.get('url');
    if (target.includes('/status/222')) return Response.json({ status:'success', data:{url:target, title:'X', description:xError} });
    if (target.includes('/failure') || target.includes('/cloudfront-block')) return new Response('Down', { status: 502 });
    if (target.includes('/reader-success')) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain' } });
    return Response.json({ status: 'success', data: {
      url: target, title: 'Resolved title', description: 'Resolved description', provider: 'web',
    }});
  }
  if (url.startsWith('https://r.jina.ai/')) {
    readerCalls += 1;
    if (url.includes('/status/222')) return new Response('Title: X\n\nMarkdown Content:\n'+xError);
    if (url.includes('/cloudfront-block')) {
      return new Response('Title: Request blocked.\n\nMarkdown Content:\nRequest blocked. We can\'t connect to the server for this app or website at this time. There might be too much traffic or a configuration error. You can find steps to troubleshoot and help prevent this error by reviewing the CloudFront documentation.', { status: 200 });
    }
    if (url.includes('/reader-success')) {
      return new Response('Title: Actual Reader Title\n\nURL Source: https://qa-worker.test/reader-success\n\nMarkdown Content:\nThis is an actual article paragraph containing a useful description for the saved link, not just a placeholder.', { status: 200 });
    }
    throw new Error('Reader upstream blocked');
  }
  if (url.startsWith('https://api.microlink.io/')) {
    microlinkCalls += 1;
    return Response.json({ status: 'error' }, { status: 429 });
  }
  throw new Error('Direct fetch not available');
};

const sandbox = {
  console, URL, URLSearchParams, Response, AbortController, setTimeout, clearTimeout, DOMParser:FixtureDOMParser,
  fetch: fakeFetch, Date,
  document: { getElementById: () => null, querySelectorAll: () => [] },
  window: {},
  localStorage: {
    getItem: key => store.get(key) ?? null,
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: key => store.delete(key),
  },
};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(new URL('../core.js', import.meta.url), 'utf8'), sandbox);

const api = expression => vm.runInContext(expression, sandbox);

const first = await api("fetchPageMetadata('https://qa-worker.test/first', { bulk: true })");
assert.equal(first.status, 'complete');
assert.equal(first.data.description, 'Resolved description');
assert.equal(resolverCalls, 1);
assert.equal(microlinkCalls, 0, 'quota exhaustion must not prevent Worker requests');

const second = await api("fetchPageMetadata('https://qa-worker.test/first', { bulk: true })");
assert.equal(second.cacheHit, true);
assert.equal(resolverCalls, 1, 'complete metadata must be cached');

const fresh = await api("fetchPageMetadata('https://qa-worker.test/first', { force: true })");
assert.equal(fresh.status, 'complete');
assert.equal(resolverCalls, 2, 'manual refresh must bypass the cache');

const note = await api("fetchPageMetadata('https://note.com/norinity1103/n/n6c5e0426eb7b')");
assert.equal(note.status, 'complete');
assert.equal(note.data.title, 'Verified note title');
assert.equal(note.data.description, 'Verified note article excerpt');
assert.equal(bundledCalls, 1, 'same-origin note metadata is read once');
assert.equal(resolverCalls, 2, 'available same-origin note metadata skips the unavailable Worker');
const savedNote = await api("fetchPageMetadata('https://note.com/norinity1103/n/n6c5e0426eb7b')");
assert.equal(savedNote.cacheHit, true);
assert.equal(bundledCalls, 1);


const blocked = await api("fetchPageMetadata('https://qa-worker.test/failure', { bulk: true })");
assert.equal(blocked.status, 'unavailable');
assert.equal(blocked.reason, 'rate');
assert.equal(microlinkCalls, 0, 'bulk quota is limited to Microlink only');
assert.equal(api('RF.used'), 20, 'quota-free paths must not consume the Microlink budget');

const readerResult = await api("fetchPageMetadata('https://qa-worker.test/reader-success', { bulk: true })");
assert.equal(readerResult.ok, true, 'Reader succeeds when deployed Worker has no metadata route');
assert.equal(readerResult.status, 'complete');
assert.equal(readerResult.data.title, 'Actual Reader Title');
assert.match(readerResult.data.description, /actual article paragraph/);
assert.equal(readerCalls, 2, 'Reader fallback is attempted after normal site fetch fails');
assert.equal(microlinkCalls, 0, 'Reader success prevents consuming the Microlink quota');
assert(api('resolverUnavailableUntil > Date.now()'), '404 Worker endpoint disables repeated Worker attempts for 15 minutes');
assert.equal(api("isSafePublicReaderUrl('https://example.com/private?access_token=abc')"), false, 'sensitive query parameters are never sent to Reader');
const readerParse = api('parseReaderMetadata');
const tweet = readerParse(
  'Title: YouTube (@YouTube) on X\n\nMarkdown Content:\n## Post\n\n[Log in](https://x.com/i/signup)[Sign up](https://x.com/i/signup)\n\n# YouTube on X: "\"go touch grass\" ok but have you ever touched a crunchy fall leaf"\n\n## Conversation',
  'https://x.com/YouTube/status/2102412606308757511'
);
assert.equal(tweet.description, '"go touch grass" ok but have you ever touched a crunchy fall leaf');
assert.equal(tweet.descriptionSource, 'reader-post', 'X login prompts are not used as the description');
const rakutenUrl = 'https://corp.rakuten.co.jp/news/press/2026/0326_01.html';
const shareNoise = 'シェア: [](https://corp.rakuten.co.jp/news/press/2026/0326_01.html#)';
const articleText = '楽天GORAは、ゴルフの練習に関するアンケート調査を実施しました。練習方法や課題について、回答者の実態を分析しています。';
const rakutenReader = readerParse('Title: ゴルフ練習の調査結果\n\nMarkdown Content:\n' + shareNoise + '\n\n' + articleText, rakutenUrl);
assert.equal(rakutenReader.description, articleText, 'Japanese share controls are not article descriptions');
assert.equal(api('descriptionNoise') (shareNoise), true);
assert.equal(api('normalizeFetchedDescription')(rakutenUrl, shareNoise), '');
assert.equal(api('hasCompleteMetadata')({title:'調査結果',description:shareNoise}), false);
assert.equal(api('mergeFetchedMetadata')({title:'調査結果', description:shareNoise}, {title:'調査結果',description:articleText,descriptionSource:'reader-body'},rakutenUrl).description,articleText);
assert.equal(api('needsDescriptionRepair')(shareNoise, '調査結果'), true);
assert.equal(api('needsDescriptionRepair')(articleText, '調査結果'), false);
const videoUrl='https://youtu.be/KEb1Db47DAg?si=QlwWn2dBmgHFr17o';
const tvNoise="Videos you watch may be added to the TV's watch history and influence TV recommendations. To avoid this, cancel and sign in to YouTube on your computer.";
assert.equal(api('normalizeFetchedDescription')(videoUrl,tvNoise),'');
assert.equal(api('needsDescriptionRepair')(tvNoise,'Video'),true);
assert.equal(api('canonicalUrl')(videoUrl),api('canonicalUrl')('https://www.youtube.com/watch?v=KEb1Db47DAg&t=20'));
const v={id:'KEb1Db47DAg',channel:'Fixture channel',durationSeconds:540,thumbnailUrl:'https://i.ytimg.com/vi/KEb1Db47DAg/mqdefault.jpg',fetchedAt:new Date().toISOString(),source:'youtube-api'};
assert.equal(api('normalizeVideo')(v,videoUrl).durationSeconds,540);
assert.equal(api('normalizeVideo')({...v,id:'dQw4w9WgXcQ'},videoUrl),null);
assert.equal(api('normalizeVideo')({...v,fetchedAt:'2000-01-01'},videoUrl),null);
assert.equal(api('formatVideoDuration')(540),'9:00');
assert.equal(api('formatVideoDuration')(3661),'1:01:01');
const blockedPage = 'Title: Request blocked.\n\nMarkdown Content:\nRequest blocked. We cannot connect to the server for this app or website at this time. There might be too much traffic or a configuration error. CloudFront documentation.';
assert.equal(readerParse(blockedPage, 'https://note.com/abc/n/n6c5e0426eb7b'), null, 'CloudFront errors must not turn into article metadata');
assert.equal(api("looksSuspicious({title: 'ERROR: The request could not be satisfied', description: ''})"), true, 'CDN error titles are rejected');
assert.equal(api("looksPlaceholder('Request blocked.', 'https://note.com/a/n/n6c5e0426eb7b')"), true, 'corrupt saved titles are repairable');
const blockedReader = await api("fetchPageMetadata('https://qa-worker.test/cloudfront-block', { bulk: true })");
assert.equal(blockedReader.status, 'unavailable', 'blocked Reader text must not count as fetched metadata');


// A previously cached error must not stop the official public post-body fetch.
const sharedXUrl = xUrl + '?a=example&s=46';
api('pageMetadataCache')[sharedXUrl] = {savedAt:new Date().toISOString(), data:{url:sharedXUrl, title:'X', description:xError}};
const beforeXResolver = resolverCalls;
const xResult = await api('fetchPageMetadata')(sharedXUrl);
assert.equal(xResult.status, 'complete');
assert.equal(xResult.data.url, sharedXUrl, 'the saved URL is preserved');
assert.equal(xResult.data.description, '実際の本文です。\n続きの文章です。');
assert.equal(xResult.data.descriptionSource, 'x-oembed-post');
assert.equal(xResult.data.title, 'Example (@example) on X: "実際の本文です。 続きの文章です。"');
assert.equal(api('view')({url:sharedXUrl, ...xResult.data}).title, xResult.data.description);
// Account identity is visible even for already-saved generic titles or
// a new save whose metadata request failed. Never display a generic X as the author.
const display = api('view');
const actualX = display({url:sharedXUrl,...xResult.data,note:'自分メモ'});
assert.equal(actualX.by,'Example(@example)');
assert.equal(actualX.sourceLabel,'X・Example');
assert.equal(actualX.desc,'自分メモ');
const longText='本文の冒頭。'.repeat(210)+'\n末尾も表示';
const longPost=api('makeXPostMetadata')(sharedXUrl,{id:'1234567890',handle:'example'},'Example',longText,'x-fxtwitter');
assert.equal(display({...longPost,note:'独立したメモ'}).postText,longText);
assert.equal(display(longPost).title,longText);
assert.equal(display({...longPost,title:'手動タイトル'}).customTitle,'手動タイトル');
assert.equal(display({...longPost,description:'短文'}).postText,'短文');
assert.ok(!display({...longPost,description:xError}).postText);
const genericX = display({url:'https://x.com/ai_yamasaki/status/2133565309131063745?a=share',title:'X',description:xError,note:'自分メモ'});
assert.equal(genericX.title,'@ai_yamasaki');
assert.equal(genericX.by,'@ai_yamasaki');
assert.equal(genericX.sourceLabel,'X・@ai_yamasaki');
assert.equal(genericX.desc,'自分メモ');
assert.equal(api('xAccountTitleFallback')('x.com',sharedXUrl),'@example');
assert.equal(api('looksPlaceholder')('@example',sharedXUrl),true,'account fallback stays eligible for repair');
assert.equal(api('xAccountTitleFallback')('自分で付けたタイトル',sharedXUrl),'自分で付けたタイトル');
const secondX = display({url:'https://x.com/exceedsystem/status/2134553984266604983?s=46',title:'x.com',description:'保存済みの投稿本文です。',descriptionSource:'x-oembed-post'});
assert.equal(secondX.title,'保存済みの投稿本文です。');
assert.equal(secondX.sourceLabel,'X・@exceedsystem');
assert.equal(display({url:sharedXUrl,title:'自分で付けたタイトル'}).title,'自分で付けたタイトル');
assert.equal(display({url:sharedXUrl,title:'Xユーザーの山崎さん：「従来の投稿本文」 / X'}).sourceLabel,'X・山崎');
assert.equal(display({url:'https://mobile.twitter.com/example/status/1234567890',title:'Twitter'}).by,'@example');
assert.equal(display({url:'https://x.com/i/web/status/1234567890',title:'X'}).by,'','unknown account must not be invented');
assert.equal(display({url:'https://x.com/i/web/status/1234567890',title:'山崎 on X: "本文"'}).by,'山崎');
assert.equal(display({url:'https://x.com/example',title:'X'}).by,'@example');
assert.equal(display({url:'https://x.com/home',title:'X'}).by,'');
assert.equal(display({url:sharedXUrl,title:'X (@example) on X: "本文"'}).by,'@example');
const idOnlyUrl='https://x.com/i/web/status/1234567890';
const idOnlyOfficial=api('parseXEmbedMetadata')({url:idOnlyUrl,author_name:'山崎',author_url:'https://twitter.com/example',html:xFixtureHtml},idOnlyUrl);
assert.equal(display(idOnlyOfficial).by,'山崎(@example)');
const idOnlyPublic=api('parseXPublicPostMetadata')({code:200,tweet:{id:'1234567890',url:idOnlyUrl,text:'本文',author:{name:'X',screen_name:'example'}}},idOnlyUrl);
assert.equal(display(idOnlyPublic).by,'@example');
assert.equal(display(idOnlyPublic).title,'本文');
assert.equal(resolverCalls, beforeXResolver, 'X oEmbed succeeds before generic metadata');
assert.equal(xEmbedCalls, 1);
assert.equal((await api('fetchPageMetadata')(sharedXUrl)).cacheHit, true);
assert.equal(xEmbedCalls, 1);
assert.equal(api('parseXEmbedMetadata')({url:'https://x.com/example/status/999', html:xFixtureHtml}, sharedXUrl), null, 'different post IDs are rejected');
assert.equal(api('looksPlaceholder')(xError, sharedXUrl), true);
assert.equal(api('looksPlaceholder')('X', sharedXUrl), true);
assert.equal(api('needsDescriptionRepair')(xError, 'X'), true);
assert.equal(api('normalizeFetchedDescription')(sharedXUrl, xError), '');
assert.equal(api('looksSuspicious')({title:'X',description:xError}),true);
assert.equal(api('xPostIdentity')('https://x.com.example.org/example/status/123'),null);
assert.equal(api('xPostIdentity')('https://x.com/example'),null);
assert.equal(api('xPostIdentity')('https://mobile.twitter.com/example/status/1234567890?s=46').id, '1234567890');
assert.equal(readerParse('Title: X\n\nMarkdown Content:\n'+xError, sharedXUrl),null);
api('resolverUnavailableUntil = 0');
const blockedX = await api('fetchPageMetadata')('https://x.com/example/status/222', {bulk:true});
assert.equal(blockedX.status, 'unavailable', 'error text from generic fallback is not saved as post text');
assert.equal(xEmbedCalls, 2);
const fallbackResult = await api('fetchPageMetadata')(alternateXUrl+'?s=46&a=share');
assert.equal(fallbackResult.status,'complete');
assert.equal(fallbackResult.data.descriptionSource,'x-fxtwitter-post');
assert.equal(fallbackResult.data.description,'別経路から取得した投稿本文。');
assert.match(fallbackResult.data.title,/別経路から取得した投稿本文/);
assert.equal(xPublicCalls,2);
assert.equal(resolverCalls,beforeXResolver,'unverified generic metadata is not used for a public post');
assert.equal(api('parseXPublicPostMetadata')({code:200,tweet:{id:'999',url:alternateXUrl,text:'wrong',author:{name:'Example'}}},alternateXUrl),null);
assert.equal(api('parseXPublicPostMetadata')({code:200,tweet:{id:'333',url:alternateXUrl,text:'private',author:{protected:true}}},alternateXUrl),null);
assert.equal(api('looksPlaceholder')('Example (@example) on X',alternateXUrl),true);

const renamedResult=await api('fetchPageMetadata')(sharedXUrl,{force:true});
assert.equal(renamedResult.data.xAccount.name,'Renamed account');
assert.equal(renamedResult.data.description,xResult.data.description,'name can change without a body change');
assert.equal(display({...renamedResult.data,title:'Custom title'}).by,'Renamed account(@example)');
assert.equal(api('mergeXAccount')(renamedResult.data.xAccount,{postId:'1234567890',name:'',handle:'example',fetchedAt:new Date(Date.now()+1000).toISOString()},sharedXUrl).name,'Renamed account','no-name response must not erase a known name');
assert.equal(api('normalizeXAccount')(renamedResult.data.xAccount,'https://x.com/example/status/999'),null,'account must not leak between posts');
assert.equal(api('normalizeLinkItems')([{...renamedResult.data,id:'renamed'}])[0].xAccount.name,'Renamed account');
api("RF.day = '2000-01-01'; RF.used = 20; RF.blockedUntil = null;");
assert.equal(api('refetchBlocked()'), false);
assert.equal(api('RF.used'), 0, 'budget resets at local midnight without reload');
assert.equal(api('RF.queue.length'), 1, 'queued work survives a day change');
// Test the actual new-save and refetch functions with a minimal UI harness.
// The independent browser regression covers the real form, dialog and DOM.
const ui = fs.readFileSync(new URL('../ui.js', import.meta.url),'utf8');
const section = (from,to) => {
  const start=ui.indexOf(from), end=ui.indexOf(to,start+from.length);
  assert(start>=0 && end>start);
  return ui.slice(start,end);
};
const elements = Object.fromEntries(['fUrl','fTitle','fDescription','fDescriptionField','fNote','fFav','fSave','fStatus','linkSheet','searchInput','fDiff','dTitle','dDescription'].map(id=>[id,{value:'',hidden:false,checked:false,open:true}]));
sandbox.document.getElementById = id=>elements[id]||null;
api(`var F={mode:'add',cat:'未分類',seq:0,lastUrl:'',controller:null,descriptionSource:'',autoTitle:''};
var U={}; var linkPick={pending:()=>''};
var lastDiff=null;
function hand(){return true}
function isCategoryBlank(v){return !v}
function isNewDrawer(){return false}
function askForCat(){throw Error('unexpected category')}
function markBorn(){}
function updateSaveButton(){}
function checkDup(){}
function setStatus(){}
function renderSaveTargetCard(){}
function fetchFailureText(){return ''}
function closeSheet(el){el.open=false}
function keepPlace(fn){fn()}
function find(kind,id){return state.items.find(x=>x.id===id)}
function applyVideoMetadata(){return false}
function showDiff(value){lastDiff=value}
var uiRequestCount=0, uiRequestSignal=null, uiResolve=null;
fetchPageMetadata = (url,{signal}={}) => {
  uiRequestCount++; uiRequestSignal=signal;
  return new Promise(resolve=>{uiResolve=resolve});
};
`);
api(section('function applyXAccountMetadata(', 'function applyVideoMetadata('));
api(`var ICON={more:'…'};
function dot(){return ''}
function recoveryGptLink(){return ''}
function tagBtnHtml(){return ''}
function currentDeckMem(){return {}}
function urlPreview(){return {host:'x.com'}}
function videoCardHtml(){return ''}`);
api(section('function cardHtml(', 'function renderDeck('));
api(section('function itemHtml(', 'function searchResultList('));
api(section('function linkDetail(', 'function showSheet('));
const postFixture={...longPost,id:'test',addedAt:new Date().toISOString(),note:'自分のメモ',description:longText+'<b>文字</b>'};
for(const fn of ['itemHtml','cardHtml','linkDetail']){
  const html=api(fn)(postFixture);
  assert.equal(html.split('末尾も表示').length,2,fn+' renders the saved text once');
  assert.ok(html.includes('&lt;b&gt;文字&lt;/b&gt;'));
  assert.ok(html.includes('@example'));
  if(fn!=='cardHtml') assert.ok(html.includes('自分のメモ'));
  if(fn!=='linkDetail') assert.ok(html.includes('全文を読む'));
}
assert.doesNotMatch(api('cardHtml')({...postFixture,description:'短い投稿',note:''}),/説明がありません/);
assert.match(api('itemHtml')({...postFixture,title:'独自タイトル'}),/独自タイトル/);
api(section('function abortFetchController()', 'function setStatus('));
api(section('function setDescriptionField(', 'function checkDup('));
api(section('async function startFetch(', 'function showDiff('));
api(section('async function enrichSavedLink(', '// 手元の一行にURLを貼ったとき'));
api(section('async function saveLink(', '/* ============ 札の掛け替え(計画書4.3)'));
elements.fUrl.value = 'https://x.com/example/status/555?a=share&s=46';
elements.fNote.value = '個人メモ';
const uiMeta=api('makeXPostMetadata')(elements.fUrl.value,{id:'555',handle:'example'},'Example','新規追加する投稿本文。','x-fxtwitter');
const savePromise = api('saveLink()');
assert.equal(api('uiRequestCount'),1,'save starts a fetch even without a change event');
assert.equal(api('F.saving')!==null,true);
api('uiResolve')({ok:true,status:'complete',data:uiMeta});
await savePromise;
const storedLink=api('state.items[0]');
assert.equal(storedLink.description,uiMeta.description);
assert.equal(storedLink.title,uiMeta.title);
assert.equal(storedLink.note,'個人メモ');
assert.equal(storedLink.xAccount.name,'Example');
assert.equal(api('uiRequestCount'),1,'no duplicate on save');
elements.linkSheet.open=true;
api("F.mode='edit'; F.id=state.items[0].id");
const refreshPromise=api('refetchInSheet()');
assert.ok(api('F.refetching'), 'save is locked during an explicit refresh');
await api('saveLink()');
assert.equal(elements.linkSheet.open,true,'pressing save before metadata arrives cannot close the form');
const newMeta=api('makeXPostMetadata')(elements.fUrl.value,{id:'555',handle:'example'},'New account name','取り直した新しい本文。','x-fxtwitter');
api('uiResolve')({ok:true,status:'complete',data:newMeta});
await refreshPromise;
assert.equal(api('F.refetching'),null);
assert.equal(api('lastDiff.autoApplied'),true);
assert.equal(elements.fTitle.value,newMeta.title,'fresh title is already in the form');
assert.equal(elements.fDescription.value,newMeta.description,'fresh body is already in the form');
assert.equal(api('F.xAccount.name'),'New account name','fresh author immediately reflected');
assert.equal(api('state.items[0].xAccount.name'),'Example','stored author remains unchanged until Save');
api('applyRefetchChoice')('xAccount',false);
assert.equal(api('F.xAccount.name'),'Example');
api('applyRefetchChoice')('xAccount',true);

assert.equal(api('state.items[0].description'),uiMeta.description,'nothing is committed until Save');
api('applyRefetchChoice')('title',false);
assert.equal(elements.fTitle.value,uiMeta.title,'unchecking restores previous title');
api('applyRefetchChoice')('description',false);
assert.equal(elements.fDescription.value,uiMeta.description,'unchecking restores previous body');
api('applyRefetchChoice')('title',true);
api('applyRefetchChoice')('description',true);
await api('saveLink()');
assert.equal(api('state.items[0].title'),newMeta.title,'direct save commits the new title');
assert.equal(api('state.items[0].description'),newMeta.description,'direct save commits the new body');
assert.equal(api('state.items[0].note'),'個人メモ');
assert.equal(api('state.items[0].xAccount.name'),'New account name');
assert.equal(display({...api('state.items[0]'),title:'ユーザーが編集したタイトル'}).by,'New account name(@example)');

elements.linkSheet.open=true;
api('F.mode="edit"; F.id=state.items[0].id');
elements.fTitle.value='ユーザーのタイトル';
const nameOnly=api('refetchInSheet()');
const nameOnlyMeta=api('makeXPostMetadata')(elements.fUrl.value,{id:'555',handle:'example'},'Second rename',newMeta.description,'x-fxtwitter');
api('uiResolve')({ok:true,status:'complete',data:nameOnlyMeta});
await nameOnly;
api('applyRefetchChoice')('title',false);
await api('saveLink()');
assert.equal(api('state.items[0].title'),'ユーザーのタイトル');
assert.equal(api('state.items[0].xAccount.name'),'Second rename');
assert.equal(display(api('state.items[0]')).sourceLabel,'X・Second rename');
elements.linkSheet.open=true;
api('F.mode="edit"; F.id=state.items[0].id');
const partialRefresh = api('refetchInSheet()');
api('uiResolve')({ok:true,status:'partial',data:{title:'更新したタイトル',description:''}});
await partialRefresh;
assert.equal(elements.fTitle.value,'更新したタイトル');
assert.equal(elements.fDescription.value,newMeta.description,'partial response does not clear previous body');
assert.equal(api('F.xAccount.name'),'Second rename','partial response does not clear previous account');

// Saving must wait even when the previous 6.5-second deadline passes.
elements.fUrl.value='https://x.com/example/status/556?s=46';
elements.fTitle.value=''; elements.fDescription.value=''; elements.linkSheet.open=true;
api("Object.assign(F,{mode:'add',id:null,lastUrl:'',saving:null,autoTitle:'',descriptionUrl:'',descriptionSource:''})");
const originalTimer=sandbox.setTimeout;
sandbox.setTimeout=(fn,ms,...args)=>originalTimer(fn,ms===6500?5:ms,...args);
const delayedSave=api('saveLink()');
const signalAtSave=api('uiRequestSignal');
await new Promise(resolve=>originalTimer(resolve,15));
assert.equal(elements.linkSheet.open,true);
assert.equal(api('state.items.some(i=>i.url.includes("status/556"))'),false);
assert.equal(signalAtSave.aborted,false,'the ongoing request is still active');
const delayedMeta=api('makeXPostMetadata')(elements.fUrl.value,{id:'556',handle:'example'},'Example','遅れて届いた本文。','x-oembed');
api('uiResolve')({ok:true,status:'complete',data:delayedMeta});
await delayedSave;
await new Promise(resolve=>setTimeout(resolve,0));
assert.equal(api('state.items[0].description'),delayedMeta.description);
assert.equal(api('state.items[0].title'),delayedMeta.title);
assert.equal(api('state.items[0].xAccount.name'),'Example');
sandbox.setTimeout=originalTimer;

console.log('metadata core unit regression: PASS');
