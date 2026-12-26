import test from 'node:test';
import assert from 'node:assert/strict';
import { imageReferences } from './references.mjs';

const image = start => ({attachmentId:`sha256:${start.padEnd(64,'0')}`, mediaType:'image/png', name:'same.png', bytes:8, width:1, height:1});
const a=image('abcd1234ac'), b=image('abcd1234ab'), c=image('facecafe');
const user = (id, ...images) => ({type:'user/message', data:{id, role:'user', content:images.map(attachment=>({type:'image',attachment}))}});
const text = value => ({type:'text',text:JSON.stringify(value)});
const index = (events, options={}) => imageReferences({id:'s',readEvents:async()=>events,...options});

test('resolve historical image blocks, ignore plain text and non-image files, and disambiguate by the first differing digit', async()=>{
  const {resolve,shorten}=await index([
    user('one',a,a),{type:'tool/result',data:{message:{content:[{type:'image',attachment:b,offloaded:true}]}}},
    {type:'user/message',data:{content:[text(c),{type:'file',attachment:{...c,name:'notes.txt'}}]}}, {type:'assistant/message',data:user('bad',c).data},
  ]);
  assert.equal(shorten(a.attachmentId),'abcd1234ac');
  assert.throws(()=>resolve('abcd1234'),/abcd1234ac, abcd1234ab/);
  for(const value of ['ABCD1234AC',a.attachmentId,a.attachmentId.slice(7),'sha256:abcd1234ac']) assert.deepEqual(resolve(value),a);
  assert.deepEqual(resolve('abcd1234ab'),b);
  for(const value of ['facecafe','abcd123','sha256:bad','1'.repeat(65),'I1']) assert.throws(()=>resolve(value));
  assert.equal(resolve('./abcd1234'),undefined);
});

test('original file IDs share prefix collision checks and prefer identical admitted images',async()=>{
  const file={attachmentId:b.attachmentId,name:'source.PNG',bytes:8};
  const message=user('photo',a);
  message.data.content.push({type:'file',attachment:file});
  const refs=await index([message]);
  assert.throws(()=>refs.resolve('abcd1234'),/Ambiguous/);
  assert.equal(refs.resolve('sha256:abcd1234ab'),file);
  assert.equal(refs.isOriginal(file),true);
  const both=await index([message,user('image',b)]);
  assert.equal(both.resolve('abcd1234ab'),b);
  assert.equal(both.isOriginal(b),false);
});

test('only genuine old notices and reference messages bind legacy labels, including offloaded duplicates', async()=>{
  const kind='dsh-lpipe-focus';
  const notice={type:'user/message',data:{source:{kind,layer:'image-ids',form:'notice',messageIds:['a','b']},
    content:[{type:'text',text:'<system-reminder>Image IDs in message order: I7 | I8 (offloaded) I7</system-reminder>'}]}};
  const old=user('ref',c);
  old.data.source={kind,layer:'references',images:['I91']};
  const history=[user('a',a),user('b',b,a),notice,old,user('new',image('aa00bf02'))];
  const {resolve}=await index(history);
  assert.equal(resolve('I7'),a);
  assert.equal(resolve('I8'),b);
  assert.equal(resolve('I91'),c);
  for(const value of ['I1','I9','I92']) assert.throws(()=>resolve(value));
  const fake=structuredClone(notice);
  fake.data.source.kind='user';
  const withoutNotice=await index([history[0],history[1],fake]);
  assert.throws(()=>withoutNotice.resolve('I7'));
  const conflict=structuredClone(old);
  conflict.data.source.images=['I7'];
  const conflicting=await index([...history,conflict]);
  assert.throws(()=>conflicting.resolve('I7'));
});

test('own completed text-only tasks survive later collisions, with no inherited task metadata or unverified receipts', async()=>{
  const call={seq:1,type:'tool/call',data:{name:'imagen_generate',callId:'g',turn:1,step:1}};
  const summary={task_id:'t',status:'completed',images:['abcd1234']};
  const result={seq:2,type:'tool/result',data:{turn:1,step:1,meta:{...summary,images:[a]},message:{role:'tool',toolCallId:'g',source:{kind:'tool',callId:'g'},content:[text(summary)]}}};
  const other=user('visible',b);
  const history=[call,result,other];
  const {resolve}=await index(history);
  assert.deepEqual(resolve('abcd1234ac'),a);
  assert.throws(()=>resolve('abcd1234'),/Ambiguous/);
  const fork=await index(history,{isOwnSeq:()=>false});
  assert.deepEqual(fork.resolve('abcd1234'),b);
  for(const events of [[result],[{...call,data:{...call.data,name:'fake'}},result],[call,{...result,data:{...result.data,error:true}}]]) {
    const invalid=await index(events);
    assert.throws(()=>invalid.resolve('abcd1234'));
  }
});
