-- Zynora Prime AI — server-enforced daily chat usage quota.
-- Apply this migration to the Supabase project used by the Vercel deployment.
-- The table is private and the RPC is executable only by service_role.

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
revoke all on private.chat_usage from public, anon, authenticated, service_role;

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
security definer
set search_path = pg_catalog
as $$
declare
  v_count integer;
begin
  if p_subject_hash is null or length(p_subject_hash) < 32
     or p_usage_date is null
     or p_daily_limit is null or p_daily_limit < 1 or p_daily_limit > 10000 then
    raise exception 'Invalid quota request' using errcode = '22023';
  end if;

  insert into private.chat_usage as usage (
    subject_hash, usage_date, request_count, updated_at
  )
  values (p_subject_hash, p_usage_date, 1, now())
  on conflict (subject_hash, usage_date)
  do update set
    request_count = usage.request_count + 1,
    updated_at = now()
  where usage.request_count < p_daily_limit
  returning request_count into v_count;

  if v_count is not null then
    return query select true, v_count, greatest(p_daily_limit - v_count, 0);
    return;
  end if;

  select usage.request_count
    into v_count
    from private.chat_usage as usage
   where usage.subject_hash = p_subject_hash
     and usage.usage_date = p_usage_date;

  return query select false, coalesce(v_count, p_daily_limit), 0;
end;
$$;

revoke all on function public.consume_chat_quota(text, date, integer) from public, anon, authenticated;
grant execute on function public.consume_chat_quota(text, date, integer) to service_role;
