-- Add 'creating' value to TremendousOrderStatus.
-- Used by orderService to pre-create an order row BEFORE calling Tremendous,
-- so that retries are idempotent: the row's UUID is sent as Tremendous's
-- external_id, and a retry returns the original Tremendous order.
ALTER TYPE "TremendousOrderStatus" ADD VALUE IF NOT EXISTS 'creating' BEFORE 'pending_approval';
