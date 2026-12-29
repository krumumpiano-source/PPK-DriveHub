-- 061-unauthorized-usage-tracking.sql
-- Track unauthorized vehicle usage (QR scans not linked to an approved vehicle request & queue)
ALTER TABLE usage_records ADD COLUMN is_unauthorized INTEGER DEFAULT 0;
ALTER TABLE usage_records ADD COLUMN unauthorized_reason TEXT;
CREATE INDEX IF NOT EXISTS idx_usage_records_unauthorized ON usage_records(is_unauthorized);
