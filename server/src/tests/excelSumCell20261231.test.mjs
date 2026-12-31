import test from 'node:test';
import assert from 'node:assert/strict';
import { sumsOtherRows, readNumericCell } from '../utils/excelCheck.js';

test('Nhận diện vùng nhiều dòng, cả cột và các ô lẻ ngoài dòng chuyến', () => {
  for (const formula of [
    '=SUBTOTAL(9,L67:L105)',
    'SUM($L$67:$L$105)',
    'sum ( L : L )',
    'SUM(L5,L6)',
    ' = aGgReGaTe ( 9 ; 6 ; $L$67 : $M105 ) ',
    'ROUND(SUM($L5 + L$6), 0)',
    'SUM(0)+SUBTOTAL(9,L2:L3)',
  ]) {
    assert.equal(sumsOtherRows(formula, 9), true, formula);
  }
});

test('Bỏ qua phép tính thường, vùng một dòng, sheet khác và hàm khác', () => {
  for (const formula of [
    undefined, '', '  ', '9000000+450000', 'L105', 'Q68/2',
    'SUM(H5:J5)', 'SUM(H8:J8)', 'SUM(L5,L6)', 'SUM(L6)+SUM(L7)',
    "SUM('BẢNG KÊ'!A1:A9)", 'SUM(Sheet1!A1:A9)', 'SUM(S1!L:L,S2!A2)',
    'SUMIF(A1:A9,1,L1:L9)', 'SUMPRODUCT(A1:A9,L1:L9)',
    'VLOOKUP(A5,A1:B9,2,0)', 'COUNT(L1:L9)', 'MAX(L1:L9)',
    '="SUM(L1:L9)"', 'SUM("L1:L9",L6)', 'SUM(L5)+MAX(A1:A9)',
  ]) {
    assert.equal(sumsOtherRows(formula, 5), false, formula);
  }
});

const cell = { t: 'n', v: 18400000, f: 'SUBTOTAL(9,L67:L105)' };

test('Giữ số tổng để báo lỗi trên dòng chuyến và đọc bình thường ở cuối bảng', () => {
  assert.deepEqual(readNumericCell(cell, { row: 106 }), {
    empty: false, value: 0, error: 'SUM_ROWS', rawDisplay: '=SUBTOTAL(9,L67:L105)', rawNumber: 18400000,
  });
  const total = readNumericCell(cell);
  assert.equal(total.value, 18400000);
  assert.equal(total.error, null);
  const trip = readNumericCell({ t: 'n', v: 9450000, f: '9000000+450000' }, { row: 70 });
  assert.equal(trip.value, 9450000);
  assert.equal(trip.error, null);
});

test('Chấp nhận kết quả bằng 0 và ưu tiên các lỗi có sẵn', () => {
  const read = overrides => readNumericCell({ ...cell, ...overrides }, { row: 106 });
  const zero = read({ v: 0 });
  assert.equal(zero.value, 0);
  assert.equal(zero.error, null);
  assert.equal(read({ v: -100 }).error, 'NEGATIVE');
  assert.equal(read({ t: 'e', v: 23 }).error, 'FORMULA_ERROR');
  assert.equal(read({ v: undefined }).error, 'FORMULA_NO_RESULT');
  assert.equal(read({ v: 'abc' }).error, 'TEXT');
});
