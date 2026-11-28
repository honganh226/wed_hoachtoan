import { randomBytes, createHash } from 'node:crypto';
// Synthetic rows only. These are not imports or copies of company data.
export async function seedBandwidthFixture(db, { trips = 24 } = {}) {
  const stamp = new Date().toISOString();
  const bcrypt = (await import('bcryptjs')).default;
  const password = randomBytes(12).toString('hex');
  for (const [id, role, area] of [['director', 'DIRECTOR', null], ['accountant', 'ACCOUNTANT', null], ['manager-a', 'AREA_MANAGER', 'A'], ['manager-b', 'AREA_MANAGER', 'B'], ['secretary', 'SECRETARY', null]]) {
    db.prepare('INSERT INTO users(id,username,password_hash,full_name,role,area_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)')
      .run(id, id, bcrypt.hashSync(password, 4), 'TEST ' + id, role, area, stamp, stamp);
  }
  const insert = db.prepare(`INSERT INTO trips(id,trip_code,trip_date,customer_name,route_name,vehicle_plate,driver_name,
    area_id,trip_revenue,base_revenue,vat_amount,total_revenue,deduction_amount,revenue_after_deduction,customer_payment_status,status,notes,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  db.transaction(() => {
    for (let i = 0; i < trips; i++) {
      const row = String(i).padStart(5, '0');
      const fare = 1000000 + i, vat = Math.round(fare * 0.08), total = fare + vat, deduction = Math.round(total * 0.17);
      insert.run('synthetic-' + row, 'TEST-' + row, `2026-${String(1 + i % 11).padStart(2, '0')}-10`,
        'TEST CUSTOMER ' + (i % 40), 'TEST ROUTE ' + i, 'TEST-PLATE-' + i % 6, 'TEST DRIVER', i % 2 ? 'B' : 'A',
        fare, fare, vat, total, deduction, total - deduction, i % 3 ? 'DA_TT' : 'CHUA_TT', 'COMPLETED',
        'SYNTHETIC ' + Array.from({ length: 10 }, (_, j) => createHash('sha256').update(`fixture-${i}-${j}`).digest('hex')).join(''), stamp, stamp);
    }
  })();
  return { password };
}
