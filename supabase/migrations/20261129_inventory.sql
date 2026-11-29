-- Inventory for the website and the listing bot.
create table if not exists public.cars (
  id            text primary key,                     -- url slug, e.g. 2016-model-s-90d
  status        text not null default 'available' check (status in ('available','pending','sold','hidden')),
  year          int,
  model         text,                                 -- 'S' | 'X' | '3' | 'Y'
  trim          text,
  paint         text,
  paint_hex     text,
  interior      text,
  interior_hex  text,
  miles         int,
  price         int,
  wheels        text,
  calipers      text,
  mcu           text,
  autopilot     text,
  fsd           boolean default false,
  fusc          boolean default false,
  title         text,                                 -- title status: Clean, Salvage, ...
  notes         text,
  photos        text[] not null default '{}',
  fb_post_id    text,
  listed_at     timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- What the bot has parsed but the owner hasn't confirmed yet, one batch per chat.
create table if not exists public.bot_drafts (
  chat_id     bigint primary key,
  cars        jsonb not null default '[]',
  updated_at  timestamptz not null default now()
);

alter table public.cars enable row level security;
alter table public.bot_drafts enable row level security;

-- The website (publishable key) can read listed cars and nothing else. Writes only via the bot's service role.
drop policy if exists "public can read listed cars" on public.cars;
create policy "public can read listed cars" on public.cars
  for select to anon, authenticated using (status <> 'hidden');

create or replace function public.touch_updated_at() returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;
drop trigger if exists cars_touch on public.cars;
create trigger cars_touch before update on public.cars for each row execute function public.touch_updated_at();

-- Car photos sent to the bot (public read so the site and Facebook can show them).
insert into storage.buckets (id, name, public) values ('car-photos', 'car-photos', true)
  on conflict (id) do nothing;

-- Atomic photo appends: an album arrives as several messages at once, so each photo must not overwrite the others.
create or replace function public.append_draft_photo(p_chat bigint, p_url text) returns jsonb
language sql security definer set search_path = '' as $$
  update public.bot_drafts
     set cars = jsonb_set(cars, array[(jsonb_array_length(cars) - 1)::text, 'photos'],
                coalesce(cars -> (jsonb_array_length(cars) - 1) -> 'photos', '[]'::jsonb) || to_jsonb(p_url)),
         updated_at = now()
   where chat_id = p_chat and jsonb_array_length(cars) > 0
  returning cars -> (jsonb_array_length(cars) - 1);
$$;
create or replace function public.append_car_photo(p_id text, p_url text) returns void
language sql security definer set search_path = '' as $$
  update public.cars set photos = array_append(photos, p_url) where id = p_id;
$$;
revoke execute on function public.append_draft_photo(bigint, text) from public, anon, authenticated;
revoke execute on function public.append_car_photo(text, text) from public, anon, authenticated;
