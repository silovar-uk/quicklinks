// Run with: node --test tests/sync-safety.test.cjs
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
const sync=read('sync.js'),core=read('core.js');
const slice=(s,a,b)=>{const start=s.indexOf(a),end=s.indexOf(b,start);assert.ok(start>=0&&end>start);return s.slice(start,end);};
const f=new Function("let n=0;const uid=()=> 'restored-'+(++n);"+slice(sync,"  function clone(","  function defaultMeta(")+slice(sync,"  function ids(","  function recordDeletion(")+slice(sync,"  function mergeField(","  async function masterKey(")+"return {mergePayload,resolveConflicts,recoveryCandidate,recoveryKey};")();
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
