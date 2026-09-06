-- Run after enabling the pg_cron, pg_net, and Vault extensions in Supabase.
-- Store the rotated CRON_SECRET in Vault before scheduling this job:
-- select vault.create_secret('REPLACE_WITH_CRON_SECRET', 'podium_cron_secret');
-- The Vercel project URL is public; the secret must remain in Vault.

select cron.schedule(
  'podium-sports-sync',
  '* * * * *',
  $$
    select net.http_get(
      url := 'https://REPLACE_WITH_VERCEL_DOMAIN/api/cron/sync',
      headers := jsonb_build_object(
        'Authorization',
        'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'podium_cron_secret')
      )
    );
  $$
);

-- Verify runs with:
-- select * from cron.job_run_details order by start_time desc limit 20;
