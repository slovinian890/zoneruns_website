-- What the website needs from the database. Run it once in the Supabase SQL editor,
-- after migration 046 of the app. If you keep it with the app's migrations, give it the next free number.
--
-- 1. Unlocking and evolving a hero leave a line in the coin list.
-- 2. planned_loops: a loop planned on the website, waiting for the app.
-- 3. public_profiles and get_public_profile: a page people can open without an account. Off until you turn it on.
-- 4. get_nearby_leaderboard: who holds land around a tile.
--
-- Until this has run, the website hides the parts that need it.

begin;

-- ------------------------------------------------------------- hero coins --

-- Adds two kinds to whatever the list is today, so kinds added by newer migrations stay.
do $$
declare
  v_old text;
  v_new text;
begin
  select pg_get_constraintdef(oid) into v_old from pg_constraint
  where conname = 'coin_transactions_kind_check' and conrelid = 'public.coin_transactions'::regclass;
  if v_old is null then
    raise exception 'coin_transactions_kind_check is missing, so the hero kinds could not be added.';
  end if;
  if position('hero_unlock' in v_old) = 0 then
    v_new := regexp_replace(v_old, '\]', ', ''hero_unlock''::text, ''hero_upgrade''::text]');
    if v_new = v_old then
      raise exception 'coin_transactions_kind_check looks different than expected: %', v_old;
    end if;
    alter table public.coin_transactions drop constraint coin_transactions_kind_check;
    execute 'alter table public.coin_transactions add constraint coin_transactions_kind_check ' || v_new;
  end if;
end;
$$;

-- As in 011, plus the coin line. The price is taken in one step, so two taps can't push coins below zero.
create or replace function public.unlock_hero(p_hero_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_cost int;
begin
  if v_user_id is null then
    return jsonb_build_object('success', false, 'reason', 'not_signed_in');
  end if;

  select unlock_cost into v_cost from public.heroes where id = p_hero_id;
  if v_cost is null then
    return jsonb_build_object('success', false, 'reason', 'hero_not_found');
  end if;

  if exists (select 1 from public.user_heroes where user_id = v_user_id and hero_id = p_hero_id) then
    return jsonb_build_object('success', false, 'reason', 'already_owned');
  end if;

  update public.user_stats set coins = coins - v_cost where user_id = v_user_id and coins >= v_cost;
  if not found then
    return jsonb_build_object('success', false, 'reason', 'not_enough_coins', 'cost', v_cost,
      'coins', coalesce((select coins from public.user_stats where user_id = v_user_id), 0));
  end if;

  insert into public.user_heroes (user_id, hero_id, tier) values (v_user_id, p_hero_id, 1);
  if v_cost > 0 then
    insert into public.coin_transactions (user_id, amount, distance_km, kind) values (v_user_id, -v_cost, 0, 'hero_unlock');
  end if;

  return jsonb_build_object('success', true);
end;
$$;

create or replace function public.upgrade_hero(p_hero_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid := auth.uid();
  v_tier int;
  v_cost int;
begin
  -- The lock makes a second tap wait, so it pays the price of the form it really gets.
  select tier into v_tier from public.user_heroes where user_id = v_user_id and hero_id = p_hero_id for update;
  if v_tier is null then
    return jsonb_build_object('success', false, 'reason', 'not_owned');
  end if;

  if v_tier >= 15 then
    return jsonb_build_object('success', false, 'reason', 'max_tier');
  end if;

  v_cost := public.hero_upgrade_cost(v_tier);
  update public.user_stats set coins = coins - v_cost where user_id = v_user_id and coins >= v_cost;
  if not found then
    return jsonb_build_object('success', false, 'reason', 'not_enough_coins', 'cost', v_cost,
      'coins', coalesce((select coins from public.user_stats where user_id = v_user_id), 0));
  end if;

  update public.user_heroes set tier = v_tier + 1 where user_id = v_user_id and hero_id = p_hero_id;
  insert into public.coin_transactions (user_id, amount, distance_km, kind) values (v_user_id, -v_cost, 0, 'hero_upgrade');

  return jsonb_build_object('success', true, 'new_tier', v_tier + 1);
end;
$$;

-- ---------------------------------------------------------- planned loops --

create table if not exists public.planned_loops (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 60),
  distance_km numeric not null check (distance_km > 0 and distance_km <= 200),
  new_tiles integer not null default 0 check (new_tiles >= 0),
  route jsonb not null check (jsonb_typeof(route) = 'array' and octet_length(route::text) < 400000),   -- [[lng, lat], ...], closed
  created_at timestamptz not null default now()
);
create index if not exists idx_planned_loops_user on public.planned_loops (user_id, created_at desc);

alter table public.planned_loops enable row level security;
revoke all on public.planned_loops from public, anon, authenticated;
grant select, insert, delete on public.planned_loops to authenticated;
grant all on public.planned_loops to service_role;

drop policy if exists "Runners see their own loops" on public.planned_loops;
create policy "Runners see their own loops" on public.planned_loops
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Runners plan their own loops" on public.planned_loops;
create policy "Runners plan their own loops" on public.planned_loops
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Runners delete their own loops" on public.planned_loops;
create policy "Runners delete their own loops" on public.planned_loops
  for delete to authenticated using ((select auth.uid()) = user_id);

-- Keeps the newest 20 of every runner.
create or replace function public.keep_newest_loops()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $$
begin
  delete from public.planned_loops
  where user_id = new.user_id and id not in (
    select id from public.planned_loops where user_id = new.user_id order by created_at desc, id limit 20);
  return null;
end;
$$;
drop trigger if exists trg_keep_newest_loops on public.planned_loops;
create trigger trg_keep_newest_loops after insert on public.planned_loops
  for each row execute function public.keep_newest_loops();

-- --------------------------------------------------------- public profile --

create table if not exists public.public_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  enabled boolean not null default false
);

