import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'area-eir-test-'));
Object.assign(process.env, { NODE_ENV: 'test', IS_TEST: 'true', DB_PATH: path.join(temp, 'test.db'),
  UPLOADS_DIR: path.join(temp, 'uploads'), GROUP_ALLOCATIONS_PATH: path.join(temp, 'groups.json'),
  BACKUP_DIR: path.join(temp, 'backups'), EXCEL_PATH: path.join(temp, 'absent.xlsx'),
  JWT_SECRET: randomBytes(48).toString('hex'), SUPABASE_URL: '', SUPABASE_SERVICE_ROLE_KEY: '', SUPABASE_SECRET_KEY: '' });
fs.writeFileSync(process.env.DB_PATH, '');
const { db } = await import('../db/database.js');
const { createTrip } = await import('../services/trip.service.js');
const { lockPeriod } = await import('../services/periodLock.service.js');
const { default: app } = await import('../index.js');
const { default: jwt } = await import('jsonwebtoken');
const now = new Date().toISOString();
for (const [id, role, area] of [['test-director','DIRECTOR',null], ['area-a','AREA_MANAGER','AREA A'], ['area-b','AREA_MANAGER','AREA B'], ['no-area','AREA_MANAGER',null]]) {
  db.prepare('INSERT INTO users(id,username,password_hash,full_name,role,area_id,is_active,created_at,updated_at) VALUES(?,?,?,?,?,?,1,?,?)')
    .run(id,id,randomBytes(24).toString('hex'),id,role,area,now,now);
}
const user = { id: 'test-director', userId: 'test-director', username: 'test-director', role: 'DIRECTOR' };
for (const area of ['A','B']) db.prepare('INSERT INTO drivers(id,full_name,area_id,created_at,updated_at) VALUES(?,?,?,?,?)').run('driver-'+area,'TEST DRIVER '+area,'AREA '+area,now,now);
const trips = {};
for (const area of ['A','B']) trips[area] = [1,2].map(i => createTrip({ tripData: { trip_date: '2099-06-10', customer_name: 'TEST CUSTOMER '+area+i, driver_id: 'driver-'+area, area_id: 'AREA '+area, base_revenue: 1000000 }, user }).id);
const server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve));
const base = 'http://127.0.0.1:'+server.address().port;
const auth = id => jwt.sign({ userId: id }, process.env.JWT_SECRET);
async function call(method, route, body, actor='area-a') {
  const form = body instanceof FormData;
  const response = await fetch(base+route, { method, headers: { Authorization: 'Bearer '+auth(actor), ...(!form ? { 'Content-Type':'application/json' } : {}) }, body: body === undefined ? undefined : form ? body : JSON.stringify(body) });
  return { response, status: response.status, body: await response.json() };
}
const expense = async (trip_id, actor='test-director') => (await call('POST','/api/v1/expenses',{ trip_id, expense_type:'REPAIR', amount:12345 },actor)).body.data.expense.id;
let passed=0, failed=0;
async function check(name, fn) { try { await fn(); passed++; console.log('PASS',name); } catch(error) { failed++; console.error('FAIL', name, error.message); } }
const denied = result => assert.ok([403,404].includes(result.status),'must deny access, got '+result.status);
try {
  await check('Both area managers list/search only their own trips and can read own expense detail',async()=>{
    for(const area of ['A','B']) {
      const actor='area-'+area.toLowerCase(), other=area==='A'?'B':'A';
      for(const suffix of ['?limit=50','?limit=100&search=TEST','?search='+encodeURIComponent('TEST CUSTOMER '+other)]) {
        const r=await call('GET','/api/v1/data/trips'+suffix,undefined,actor);assert.equal(r.status,200);
        assert.ok(r.body.data.every(t=>t.area_id==='AREA '+area));
      }
      assert.equal((await call('GET','/api/v1/expenses/trip/'+trips[area][0],undefined,actor)).status,200);
      denied(await call('GET','/api/v1/expenses/trip/'+trips[other][0],undefined,actor));
      denied(await call('GET','/api/v1/business/trip/'+trips[other][0],undefined,actor));
    }
  });
  await check('Area manager cannot create/update/delete expenses or EIR on another area',async()=>{
    const id=await expense(trips.B[0]);
    denied(await call('POST','/api/v1/expenses',{trip_id:trips.B[0],expense_type:'REPAIR',amount:1}));
    denied(await call('PUT','/api/v1/expenses/'+id,{amount:1}));
    denied(await call('DELETE','/api/v1/expenses/'+id));
    denied(await call('POST','/api/v1/expenses/trip/'+trips.B[0]+'/batch',{expenses:[{expense_type:'REPAIR',amount:1}]}));
    denied(await call('PUT','/api/v1/trips/'+trips.B[0]+'/eir-status',{eir_status:'DA_TRA'}));
    denied(await call('DELETE','/api/v1/trips/'+trips.B[0]+'/eir-photo'));
    denied(await call('POST','/api/v1/trips/'+trips.B[0]+'/eir-photo',{photo_base64:'aGVsbG8='}));
    assert.equal(db.prepare('SELECT amount FROM expenses WHERE id=?').get(id).amount,12345);
  });
  await check('Legacy NULL expense cannot be moved into another area, nor evaluate its trip',async()=>{
    const id=await expense(trips.A[0]);
    denied(await call('PUT','/api/v1/expenses/'+id,{trip_id:trips.B[0]}));
    denied(await call('POST','/api/v1/expenses/evaluate',{tripId:trips.B[0],expenseType:'TOLL_BOT',amount:10}));
    assert.equal(db.prepare('SELECT trip_id FROM expenses WHERE id=?').get(id).trip_id,trips.A[0]);
  });
  await check('Advances in another area cannot be created, settled, edited or deleted',async()=>{
    const data={trip_id:trips.B[0],driver_id:'driver-B',advance_date:'2099-06-10',advance_amount:20000};
    const made=await call('POST','/api/v1/advances',data,'test-director');assert.equal(made.status,201);
    const id=made.body.data.id;
    denied(await call('POST','/api/v1/advances',data));
    denied(await call('PUT','/api/v1/advances/'+id,{advance_amount:1}));
    denied(await call('PUT','/api/v1/advances/'+id+'/settle',{settled_amount:1}));
    denied(await call('DELETE','/api/v1/advances/'+id));
    denied(await call('GET','/api/v1/advances/trip/'+trips.B[0]));
    const own=await call('GET','/api/v1/advances?trip_id='+trips.B[0]);assert.equal(own.status,200);assert.deepEqual(own.body.data.items,[]);
  });
  await check('No-area manager is forbidden; manage/backup/unlock remain director-only',async()=>{
    for(const route of ['/api/v1/data/trips','/api/v1/data/trips?search=TEST','/api/v1/expenses/trip/'+trips.A[0]]) assert.equal((await call('GET',route,undefined,'no-area')).status,403);
    for(const route of ['/api/v1/manage/metadata','/api/v1/backup/daily']) assert.equal((await call('GET',route)).status,403);
    assert.equal((await call('POST','/api/v1/period-lock/unlock',{period_month:'2099-06'})).status,403);
  });
  if (!process.argv.includes('--area-only')) {
    const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aapcAAAAASUVORK5CYII=','base64');
    const jpg=Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDDooooA//Z','base64');
    const form=(bytes,name='photo.png',type='image/png')=>{const data=new FormData();data.append('photo',new Blob([bytes],{type}),name);return data;};
    await check('PNG/JPEG via JSON base64 and multipart save, read no-store and delete actual files',async()=>{
      for(const [bytes,extension,mime] of [[png,'png','image/png'],[jpg,'jpg','image/jpeg']]) for(const file of [false,true]) {
        const body=file?form(bytes,'photo.'+extension,mime):{photo_base64:'data:'+mime+';base64,'+bytes.toString('base64')};
        const r=await call('POST','/api/v1/trips/'+trips.A[0]+'/eir-photo',body);assert.equal(r.status,200,JSON.stringify(r.body));
        assert.equal(r.body.data.trip.eir_status,'DA_TRA');assert.match(r.response.headers.get('cache-control'),/no-store/);
        const url=r.body.data.photoUrl, physical=path.join(process.env.UPLOADS_DIR,'eir',path.basename(url));assert.ok(fs.existsSync(physical));
        const image=await fetch(base+url,{headers:{Authorization:'Bearer '+auth('area-a')}});assert.equal(image.status,200);assert.match(image.headers.get('cache-control'),/no-store/);assert.deepEqual(Buffer.from(await image.arrayBuffer()),bytes);
        assert.equal((await fetch(base+url,{headers:{Authorization:'Bearer '+auth('area-b')}})).status,403);
        assert.equal((await fetch(base+url,{headers:{Authorization:'Bearer '+auth('no-area')}})).status,403);
        const removed=await call('DELETE','/api/v1/trips/'+trips.A[0]+'/eir-photo');assert.equal(removed.status,200);assert.equal(removed.body.data.eir_status,'CHUA_TRA');assert.ok(!fs.existsSync(physical));
      }
    });
    await check('Fake image, oversized file/base64 and unknown trip return clear 4xx without orphan files',async()=>{
      const before=fs.readdirSync(path.join(process.env.UPLOADS_DIR,'eir'));
      for(const body of [form(Buffer.from('<html>fake</html>')),{photo_base64:'data:image/png;base64,'+Buffer.from('<html/>').toString('base64')}, form(Buffer.alloc(15*1024*1024+1),'big.png'), {photo_base64:Buffer.alloc(11*1024*1024).toString('base64')}]) {
        const r=await call('POST','/api/v1/trips/'+trips.A[1]+'/eir-photo',body);assert.ok(r.status>=400&&r.status<500);assert.ok(r.body.error);assert.match(r.response.headers.get('cache-control'),/no-store/);
      }
      const missing=await call('POST','/api/v1/trips/unknown/eir-photo',form(png),'test-director');assert.equal(missing.status,404);
      assert.deepEqual(fs.readdirSync(path.join(process.env.UPLOADS_DIR,'eir')),before);
    });
    await check('Locked month blocks upload/delete/status before writing multipart files',async()=>{
      const id=createTrip({tripData:{trip_date:'2099-07-10',customer_name:'TEST LOCK',area_id:'AREA A',base_revenue:1000000},user}).id;
      lockPeriod({periodMonth:'2099-07',user});const before=fs.readdirSync(path.join(process.env.UPLOADS_DIR,'eir'));
      for(const body of [form(png),{photo_base64:png.toString('base64')}]) assert.equal((await call('POST','/api/v1/trips/'+id+'/eir-photo',body)).status,423);
      assert.equal((await call('DELETE','/api/v1/trips/'+id+'/eir-photo')).status,423);
      assert.equal((await call('PUT','/api/v1/trips/'+id+'/eir-status',{eir_status:'DA_TRA'})).status,423);
      assert.deepEqual(fs.readdirSync(path.join(process.env.UPLOADS_DIR,'eir')),before);
    });
  }
} finally {server.closeAllConnections();await new Promise(resolve=>server.close(resolve));db.close();fs.rmSync(temp,{recursive:true,force:true});}
console.log(JSON.stringify({passed,failed,excelParser:process.env.EXCEL_PARSER_ISOLATED?'isolated':'installed'}));process.exitCode=failed?1:0;
