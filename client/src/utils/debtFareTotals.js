import { calculateFareBreakdown } from './tripFinancials.js';

// Never reconstruct VAT/deductions from an aggregate base fare: rounding belongs
// to each trip. Current API totals take precedence, including explicit zeroes.
export function customerFareTotals(customer) {
  const rows = (customer.trips || []).map(trip => calculateFareBreakdown(
    trip.cuoc_goc ?? trip.cuoc_vao ?? trip.base_revenue ?? trip.trip_revenue ?? 0,
  ));
  const sum = field => rows.reduce((total, row) => total + row[field], 0);
  return {
    total_cuoc_goc: customer.total_revenue ?? customer.total_revenue_pre_vat ?? sum('cuoc_goc'),
    total_vat_8: customer.total_vat_8 ?? customer.total_vat ?? sum('vat_amount'),
    total_cuoc_co_vat: customer.total_revenue_with_vat ?? customer.total_cuoc_co_vat ?? sum('cuoc_co_vat'),
    total_deduction_17: customer.total_deduction_17 ?? sum('khoan_tru_17'),
    total_sau_tru_17: customer.total_revenue_after_deduction ?? sum('cuoc_sau_tru_17'),
  };
}

export function receivableFareTotals(receivables) {
  const customers = (receivables.customers || []).map(customerFareTotals);
  const sum = field => customers.reduce((total, customer) => total + customer[field], 0);
  return {
    total_cuoc_goc: receivables.total_receivable ?? receivables.total_receivable_pre_vat ?? sum('total_cuoc_goc'),
    total_vat_8: receivables.total_vat_8 ?? sum('total_vat_8'),
    total_cuoc_co_vat: receivables.total_receivable_with_vat ?? receivables.total_cuoc_co_vat ?? sum('total_cuoc_co_vat'),
    total_deduction_17: receivables.total_deduction_17 ?? sum('total_deduction_17'),
    total_sau_tru_17: receivables.total_after_deduction_17 ?? sum('total_sau_tru_17'),
  };
}
