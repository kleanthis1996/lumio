-- LUMIO cloud, version 1: profiles, My List, progress, preferences, devices, Cast channel.
--
-- Additive: the TV apps work without it. Every table is private to one account through
-- row-level security (auth.uid()); profiles of one account never see each other's rows except
-- through the account owner, and accounts never see each other at all.
-- Sync rule: each row carries `updated_at` set by the device that changed it; the newest wins
-- and an older write never replaces a newer one (the upsert_* functions below).

-- ---------------------------------------------------------------- profiles
create table public.profiles (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40),
  avatar text check (avatar is null or char_length(avatar) <= 40),
  kids boolean not null default false,
  position smallint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index profiles_account on public.profiles (account_id);

-- At most 6 profiles per account, as on most streaming services.
create function public.limit_profiles() returns trigger language plpgsql as $$
begin
  if (select count(*) from public.profiles where account_id = new.account_id) >= 6 then
    raise exception 'profile_limit' using errcode = 'check_violation';
  end if;
  return new;
end $$;
create trigger profiles_limit before insert on public.profiles for each row execute function public.limit_profiles();

-- True when the profile belongs to the signed-in account (used by every child table's policy).
create function public.owns_profile(p uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = p and account_id = auth.uid())
$$;

-- ---------------------------------------------------------------- My List / library
create table public.library_items (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  meta_id text not null check (char_length(meta_id) <= 200),
  type text not null check (char_length(type) <= 40),
  name text not null check (char_length(name) <= 300),
  poster text check (poster is null or char_length(poster) <= 1000),
  in_list boolean not null default false,
  removed boolean not null default false,
  updated_at timestamptz not null,
  primary key (profile_id, meta_id)
);

-- ---------------------------------------------------------------- progress / Continue Watching
create table public.progress (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  video_id text not null check (char_length(video_id) <= 200),
  meta_id text not null check (char_length(meta_id) <= 200),
  position real not null check (position >= 0),
  duration real not null check (duration > 0),
  watched boolean not null default false,
  updated_at timestamptz not null,
  primary key (profile_id, video_id)
);
create index progress_recent on public.progress (profile_id, updated_at desc);

-- ---------------------------------------------------------------- preferences
create table public.preferences (
  profile_id uuid primary key references public.profiles (id) on delete cascade,
  data jsonb not null default '{}'::jsonb check (pg_column_size(data) <= 16384),
  updated_at timestamptz not null
);

-- ---------------------------------------------------------------- devices (Cast targets)
create table public.devices (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  platform text not null check (platform in ('android-tv', 'webos', 'ios', 'web')),
  capabilities jsonb not null default '{}'::jsonb check (pg_column_size(capabilities) <= 4096),
  last_seen timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index devices_account on public.devices (account_id);

-- ---------------------------------------------------------------- row-level security
alter table public.profiles enable row level security;
alter table public.library_items enable row level security;
alter table public.progress enable row level security;
alter table public.preferences enable row level security;
alter table public.devices enable row level security;

create policy profiles_own on public.profiles for all to authenticated
  using (account_id = auth.uid()) with check (account_id = auth.uid());
create policy library_own on public.library_items for all to authenticated
  using (public.owns_profile(profile_id)) with check (public.owns_profile(profile_id));
create policy progress_own on public.progress for all to authenticated
  using (public.owns_profile(profile_id)) with check (public.owns_profile(profile_id));
create policy preferences_own on public.preferences for all to authenticated
  using (public.owns_profile(profile_id)) with check (public.owns_profile(profile_id));
create policy devices_own on public.devices for all to authenticated
  using (account_id = auth.uid()) with check (account_id = auth.uid());

-- ---------------------------------------------------------------- newest-wins sync
-- Each function takes a JSON array of rows and applies a row only if it is newer than what is
-- stored. Runs as the caller (security invoker), so the policies above still apply: a row for a
-- profile of another account is rejected. Returns how many rows were applied.

create function public.upsert_progress(items jsonb) returns integer language plpgsql security invoker set search_path = public as $$
declare n integer;
begin
  insert into public.progress as p (profile_id, video_id, meta_id, position, duration, watched, updated_at)
  select (i->>'profile_id')::uuid, i->>'video_id', i->>'meta_id', (i->>'position')::real, (i->>'duration')::real,
         coalesce((i->>'watched')::boolean, false), (i->>'updated_at')::timestamptz
  from jsonb_array_elements(items) i
  on conflict (profile_id, video_id) do update
    set meta_id = excluded.meta_id, position = excluded.position, duration = excluded.duration,
        watched = excluded.watched, updated_at = excluded.updated_at
    where p.updated_at < excluded.updated_at;
  get diagnostics n = row_count;
  return n;
end $$;

create function public.upsert_library(items jsonb) returns integer language plpgsql security invoker set search_path = public as $$
declare n integer;
begin
  insert into public.library_items as l (profile_id, meta_id, type, name, poster, in_list, removed, updated_at)
  select (i->>'profile_id')::uuid, i->>'meta_id', i->>'type', i->>'name', i->>'poster',
         coalesce((i->>'in_list')::boolean, false), coalesce((i->>'removed')::boolean, false), (i->>'updated_at')::timestamptz
  from jsonb_array_elements(items) i
  on conflict (profile_id, meta_id) do update
    set type = excluded.type, name = excluded.name, poster = excluded.poster, in_list = excluded.in_list,
        removed = excluded.removed, updated_at = excluded.updated_at
    where l.updated_at < excluded.updated_at;
  get diagnostics n = row_count;
  return n;
end $$;

create function public.upsert_preferences(p_profile uuid, p_data jsonb, p_updated_at timestamptz) returns integer language plpgsql security invoker set search_path = public as $$
declare n integer;
begin
  insert into public.preferences as x (profile_id, data, updated_at) values (p_profile, p_data, p_updated_at)
  on conflict (profile_id) do update set data = excluded.data, updated_at = excluded.updated_at
    where x.updated_at < excluded.updated_at;
  get diagnostics n = row_count;
  return n;
end $$;

-- A device writing a time far in the future would block every later change: clamp to now + 5 min.
create function public.clamp_future() returns trigger language plpgsql as $$
begin
  if new.updated_at > now() + interval '5 minutes' then new.updated_at := now(); end if;
  return new;
end $$;
create trigger progress_clamp before insert or update on public.progress for each row execute function public.clamp_future();
create trigger library_clamp before insert or update on public.library_items for each row execute function public.clamp_future();
create trigger preferences_clamp before insert or update on public.preferences for each row execute function public.clamp_future();

grant select, insert, update, delete on public.profiles, public.library_items, public.progress, public.preferences, public.devices to authenticated;
grant execute on function public.upsert_progress(jsonb), public.upsert_library(jsonb), public.upsert_preferences(uuid, jsonb, timestamptz) to authenticated;
revoke all on public.profiles, public.library_items, public.progress, public.preferences, public.devices from anon;

-- ---------------------------------------------------------------- Cast channel (Realtime)
-- Cast commands travel over one private Realtime channel per account, `account:<uid>`:
-- the phone sends {to: <device id>, cmd: ...}; the TV, signed in to the same account, receives it.
-- Only members of that account may read or write its channel.
create policy cast_read on realtime.messages for select to authenticated
  using (realtime.topic() = 'account:' || auth.uid()::text);
create policy cast_write on realtime.messages for insert to authenticated
  with check (realtime.topic() = 'account:' || auth.uid()::text);
