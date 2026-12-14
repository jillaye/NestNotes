-- 0002_update_route.sql — paste into the Supabase SQL Editor after 0001 (see PLAN_2.md).
-- Append-only: 0001 has already been applied, so the edit RPC lives here.

-- Atomic "edit an existing route": rename it, reassign its birder and replace
-- its box set in one transaction. Security invoker, so RLS still applies.
create function public.update_route(p_id uuid, p_name text, p_assigned_to uuid, p_box_ids uuid[])
returns void language plpgsql set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Admins only' using errcode = '42501';
  end if;

  update public.assignments
     set name = p_name, assigned_to = p_assigned_to, updated_at = now()
   where id = p_id and deleted_at is null;
  if not found then
    raise exception 'Route not found' using errcode = 'P0002';
  end if;

  -- Replace the box set wholesale: drop the ones removed, keep the ones kept.
  delete from public.assignment_boxes
   where assignment_id = p_id and not (nest_box_id = any(p_box_ids));

  -- Link, do not move: a box already on another route keeps that route too.
  insert into public.assignment_boxes (assignment_id, nest_box_id)
    select p_id, b.id from public.nest_boxes b
    where b.id = any(p_box_ids) and b.deleted_at is null
  on conflict (assignment_id, nest_box_id) do nothing;
end $$;

revoke execute on function public.update_route(uuid, text, uuid, uuid[]) from public, anon;
grant execute on function public.update_route(uuid, text, uuid, uuid[]) to authenticated;
