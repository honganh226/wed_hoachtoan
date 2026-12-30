// Các truy vấn báo cáo dùng cùng một số dư theo cước gốc từng chuyến.
export const cancelledIds = `SELECT record_id FROM director_records
  WHERE entity = 'trips' AND json_extract(value, '$.is_cancelled') = 1`;

export const activeTrips = `(
  SELECT ledger.*, MAX(0, trip_revenue - cash_received - fare_offset) AS fare_due
  FROM (
    SELECT t.*,
      -- Số thu một phần nhập tay được giữ; không có thì suy từ trạng thái thanh toán.
      COALESCE(json_extract(d.value, '$.received_amount'),
        CASE WHEN t.customer_payment_status IN ('DA_TT','TUOI') THEN t.trip_revenue ELSE 0 END) AS cash_received,
      COALESCE(json_extract(d.value, '$.offset_amount'),
        CASE WHEN t.customer_payment_status = 'DOI_TRU' THEN t.trip_revenue ELSE 0 END) AS fare_offset
    FROM trips t LEFT JOIN director_records d ON d.entity = 'trips' AND d.record_id = t.id
    WHERE COALESCE(json_extract(d.value, '$.is_cancelled'), 0) = 0
  ) ledger
)`;
