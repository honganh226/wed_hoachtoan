import assert from 'node:assert/strict';
import { customerFareTotals, receivableFareTotals } from '../../../client/src/utils/debtFareTotals.js';

const trips = [7, 7, 7].map(cuoc_goc => ({ cuoc_goc }));
const customer = { total_revenue: 21, trips };
const expected = { total_cuoc_goc: 21, total_vat_8: 3, total_cuoc_co_vat: 24,
  total_deduction_17: 3, total_sau_tru_17: 21 };
assert.equal(Math.round(21 * 0.08), 2, 'Aggregate rounding would give the wrong VAT.');
assert.equal(Math.round(24 * 0.17), 4, 'Aggregate rounding would give the wrong deduction.');
assert.deepEqual(customerFareTotals(customer), expected);
assert.deepEqual(receivableFareTotals({ customers: [customer] }), expected);
assert.equal(receivableFareTotals({ customers: [customer, customer] }).total_vat_8, 6);
assert.equal(customerFareTotals({ ...customer, total_vat_8: 0 }).total_vat_8, 0);
assert.equal(receivableFareTotals({ customers: [customer], total_vat_8: 123 }).total_vat_8, 123);
assert.equal(customerFareTotals({ trips: [{ cuoc_vao: 7 }] }).total_vat_8, 1);
console.log('PASS debt rounding: 8 assertions; per-trip VAT/deduction, multi-customer sum and authoritative API zeroes.');
