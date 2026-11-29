-- Run this once in the Supabase SQL Editor for an existing deployment.
-- Every authenticated member of a group may delete any expense in that group.

drop policy if exists "Group members remove shared expenses" on public.shared_expenses;
drop policy if exists "Authors remove own shared expenses" on public.shared_expenses;

create policy "Group members remove shared expenses"
  on public.shared_expenses for delete to authenticated
  using (private.is_shared_group_member(group_id));
