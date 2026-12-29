-- 063-odometer-audit-and-unrecorded-gaps.sql
-- Silent OCR mileage cross-check + configurable unrecorded mileage gap tracking (default 2 km)
ALTER TABLE usage_records ADD COLUMN ocr_mileage INTEGER;
ALTER TABLE usage_records ADD COLUMN ocr_confidence TEXT;
ALTER TABLE usage_records ADD COLUMN mileage_mismatch INTEGER DEFAULT 0;

CREATE TABLE IF NOT EXISTS unrecorded_usage_gaps (
  id TEXT PRIMARY KEY,
  car_id TEXT NOT NULL,
  prev_record_id TEXT,
  prev_return_datetime TEXT,
  prev_return_mileage INTEGER,
  prev_driver_id TEXT,
  prev_driver_name TEXT,
  prev_odometer_image TEXT,
  next_record_id TEXT,
  next_departure_datetime TEXT,
  next_departure_mileage INTEGER,
  next_driver_id TEXT,
  next_driver_name TEXT,
  next_odometer_image TEXT,
  gap_km INTEGER NOT NULL,
  threshold_km INTEGER NOT NULL DEFAULT 2,
  status TEXT DEFAULT 'pending_review',
  resolution_note TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_uug_car ON unrecorded_usage_gaps(car_id);
CREATE INDEX IF NOT EXISTS idx_uug_date ON unrecorded_usage_gaps(next_departure_datetime);

INSERT OR IGNORE INTO system_settings (key, value, updated_by, updated_at)
VALUES ('mileage_gap_alert_km', '2', 'system', datetime('now'));
