-- 059: Driver queue confirmation & destination arrival photo check-in
ALTER TABLE queue ADD COLUMN driver_confirmed_at TEXT;
ALTER TABLE queue ADD COLUMN driver_confirmed_by TEXT;
ALTER TABLE queue ADD COLUMN arrival_at TEXT;
ALTER TABLE queue ADD COLUMN arrival_photo TEXT;
ALTER TABLE queue ADD COLUMN arrival_lat REAL;
ALTER TABLE queue ADD COLUMN arrival_lng REAL;
ALTER TABLE queue ADD COLUMN arrival_note TEXT;

CREATE INDEX IF NOT EXISTS idx_queue_arrival_at ON queue(arrival_at);
CREATE INDEX IF NOT EXISTS idx_queue_driver_confirmed ON queue(driver_confirmed_at);
