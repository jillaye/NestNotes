-- 0001_init.sql — paste into the Supabase SQL Editor once (see PLAN_2.md M12).
-- Append-only from here: later changes go in 0002_….sql, never an edit of this file.

-- Profiles: one per auth user. Role is changed only by SQL (no update policy).
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  role text not null default 'birder' check (role in ('admin', 'birder'))
);

create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id, email) values (new.id, new.email);
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- Backfill users created before this migration.
insert into public.profiles (id, email)
  select id, email from auth.users on conflict (id) do nothing;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin')
$$;

create table public.assignments (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  assigned_to uuid not null references public.profiles(id),
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table public.nest_boxes (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  properties jsonb,
  created_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

-- id has no default: phones generate it with randomUUID(), so upserts are idempotent.
create table public.observations (
  id uuid primary key,
  nest_box_id uuid not null references public.nest_boxes(id),
  kind text not null check (kind in ('nest', 'box', 'legacy')),
  -- NULL only for imported notes whose source has no calendar date (kind = 'legacy').
  observed_on date,
  inspector text not null,
  nests integer,
  eggs integer,
  chicks integer,
  cleaned_out boolean not null default false,
  box_not_found boolean not null default false,
  box_gone_pole_present boolean not null default false,
  pole_cut_down boolean not null default false,
  notes text not null default '',
  created_by uuid not null default auth.uid() references public.profiles(id),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz,
  constraint observed_on_required check (observed_on is not null or kind = 'legacy')
);

-- A box can sit on any number of routes. Removing a box from a route deletes only
-- this row: the box stays on the master map and on its other routes.
create table public.assignment_boxes (
  assignment_id uuid not null references public.assignments(id) on delete cascade,
  nest_box_id uuid not null references public.nest_boxes(id) on delete cascade,
  primary key (assignment_id, nest_box_id)
);

create index on public.assignments (assigned_to);
create index on public.assignment_boxes (nest_box_id);
create index on public.observations (nest_box_id);

-- RLS. Deletes are soft (updates of deleted_at), so update policies carry the RBAC delete rule.
alter table public.profiles enable row level security;
alter table public.assignments enable row level security;
alter table public.nest_boxes enable row level security;
alter table public.assignment_boxes enable row level security;
alter table public.observations enable row level security;

create policy "profiles: self or admin" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));

create policy "assignments: own or admin" on public.assignments for select to authenticated
  using (assigned_to = (select auth.uid()) or (select public.is_admin()));
create policy "assignments: admin writes" on public.assignments for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "boxes: signed-in read" on public.nest_boxes for select to authenticated using (true);
create policy "boxes: admin writes" on public.nest_boxes for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "assignment_boxes: own or admin" on public.assignment_boxes for select to authenticated
  using (exists (
    select 1 from public.assignments a
    where a.id = assignment_id
      and (a.assigned_to = (select auth.uid()) or (select public.is_admin()))
  ));
create policy "assignment_boxes: admin writes" on public.assignment_boxes for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

create policy "obs: signed-in read" on public.observations for select to authenticated using (true);
create policy "obs: insert own" on public.observations for insert to authenticated
  with check (created_by = (select auth.uid()));
create policy "obs: update own or admin" on public.observations for update to authenticated
  using (created_by = (select auth.uid()) or (select public.is_admin()))
  with check (created_by = (select auth.uid()) or (select public.is_admin()));

-- Policies alone aren't enough: grants are required too. Nothing for anon.
revoke all on public.profiles, public.assignments, public.nest_boxes, public.assignment_boxes, public.observations from anon;
grant select on public.profiles to authenticated;
grant select, insert, update, delete on public.assignments, public.nest_boxes, public.assignment_boxes to authenticated;
grant select, insert, update on public.observations to authenticated;

-- Atomic "create route + attach boxes". Security invoker, so RLS still applies.
create function public.assign_boxes(p_name text, p_assigned_to uuid, p_box_ids uuid[])
returns uuid language plpgsql set search_path = '' as $$
declare v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;
  insert into public.assignments (name, assigned_to) values (p_name, p_assigned_to)
    returning id into v_id;
  -- Link, do not move: a box already on another route keeps that route too.
  insert into public.assignment_boxes (assignment_id, nest_box_id)
    select v_id, b.id from public.nest_boxes b
    where b.id = any(p_box_ids) and b.deleted_at is null
  on conflict (assignment_id, nest_box_id) do nothing;
  return v_id;
end $$;

revoke execute on function public.assign_boxes(text, uuid, uuid[]) from public, anon;
grant execute on function public.assign_boxes(text, uuid, uuid[]) to authenticated;