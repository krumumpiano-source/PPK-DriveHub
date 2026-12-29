-- 062-driver-missed-returns.sql
-- Track drivers who missed recording departure or return scans (for stats & periodic committee evaluation)
CREATE TABLE IF NOT EXISTS driver_missed_returns (
  id TEXT PRIMARY KEY,
  missed_type TEXT NOT NULL DEFAULT 'missed_return',
  driver_id TEXT,
  driver_name TEXT NOT NULL,
  car_id TEXT NOT NULL,
  queue_id TEXT,
  departure_record_id TEXT,
  departure_datetime TEXT,
  detected_at TEXT NOT NULL,
  detected_by_driver_id TEXT,
  detected_by_driver_name TEXT,
  departure_mileage INTEGER,
  next_mileage INTEGER,
  destination TEXT,
  notes TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dmr_driver ON driver_missed_returns(driver_id);
CREATE INDEX IF NOT EXISTS idx_dmr_type ON driver_missed_returns(missed_type);
CREATE INDEX IF NOT EXISTS idx_dmr_date ON driver_missed_returns(departure_datetime);
CREATE INDEX IF NOT EXISTS idx_dmr_car ON driver_missed_returns(car_id);
