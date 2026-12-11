import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
test('private match, hidden hands, completed record',async()=>{const dir=mkdtempSync(join(tmpdir(),'spa-'));const port=19381;const child=spawn(process.execPath,['server.js'],{env:{...process.env,PORT:String(port),DATA_FILE:join(dir,'records.json')}});const base=`http://127.0.0.1:${port}`;async function api(a,b={}){const r=await fetch(base+'/api/'+a,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b)});const x=await r.json();assert.ok(r.ok,JSON.stringify(x));return x}try{for(let i=0;i<50;i++){try{await fetch(base);break}catch{await new Promise(r=>setTimeout(r,50))}}const a=await api('create',{name:'A',target:1}),b=await api('join',{code:a.code,name:'B'});await api('start',a);await api('ready',a);await api('ready',b);for(let i=0;i<10;i++){let s=await api('state',a);let who=s.mine.turn===0?a:b;let t=(await api('state',who)).mine;assert.ok(!('h' in t));let lead=t.cards[t.lead];let c=t.hand.find(c=>lead&&c.s===lead.s)||t.hand[0];await api('play',{...who,card:c})}let records=await api('records');assert.equal(records.length,1);assert.equal(records[0].players.length,2)}finally{child.kill();rmSync(dir,{recursive:true,force:true})}});
