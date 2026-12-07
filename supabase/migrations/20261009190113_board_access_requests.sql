-- Share links no longer grant access by themselves. Opening a board you're not
-- a member of lets you *request* access; the owner approves or declines, and
-- can remove members again at any time.

-- The old instant-join behaviour: anyone with the board id became an editor.
drop function if exists public.join_board(uuid);

-- ---------------------------------------------------------------------------
-- Access requests: one row per (board, person who asked).
--   pending  - waiting for the owner
--   approved - the owner let them in (if they're no longer a member, they were removed)
--   denied   - the owner declined (they may ask again)
-- ---------------------------------------------------------------------------
create table public.board_access_requests (
  board_id uuid not null references public.boards (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'denied')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (board_id, user_id)
);

create index board_access_requests_user_id_idx on public.board_access_requests (user_id);

create trigger board_access_requests_set_updated_at
  before update on public.board_access_requests
  for each row execute function private.set_updated_at();

alter table public.board_access_requests enable row level security;
revoke all on public.board_access_requests from anon;
-- Read-only for clients; all changes go through the functions below.
grant select on public.board_access_requests to authenticated;

create policy "Requesters and board owners can see requests"
  on public.board_access_requests for select
  to authenticated
  using (
    user_id = (select auth.uid())
    or exists (
      select 1 from public.boards b
      where b.id = board_id and b.owner_id = (select auth.uid())
    )
  );

-- ---------------------------------------------------------------------------
-- What someone without access sees when they open a board link: the board's
-- name, its owner, and the state of their own request. No rows if the board
-- doesn't exist.
-- ---------------------------------------------------------------------------
create or replace function public.board_access_info(p_board_id uuid)
returns table (board_name text, owner_name text, owner_avatar_url text, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select
    b.name,
    p.display_name,
    p.avatar_url,
    case
      when exists (
        select 1 from public.board_members m
        where m.board_id = b.id and m.user_id = (select auth.uid())
      ) then 'member'
      when r.status = 'approved' then 'removed' -- let in earlier, then removed
      else r.status
    end
  from public.boards b
  left join public.profiles p on p.id = b.owner_id
  left join public.board_access_requests r
    on r.board_id = b.id and r.user_id = (select auth.uid())
  where b.id = p_board_id;
$$;

-- Ask for access (again). Returns 'member' if you already have it, else 'pending'.
create or replace function public.request_board_access(p_board_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  requester uuid := (select auth.uid());
begin
  if requester is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  if not exists (select 1 from public.boards where id = p_board_id) then
    raise exception 'Board not found' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.board_members where board_id = p_board_id and user_id = requester
  ) then
    return 'member';
  end if;

  insert into public.board_access_requests (board_id, user_id, status)
  values (p_board_id, requester, 'pending')
  on conflict (board_id, user_id)
    do update set status = 'pending', created_at = now();
  return 'pending';
end;
$$;

-- Owner only: approve (adds them as an editor) or decline a pending request.
create or replace function public.respond_to_access_request(
  p_board_id uuid,
  p_user_id uuid,
  p_approve boolean
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.boards where id = p_board_id and owner_id = (select auth.uid())
  ) then
    raise exception 'Only the board owner can respond to access requests' using errcode = '42501';
  end if;
  -- Only people who actually asked can be let in.
  if not exists (
    select 1 from public.board_access_requests
    where board_id = p_board_id and user_id = p_user_id and status = 'pending'
  ) then
    raise exception 'No pending request from that user' using errcode = 'P0002';
  end if;

  if p_approve then
    insert into public.board_members (board_id, user_id, role)
    values (p_board_id, p_user_id, 'editor')
    on conflict (board_id, user_id) do nothing;
  end if;

  update public.board_access_requests
  set status = case when p_approve then 'approved' else 'denied' end
  where board_id = p_board_id and user_id = p_user_id;
end;
$$;

revoke execute on function public.board_access_info(uuid) from public, anon;
revoke execute on function public.request_board_access(uuid) from public, anon;
revoke execute on function public.respond_to_access_request(uuid, uuid, boolean) from public, anon;
grant execute on function public.board_access_info(uuid) to authenticated;
grant execute on function public.request_board_access(uuid) to authenticated;
grant execute on function public.respond_to_access_request(uuid, uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Owners need the name/avatar of people asking to join their boards.
-- (Removing members is already allowed by the board_members delete policy.)
-- ---------------------------------------------------------------------------
create or replace function private.shares_board_with(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user_id = (select auth.uid())
    or exists (
      select 1
      from public.board_members mine
      join public.board_members theirs on theirs.board_id = mine.board_id
      where mine.user_id = (select auth.uid())
        and theirs.user_id = p_user_id
    )
    or exists (
      select 1
      from public.board_access_requests r
      join public.boards b on b.id = r.board_id
      where b.owner_id = (select auth.uid())
        and r.user_id = p_user_id
    );
$$;

-- Owners see new requests live; requesters see the answer live.
alter publication supabase_realtime add table public.board_access_requests;
