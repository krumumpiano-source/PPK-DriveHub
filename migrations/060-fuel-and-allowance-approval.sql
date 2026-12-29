-- 060: Official fuel cost & driver allowance approval fields + default government rates
ALTER TABLE vehicle_requests ADD COLUMN has_fuel_cost INTEGER DEFAULT 0;
ALTER TABLE vehicle_requests ADD COLUMN fuel_cost_amount REAL DEFAULT 0;
ALTER TABLE vehicle_requests ADD COLUMN has_driver_allowance INTEGER DEFAULT 0;
ALTER TABLE vehicle_requests ADD COLUMN driver_allowance_amount REAL DEFAULT 0;

INSERT OR IGNORE INTO system_settings (id, key, value, updated_at) VALUES
('ss-gov-01', 'gov_fuel_rate_per_km', '4', datetime('now')),
('ss-gov-02', 'gov_allowance_full_day', '240', datetime('now')),
('ss-gov-03', 'gov_allowance_half_day', '120', datetime('now')),
('ss-gov-04', 'gov_allowance_min_hours_half', '6', datetime('now')),
('ss-gov-05', 'gov_allowance_min_hours_full', '12', datetime('now'));
