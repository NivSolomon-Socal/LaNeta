-- Add 'custom' value to the ReportType enum so saved custom reports
-- can be distinguished from the fixed user_growth / email_performance / engagement types.
ALTER TYPE "ReportType" ADD VALUE IF NOT EXISTS 'custom';
