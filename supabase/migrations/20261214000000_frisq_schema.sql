-- FRISQ schema for Supabase (PostgreSQL).
-- Converted from the former Cloudflare D1 migrations 0001_init.sql and 0002_step_attempts.sql (the attempts column is included here).
-- This migration does NOT create, alter, read or write public.maintenance_health, which is managed separately.
--
-- Access model: only server code uses these tables, through a server-only database URL (DATABASE_URL, never shipped to the
-- browser). Row Level Security is enabled with no policies, and the browser-facing roles anon and authenticated are
-- revoked, so the public Data API cannot read or write FRISQ scan data.

create table if not exists public.scans (
  id               text primary key,
  owner_hash       text not null,
  url              text not null,
  host             text not null,
  mode             text not null check (mode in ('quick', 'deep', 'ai')),
  status           text not null check (status in ('queued', 'running', 'completed', 'partial', 'failed', 'cancelled', 'interrupted')),
  config_json      text not null,
  checkpoint_json  text,
  result_json      text,
  scoring_version  text not null,
  overall_score    integer,
  baseline_scan_id text,
  version          integer not null default 0,
  lease_until      bigint  not null default 0,
  cancel_requested integer not null default 0,
  event_seq        integer not null default 0,
  progress_done    integer not null default 0,
  progress_total   integer not null default 0,
  attempts         integer not null default 0,
  error            text,
  created_at       bigint  not null,
  updated_at       bigint  not null,
  started_at       bigint,
  completed_at     bigint
);

create index if not exists idx_scans_owner_created on public.scans (owner_hash, created_at desc);
create index if not exists idx_scans_status_updated on public.scans (status, updated_at);
create index if not exists idx_scans_owner_host_created on public.scans (owner_hash, host, created_at);
create index if not exists idx_scans_created on public.scans (created_at);

create table if not exists public.scan_events (
  scan_id       text             not null,
  seq           integer          not null,
  ts            bigint           not null,
  stage         text             not null,
  status        text             not null,
  message       text             not null,
  evidence_json text,
  progress      double precision,
  primary key (scan_id, seq)
);

create table if not exists public.usage_counters (
  day   text    not null,
  scope text    not null,
  count integer not null default 0,
  primary key (day, scope)
);

alter table public.scans enable row level security;
alter table public.scan_events enable row level security;
alter table public.usage_counters enable row level security;

revoke all on table public.scans, public.scan_events, public.usage_counters from anon, authenticated;
