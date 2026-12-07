import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { rowToNote } from "@/lib/notes";
import { rowToConnection } from "@/lib/connections";
import { rowToMessage, rowToProfile, type Profile } from "@/lib/chat";
import { createClient, getUser } from "@/lib/supabase/server";
import BoardLoader from "./BoardLoader";
import RequestAccess, { type AccessStatus } from "./RequestAccess";

type Props = { params: Promise<{ id: string }> };

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Everything a member needs to open the board, or, for someone who isn't a
 * member, what they need to request access. Cached so generateMetadata and
 * the page share the work.
 */
const loadBoard = cache(async (boardId: string) => {
  const supabase = await createClient();

  // RLS only returns the board to members.
  const { data: board } = await supabase
    .from("boards")
    .select("id, name, owner_id")
    .eq("id", boardId)
    .maybeSingle();

  if (!board) {
    const { data, error } = await supabase.rpc("board_access_info", { p_board_id: boardId });
    if (error) console.error("board_access_info:", error);
    const info = data?.[0];
    return info ? ({ access: "none", info } as const) : null;
  }

  const [notesResult, connectionsResult, messagesResult, readsResult, membersResult, requestsResult] =
    await Promise.all([
      supabase
        .from("notes")
        .select("*")
        .eq("board_id", boardId)
        .order("z", { ascending: true })
        .order("created_at", { ascending: true }),
      supabase.from("connections").select("*").eq("board_id", boardId),
      // ponytail: latest 200 messages only; add "load older" paging when chats get long.
      supabase
        .from("messages")
        .select("*")
        .eq("board_id", boardId)
        .order("created_at", { ascending: false })
        .limit(200),
      supabase.from("chat_reads").select("user_id, last_read_at").eq("board_id", boardId),
      supabase.from("board_members").select("user_id").eq("board_id", boardId),
      // RLS: only the owner sees other people's requests.
      supabase
        .from("board_access_requests")
        .select("user_id, created_at")
        .eq("board_id", boardId)
        .eq("status", "pending")
        .order("created_at", { ascending: true }),
    ]);
  for (const [label, result] of Object.entries({
    notes: notesResult,
    connections: connectionsResult,
    messages: messagesResult,
    reads: readsResult,
    members: membersResult,
    requests: requestsResult,
  })) {
    if (result.error) console.error(`Failed to load ${label}:`, result.error);
  }

  const messages = (messagesResult.data ?? []).map(rowToMessage).reverse();
  const requests = (requestsResult.data ?? []).map((r) => ({
    userId: r.user_id,
    createdAt: r.created_at,
  }));
  // Names/avatars for members, message authors and people asking to join.
  const people = [
    ...new Set([
      ...(membersResult.data ?? []).map((m) => m.user_id),
      ...messages.map((m) => m.authorId),
      ...requests.map((r) => r.userId),
    ]),
  ];
  const { data: profileRows } = people.length
    ? await supabase.from("profiles").select("*").in("id", people)
    : { data: [] };
  const profiles = Object.fromEntries(
    (profileRows ?? []).map((row) => [row.id, rowToProfile(row)])
  ) as Record<string, Profile>;

  return {
    access: "member",
    board,
    notes: (notesResult.data ?? []).map(rowToNote),
    connections: (connectionsResult.data ?? []).map(rowToConnection),
    chat: {
      messages,
      reads: Object.fromEntries(
        (readsResult.data ?? []).map((r) => [r.user_id, r.last_read_at])
      ),
      profiles,
    },
    requests: requests.map((r) => ({ ...r, profile: profiles[r.userId] ?? null })),
  } as const;
});

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  if (!UUID_RE.test(id) || !(await getUser())) return { title: "Collaboard" };
  const result = await loadBoard(id);
  if (!result) return { title: "Collaboard" };
  return {
    title:
      result.access === "member"
        ? `${result.board.name} · Collaboard`
        : `Request access · ${result.info.board_name} · Collaboard`,
  };
}

export default async function BoardPage({ params }: Props) {
  const { id } = await params;

  const user = await getUser();
  if (!user) redirect(`/auth?next=${encodeURIComponent(`/boards/${id}`)}`);

  if (!UUID_RE.test(id)) notFound();

  const result = await loadBoard(id);
  if (!result) notFound();

  if (result.access === "none") {
    return (
      <RequestAccess
        boardId={id}
        myId={user.id}
        boardName={result.info.board_name}
        ownerName={result.info.owner_name}
        ownerAvatarUrl={result.info.owner_avatar_url}
        initialStatus={(result.info.status ?? null) as AccessStatus}
      />
    );
  }

  return (
    <BoardLoader
      key={id}
      boardId={id}
      boardName={result.board.name}
      isOwner={result.board.owner_id === user.id}
      initialNotes={result.notes}
      initialConnections={result.connections}
      initialChat={result.chat}
      initialRequests={result.requests}
      currentUser={{
        id: user.id,
        name: user.name,
        email: user.email,
        avatarUrl: user.avatarUrl,
      }}
    />
  );
}
