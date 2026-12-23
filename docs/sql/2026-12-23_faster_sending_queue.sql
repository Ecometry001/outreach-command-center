-- The "order by inbox_id, due_at" keeps the database on enrollments_pending_idx.
-- Same answers as before, without scanning the whole waiting queue for every inbox. Changes no data.
create index if not exists enrollments_pending_idx on public.enrollments(campaign_id, inbox_id, due_at) include (contact_id) where status = 'pending';
create index if not exists contacts_user_created_idx on public.contacts(user_id, created_at desc);
create index if not exists contacts_list_user_idx on public.contacts(list_id, user_id);
create index if not exists sent_emails_campaign_user_idx on public.sent_emails(campaign_id, user_id);

create or replace function public.due_send_slots(p_limit integer default 12) returns table(campaign_id uuid, inbox_id uuid)
language sql stable security definer set search_path to 'public' as $function$
  select ci.campaign_id, ci.inbox_id from campaign_inboxes ci
  join campaigns c on c.id = ci.campaign_id and c.state = 'active'
  join inboxes i on i.id = ci.inbox_id and i.active and i.status = 'connected'
  where ci.next_send_at <= now() and (
    (select true from enrollments e join contacts ct on ct.id = e.contact_id and ct.status = 'active' where e.campaign_id = ci.campaign_id and e.status = 'pending' and e.due_at <= now() and e.inbox_id = ci.inbox_id order by e.inbox_id, e.due_at limit 1)
    or (select true from enrollments e join contacts ct on ct.id = e.contact_id and ct.status = 'active' where e.campaign_id = ci.campaign_id and e.status = 'pending' and e.due_at <= now() and e.inbox_id is null order by e.inbox_id, e.due_at limit 1))
  order by ci.next_send_at limit p_limit
$function$;

create or replace function public.seconds_until_next_slot() returns double precision
language sql stable security definer set search_path to 'public' as $function$
  -- Seconds until an inbox can really send something: its slot is open AND a contact's email is due.
  with shared as materialized (
    select c.id campaign_id, (select e.due_at from enrollments e join contacts ct on ct.id = e.contact_id and ct.status = 'active'
      where e.campaign_id = c.id and e.status = 'pending' and e.inbox_id is null order by e.inbox_id, e.due_at limit 1) next_due
    from campaigns c where c.state = 'active'
  )
  select greatest(extract(epoch from (min(greatest(ci.next_send_at, d.next_due)) - now())), 0)::double precision
  from campaign_inboxes ci
  join shared s on s.campaign_id = ci.campaign_id
  join inboxes i on i.id = ci.inbox_id and i.active and i.status = 'connected'
  cross join lateral (select least(s.next_due, (select e.due_at from enrollments e join contacts ct on ct.id = e.contact_id and ct.status = 'active'
    where e.campaign_id = ci.campaign_id and e.status = 'pending' and e.inbox_id = ci.inbox_id order by e.inbox_id, e.due_at limit 1)) next_due) d
  where d.next_due is not null
$function$;
