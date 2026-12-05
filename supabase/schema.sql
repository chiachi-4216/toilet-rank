-- 出恭指南 — Supabase schema
-- 在 Supabase Dashboard → SQL Editor 整段貼上執行一次即可

-- ========== 廁所 ==========
create table if not exists public.toilets (
  id            bigserial primary key,
  moenv_no      text unique,                 -- 環境部公廁編號（官方資料才有）
  source        text not null default 'user' check (source in ('moenv','user')),
  name          text not null check (char_length(name) between 2 and 60),
  address       text,
  city          text,
  category      text not null default 'other'
                check (category in ('mall','hotel','station','park','gas','other')),
  official_grade text,                       -- 特優級 / 優等級 / 普通級 / 改善級
  floor         text check (char_length(floor) <= 20),
  needs_purchase boolean,                    -- 要消費才能用？
  lat           double precision not null check (lat between 21 and 27),
  lng           double precision not null check (lng between 118 and 123),
  status        text not null default 'pending' check (status in ('pending','active','hidden')),
  created_by    uuid references auth.users(id) default auth.uid(),
  created_at    timestamptz not null default now()
);
create index if not exists toilets_latlng_idx on public.toilets (lat, lng);
create index if not exists toilets_category_idx on public.toilets (category);

-- ========== 評分 ==========
create table if not exists public.ratings (
  id          bigserial primary key,
  toilet_id   bigint not null references public.toilets(id) on delete cascade,
  user_id     uuid not null references auth.users(id) default auth.uid(),
  overall     smallint not null check (overall between 1 and 5),
  clean       smallint check (clean between 1 and 5),
  smell       smallint check (smell between 1 and 5),
  privacy     smallint check (privacy between 1 and 5),
  has_paper   boolean,
  has_bidet   boolean,                       -- 免治 / 溫座
  needs_purchase boolean,
  nickname    text check (char_length(nickname) <= 20),
  comment     text check (char_length(comment) <= 300),
  created_at  timestamptz not null default now(),
  unique (toilet_id, user_id)                -- 每人每間只能評一次（可修改）
);
create index if not exists ratings_toilet_idx on public.ratings (toilet_id);

-- ========== 檢舉 ==========
create table if not exists public.reports (
  id         bigserial primary key,
  toilet_id  bigint references public.toilets(id) on delete cascade,
  rating_id  bigint references public.ratings(id) on delete cascade,
  reason     text not null check (char_length(reason) <= 200),
  user_id    uuid references auth.users(id) default auth.uid(),
  created_at timestamptz not null default now()
);

-- ========== 統計 view ==========
-- score = 貝氏平均：評分少的廁所會被拉向 3 分，避免「1 個人給 5 星就第一名」
create or replace view public.toilet_stats with (security_invoker = on) as
select t.*,
       coalesce(s.n, 0)                                         as rating_count,
       round(s.avg_overall::numeric, 2)                         as avg_overall,
       round(((3 * 3.0 + coalesce(s.sum_overall, 0)) / (3 + coalesce(s.n, 0)))::numeric, 3) as score,
       round((100.0 * s.paper_yes / nullif(s.paper_n, 0))::numeric) as paper_pct,
       round((100.0 * s.bidet_yes / nullif(s.bidet_n, 0))::numeric) as bidet_pct,
       round((100.0 * s.buy_yes   / nullif(s.buy_n, 0))::numeric)   as purchase_pct
from public.toilets t
left join (
  select toilet_id,
         count(*) n, sum(overall) sum_overall, avg(overall) avg_overall,
         count(*) filter (where has_paper) paper_yes, count(has_paper) paper_n,
         count(*) filter (where has_bidet) bidet_yes, count(has_bidet) bidet_n,
         count(*) filter (where needs_purchase) buy_yes, count(needs_purchase) buy_n
  from public.ratings group by toilet_id
) s on s.toilet_id = t.id
where t.status <> 'hidden';

-- 地圖範圍查詢
create or replace function public.toilets_in_bbox(
  s double precision, w double precision, n double precision, e double precision,
  cat text default null)
returns setof public.toilet_stats
language sql stable as $$
  select * from public.toilet_stats
  where lat between s and n and lng between w and e
    and (cat is null or category = cat)
  order by rating_count desc, id
  limit 1500;
$$;

-- 排行榜：mode = 'best'（網民最愛）/ 'worst' / 'irony'（官方特優但網民打槍）
create or replace function public.leaderboard(
  mode text default 'best', cat text default null, city_filter text default null)
returns setof public.toilet_stats
language sql stable as $$
  select * from public.toilet_stats
  where status = 'active'
    and rating_count >= 3
    and (cat is null or category = cat)
    and (city_filter is null or city = city_filter)
    and (mode <> 'irony' or official_grade like '特優%')
  order by case when mode = 'best' then -score else score end, rating_count desc
  limit 50;
$$;

-- ========== 規則（triggers） ==========
-- 網民新增的廁所：累積 3 則評分後自動轉正
create or replace function public.promote_pending() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update toilets set status = 'active'
  where id = new.toilet_id and status = 'pending'
    and (select count(*) from ratings where toilet_id = new.toilet_id) >= 3;
  return new;
end $$;
drop trigger if exists ratings_promote on public.ratings;
create trigger ratings_promote after insert on public.ratings
for each row execute function public.promote_pending();

-- 防洗版：每人每天最多新增 10 間廁所
create or replace function public.limit_new_toilets() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from toilets
      where created_by = auth.uid() and created_at > now() - interval '1 day') >= 10 then
    raise exception '今天新增太多間了，明天再來 🚽';
  end if;
  return new;
end $$;
drop trigger if exists toilets_limit on public.toilets;
create trigger toilets_limit before insert on public.toilets
for each row when (new.source = 'user') execute function public.limit_new_toilets();

-- 被 3 個不同的人檢舉 → 自動隱藏，等你人工看
create or replace function public.auto_hide() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.toilet_id is not null and
     (select count(distinct user_id) from reports where toilet_id = new.toilet_id) >= 3 then
    update toilets set status = 'hidden' where id = new.toilet_id and source = 'user';
  end if;
  return new;
end $$;
drop trigger if exists reports_hide on public.reports;
create trigger reports_hide after insert on public.reports
for each row execute function public.auto_hide();

-- ========== 權限（RLS） ==========
alter table public.toilets enable row level security;
alter table public.ratings enable row level security;
alter table public.reports enable row level security;

drop policy if exists "toilets readable" on public.toilets;
create policy "toilets readable" on public.toilets for select using (status <> 'hidden');
drop policy if exists "users add toilets" on public.toilets;
create policy "users add toilets" on public.toilets for insert to authenticated
  with check (source = 'user' and status = 'pending' and created_by = auth.uid() and moenv_no is null);

drop policy if exists "ratings readable" on public.ratings;
create policy "ratings readable" on public.ratings for select using (true);
drop policy if exists "rate own" on public.ratings;
create policy "rate own" on public.ratings for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "edit own rating" on public.ratings;
create policy "edit own rating" on public.ratings for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "delete own rating" on public.ratings;
create policy "delete own rating" on public.ratings for delete to authenticated using (user_id = auth.uid());

drop policy if exists "report" on public.reports;
create policy "report" on public.reports for insert to authenticated with check (user_id = auth.uid());

grant select on public.toilet_stats to anon, authenticated;

