// Run with: node --test tests/sync-safety.test.cjs
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const sync=read('sync.js'),core=read('core.js');
const slice=(s,a,b)=>{const start=s.indexOf(a),end=s.indexOf(b,start);assert.ok(start>=0&&end>start);return s.slice(start,end);};
const f=new Function("let n=0;const uid=()=> 'restored-'+(++n);"+slice(core,"function mergeReadings(","function searchLinks(")+slice(core,"function cleanText(","function safeHttpUrl(")+slice(core,"function xPostIdentity(","function makeXPostMetadata(")+slice(sync,"  function clone(","  function defaultMeta(")+slice(sync,"  function linkItem(","  function normalizeThoughtTags(")+slice(sync,"  function ids(","  function recordDeletion(")+slice(sync,"  function mergeField(","  async function masterKey(")+slice(sync,"  function groupCandidate(","  function restoreRecovery(")+"return {mergePayload,resolveConflicts,recoveryCandidate,recoveryKey,pendingRecoveryKey,planRecovery,linkItem};")();
const rebase=new Function(slice(core,"function equalLocal(","function rebaseLocalNames(")+"return rebaseLocalRecords")();
const A={id:"a",title:"A",url:"https://example.com/a",projectName:"未分類",note:"",favoriteType:"none",favoriteExpiry:null}, B={...A,id:"b",title:"B",url:"https://example.com/b"};
const p=(links,tombstones={links:{},prompts:{},thoughts:{}})=>({links,prompts:[],thoughts:[],projects:[],promptCategories:[],projectColors:{},tombstones});
const t={links:{a:"2026-12-07T00:00:00Z"},prompts:{},thoughts:{}};
for(const [name,b,l,r,n] of [["independent adds",p([]),p([A]),p([B]),2],["missing local",p([A]),p([]),p([A]),1],["missing remote",p([A]),p([A]),p([]),1],["missing both",p([A]),p([]),p([]),1],["explicit deletion",p([A]),p([A]),p([],t),0],["distinct fragments",null,p([{...A,id:"x",url:A.url+"#one"},{...A,id:"y",url:A.url+"#two"}]),p([A]),3]])test(name,()=>{const x=f.mergePayload(b,l,r);assert.equal(x.merged.links.length,n);assert.ok(x.merged.links.every(x=>x.title&&x.url));});
test('delete-edit conflict preserves selected edit as new ID',()=>{const x=f.mergePayload(p([A]),p([{...A,title:"edited"}]),p([],t));assert.equal(x.conflicts.length,1);assert.equal(x.conflicts[0].type,"delete-edit");const keep=f.resolveConflicts(x.merged,x.conflicts,{0:"local"});assert.equal(keep.links.length,1);assert.notEqual(keep.links[0].id,"a");assert.equal(keep.links[0].title,"edited");assert.equal(f.resolveConflicts(x.merged,x.conflicts,{0:"delete"}).links.length,0);});
test('stale tab retains new records and respects external removal',()=>{assert.equal(rebase([A],[{...A,title:"edited"}],[A,B]).length,2);assert.equal(rebase([A,B],[A,B],[A]).length,1);});
test('JavaScript syntax',()=>{for(const name of ['core.js','sync.js','ui.js','thoughts.js'])assert.doesNotThrow(()=>new Function(read(name)));});

test('legacy missing required fields recover from another replica',()=>{const x=f.mergePayload(p([A]),p([A]),p([{...A,title:undefined,url:undefined}])).merged;assert.equal(x.links[0].title,A.title);assert.equal(x.links[0].url,A.url);});
test('unrecoverable URL is preserved in recovery, other links sync',()=>{const x=f.mergePayload(null,p([A]),p([{id:'broken',title:'old'}])).merged;assert.equal(x.links.length,1);assert.ok(x.recovery.some(y=>y.record.id==='broken'));assert.equal(f.mergePayload(x,p([]),p([])).merged.recovery.length,1);});
test('missing and duplicate IDs preserve distinct records',()=>{for(const list of [[{...A,id:''},{...B,id:''}],[A,{...B,id:A.id}]]){const x=f.mergePayload(null,p([]),p(list)).merged;assert.equal(x.links.length,2);assert.equal(new Set(x.links.map(y=>y.id)).size,2);}});
test('legacy thought without an ID can sync',()=>{const local={...p([]),thoughts:[{body:'old note'}]};const x=f.mergePayload(null,local,null).merged;assert.ok(x.thoughts[0].id);assert.equal(x.thoughts[0].body,'old note');});

test('recovery finds unique cache description but refuses ambiguous URLs',()=>{const record={id:'missing',description:'a sufficiently long description for testing'},entry={kind:'links',reason:'missing-url',record};const url='https://example.com/real',data={description:record.description,title:'Recovered'};assert.equal(f.recoveryCandidate(entry,[],{[url]:{data}}).url,url);assert.equal(f.recoveryCandidate(entry,[],{[url]:{data},'https://example.com/other':{data}}),null);assert.equal(f.recoveryCandidate(entry,[],{}),null);});
test('resolved recovery does not reappear from older replica',()=>{const entry={kind:'links',reason:'missing-url',record:{id:A.id,description:'old'}};const base={...p([]),recovery:[entry]},local={...p([A]),recoveryResolved:[f.recoveryKey(entry)]};const x=f.mergePayload(base,local,base).merged;assert.equal(x.recovery.length,0);assert.equal(x.links.length,1);});

