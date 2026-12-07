"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Lock } from "lucide-react";
import { toast } from "sonner";
import UserAvatar from "@/components/UserAvatar";
import { createClient } from "@/lib/supabase/client";
import type { Tables } from "@/lib/supabase/database.types";

/** Where someone without access stands with a board (null: hasn't asked yet). */
export type AccessStatus = "pending" | "denied" | "removed" | "member" | null;

interface RequestAccessProps {
  boardId: string;
  myId: string;
  boardName: string;
  ownerName: string | null;
  ownerAvatarUrl: string | null;
  initialStatus: AccessStatus;
}

/**
 * Shown instead of the board to people who aren't members: they can ask the
 * owner for access, and are let in automatically once it's approved.
 */
export default function RequestAccess({
  boardId,
  myId,
  boardName,
  ownerName,
  ownerAvatarUrl,
  initialStatus,
}: RequestAccessProps) {
  const router = useRouter();
  const [supabase] = useState(createClient);
  const [status, setStatus] = useState<AccessStatus>(initialStatus);
  const [sending, setSending] = useState(false);
  const owner = ownerName ?? "The owner";

  // Hear the owner's answer live.
  useEffect(() => {
    const channel = supabase
      .channel(`access-request:${boardId}`)
      .on<Tables<"board_access_requests">>(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "board_access_requests",
          filter: `user_id=eq.${myId}`,
        },
        ({ new: row }) => {
          if (row.board_id !== boardId) return;
          if (row.status === "approved") {
            toast.success(`You're in. Welcome to "${boardName}"`);
            router.refresh(); // the page now renders the board
          } else if (row.status === "denied") {
            setStatus("denied");
          }
        }
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, boardId, myId, boardName, router]);

  const requestAccess = async () => {
    setSending(true);
    const { data, error } = await supabase.rpc("request_board_access", { p_board_id: boardId });
    setSending(false);
    if (error) {
      console.error("request_board_access:", error);
      toast.error("Couldn't send your request. Please try again.");
      return;
    }
    if (data === "member") router.refresh();
    else setStatus("pending");
  };

  const message =
    status === "pending"
      ? `You'll be let in as soon as ${owner} approves. You can keep this page open.`
      : status === "denied"
        ? `${owner} declined your request.`
        : status === "removed"
          ? `${owner} removed your access to this board.`
          : `You don't have access to this board yet. Ask ${owner} to let you in.`;

  return (
    <div className="flex min-h-dvh items-center justify-center bg-background bg-[radial-gradient(ellipse_at_top,#fef3c7_0%,transparent_55%)] px-4 py-12 pl-[4.5rem] dark:bg-[radial-gradient(ellipse_at_top,rgba(245,158,11,0.08)_0%,transparent_55%)]">
      <main className="w-full max-w-md rounded-2xl bg-card p-8 text-center shadow-xl ring-1 ring-border animate-in fade-in-0 zoom-in-95 duration-300">
        {/* A pinned padlock on a scrap of cork */}
        <div
          aria-hidden="true"
          className="relative mx-auto mb-6 grid size-20 -rotate-3 place-items-center rounded-2xl bg-[#c08a4f] shadow-md ring-1 ring-black/10"
          style={{ backgroundImage: "url(/cork.webp)", backgroundSize: "240px 160px" }}
        >
          <div className="grid size-10 place-items-center rounded-full bg-white/90 text-stone-700 shadow">
            <Lock className="size-5" />
          </div>
        </div>

        <h1 className="text-2xl font-semibold tracking-tight text-foreground">{boardName}</h1>
        <p className="mt-2 flex items-center justify-center gap-2 text-sm text-muted-foreground">
          <UserAvatar name={ownerName} email={null} avatarUrl={ownerAvatarUrl} className="size-5 ring-0" />
          Owned by {owner}
        </p>

        <div className="mt-6 rounded-xl bg-muted px-4 py-3 text-sm text-foreground/80">
          {status === "pending" && (
            <span className="mb-1 flex items-center justify-center gap-2 font-medium text-foreground">
              <span className="relative flex size-2">
                <span className="absolute inline-flex size-full animate-ping rounded-full bg-blue-500 opacity-60" />
                <span className="relative inline-flex size-2 rounded-full bg-blue-500" />
              </span>
              Request sent
            </span>
          )}
          {message}
        </div>

        {status !== "pending" && (
          <button
            onClick={requestAccess}
            disabled={sending}
            className="mt-6 w-full rounded-xl bg-blue-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm transition-[background-color,transform] hover:bg-blue-700 active:scale-[0.98] disabled:opacity-50"
          >
            {sending ? "Sending…" : status === null ? "Request access" : "Ask again"}
          </button>
        )}

        <Link
          href="/dashboard"
          className="mt-4 inline-flex items-center gap-1.5 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          Back to your boards
        </Link>
      </main>
    </div>
  );
}
