-- 040: per-cycle plan discounts (Mixpost PlanDiscount parity): percent +
-- coupon code applied at Paystack checkout when configured. Panel-only
-- codes are never exposed on the public pricing API beyond the discounted
-- amounts.
ALTER TABLE enterprise_plans ADD COLUMN IF NOT EXISTS monthly_discount_percent INT;
ALTER TABLE enterprise_plans ADD COLUMN IF NOT EXISTS monthly_discount_code VARCHAR(100);
ALTER TABLE enterprise_plans ADD COLUMN IF NOT EXISTS yearly_discount_percent INT;
ALTER TABLE enterprise_plans ADD COLUMN IF NOT EXISTS yearly_discount_code VARCHAR(100);