alter table public.public_profiles enable row level security;
revoke all on public.public_profiles from public, anon, authenticated;
grant select, insert, update on public.public_profiles to authenticated;
grant all on public.public_profiles to service_role;

drop policy if exists "Runners see their own switch" on public.public_profiles;
create policy "Runners see their own switch" on public.public_profiles
  for select to authenticated using ((select auth.uid()) = user_id);
drop policy if exists "Runners set their own switch" on public.public_profiles;
create policy "Runners set their own switch" on public.public_profiles
  for insert to authenticated with check ((select auth.uid()) = user_id);
drop policy if exists "Runners change their own switch" on public.public_profiles;
create policy "Runners change their own switch" on public.public_profiles
  for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Works without an account, but only for runners who turned their page on.
-- Tiles are counted from the corner of the land, so they show its shape and not where it is.
-- No bio, no location text, no runs, no dates.
create or replace function public.get_public_profile(p_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $$
  with land as (
    select hex_col, hex_row, level, min(hex_col) over () as col0, min(hex_row) over () as row0
    from public.hex_claims where user_id = p_user_id
  )
  select jsonb_build_object(
    'id', p.id,
    'username', p.username,
    'display_name', p.display_name,
    'avatar_url', p.avatar_url,
    'trail_color', p.trail_color,
    'hex_skin', case when p.is_premium then p.premium_hex_skin else 'solid' end,
    'title', (select jsonb_build_object('name', x.name, 'color', x.color) from public.titles x where x.slug = p.title_slug),
    'hero', (
      select jsonb_build_object('slug', h.slug, 'name', h.name, 'tier', uh.tier)
      from public.user_heroes uh join public.heroes h on h.id = uh.hero_id
      where uh.user_id = p.id and uh.hero_id = p.active_hero_id),
    'tiles', (select count(*) from land),
    'cells', (
      select coalesce(jsonb_agg(jsonb_build_array(c.hex_col - c.col0, c.hex_row - c.row0, c.level) order by c.hex_col, c.hex_row), '[]'::jsonb)
      from (select * from land order by hex_col, hex_row limit 5000) c),
    'week_km', (
      select coalesce(sum(r.distance_km), 0) from public.runs r
      where r.user_id = p.id and r.duplicate_of is null and not coalesce(r.is_ghost, false)
        and r.run_date >= date_trunc('week', current_date)::date),
    'streak', coalesce((select n.streak from public.runner_numbers(p.id, current_date) n), 0),
    'rank', (
      select 1 + (select count(*) from public.user_territory other where other.area_m2 > mine.area_m2)
      from public.user_territory mine where mine.user_id = p.id),
    'badge_count', (select count(*) from public.user_achievements ua where ua.user_id = p.id),
    'badges', (
      select coalesce(jsonb_agg(to_jsonb(b) - 'earned_at' order by b.earned_at desc), '[]'::jsonb)
      from (
        select a.id, a.title, a.category, a.icon, a.requirement_type, a.requirement_value, ua.earned_at
        from public.user_achievements ua join public.achievements a on a.id = ua.achievement_id
        where ua.user_id = p.id order by ua.earned_at desc limit 3
      ) b)
  )
  from public.profiles p
  join public.public_profiles pub on pub.user_id = p.id and pub.enabled
  where p.id = p_user_id and not public.is_blocked_with(p.id);
$$;

-- ------------------------------------------------------------- around you --

create or replace function public.get_nearby_leaderboard(p_hex_col integer, p_hex_row integer, p_radius integer default 120)
returns table (user_id uuid, username text, display_name text, avatar_url text, trail_color text, tiles bigint, rank bigint)
language sql
stable
security definer
set search_path to 'public'
as $$
  with size as (select least(greatest(p_radius, 1), 300) as r),
  held as (
    select h.user_id, count(*) as tiles
    from public.hex_claims h, size
    where h.hex_col between p_hex_col - size.r and p_hex_col + size.r
      and h.hex_row between p_hex_row - size.r and p_hex_row + size.r
      and abs((h.hex_col - p_hex_col) + (h.hex_row - p_hex_row)) <= size.r
    group by h.user_id
  )
  select p.id, p.username, p.display_name, p.avatar_url, p.trail_color, held.tiles, rank() over (order by held.tiles desc)
  from held join public.profiles p on p.id = held.user_id
  where (select auth.uid()) is not null and not public.is_blocked_with(p.id)
  order by held.tiles desc, p.username
  limit 50;
$$;

revoke execute on function public.keep_newest_loops(), public.get_public_profile(uuid), public.get_nearby_leaderboard(integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.get_public_profile(uuid) to anon, authenticated, service_role;
grant execute on function public.get_nearby_leaderboard(integer, integer, integer) to authenticated, service_role;

commit;
