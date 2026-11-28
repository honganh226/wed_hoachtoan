import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';
const temp=fs.mkdtempSync(path.join(os.tmpdir(),'compact-history-'));
Object.assign(process.env,{NODE_ENV:'test',IS_TEST:'true',DB_PATH:path.join(temp,'test.db'),GROUP_ALLOCATIONS_PATH:path.join(temp,'groups.json'),EXCEL_PATH:path.join(temp,'absent.xlsx'),JWT_SECRET:randomBytes(48).toString('hex'),SUPABASE_URL:'',SUPABASE_SERVICE_ROLE_KEY:'',SUPABASE_SECRET_KEY:''});
fs.writeFileSync(process.env.DB_PATH,'');
const {db}=await import('../db/database.js');
const {createTrip}=await import('../services/trip.service.js');
const {createExpense}=await import('../services/expense.service.js');
const {listEntity,saveEntity,deleteEntity,undoChange,history,savePaymentStatusBatch,clearContainerTypeBatch}=await import('../services/directorData.service.js');
const {invalidateExcelMonthCache}=await import('../services/excelMonthService.js');
const {lockPeriod}=await import('../services/periodLock.service.js');
const user={id:'history-test',userId:'history-test',username:'history-test',role:'DIRECTOR'};
const row=id=>listEntity('trips').find(r=>r.id===id);
const mk=(extra={})=>createTrip({tripData:{trip_date:'2099-06-10',customer_name:'TEST HISTORY',base_revenue:1000000,...extra},user}).id;
const last=id=>db.prepare('SELECT * FROM director_history WHERE record_id=? ORDER BY rowid DESC LIMIT 1').get(id);
const edit=(id,values,reason='TEST EDIT')=>saveEntity('trips',id,values,row(id)._version,user,reason);
const financial=r=>[r.cuoc_goc,r.vat_amount,r.cuoc_co_vat,r.khoan_tru_17,r.cuoc_sau_tru_17,r.chenh_lech_sau_tru_17,r.received_amount,r.offset_amount,r.fare_balance_base];
const insertOld=(id,before,after)=>{
 const h=randomUUID();db.prepare('INSERT INTO director_history(id,entity,record_id,before_value,after_value,actor,reason,created_at,is_undone) VALUES(?,?,?,?,?,?,?,?,0)').run(h,'trips',id,JSON.stringify(before),JSON.stringify(after),user.username,'TEST LEGACY',new Date().toISOString());return h;
};
let passed=0;const measurements={};
const check=async(name,fn)=>{await fn();passed++;console.log('PASS',name);};
try {
 await check('One editable fare field creates <1KB full history row; undo restores money/debt and logs a normal write',()=>{
  const id=mk();const before=row(id);edit(id,{cuoc_goc:1200000},'TEST SMALL');const after=row(id);const h=last(id),payload=JSON.parse(h.after_value);
  assert.equal(payload.format,'changes1');assert.deepEqual(payload.changes,{cuoc_goc:[1000000,1200000]});assert.equal(payload.after_version,after._version);
  const legacy={...h,before_value:JSON.stringify(Object.fromEntries(Object.entries(before).filter(([key])=>key!=='_version'))),after_value:JSON.stringify(Object.fromEntries(Object.entries(after).filter(([key])=>key!=='_version')))};
  measurements.legacyBytes=Buffer.byteLength(JSON.stringify(legacy));measurements.compactBytes=Buffer.byteLength(JSON.stringify(h));assert.ok(measurements.compactBytes<1024,JSON.stringify(measurements));
  const n=db.prepare('SELECT count(*) AS n FROM director_history').get().n;undoChange(h.id,user);assert.deepEqual(financial(row(id)),financial(before));
  assert.equal(db.prepare('SELECT count(*) AS n FROM director_history').get().n,n+1);assert.equal(db.prepare('SELECT is_undone FROM director_history WHERE id=?').get(h.id).is_undone,1);
  const patch=JSON.parse(db.prepare("SELECT value FROM director_records WHERE entity='trips' AND record_id=?").get(id).value);
  for(const field of ['additional_expenses','chenh_lech_sau_tru_17','_version','source_cells'])assert.ok(!(field in patch),field);
  const profit=row(id).chenh_lech_sau_tru_17;createExpense({expenseData:{trip_id:id,expense_type:'REPAIR',amount:12345},user});assert.equal(row(id).chenh_lech_sau_tru_17,profit-12345);
 });
 await check('Multiple changes and automatic receipt/offset changes undo together',()=>{
  const id=mk();const before=row(id);edit(id,{customer_name:'TEST RENAMED',tien_duong:50000,customer_payment_status:'DA_TT'});const h=last(id);
  const changes=JSON.parse(h.after_value).changes;assert.ok(changes.customer_name&&changes.tien_duong&&changes.received_amount);
  undoChange(h.id,user);assert.equal(row(id).customer_name,before.customer_name);assert.equal(row(id).tien_duong,0);assert.deepEqual(financial(row(id)),financial(before));
 });
 await check('A newer edit blocks old undo with 409 and leaves both data and history untouched',()=>{
  const id=mk();edit(id,{cuoc_goc:1200000});const old=last(id);edit(id,{notes_r:'TEST NEWER'});const current=row(id);
  assert.throws(()=>undoChange(old.id,user),e=>e.status===409);assert.deepEqual(row(id),current);assert.equal(db.prepare('SELECT is_undone FROM director_history WHERE id=?').get(old.id).is_undone,0);
 });
 await check('Failed normal edit rolls back values/history and cannot leave a stale calculated cache',()=>{
  const id=mk();const before=row(id);const count=db.prepare('SELECT count(*) AS n FROM director_history').get().n;
  assert.throws(()=>saveEntity('trips',id,{cuoc_goc:1800000},before._version,{...user,username:undefined},'TEST FAILED AUDIT'));
  assert.deepEqual(row(id),before);assert.equal(db.prepare('SELECT count(*) AS n FROM director_history').get().n,count);
 });
 await check('Legacy full snapshots still undo; old before/after bytes are never rewritten',()=>{
  const id=mk();const strip=r=>Object.fromEntries(Object.entries(r).filter(([key])=>key!=='_version'));
  const before=strip(row(id));edit(id,{cuoc_goc:1300000});const h=insertOld(id,before,strip(row(id)));const old=db.prepare('SELECT before_value,after_value FROM director_history WHERE id=?').get(h);
  undoChange(h,user);assert.equal(row(id).cuoc_goc,1000000);assert.deepEqual(db.prepare('SELECT before_value,after_value FROM director_history WHERE id=?').get(h),old);
 });
 await check('Hard-delete/restore preserves full raw trip, containers, zero-cost expense rows and original overlay',()=>{
  const id=mk({container_number:'TEST-CONT'});edit(id,{notes_r:'TEST RESTORE'});
  const stamp=new Date().toISOString();db.prepare("INSERT INTO expenses(id,trip_id,expense_type,category,amount,expense_date,created_at,updated_at) VALUES(?,?,'REPAIR','VARIABLE',0,'2099-06-10',?,?)").run(randomUUID(),id,stamp,stamp);
  const snapshot=()=>({trip:db.prepare('SELECT * FROM trips WHERE id=?').get(id),containers:db.prepare('SELECT * FROM containers WHERE trip_id=? ORDER BY id').all(id),expenses:db.prepare('SELECT * FROM expenses WHERE trip_id=? ORDER BY id').all(id),overlay:db.prepare("SELECT value FROM director_records WHERE entity='trips' AND record_id=?").get(id)?.value});
  invalidateExcelMonthCache();const before=snapshot();deleteEntity('trips',id,user,'TEST DELETE',row(id)._version);const h=last(id);assert.equal(JSON.parse(h.after_value).action,'DELETED');
  assert.equal(db.prepare('SELECT id FROM trips WHERE id=?').get(id),undefined);undoChange(h.id,user);assert.deepEqual(snapshot(),before);
 });
 await check('Cancel/restore imported trip preserves status, rows and exact overlay',()=>{
  const id=mk({source_type:'EXCEL',container_number:'TEST-EXCEL'});edit(id,{notes_r:'TEST SOURCE OVERLAY'});
  const before=db.prepare('SELECT * FROM trips WHERE id=?').get(id);const overlay=db.prepare("SELECT value FROM director_records WHERE entity='trips' AND record_id=?").get(id).value;
  deleteEntity('trips',id,user,'TEST CANCEL',row(id)._version);const h=last(id);assert.equal(JSON.parse(h.after_value).action,'CANCELLED');assert.ok(db.prepare('SELECT id FROM trips WHERE id=?').get(id));
  undoChange(h.id,user);assert.equal(db.prepare('SELECT status FROM trips WHERE id=?').get(id).status,before.status);assert.equal(db.prepare("SELECT value FROM director_records WHERE entity='trips' AND record_id=?").get(id).value,overlay);
 });
 await check('Legacy hard-deleted EXCEL trip restores raw rows instead of being mistaken for a cancellation',()=>{
  const id=mk({source_type:'EXCEL',container_number:'TEST OLD DELETE'});
  const before={...row(id),_raw_trip:db.prepare('SELECT * FROM trips WHERE id=?').get(id),_raw_containers:db.prepare('SELECT * FROM containers WHERE trip_id=?').all(id),_raw_expenses:[],_raw_overlay:null};
  db.prepare('DELETE FROM containers WHERE trip_id=?').run(id);db.prepare('DELETE FROM trips WHERE id=?').run(id);invalidateExcelMonthCache();
  const h=insertOld(id,before,{is_deleted:true,action:'DELETED'});undoChange(h,user);
  assert.deepEqual(db.prepare('SELECT * FROM trips WHERE id=?').get(id),before._raw_trip);
  assert.deepEqual(db.prepare('SELECT * FROM containers WHERE trip_id=?').all(id),before._raw_containers);
 });
 await check('Locked month returns 423 for compact and legacy undo',()=>{
  const id=mk({trip_date:'2099-07-10'});edit(id,{cuoc_goc:1200000});const compact=last(id);const after=Object.fromEntries(Object.entries(row(id)).filter(([key])=>key!=='_version'));const legacy=insertOld(id,{...after,cuoc_goc:1000000},after);
  lockPeriod({periodMonth:'2099-07',user});assert.throws(()=>undoChange(compact.id,user),e=>e.status===423);assert.throws(()=>undoChange(legacy,user),e=>e.status===423);
 });
 await check('History API describes both formats, while bulk formats and create-undo behavior stay intact',()=>{
  const id=mk();const beforeCount=db.prepare('SELECT count(*) AS n FROM director_history').get().n;
  savePaymentStatusBatch([{id,version:row(id)._version}],'TUOI',user,'TEST BULK');assert.notEqual(JSON.parse(last(id).after_value).format,'changes1');assert.equal(db.prepare('SELECT count(*) AS n FROM director_history').get().n,beforeCount+1);
  const cont=mk({container_size:'40DC'});clearContainerTypeBatch([{id:cont,version:row(cont)._version}],user,'TEST BULK CONT');assert.ok(JSON.parse(last(cont).after_value).bulk_fix);
  const catalog=saveEntity('customers',null,{name:'TEST NEW CUSTOMER'},null,user,'TEST CREATE');const h=last(catalog.id);assert.throws(()=>undoChange(h.id,user),e=>e.status===400);
  assert.ok(history().some(h=>h.history_format==='changes1'));assert.ok(history().some(h=>h.history_format==='legacy'));
 });
 if (process.env.HISTORY_BROWSER_DEPS_DIR) {
  await check('Chromium history screen renders changed fields for both compact and legacy rows',async()=>{
   const {createRequire}=await import('node:module');const deps=createRequire(path.join(process.env.HISTORY_BROWSER_DEPS_DIR,'package.json'));
   const {chromium}=deps('playwright-core');const provider=deps('@sparticuz/chromium').default;
   const stamp=new Date().toISOString();db.prepare('INSERT INTO users(id,username,password_hash,full_name,role,is_active,created_at,updated_at) VALUES(?,?,?,?,?,1,?,?)').run(user.id,user.username,randomBytes(24).toString('hex'),'TEST HISTORY USER','DIRECTOR',stamp,stamp);
   const {default:app}=await import('../index.js');const {default:jwt}=await import('jsonwebtoken');
   const api=app.listen(0,'127.0.0.1');await new Promise(resolve=>api.once('listening',resolve));
   const browser=await chromium.launch({headless:true,executablePath:await provider.executablePath(),args:provider.args});
   try {
    const context=await browser.newContext();await context.addInitScript(({token,user})=>{localStorage.setItem('hoachtoan_auth_token',token);localStorage.setItem('hoachtoan_auth_user',JSON.stringify(user));},{token:jwt.sign({userId:user.id},process.env.JWT_SECRET),user});
    const page=await context.newPage();const errors=[];page.on('pageerror',error=>errors.push(error.message));
    await page.goto('http://127.0.0.1:'+api.address().port+'/',{waitUntil:'domcontentloaded'});
    await page.locator('[data-navigation="two-level"]').getByRole('button',{name:'Dữ liệu & chỉnh sửa',exact:true}).click();
    await page.getByRole('button',{name:'Lịch sử thay đổi',exact:true}).click();
    const compact=page.getByTestId('director-history-row').filter({has:page.getByText('Chuyến xe & công nợ · TEST SMALL',{exact:true})});
    await compact.waitFor();assert.match(await compact.textContent(),/1000000.*1200000/s);
    const legacy=page.getByTestId('director-history-row').filter({has:page.getByText('Chuyến xe & công nợ · TEST LEGACY',{exact:true})}).filter({hasText:'1300000'});
    await legacy.waitFor();assert.match(await legacy.textContent(),/1000000.*1300000/s);
    assert.deepEqual(errors,[]);await page.screenshot({path:'/tmp/lichsu-history.png'});
   } finally {await browser.close();api.closeAllConnections();await new Promise(resolve=>api.close(resolve));}
  });
 }
 console.log(JSON.stringify({passed,measurements,excelParser:process.env.EXCEL_PARSER_ISOLATED?'isolated':'installed'}));
} finally {db.close();fs.rmSync(temp,{recursive:true,force:true});}
