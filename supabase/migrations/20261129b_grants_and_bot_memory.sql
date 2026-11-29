-- New projects don't grant table access to the API roles by default.
grant select on public.cars to anon, authenticated;            -- RLS still limits this to listed cars
grant select, insert, update, delete on public.cars to service_role;
grant execute on function public.append_car_photo(text, text) to service_role;

-- Short conversation memory for the bot, so "the price is 24k" knows which car we were just talking about.
create table if not exists public.bot_messages (
  id bigint generated always as identity primary key,
  chat_id bigint not null,
  role text not null check (role in ('user','assistant')),
  content text not null,
  car_ids text[] not null default '{}',
  created_at timestamptz not null default now()
);
create index if not exists bot_messages_chat_idx on public.bot_messages (chat_id, created_at desc);
alter table public.bot_messages enable row level security;   -- no policies: only the bot (service role) can use it
grant select, insert, delete on public.bot_messages to service_role;
