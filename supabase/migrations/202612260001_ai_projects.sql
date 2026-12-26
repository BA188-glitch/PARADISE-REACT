-- PARADISE On-Demand AI Builder: projetos salvos e controle de uso por usuário.
begin;

create table if not exists public.ai_projects (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  customer text not null,
  title text not null check (length(trim(title)) between 1 and 140),
  prompt text not null check (length(trim(prompt)) between 10 and 3000),
  style text not null default 'auto' check (length(style) <= 60),
  model text not null default '' check (length(model) <= 100),
  html text not null check (octet_length(html) between 50 and 350000),
  history jsonb not null default '[]'::jsonb check (
    jsonb_typeof(history) = 'array'
    and jsonb_array_length(history) <= 40
    and octet_length(history::text) <= 60000
  ),
  sale_id uuid references public.sales(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ai_projects_owner_updated_idx
  on public.ai_projects (owner_id, updated_at desc);

create index if not exists ai_projects_sale_id_idx
  on public.ai_projects (sale_id)
  where sale_id is not null;

create index if not exists ai_projects_updated_idx
  on public.ai_projects (updated_at desc);

create table if not exists public.ai_usage_logs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  provider text not null default '' check (length(provider) <= 40),
  model text not null default '' check (length(model) <= 100),
  created_at timestamptz not null default now()
);

create index if not exists ai_usage_logs_owner_created_idx
  on public.ai_usage_logs (owner_id, created_at desc);

alter table public.ai_projects enable row level security;
alter table public.ai_usage_logs enable row level security;

revoke all on public.ai_projects, public.ai_usage_logs from public, anon, authenticated;
grant select, delete on public.ai_projects to authenticated;
grant select, insert, update, delete on public.ai_projects, public.ai_usage_logs to service_role;

drop policy if exists ai_projects_read on public.ai_projects;
create policy ai_projects_read
  on public.ai_projects
  for select
  to authenticated
  using (
    owner_id = (select auth.uid())
    or (select public.is_store_admin('paradise'))
  );

drop policy if exists ai_projects_delete on public.ai_projects;
create policy ai_projects_delete
  on public.ai_projects
  for delete
  to authenticated
  using (owner_id = (select auth.uid()));

create or replace function public.save_ai_project(
  p_id uuid,
  p_title text,
  p_prompt text,
  p_style text,
  p_model text,
  p_html text,
  p_history jsonb
)
returns public.ai_projects
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  contact text;
  existing_owner uuid;
  saved public.ai_projects;
  clean_title text := left(trim(coalesce(p_title, '')), 140);
  clean_prompt text := trim(coalesce(p_prompt, ''));
  clean_style text := coalesce(nullif(left(trim(coalesce(p_style, '')), 60), ''), 'auto');
  clean_model text := left(trim(coalesce(p_model, '')), 100);
  clean_history jsonb := coalesce(p_history, '[]'::jsonb);
begin
  if uid is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  select email into strict contact
  from auth.users
  where id = uid and email_confirmed_at is not null;

  perform pg_advisory_xact_lock(hashtextextended(uid::text, 41));

  if length(clean_title) < 1 then
    clean_title := 'Site On-Demand';
  end if;

  if length(clean_prompt) < 10 or length(clean_prompt) > 3000 then
    raise exception 'invalid_prompt';
  end if;

  if p_html is null or octet_length(p_html) < 50 or octet_length(p_html) > 350000 then
    raise exception 'invalid_html';
  end if;

  if jsonb_typeof(clean_history) is distinct from 'array'
    or jsonb_array_length(clean_history) > 40
    or octet_length(clean_history::text) > 60000 then
    raise exception 'invalid_history';
  end if;

  if p_id is not null then
    select owner_id into existing_owner
    from public.ai_projects
    where id = p_id;

    if found then
      if existing_owner is distinct from uid then
        raise exception 'forbidden' using errcode = '42501';
      end if;

      update public.ai_projects
      set title = clean_title,
          prompt = clean_prompt,
          style = clean_style,
          model = clean_model,
          html = p_html,
          history = clean_history,
          updated_at = now()
      where id = p_id and owner_id = uid
      returning * into saved;

      return saved;
    end if;
  end if;

  if (select count(*) from public.ai_projects where owner_id = uid) >= 25 then
    raise exception 'project_limit';
  end if;

  insert into public.ai_projects (
    id, owner_id, customer, title, prompt, style, model, html, history
  )
  values (
    coalesce(p_id, gen_random_uuid()),
    uid,
    contact,
    clean_title,
    clean_prompt,
    clean_style,
    clean_model,
    p_html,
    clean_history
  )
  returning * into saved;

  return saved;
end;
$$;

create or replace function public.link_ai_project_sale(
  p_project_id uuid,
  p_sale_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  perform 1
  from auth.users
  where id = uid and email_confirmed_at is not null;

  if not found then
    raise exception 'email_unconfirmed' using errcode = '42501';
  end if;

  if not exists (
    select 1 from public.sales
    where id = p_sale_id and owner_id = uid
  ) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.ai_projects
  set sale_id = p_sale_id,
      updated_at = now()
  where id = p_project_id and owner_id = uid;

  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.record_ai_generation(
  p_provider text,
  p_model text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  used_count integer;
  quota_limit constant integer := 12;
begin
  if uid is null then
    raise exception 'unauthorized' using errcode = '42501';
  end if;

  perform 1
  from auth.users
  where id = uid and email_confirmed_at is not null;

  if not found then
    raise exception 'email_unconfirmed' using errcode = '42501';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(uid::text, 42));

  select count(*)::integer into used_count
  from public.ai_usage_logs
  where owner_id = uid
    and created_at > now() - interval '1 hour';

  if used_count >= quota_limit then
    raise exception 'rate_limit';
  end if;

  insert into public.ai_usage_logs (owner_id, provider, model)
  values (
    uid,
    left(trim(coalesce(p_provider, '')), 40),
    left(trim(coalesce(p_model, '')), 100)
  );

  return jsonb_build_object(
    'used', used_count + 1,
    'limit', quota_limit,
    'remaining', greatest(0, quota_limit - (used_count + 1))
  );
end;
$$;

revoke all on function
  public.save_ai_project(uuid, text, text, text, text, text, jsonb),
  public.link_ai_project_sale(uuid, uuid),
  public.record_ai_generation(text, text)
from public, anon;

grant execute on function
  public.save_ai_project(uuid, text, text, text, text, text, jsonb),
  public.link_ai_project_sale(uuid, uuid),
  public.record_ai_generation(text, text)
to authenticated;

commit;
