begin;

create table public.cards (
  owner uuid not null default auth.uid() references auth.users on delete cascade,
  id text not null check (id ~ '^[a-z0-9-]{1,80}$'),
  subject text not null check (subject in ('语文', '数学')),
  kind text not null check (kind in ('choice', 'fill', 'written')),
  choices jsonb not null default '[]'::jsonb check (jsonb_typeof(choices) = 'array'),
  answer text not null check (length(answer) between 1 and 4000),
  prompt text not null default '' check (length(prompt) <= 4000),
  topic text not null default '' check (length(topic) <= 80),
  explanation text not null default '' check (length(explanation) <= 4000),
  mistake text not null default '' check (length(mistake) <= 300),
  photo_path text,
  sample boolean not null default false,
  due_on date not null,
  attempted_on date,
  result text not null default 'new' check (result in ('new', 'pending', 'correct', 'wrong')),
  streak integer not null default 0 check (streak between 0 and 5),
  last_answer text not null default '' check (length(last_answer) <= 4000),
  feedback text not null default '' check (length(feedback) <= 2000),
  revision integer not null default 0 check (revision >= 0),
  primary key (owner, id),
  check (length(btrim(prompt)) > 0 or photo_path is not null),
  check (kind <> 'choice' or jsonb_array_length(choices) between 2 and 6),
  check (photo_path is null or starts_with(photo_path, owner::text || '/' || id || '/'))
);

create table public.notebooks (
  owner uuid primary key default auth.uid() references auth.users on delete cascade
);

alter table public.cards enable row level security;
alter table public.notebooks enable row level security;
revoke all on public.cards, public.notebooks from anon, authenticated;
grant select, insert, update, delete on public.cards to authenticated;
grant select, insert on public.notebooks to authenticated;

create policy "Read own cards" on public.cards for select to authenticated
  using (owner = (select auth.uid()));
create policy "Insert own cards" on public.cards for insert to authenticated
  with check (owner = (select auth.uid()));
create policy "Update own cards" on public.cards for update to authenticated
  using (owner = (select auth.uid())) with check (owner = (select auth.uid()));
create policy "Delete own cards" on public.cards for delete to authenticated
  using (owner = (select auth.uid()));
create policy "Read own notebook" on public.notebooks for select to authenticated
  using (owner = (select auth.uid()));
create policy "Initialize own notebook" on public.notebooks for insert to authenticated
  with check (owner = (select auth.uid()));

create function public.initialize_notebook(examples jsonb)
returns void language plpgsql security invoker set search_path = ''
as $$
begin
  insert into public.notebooks default values on conflict do nothing;
  if not found then
    return;
  end if;
  if jsonb_typeof(examples) <> 'array' or jsonb_array_length(examples) > 8 then
    raise exception 'Invalid examples';
  end if;
  insert into public.cards (id, subject, kind, choices, answer, prompt, topic, explanation, mistake, sample, due_on)
  select id, subject, kind, choices, answer, prompt, topic, explanation, mistake, true, due_on
  from jsonb_to_recordset(examples) as card(
    id text, subject text, kind text, choices jsonb, answer text, prompt text,
    topic text, explanation text, mistake text, due_on date
  )
  on conflict do nothing;
end;
$$;

revoke execute on function public.initialize_notebook(jsonb) from public, anon;
grant execute on function public.initialize_notebook(jsonb) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('question-photos', 'question-photos', false, 5242880, array['image/jpeg']);

create policy "Read own question photos" on storage.objects for select to authenticated
  using (bucket_id = 'question-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Upload own question photos" on storage.objects for insert to authenticated
  with check (bucket_id = 'question-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Delete own question photos" on storage.objects for delete to authenticated
  using (bucket_id = 'question-photos' and (storage.foldername(name))[1] = (select auth.uid())::text);

commit;