test('one click restores incomplete record visibly without inventing original URL',()=>{const entry={kind:'links',reason:'missing-url',record:{id:'old',description:'saved description'}},key=f.recoveryKey(entry),g={key,entry,entries:[entry]},sources={records:[],cache:{}};const first=f.planRecovery([g],[],sources,{});assert.equal(first.provisional,1);assert.equal(f.pendingRecoveryKey(first.added[0].url),key);assert.equal(first.resolved.length,0);assert.equal(f.planRecovery([g],first.added,sources,{}).added.length,0);const upgraded=f.planRecovery([g],first.added,{records:[{...entry.record,url:'https://example.com/source',title:'Original'}],cache:{}},{});assert.equal(upgraded.updated[0].id,first.added[0].id);assert.equal(upgraded.updated[0].url,'https://example.com/source');assert.equal(upgraded.resolved.length,1);});

test('partial legacy record never clears known title URL note or favorite',()=>{const a={...A,note:'important',favoriteType:'normal'},broken={id:a.id,description:'retained'};for(const [l,r] of [[a,broken],[broken,a],[null,broken]]){const x=f.mergePayload(p([a]),p(l?[l]:[]),p(r?[r]:[])).merged.links[0];for(const k of ['title','url','note','favoriteType'])assert.equal(x[k],a[k]);}});
test('24 provisional items survive repeated recovery and partial upgrade plus remote additions',()=>{const groups=Array.from({length:24},(_,i)=>{const entry={kind:'links',reason:'missing-url',record:{id:'old-'+i,description:i===23?'':'saved description '+i}};return {key:f.recoveryKey(entry),entry,entries:[entry]};});const sources={records:[],cache:{}},first=f.planRecovery(groups,[A],sources,{});assert.equal(first.added.length,24);assert.equal(first.provisional,24);assert.equal(f.planRecovery(groups,[A,...first.added],sources,{}).added.length,0);const records=groups.slice(0,12).map(g=>({...g.entry.record,title:'Recovered',url:'https://example.com/'+g.entry.record.id}));const upgrade=f.planRecovery(groups,[A,...first.added],{records,cache:{}},{});assert.equal(upgrade.updated.length,12);const updated=new Map(upgrade.updated.map(x=>[x.id,x])),after=[A,...first.added.map(x=>updated.get(x.id)||x)];const recovery=groups.map(x=>x.entry);const merged=f.mergePayload({...p([A]),recovery},{...p(after),recoveryResolved:upgrade.resolved},{...p([A,B]),recovery}).merged;assert.equal(merged.links.length,26);assert.equal(merged.recovery.length,12);});

test('X account metadata survives sync, title edits and older replicas',()=>{
  const old={...A,url:'https://x.com/example/status/123',xAccount:{postId:'123',name:'Old name',handle:'example',fetchedAt:'2026-12-20T00:00:00Z'}};
  const fresh={...old,xAccount:{...old.xAccount,name:'New name',fetchedAt:'2026-12-21T00:00:00Z'}};
  const legacy={...old,title:'Custom title'};delete legacy.xAccount;
  assert.equal(f.linkItem(fresh).xAccount.name,'New name');
  const merged=f.mergePayload(p([old]),p([fresh]),p([legacy]));
  assert.equal(merged.conflicts.length,0);
  assert.equal(merged.merged.links[0].xAccount.name,'New name');
  assert.equal(merged.merged.links[0].title,'Custom title');
  const partial={...fresh,xAccount:{...fresh.xAccount,name:'',fetchedAt:'2026-12-22T00:00:00Z'}};
  const kept=f.mergePayload(p([old]),p([fresh]),p([partial]));
  assert.equal(kept.merged.links[0].xAccount.name,'New name');
  assert.equal(f.linkItem({...fresh,url:'https://x.com/example/status/999'}).xAccount,undefined);
});

test('category reading edits sync independently and resets survive older clients',()=>{
  const old={'links:仕事':{value:'おしごと',time:1}};
  const reset={'links:仕事':{value:'',time:2}};
  const prompt={'prompts:仕事':{value:'しごと',time:3}};
  const base={...p([A]),readings:old};
  const local={...base,readings:{...old,...prompt}};
  const remote={...base,readings:reset};
  const {merged}=f.mergePayload(base,local,remote);
  assert.deepEqual(merged.readings,reset); // 廃止したプロンプトの読みは残さない
  assert.deepEqual(f.mergePayload(merged,merged,p([A])).merged.readings,merged.readings);
});

test('aliases sync separately from readings and stay specific to links',()=>{
  const local={...p([A]),readings:{'aliases:links:調査':{value:'リサーチ、research',time:2}}};
  const remote={...p([A]),readings:{'links:調査':{value:'ちょうさ',time:1},'aliases:prompts:調査':{value:'論文',time:3}}};
  const {merged}=f.mergePayload(null,local,remote);
  assert.deepEqual(merged.readings,{...local.readings,'links:調査':remote.readings['links:調査']});
});

test('retired prompts vanish from every replica while links stay, and old clients get tombstones',()=>{
  const withPrompts=(links,...ids)=>({...p(links),prompts:ids.map(id=>({id,title:id,body:'本文',categoryName:'X'})),promptCategories:['X'],recovery:[{kind:'prompts',reason:'duplicate-id',record:{id:'z',body:'本文'}}]});
  const base=withPrompts([A],'p1'),remote=withPrompts([A,B],'p1','p2'),before=JSON.stringify(remote);
  const {merged,conflicts}=f.mergePayload(base,p([A]),remote);
  assert.deepEqual([merged.links.map(x=>x.id),merged.prompts,merged.promptCategories,merged.recovery],[['a','b'],[],[],[]]);
  assert.deepEqual(Object.keys(merged.tombstones.prompts).sort(),['p1','p2']);
  assert.equal(conflicts.length,0);
  assert.ok(!JSON.stringify(merged).includes('本文'));
  assert.equal(JSON.stringify(remote),before);
});
