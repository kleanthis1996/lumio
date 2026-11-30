-- LUMIO cloud, version 2: My List and Continue Watching as separate rows.
--
-- Version 1 had one row per title for both, so a change to one (the TV adding a title to My List)
-- and a change to the other (the phone moving Continue Watching on) could overwrite each other.
-- Now each title has up to two rows, kind 'list' and kind 'continue', each newest-wins on its own.
-- The table held no data yet (no device was syncing), so it is replaced, not migrated.

drop function if exists public.upsert_library(jsonb);
drop table if exists public.library_items;

create table public.library_items (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('list', 'continue')),
  meta_id text not null check (char_length(meta_id) <= 200),
  type text not null check (char_length(type) <= 40),
  name text not null check (char_length(name) <= 300),
  poster text check (poster is null or char_length(poster) <= 1000),
  -- Display details another device needs (background, year, genres; for 'continue': the video,
  -- season, episode, its title and thumbnail). Never anything private.
  extra jsonb not null default '{}'::jsonb check (pg_column_size(extra) <= 4096),
  removed boolean not null default false,
  updated_at timestamptz not null,
  primary key (profile_id, kind, meta_id)
);
create index library_recent on public.library_items (profile_id, updated_at desc);

alter table public.library_items enable row level security;
create policy library_own on public.library_items for all to authenticated
  using (public.owns_profile(profile_id)) with check (public.owns_profile(profile_id));
create trigger library_clamp before insert or update on public.library_items for each row execute function public.clamp_future();
grant select, insert, update, delete on public.library_items to authenticated;
revoke all on public.library_items from anon;

create function public.upsert_library(items jsonb) returns integer language plpgsql security invoker set search_path = public as $$
declare n integer;
begin
  insert into public.library_items as l (profile_id, kind, meta_id, type, name, poster, extra, removed, updated_at)
  select (i->>'profile_id')::uuid, i->>'kind', i->>'meta_id', i->>'type', i->>'name', i->>'poster',
         coalesce(i->'extra', '{}'::jsonb), coalesce((i->>'removed')::boolean, false), (i->>'updated_at')::timestamptz
  from jsonb_array_elements(items) i
  on conflict (profile_id, kind, meta_id) do update
    set type = excluded.type, name = excluded.name, poster = excluded.poster, extra = excluded.extra,
        removed = excluded.removed, updated_at = excluded.updated_at
    where l.updated_at < excluded.updated_at;
  get diagnostics n = row_count;
  return n;
end $$;
grant execute on function public.upsert_library(jsonb) to authenticated;
