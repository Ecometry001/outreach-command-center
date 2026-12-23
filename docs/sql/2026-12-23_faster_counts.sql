-- One light query for every number the workspace shows, instead of five heavy ones. Changes no data.
create index if not exists sent_emails_stats_idx on public.sent_emails(user_id, sent_at) include (step_position, campaign_id, inbox_id);
create index if not exists replies_person_idx on public.replies(user_id, lower(from_email), received_at);

create or replace function public.workspace_counts(p_user uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $function$
  with l as materialized (select list_id, count(*) n from contacts where user_id = p_user group by 1),
  t as (select inbox_id, count(*) n from sent_emails where user_id = p_user and sent_at >= date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos' group by 1)
  select jsonb_build_object(
    'unread', (select count(*) from replies where user_id = p_user and unread),
    'contacts', (select coalesce(sum(n), 0) from l),
    'active_campaigns', (select count(*) from campaigns where user_id = p_user and state = 'active'),
    'lists', (select coalesce(jsonb_object_agg(list_id, n), '{}') from l),
    'campaigns', (select coalesce(jsonb_object_agg(c.id, jsonb_build_object('sent', (select count(*) from sent_emails s where s.campaign_id = c.id and s.user_id = p_user), 'replies', (select count(*) from replies r where r.campaign_id = c.id))), '{}') from campaigns c where c.user_id = p_user),
    'sent_today', (select coalesce(jsonb_object_agg(inbox_id, n), '{}') from t))
$function$;

-- Same meaning as before, but the slow text check now reads only messages from people who answered a campaign in the last 31 days.
create or replace function public.message_totals(p_user uuid) returns jsonb
language sql stable security definer set search_path to 'public' as $function$
  with s as materialized (
    select sent_at, coalesce(step_position, 0) = 0 is_new from sent_emails where user_id = p_user and campaign_id is not null and sent_at >= now() - interval '31 days'
  ), people as materialized (
    select distinct lower(r.from_email) person from replies r where r.user_id = p_user and r.received_at >= now() - interval '31 days'
      and (r.campaign_id is not null or exists(select 1 from sent_emails x where x.message_id = r.in_reply_to and x.user_id = p_user and x.campaign_id is not null))
  ), r as materialized (
    select f.received_at from people p cross join lateral (
      select q.received_at, q.campaign_id is not null or exists(select 1 from sent_emails x where x.message_id = q.in_reply_to and x.user_id = p_user and x.campaign_id is not null) from_campaign
      from replies q where q.user_id = p_user and lower(q.from_email) = p.person and coalesce(q.ai_category, '') <> 'out_of_office'
        and (q.subject || ' ' || left(q.body, 600)) !~* '(landed safely|request .{0,20}received|ticket (has been created|id)|auto-?reply|automatic reply|automated response|out of office|abwesenheit|will get back to you|get back to you within|reply within|respond within|we.ve received your|we have received your|wir melden uns|has been received|your ticket)'
      order by q.received_at limit 1) f where f.from_campaign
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

revoke all on function public.workspace_counts(uuid), public.message_totals(uuid) from public, anon, authenticated;
grant execute on function public.workspace_counts(uuid), public.message_totals(uuid) to service_role;
