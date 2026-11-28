const fold = value => String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[đĐ]/g, 'd').toLowerCase();

export function matchesExpenseTripSearch(trip, query) {
  const search = String(query || '').trim().slice(0, 200);
  const date = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(search);
  const term = fold(date ? `${date[3]}-${date[2].padStart(2, '0')}-${date[1].padStart(2, '0')}` : search);
  return ['trip_code', 'customer_name', 'container_number', 'vehicle_plate', 'trip_date']
    .some(field => fold(trip[field]).includes(term));
}
