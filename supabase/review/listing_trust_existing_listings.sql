-- REVIEW ONLY. Do not run this file as a migration.
-- Nothing below changes data until you uncomment the UPDATE and paste ids.

-- Drafts an admin flag is still on, where the latest flag was written by the
-- auto-verifier (listing_flags.admin_id is null) rather than a person.
select
  l.id,
  l.title,
  l.status,
  l.admin_flagged,
  l.updated_at,
  f.id as flag_id,
  f.comment as flag_reason,
  f.created_at as flag_created_at,
  f.admin_id
from public.listings l
join lateral (
  select id, comment, created_at, admin_id
  from public.listing_flags
  where listing_id = l.id
  order by created_at desc
  limit 1
) f on true
where l.status = 'draft'
  and l.admin_flagged = true
  and f.admin_id is null
order by f.created_at desc;

-- Listings still waiting in review, and how long they have been waiting.
select
  id,
  title,
  status,
  admin_flagged,
  updated_at,
  now() - updated_at as waiting
from public.listings
where status = 'pending_review'
order by updated_at asc;

-- After you pick ids from the queries above, uncomment and paste them.
-- This only sets those rows live. It does not delete flag history.
--
-- update public.listings
-- set
--   status = 'active',
--   admin_flagged = false,
--   last_approved_at = coalesce(last_approved_at, now()),
--   updated_at = now()
-- where id in (
--   '00000000-0000-0000-0000-000000000000'
-- )
--   and status in ('draft', 'pending_review');
--
-- update public.listing_flags
-- set resolved_at = now()
-- where listing_id in (
--   '00000000-0000-0000-0000-000000000000'
-- )
--   and resolved_at is null;
