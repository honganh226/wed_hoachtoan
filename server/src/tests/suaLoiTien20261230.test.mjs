import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import express from 'express';
import jwt from 'jsonwebtoken';
import XLSX from 'xlsx';
import { computeTripFinancials, computeAggregateMetrics, getTripAccountingMonth } from '../../../client/src/utils/tripFinancials.js';

// Chỉ dùng thư mục tạm của tiến trình thử. Tạo sẵn file rỗng để không sao chép dữ liệu vận hành.
const tmp = fs.mkdtempSync(path.resolve('sua-tien-test-'));
let db, server;
try {
  Object.assign(process.env, {
    NODE_ENV: 'test', DB_PATH: path.join(tmp, 'test.db'), UPLOADS_DIR: tmp,
    GROUP_ALLOCATIONS_PATH: path.join(tmp, 'groups.json'), EXCEL_PATH: path.join(tmp, 'test.xlsx'),
    JWT_SECRET: randomUUID()
  });
  fs.writeFileSync(process.env.DB_PATH, '');
  ({ db } = await import('../db/database.js'));
  const app = express();
  app.use(express.json());
  for (const [url, module] of Object.entries({trips:'trip', manage:'directorData', pl:'pl', business:'business'})) {
    app.use('/' + url, (await import('../routes/' + module + '.routes.js')).default);
  }
  const { createTrip } = await import('../services/trip.service.js');
  const { excelMonthService: month, invalidateExcelMonthCache } = await import('../services/excelMonthService.js');
  const { getDriverKpiProgress, getDriverDrilldown } = await import('../services/kpi.service.js');
  const { getPayrollSummary } = await import('../services/payroll.service.js');
  const { ExcelImportService: excel } = await import('../services/excelImportService.js');
  const { upsertFuelPrice } = await import('../services/fuelPrice.service.js');
  const { createEirAdvance } = await import('../services/eirAdvance.service.js');
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const user = {userId:'test', username:'test', role:'DIRECTOR'};
  const token = jwt.sign(user, process.env.JWT_SECRET);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const one = (sql, ...args) => db.prepare(sql).get(...args);
  const date = '2026-02-05', period = '2026-02', fare = 1000000;
  run("INSERT INTO users(id,username,password_hash,full_name,role,created_at,updated_at) VALUES('test','test','-','Test','DIRECTOR',?,?)", date, date);
  run("INSERT INTO drivers(id,full_name,area_id,created_at,updated_at) VALUES('D','Tài xế','A',?,?)", date, date);
  async function api(url, method = 'GET', body, expected = 200) {
    const res = await fetch('http://127.0.0.1:' + server.address().port + url, {
      method, headers:{Authorization:'Bearer ' + token, 'Content-Type':'application/json'}, body:JSON.stringify(body)
    });
    const json = await res.json();
    assert.equal(res.status, expected, url + ' ' + JSON.stringify(json).slice(0, 300));
    return json.data;
  }
  const make = (extra = {}) => createTrip({user, tripData:{
    trip_date:date, base_revenue:fare, customer_name:'A', driver_id:'D', customer_payment_status:'X', ...extra
  }}).id;
  const row = id => one('SELECT * FROM trips WHERE id=?', id);
  const patch = id => JSON.parse(one("SELECT value FROM director_records WHERE entity='trips' AND record_id=?", id).value);
  const managed = async id => (await api('/manage/trips')).find(t => t.id === id);
  const manage = async (id, values, version, expected) => api('/manage/trips/' + id, 'PUT',
    {values, version:version ?? (await managed(id))._version}, expected);
  const put = (id, data) => api('/trips/' + id, 'PUT', data);
  const mark = (tripId, isPaid, expected) => api('/pl/mark-paid', 'POST', {tripId, isPaid}, expected);
  const pl = (area = '') => api('/pl/summary?month=' + period + area);
  const annual = (year = 2026) => api('/business/financial-report?year=' + year);
  const kpi = () => getDriverKpiProgress({month:period}).drivers[0];
  const pay = () => getPayrollSummary({periodMonth:period}).drivers[0];
  const unpaid = () => api('/trips/unpaid-summary');
  const debts = async () => (await api('/business/debts')).receivables;
  async function check(code, test) {
    db.exec('BEGIN TRANSACTION;');
    try {
      await test();
      console.log(code, 'OK');
    } catch (err) {
      console.error(code, err);
      process.exitCode = 1;
    } finally {
      db.exec('ROLLBACK;');
      invalidateExcelMonthCache();
    }
  }

  await check('S4', async () => {
    const id = make();
    const old = await manage(id, {notes_r:'Ghi chú'});
    await put(id, {base_revenue:1500000, toll_fee:70000, fuel_liters:12.5, other_costs:123, notes:'Đã sửa'});
    const p = patch(id);
    assert.deepEqual([p.cuoc_goc,p.cuoc_vao,p.tien_duong,p.dau_liters,p.other_costs,p.notes_r],
      [1500000,1500000,70000,12.5,123,'Đã sửa']);
    await manage(id, {notes_r:'Cũ'}, old._version, 409);
    await manage(id, {notes_r:'Mới'});
    assert.deepEqual([row(id).base_revenue,row(id).total_revenue,patch(id).cuoc_goc], [1500000,1620000,1500000]);
    await manage(id, {cuoc_vao:1100000});
    assert.equal(row(id).trip_revenue, 1100000);
  });

  await check('S10', async () => {
    const id = make();
    const old = await manage(id, {notes_r:'Chưa thu'});
    await mark(id, true);
    assert.deepEqual([patch(id).received_amount,(await debts()).total_due,row(id).eir_paid_status], [fare,0,'CHUA_TT']);
    await manage(id, {notes_r:'Cũ'}, old._version, 409);
    await mark(id, false);
    assert.deepEqual([patch(id).received_amount,(await debts()).total_due], [0,fare]);
    await put(id, {customer_payment_status:'DOI_TRU'});
    await mark(id, true, 409);
    await mark(id, false, 409);
    assert.deepEqual([row(id).customer_payment_status,patch(id).offset_amount], ['DOI_TRU',fare]);
  });

  await check('S11', async () => {
    const id = make({source_type:'EXCEL', driver_salary:30000});
    await api('/manage/trips/' + id, 'DELETE', {version:(await managed(id))._version, reason:'Nhập nhầm'});
    const totals = async () => [(await pl()).cash_flow.expected_revenue,(await unpaid()).total_receivable,
      kpi().actual_revenue,getDriverDrilldown({driverId:'D', month:period}).summary.trip_count,pay().trip_salary];
    assert.deepEqual(await totals(), [0,0,0,0,0]);
    const history = one('SELECT id FROM director_history WHERE record_id=?', id);
    await api('/manage/history/' + history.id + '/undo', 'POST', {});
    assert.deepEqual(await totals(), [fare,fare,fare,1,30000]);
  });

  await check('S12', async () => {
    make({customer_payment_status:'DOI_TRU'});
    const report = await annual(), summary = report.summaryKPIs, monthly = report.monthlyReports[1].workingCapital;
    for (const s of [summary,monthly]) assert.deepEqual([s.cashCollected,s.offsetTotal,s.arOutstanding], [0,fare,0]);
    const {cash_flow:f,breakdowns} = await pl();
    assert.deepEqual([f.actual_revenue,f.offsetTotal,f.pending_receivables,f.collection_rate_percent], [0,fare,0,0]);
    for (const b of [breakdowns.customers[0],breakdowns.drivers[0]]) assert.deepEqual([b.collected_revenue,b.offsetTotal,b.receivable], [0,fare,0]);
    const m = computeAggregateMetrics(month.getData().rows);
    assert.deepEqual([m.cashSettledKhach,m.totalDoiTruKhach,m.totalConPhaiThuKhach,m.collectionRatePct], [0,fare,0,0]);
    const id = make();
    await manage(id, {customer_payment_status:'TUOI', received_amount:300000, offset_amount:200000});
    const mixed = (await pl()).cash_flow;
    assert.deepEqual([mixed.actual_revenue,mixed.pending_receivables,mixed.collection_rate_percent], [300000,500000,15]);
    assert.equal((await unpaid()).total_receivable, 500000);
    assert.equal((await annual()).summaryKPIs.arOutstanding, 500000);
  });

  await check('S13', async () => {
    const id = make();
    await manage(id, {notes_r:'Thử'});
    await mark(id, true);
    await put(id, {customer_payment_status:'X'});
    assert.deepEqual([row(id).status,patch(id).customer_payment_status,patch(id).received_amount], ['COMPLETED','X',0]);
    run("UPDATE trips SET status='PAID' WHERE id=?", id);
    assert.deepEqual([(await pl()).cash_flow.actual_revenue,kpi().collected_revenue,pay().collected_revenue,
      (await unpaid()).total_receivable], [0,0,0,fare]);
    await put(id, {customer_payment_status:'TUOI'});
    assert.deepEqual([patch(id).received_amount,pay().collected_revenue,kpi().collected_revenue], [fare,fare,fare]);
  });

  await check('S14', async () => {
    const id = make({phoi_advance_amount:300000});
    createEirAdvance({trip_id:id,customer_name:'C',advance_amount:150000,advance_date:date,is_tuoi:true});
    createEirAdvance({trip_id:id,customer_name:'',advance_amount:10000,advance_date:date});
    await put(id, {customer_name:'B'});
    const d = await debts();
    const owner = name => d.customers.find(c => c.customer_name === name);
    assert.deepEqual([owner('A')?.total_combined_due,owner('B').total_combined_due,owner('C')?.phoi_total_refunded],
      [300000,1010000,150000]);
    assert.deepEqual([d.total_receivable,d.total_phoi_advance,d.total_phoi_due,d.total_combined_due], [fare,460000,310000,1310000]);
    assert.equal(owner('B').trips[0].phoi_balance_due, 10000);
  });

  await check('S15', async () => {
    const id = make({is_subcontractor:1,subcontractor_cost:600000,subcontractor_payment_status:'DA_TT'});
    assert.equal((await annual()).summaryKPIs.apOutstanding, 0);
    await manage(id, {sub_paid_amount:250000});
    assert.equal((await annual()).monthlyReports[1].workingCapital.apOutstanding, 350000);
  });

  function preview(data, sheetName = 'T2-26') {
    const book = XLSX.utils.book_new();
    const sheet = XLSX.utils.aoa_to_sheet([['STT','NGÀY','CHỦ HÀNG','CƯỚC VÀO','DẦU','CƯỚC RA','PHƠI','TƯƠI','PHÁT SINH'],...data]);
    XLSX.utils.book_append_sheet(book, sheet, sheetName);
    return excel.parseAndPreview({filename:'test.xlsx',buffer:XLSX.write(book, {type:'buffer',bookType:'xlsx'})});
  }

  await check('S16', () => {
    upsertFuelPrice({apply_date:date,price_per_liter:20000});
    const good = preview([
      [1,date,'A','1.200.000','12,5','600.000','K MẤT','X','ĐÃ TT'],
      [2,date,'B','1,200,000','12.5',0,0,'TƯƠI'],
      [3,date,'C','1.200.000 đ',12.5],
      [4,date,'D',1200000,12.5]
    ]);
    assert.deepEqual(good.warnings, []);
    for (const t of good.rows) assert.deepEqual([t.base_revenue,t.fuel_liters,t.fuel_cost], [1200000,12.5,250000]);
    const [a,b] = good.rows;
    assert.deepEqual([a.subcontractor_cost,a.phoi_is_non_financial_note,a.customer_payment_status,
      a.subcontractor_payment_status,b.customer_payment_status], [600000,true,'X','DA_TT','TUOI']);
    const bad = preview([[1,date,'E','chưa rõ','abc12','sai']]);
    for (const cell of ['D2','E2','F2']) assert.ok(bad.warnings.some(w => w.includes(cell)));
    assert.throws(() => excel.commitImport({rows:bad.rows,user}), /không đọc được/);
    const saved = excel.commitImport({rows:good.rows,filename:'test.xlsx',sheetName:good.sheet_name,user});
    assert.equal(saved.inserted_count, 4);
    const t = row(saved.trip_ids[0]);
    assert.deepEqual([t.trip_revenue,t.total_revenue,t.fuel_liters,t.fuel_cost], [1200000,1296000,12.5,250000]);
  });

  await check('S17', async () => {
    const id = make();
    await put(id, {revenue_after_deduction:0,vat_amount:1,total_revenue:2,deduction_amount:3,fuel_cost:999,fuel_unit_price:123,notes:'Sửa'});
    const t = row(id);
    assert.deepEqual([t.vat_amount,t.total_revenue,t.deduction_amount,t.revenue_after_deduction,t.fuel_cost], [80000,1080000,183600,896400,0]);
    assert.equal((await pl()).profit_and_loss.margin_after_deduction_17, 896400);
    await put(id, {base_revenue:101,revenue_after_deduction:9});
    assert.equal(row(id).revenue_after_deduction, 90);
  });

  await check('S18', async () => {
    const a = make(), b = make({area_id:'B',toll_fee:300000});
    for (const [id,amount] of [[a,10000],[b,50000]]) {
      run("INSERT INTO trip_advances(id,trip_id,driver_id,advance_date,advance_amount,created_at,updated_at) VALUES(?,?,'D',?,?,?,?)",
        randomUUID(),id,date,amount,date,date);
    }
    const totals = s => [s.profit_and_loss.margin_after_deduction_17,s.advances_overview.total_advance_amount];
    assert.deepEqual(totals(await pl('&areaId=A')), [896400,10000]);
    assert.deepEqual(totals(await pl('&areaId=B')), [596400,50000]);
    assert.deepEqual(totals(await pl()), [1492800,60000]);
  });

  await check('S19', async () => {
    for (const [trip, expected] of [
      [{source_sheet:'T1-26'},'2026-01'], [{source_sheet:'T1-2027'},'2027-01'],
      [{source_sheet:'T7_27',source_type:'EXCEL',trip_date:'2027-07-02'},'2027-07'],
      [{source_sheet:'T2_khác'},'2026-02'], [{source_sheet:'T3-'},'2026-03'],
      [{trip_date:'2025-01-01',source_type:'MANUAL'},'2025-01'], [{trip_date:'2027-07-03'},'2027-07'],
      [{trip_date:'2025-01-01',source_type:'EXCEL'},'2026-01'], [{trip_date:'2027-07-03',source_type:'EXCEL'},'2026-07'],
      [{trip_date:'2027-07-01',id:'T1-2026-008'},'2026-07']
    ]) {
      assert.equal(month.getAccountingMonth(trip), expected);
      assert.equal(getTripAccountingMonth(trip), expected);
    }
    const sheet = preview([[1,'5/2','A',fare,0,0,0,'X'],[2,'31/1/2027','B',fare,0,0,0,'X']], 'T2-2027');
    assert.equal(sheet.rows[0].trip_date, '2027-02-05');
    assert.equal(preview([[1,'3/7/2027','A',fare]], 'T7-2027').rows[0].trip_date, '2027-07-03');
    excel.commitImport({rows:sheet.rows, filename:'test.xlsx', sheetName:sheet.sheet_name, user});
    make({trip_date:'2027-07-03'});
    const report = await annual(2027);
    assert.deepEqual([report.summaryKPIs.totalRevenue,report.monthlyReports[1].revenue.total], [3000000,2000000]);
    const filter = {start_date:'2027-02-01',end_date:'2027-02-28'};
    const d = month.getDebtsData(filter);
    assert.deepEqual([d.period_stats.month_trip_counts['02'],d.receivables.total_due], [2,2000000]);
    const theoNam = month.getDebtsData({}).period_stats.year_month_trip_counts;
    assert.equal(theoNam['2027-02'], 2);
    assert.equal(Object.values(theoNam).reduce((x,y)=>x+y,0) <= month.getDebtsData({}).period_stats.total_all_trips, true);
    assert.equal(month.getExecutiveOverview(filter).kpis.trips_count, 2);
  });

  await check('S20', () => {
    make({port_fee:120000});
    const [t] = month.getData().rows;
    assert.equal(computeAggregateMetrics([t]).totalChenhLechSauTru17, 776400);
    for (const extra of [{phat_sinh:t.phat_sinh},{}]) {
      const f = computeTripFinancials({base_revenue:fare,port_fee:t.port_fee,...extra});
      assert.equal(f.chenh_lech_sau_tru_17, 776400);
    }
    const f = computeTripFinancials({baseFare:fare,fuelLiters:12.5,fuelUnitPrice:20000,subcontractorCost:100000,
      phoi_advance_amount:300000,phoi_refunded_amount:50000});
    assert.deepEqual([f.dau_lit,f.don_gia_dau,f.tien_dau,f.cuoc_thue_ngoai,f.phoi_tra_ho,f.phoi_da_hoan,
      f.phoi_con_phai_thu,f.chenh_lech_sau_tru_17], [12.5,20000,250000,100000,300000,50000,250000,546400]);
    assert.equal(computeTripFinancials({phoi_refunded_amount:1}).phoi_con_phai_thu, 0);
  });

  await check('01/2026 (77 cuốc giả)', async () => {
    for (let i=0; i<77; i++) make({trip_date:'2026-01-05',base_revenue:i === 76 ? 3800000 : 4400000});
    const jan = (await annual()).monthlyReports[0];
    const m = computeAggregateMetrics(month.getData().rows);
    assert.deepEqual([jan.trips.total,jan.revenue.total,jan.revenue.after17], [77,338200000,303162480]);
    assert.deepEqual([m.totalCuocGoc,m.totalCuocSauTru17], [338200000,303162480]);
  });
} finally {
  if (server) await new Promise(resolve => server.close(resolve));
  db?.close();
  fs.rmSync(tmp, {recursive:true,force:true,maxRetries:3});
}
