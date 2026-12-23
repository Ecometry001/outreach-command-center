-- Additive and safe to run again: creates new objects only, changes no existing data.
create table if not exists public.ai_clients (
  client_id text primary key, name text not null, redirect_uris text[] not null, created_at timestamptz not null default now()
);
create table if not exists public.ai_connections (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_id text references public.ai_clients(client_id) on delete cascade,
  name text not null,
  access text not null default 'read' check (access in ('read','full')),
  code_hash text unique, code_challenge text, redirect_uri text, code_expires_at timestamptz,
  access_hash text unique, access_expires_at timestamptz,
  refresh_hash text unique, prev_refresh_hash text, refreshed_at timestamptz,
  created_at timestamptz not null default now(), last_used_at timestamptz
);
create index if not exists ai_connections_user_idx on public.ai_connections(user_id);
create index if not exists ai_connections_prev_refresh_idx on public.ai_connections(prev_refresh_hash);
alter table public.ai_clients enable row level security;
alter table public.ai_connections enable row level security;
revoke all on public.ai_clients, public.ai_connections from public, anon, authenticated;
grant all on public.ai_clients, public.ai_connections to service_role;

-- Let the server run the existing campaign rules on behalf of the account an AI is connected to.
create or replace function public.ai_save_campaign(p_user uuid, p_data jsonb) returns uuid
language plpgsql security definer set search_path to 'public' as $function$
begin
  if p_user is null then raise exception 'Account required'; end if;
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  return public.save_campaign(p_data);
end $function$;
create or replace function public.ai_launch_campaign(p_user uuid, p_id uuid) returns void
language plpgsql security definer set search_path to 'public' as $function$
begin
  if p_user is null then raise exception 'Account required'; end if;
  perform set_config('request.jwt.claim.sub', p_user::text, true);
  perform public.launch_campaign(p_id);
end $function$;

-- Dashboard analytics: NEW activity only, for 24 hours, 7 days, 30 days, and day by day (Lagos time).
--   sent      = first emails to new people. Follow-ups are counted apart; answers to buyers are never counted.
--   replies   = people who answered a campaign for the first time. Later messages from the same buyer, automatic answers
--               and people no campaign wrote to are never counted.
create index if not exists replies_unread_idx on public.replies(user_id) where unread;
create index if not exists sent_emails_user_sent_idx on public.sent_emails(user_id, sent_at);
create or replace function public.message_totals(p_user uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $function$
  with s as materialized (
    select sent_at, coalesce(step_position, 0) = 0 is_new from sent_emails where user_id = p_user and campaign_id is not null and sent_at >= now() - interval '31 days'
  ), human as materialized (
    select lower(r.from_email) person, r.received_at, r.campaign_id is not null or exists(select 1 from sent_emails x where x.message_id = r.in_reply_to and x.user_id = p_user and x.campaign_id is not null) from_campaign
    from replies r where r.user_id = p_user and coalesce(r.ai_category, '') <> 'out_of_office'
      and (r.subject || ' ' || left(r.body, 600)) !~* '(landed safely|request .{0,20}received|ticket (has been created|id)|auto-?reply|automatic reply|automated response|out of office|abwesenheit|will get back to you|get back to you within|reply within|respond within|we.ve received your|we have received your|wir melden uns|has been received|your ticket)'
  ), r as materialized (
    select received_at from (select distinct on (person) person, received_at, from_campaign from human order by person, received_at) f where from_campaign
  ), totals as (
    select p.key, (select count(*) from s where is_new and sent_at >= now() - p.span) sent, (select count(*) from s where not is_new and sent_at >= now() - p.span) followups,
      (select count(*) from r where received_at >= now() - p.span) replies
    from (values ('1', interval '24 hours'), ('7', interval '7 days'), ('30', interval '30 days')) p(key, span)
  ), sd as (
    select (sent_at at time zone 'Africa/Lagos')::date d, count(*) filter (where is_new) sent, count(*) filter (where not is_new) followups from s group by 1
  ), rd as (
    select (received_at at time zone 'Africa/Lagos')::date d, count(*) replies from r group by 1
  )
  select jsonb_build_object(
    'periods', (select jsonb_object_agg(key, jsonb_build_object('sent', sent, 'followups', followups, 'replies', replies)) from totals),
    'days', (select jsonb_agg(jsonb_build_object('date', g.d, 'sent', coalesce(sd.sent,0), 'followups', coalesce(sd.followups,0), 'replies', coalesce(rd.replies,0)) order by g.d desc)
      from (select (now() at time zone 'Africa/Lagos')::date - i d from generate_series(0, 29) i) g left join sd on sd.d = g.d left join rd on rd.d = g.d))
$function$;

revoke all on function public.ai_save_campaign(uuid, jsonb), public.ai_launch_campaign(uuid, uuid), public.message_totals(uuid) from public, anon, authenticated;
grant execute on function public.ai_save_campaign(uuid, jsonb), public.ai_launch_campaign(uuid, uuid), public.message_totals(uuid) to service_role;
