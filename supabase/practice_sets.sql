create table public.practice_sets (
  owner uuid not null default auth.uid() references auth.users on delete cascade,
  id uuid not null,
  title text not null check (char_length(btrim(title)) between 1 and 60),
  card_ids text[] not null check (cardinality(card_ids) between 1 and 100 and array_position(card_ids, null) is null),
  revision integer not null default 0 check (revision >= 0),
  primary key (owner, id)
);

alter table public.practice_sets enable row level security;
revoke all on public.practice_sets from anon, authenticated;
grant select, insert, update, delete on public.practice_sets to authenticated;

create policy "Read own practice sets" on public.practice_sets for select to authenticated
  using (owner = (select auth.uid()));
create policy "Insert own practice sets" on public.practice_sets for insert to authenticated
  with check (owner = (select auth.uid()));
create policy "Update own practice sets" on public.practice_sets for update to authenticated
  using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy "Delete own practice sets" on public.practice_sets for delete to authenticated
  using (owner = (select auth.uid()));
