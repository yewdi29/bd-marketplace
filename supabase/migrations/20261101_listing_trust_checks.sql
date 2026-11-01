-- Listing trust checks: hard holds and dismissible seller tips.
-- Does not change existing listing rows.

alter table public.listing_images
  add column if not exists content_hash text;

create index if not exists listing_images_content_hash_idx
  on public.listing_images (content_hash)
  where content_hash is not null;

create table if not exists public.listing_trust_checks (
  id           uuid primary key default gen_random_uuid(),
  listing_id   uuid not null references public.listings(id) on delete cascade,
  "check"      text not null,
  severity     text not null check (severity in ('hard', 'soft')),
  detail       text not null,
  dismissed_at timestamptz,
  created_at   timestamptz not null default now(),
  constraint listing_trust_checks_check_len check (char_length("check") between 1 and 80),
  constraint listing_trust_checks_detail_len check (char_length(detail) between 1 and 2000)
);

create index if not exists listing_trust_checks_listing_idx
  on public.listing_trust_checks (listing_id, created_at desc);

create index if not exists listing_trust_checks_open_soft_idx
  on public.listing_trust_checks (listing_id)
  where dismissed_at is null and severity = 'soft';

alter table public.listing_trust_checks enable row level security;

revoke all on table public.listing_trust_checks from public, anon, authenticated;

grant select on table public.listing_trust_checks to authenticated;
grant update (dismissed_at) on table public.listing_trust_checks to authenticated;

drop policy if exists "Sellers read their listing trust checks" on public.listing_trust_checks;
create policy "Sellers read their listing trust checks"
  on public.listing_trust_checks
  for select
  to authenticated
  using (public.user_can_manage_listing_media(listing_id));

drop policy if exists "Sellers dismiss their listing trust checks" on public.listing_trust_checks;
create policy "Sellers dismiss their listing trust checks"
  on public.listing_trust_checks
  for update
  to authenticated
  using (public.user_can_manage_listing_media(listing_id))
  with check (public.user_can_manage_listing_media(listing_id));

drop policy if exists "Admins read listing trust checks" on public.listing_trust_checks;
create policy "Admins read listing trust checks"
  on public.listing_trust_checks
  for select
  to authenticated
  using (public.is_admin());

-- Idempotency: one trust-check log row per listing version.
alter table public.agent_activity_log
  add column if not exists version_key text;

create unique index if not exists agent_activity_trust_check_version_idx
  on public.agent_activity_log (entity_id, version_key)
  where action = 'trust_check'
    and version_key is not null;

alter table public.agent_activity_log
  drop constraint if exists agent_activity_log_outcome_check;

alter table public.agent_activity_log
  add constraint agent_activity_log_outcome_check
  check (
    outcome is null
    or outcome in (
      'pending_review',
      'approved',
      'auto_approved',
      'flagged',
      'overridden',
      'scored',
      'alerted',
      'live_clean',
      'live_with_tips',
      'held_hard_flag'
    )
  );
