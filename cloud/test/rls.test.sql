-- LUMIO cloud tests: run against stubs.sql + the migration (cloud/test/run.sh).
-- Each block raises an exception on failure; the script stops at the first one.
\set ON_ERROR_STOP on
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');

create function pg_temp.as_user(u text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', u)::text, false);
  execute 'set role authenticated';
end $$;

-- Account A creates two profiles.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
insert into public.profiles (id, name) values ('10000000-0000-0000-0000-000000000001', 'Γιώργος'), ('10000000-0000-0000-0000-000000000002', 'Kids');
reset role;

-- Account B creates one profile.
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b');
insert into public.profiles (id, name) values ('20000000-0000-0000-0000-000000000001', 'B');

do $$ begin
  -- 1. B cannot see A's profiles.
  if (select count(*) from public.profiles) <> 1 then raise exception '1: B sees other accounts'' profiles'; end if;
end $$;

-- 2. B cannot write progress into A's profile.
do $$ begin
  begin
    perform public.upsert_progress('[{"profile_id":"10000000-0000-0000-0000-000000000001","video_id":"tt1","meta_id":"tt1","position":10,"duration":100,"updated_at":"2020-01-01T10:00:00Z"}]');
    raise exception '2: B wrote into A''s profile';
  exception when insufficient_privilege then null; -- RLS refused it
  end;
end $$;
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000a');
-- 3. Newest wins; an older write never replaces a newer one.
do $$ declare n int; p real; begin
  n := public.upsert_progress('[{"profile_id":"10000000-0000-0000-0000-000000000001","video_id":"tt1","meta_id":"tt1","position":600,"duration":6000,"updated_at":"2020-01-01T10:00:00Z"}]');
  if n <> 1 then raise exception '3a: first write not applied'; end if;
  n := public.upsert_progress('[{"profile_id":"10000000-0000-0000-0000-000000000001","video_id":"tt1","meta_id":"tt1","position":100,"duration":6000,"updated_at":"2020-01-01T09:00:00Z"}]');
  if n <> 0 then raise exception '3b: stale write applied'; end if;
  n := public.upsert_progress('[{"profile_id":"10000000-0000-0000-0000-000000000001","video_id":"tt1","meta_id":"tt1","position":900,"duration":6000,"updated_at":"2020-01-01T11:00:00Z"}]');
  select position into p from public.progress where video_id = 'tt1';
  if n <> 1 or p <> 900 then raise exception '3c: newer write not applied (%)', p; end if;
end $$;

-- 4. Profiles of one account are separate rows (Kids has no progress).
do $$ begin
  if exists (select 1 from public.progress where profile_id = '10000000-0000-0000-0000-000000000002') then raise exception '4: progress leaked between profiles'; end if;
end $$;

-- 5. A time far in the future is clamped, so it cannot block later changes.
do $$ declare t timestamptz; begin
  perform public.upsert_library('[{"profile_id":"10000000-0000-0000-0000-000000000001","kind":"list","meta_id":"tt2","type":"movie","name":"X","updated_at":"2099-01-01T00:00:00Z"}]');
  select updated_at into t from public.library_items where meta_id = 'tt2';
  if t > now() + interval '6 minutes' then raise exception '5: future time not clamped'; end if;
end $$;

-- 5b. My List and Continue Watching of one title are separate rows: changing one keeps the other.
do $$ declare n int; begin
  n := public.upsert_library('[{"profile_id":"10000000-0000-0000-0000-000000000001","kind":"list","meta_id":"tt3","type":"movie","name":"Y","updated_at":"2020-01-01T10:00:00Z"},{"profile_id":"10000000-0000-0000-0000-000000000001","kind":"continue","meta_id":"tt3","type":"movie","name":"Y","extra":{"videoId":"tt3"},"updated_at":"2020-01-01T09:00:00Z"}]');
  if n <> 2 then raise exception '5b: both kinds not stored (%)', n; end if;
  n := public.upsert_library('[{"profile_id":"10000000-0000-0000-0000-000000000001","kind":"continue","meta_id":"tt3","type":"movie","name":"Y","removed":true,"updated_at":"2020-01-01T11:00:00Z"}]');
  if (select removed from public.library_items where meta_id = 'tt3' and kind = 'list') then raise exception '5b: list row changed by a continue change'; end if;
  if not (select removed from public.library_items where meta_id = 'tt3' and kind = 'continue') then raise exception '5b: continue removal not stored'; end if;
end $$;

-- 6. Preferences: newest wins.
do $$ declare n int; begin
  n := public.upsert_preferences('10000000-0000-0000-0000-000000000001', '{"audio":"en"}', '2020-01-01T10:00:00Z');
  n := n + public.upsert_preferences('10000000-0000-0000-0000-000000000001', '{"audio":"el"}', '2020-01-01T08:00:00Z');
  if n <> 1 or (select data->>'audio' from public.preferences) <> 'en' then raise exception '6: preferences newest-wins broken'; end if;
end $$;

-- 7. At most 6 profiles.
do $$ begin
  insert into public.profiles (name) values ('3'), ('4'), ('5'), ('6');
  begin
    insert into public.profiles (name) values ('7');
    raise exception '7: a 7th profile was allowed';
  exception when check_violation then null;
  end;
end $$;

-- 8. Cast channel: A may use its own channel only.
do $$ begin
  perform set_config('realtime.topic', 'account:00000000-0000-0000-0000-00000000000a', false);
  insert into realtime.messages (topic, payload) values ('account:00000000-0000-0000-0000-00000000000a', '{"cmd":"pause"}');
  perform set_config('realtime.topic', 'account:00000000-0000-0000-0000-00000000000b', false);
  begin
    insert into realtime.messages (topic, payload) values ('account:00000000-0000-0000-0000-00000000000b', '{"cmd":"pause"}');
    raise exception '8: wrote to another account''s Cast channel';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- 9. Anonymous callers see nothing.
set role anon;
do $$ begin
  begin
    perform 1 from public.profiles;
    raise exception '9: anon can read profiles';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

select 'all cloud tests passed' as result;
