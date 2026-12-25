-- Zynora Prime AI — server-enforced daily chat usage quota.
-- Apply only after reviewing the migration against the target project's live schema.
-- The table is private; the RPC remains in public for the existing PostgREST
-- /rpc route, but only the server's service_role may execute it.
--
-- IMPORTANT:
-- - Never expose SUPABASE_SERVICE_ROLE_KEY to browser code.
-- - Do not enable ENFORCE_SERVER_QUOTA until this migration and Vercel secrets
--   have been configured and verified in a preview deployment.

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table if not exists private.chat_usage (
  subject_hash text not null,
  usage_date date not null,
  request_count integer not null default 0 check (request_count >= 0),
  updated_at timestamptz not null default now(),
  primary key (subject_hash, usage_date)
);

create index if not exists chat_usage_date_idx
  on private.chat_usage (usage_date);

alter table private.chat_usage enable row level security;

-- Do not grant direct access to browser roles. The RPC executes as its caller
-- (service_role), which receives only the table privileges it needs.
revoke all on private.chat_usage from public, anon, authenticated, service_role;
grant usage on schema private to service_role;
grant select, insert, update on private.chat_usage to service_role;

create or replace function public.consume_chat_quota(
  p_subject_hash text,
  p_usage_date date,
  p_daily_limit integer
)
returns table (
  allowed boolean,
  used integer,
  remaining integer
)
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  v_count integer;
begin
  if p_subject_hash is null or length(p_subject_hash) <> 64
     or p_subject_hash !~ '^[0-9a-f]{64}$'
     or p_usage_date is null
     or p_daily_limit is null or p_daily_limit < 1 or p_daily_limit > 10000 then
    raise exception 'Invalid quota request' using errcode = '22023';
  end if;

  insert into private.chat_usage as u (
    subject_hash, usage_date, request_count, updated_at
  )
  values (p_subject_hash, p_usage_date, 1, now())
  on conflict (subject_hash, usage_date)
  do update set
    request_count = u.request_count + 1,
    updated_at = now()
  where u.request_count < p_daily_limit
  returning request_count into v_count;

  if v_count is not null then
    return query select true, v_count, greatest(p_daily_limit - v_count, 0);
    return;
  end if;

  select u.request_count
    into v_count
    from private.chat_usage as u
   where u.subject_hash = p_subject_hash
     and u.usage_date = p_usage_date;

  return query select false, coalesce(v_count, p_daily_limit), 0;
end;
$$;

-- PostgreSQL grants EXECUTE to PUBLIC on new functions by default. Remove that
-- default exposure explicitly and permit only the server-side service role.
revoke all on function public.consume_chat_quota(text, date, integer)
  from public, anon, authenticated, service_role;
grant execute on function public.consume_chat_quota(text, date, integer)
  to service_role;
