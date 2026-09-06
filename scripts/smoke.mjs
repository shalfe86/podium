import assert from 'node:assert/strict';
const base=process.argv[2]??'http://localhost:3000';
for(const path of ['/','/lineup','/history','/standings','/settings','/auth','/leagues','/profile','/manifest.webmanifest','/icons/icon-192.png','/icons/icon-512.png','/sw.js']){const r=await fetch(base+path);assert.equal(r.status,200,path);}
let r=await fetch(base+'/api/demo');assert.equal(r.headers.get('cache-control'),'no-store');let d=await r.json();assert.equal(d.positions,6);assert.equal(d.results.length,10);
async function act(action,payload){const r=await fetch(base+'/api/demo',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({state:d.state,action,payload})});assert.equal(r.status,200,action);d=await r.json();}
const ids=d.state.draft;await act('tick');assert.equal(d.state.events.length,1);await act('finish');assert.equal(d.state.phase,'final');assert.equal(d.state.history.length,4);await act('practice');assert.equal(d.state.phase,'upcoming');await act('draft',ids);await act('lock');assert.equal(d.results.length,10);await act('finish');assert.equal(d.state.phase,'final');
const unauthorized=await fetch(base+'/api/cron/sync');assert.equal(unauthorized.status,401);
console.log('HTTP smoke passed: 12 pages/assets, demo submit→lock→score→finalize, no-store, and cron authorization.');
