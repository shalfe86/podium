import { readFile, readdir } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';

export async function testDatabase(mode: 'canonical' | 'migrations' | 'baseline' = 'canonical') {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid,name text,bucket_id text);
    alter table storage.objects enable row level security;
    create function storage.foldername(text) returns text[] language sql as $$select string_to_array($1,'/')$$;
    create publication supabase_realtime;
  `);
  if (mode === 'migrations') {
    const files = (await readdir('supabase/migrations')).filter(f => /^\d{14}_.+\.sql$/.test(f)).sort();
    for (const file of files) await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'));
  } else {
    const schema = await readFile('supabase/schema.sql', 'utf8');
    await db.exec(mode === 'baseline' ? schema.split('-- BEGIN projection_run_lineage')[0] : schema);
  }
  return db;
}

export async function applyUpgradeMigrations(db: PGlite) {
  const files = (await readdir('supabase/migrations')).filter(f => /^\d{14}_.+\.sql$/.test(f) && f >= '20260908000953').sort();
  for (const file of files) await db.exec(await readFile(`supabase/migrations/${file}`, 'utf8'));
}
