-- The email_reply task was awarded only while laneta-server handled inbound
-- emails (Resend email.received, the support-ticket flow), which the new system
-- dropped. Nothing can award it any more, so it is turned off: GET
-- /api/rewards/tasks then shows it as inactive instead of offering points
-- nobody can earn. Data only; an admin can turn it back on later.
UPDATE "RewardTask" SET "isActive" = false WHERE "type" = 'email_reply';
