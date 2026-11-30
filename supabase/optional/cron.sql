-- OPTIONAL: run the expiry / low-stock check for every facility every morning at 06:00 (UTC).
-- Requires the pg_cron extension (Database → Extensions → pg_cron in the Supabase dashboard,
-- available on the free tier). Without it, checks still run when users sign in (at most every
-- 30 minutes per user) and from the "Run checks now" button on the Notifications page.

create extension if not exists pg_cron;

select cron.schedule(
  'remedi-health-daily-alerts',
  '0 6 * * *',
  $$ select public.refresh_alerts(null) $$
);

-- To remove: select cron.unschedule('remedi-health-daily-alerts');
