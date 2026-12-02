-- Admin notes field — free-text for the approving admin (e.g. "Verified delivery
-- out-of-band, user confirmed receipt"). Useful audit trail beyond AuditLog.
ALTER TABLE "TremendousOrder" ADD COLUMN "adminNotes" TEXT;

-- Manual override fields — used when an order is stuck (e.g. webhook never
-- arrived) and admin verified delivery out-of-band. The override is logged
-- separately from regular delivery so we can distinguish webhook-confirmed
-- deliveries from admin-asserted ones.
ALTER TABLE "TremendousOrder" ADD COLUMN "manuallyMarkedAt" TIMESTAMP(3);
ALTER TABLE "TremendousOrder" ADD COLUMN "manuallyMarkedBy" TEXT;
ALTER TABLE "TremendousOrder" ADD COLUMN "manualOverrideReason" TEXT;
