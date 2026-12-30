export const DEBT_BUCKETS = [
  { key: 'd0_30', label: '0–30 ngày' },
  { key: 'd31_60', label: '31–60 ngày' },
  { key: 'd61_90', label: '61–90 ngày' },
  { key: 'd90', label: 'Trên 90 ngày' },
  { key: 'unknown', label: 'Chưa rõ ngày' }
];

const DAY = 86400000;
const iso = day => new Date(day * DAY).toISOString().slice(0, 10);
function dayNumber(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const day = Date.parse(value + 'T00:00:00Z') / DAY;
  return Number.isFinite(day) && iso(day) === value ? day : null;
}

function monthEndDay(value) {
  if (dayNumber(value) === null) return null;
  const [y, m] = value.split('-').map(Number);
  return Date.UTC(y, m, 0) / DAY;
}

const validDays = n => Number.isInteger(n) && n >= 0 && n <= 365;
function credit(trip, terms) {
  const text = String(trip.payment_terms ?? '').normalize('NFD').replace(/\p{M}/gu, '').replace(/\s+/g, ' ').trim();
  // Nhận "CN 30", "CN 30 NGÀY - hẹn sau", "CÔNG NỢ 30 NGÀY", "30 NGÀY". Ghi nhiều mốc như "CN 30/60" thì không đoán.
  const match = /^(?:(?:CN|CONG NO) ?(\d+)(?: ?NGAY|(?! ?NGAY| ?\d))|(\d+) ?NGAY)(?=$|[^A-Z0-9])(?! ?[-/,.+] ?\d)/i.exec(text);
  const days = Number(match?.[1] ?? match?.[2]);
  if (validDays(days)) return { creditDays: days, creditSource: 'TRIP' };
  if (validDays(terms?.credit_days)) return { creditDays: terms.credit_days, creditSource: 'CUSTOMER' };
  return { creditDays: null, creditSource: null };
}

export function tripAging(trip, terms, today) {
  const balance = trip.balance;
  const start = dayNumber(trip.trip_date);
  const now = dayNumber(today);
  const overrideDue = dayNumber(trip.due_date);
  let creditDays = null, creditSource = null, due = null;
  if (overrideDue !== null) {
    due = overrideDue;
    creditSource = 'TRIP_DUE';
  } else {
    ({ creditDays, creditSource } = credit(trip, terms));
    const anchor = terms?.credit_from === 'TRIP_DATE' ? start : monthEndDay(trip.trip_date);
    if (anchor !== null && creditDays !== null) due = anchor + creditDays;
  }
  const dueDate = due === null ? null : iso(due);
  const overdueDays = balance > 0 && due !== null ? Math.max(0, now - due) : 0;
  const debtDays = balance > 0 && start !== null ? Math.max(0, now - start) : null;
  const bucket = balance <= 0 ? null : debtDays === null ? 'unknown'
    : debtDays <= 30 ? 'd0_30' : debtDays <= 60 ? 'd31_60' : debtDays <= 90 ? 'd61_90' : 'd90';
  return { balance, debtDays, bucket, creditDays, creditSource, dueDate, overdueDays };
}

export function customerAging(customer, today) {
  const { trips, terms } = customer;
  const buckets = Object.fromEntries(DEBT_BUCKETS.map(({ key }) => [key, 0]));
  let total = 0, oldestDays = 0, overdueAmount = 0, overdueTrips = 0, maxOverdueDays = 0;
  let noTermAmount = 0, paidDays = 0, paidSamples = 0, promise = null;
  for (const trip of trips) {
    const row = tripAging(trip, terms, today);
    if (row.balance <= 0) {
      const paid = dayNumber(trip.paid_date), start = dayNumber(trip.trip_date);
      if (!trip.is_offset && !trip.offset_amount && paid !== null && start !== null) {
        paidDays += Math.max(0, paid - start);
        paidSamples++;
      }
      continue;
    }
    total += row.balance;
    buckets[row.bucket] += row.balance;
    oldestDays = Math.max(oldestDays, row.debtDays ?? 0);
    if (!row.dueDate) noTermAmount += row.balance;
    if (row.overdueDays > 0) {
      overdueAmount += row.balance;
      overdueTrips++;
      maxOverdueDays = Math.max(maxOverdueDays, row.overdueDays);
    }
  }
  const date = terms?.promise_date;
  if (total > 0 && dayNumber(date) !== null) {
    const delta = dayNumber(date) - dayNumber(today);
    promise = { date, note: terms.promise_note || '', state: delta < 0 ? 'MISSED' : delta ? 'UPCOMING' : 'TODAY', days: Math.abs(delta) };
  }
  const avgPayDays = paidSamples ? Math.round(paidDays / paidSamples) : null;
  return { total, buckets, oldestDays, overdueAmount, overdueTrips, maxOverdueDays, noTermAmount, promise, avgPayDays, paidSamples };
}

export function summarizeAging(customers, today) {
  const buckets = Object.fromEntries(DEBT_BUCKETS.map(({ key }) => [key, { amount: 0, customers: 0 }]));
  let total = 0, overdueAmount = 0, overdueCustomers = 0, noTermAmount = 0, promiseToday = 0, promiseMissed = 0;
  for (const customer of customers) {
    const row = customerAging(customer, today);
    total += row.total;
    overdueAmount += row.overdueAmount;
    noTermAmount += row.noTermAmount;
    if (row.overdueAmount) overdueCustomers++;
    if (row.promise?.state === 'TODAY') promiseToday++;
    if (row.promise?.state === 'MISSED') promiseMissed++;
    for (const [key, amount] of Object.entries(row.buckets)) {
      buckets[key].amount += amount;
      if (amount) buckets[key].customers++;
    }
  }
  return { total, buckets, overdueAmount, overdueCustomers, noTermAmount, promiseToday, promiseMissed };
}
