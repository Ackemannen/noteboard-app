"use client";

import { useEffect, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { toast } from "sonner";
import ConfirmDialog from "@/components/ConfirmDialog";
import UserAvatar from "@/components/UserAvatar";
import type { PendingRequest } from "@/hooks/useAccessRequests";
import { rowToProfile, type Profile } from "@/lib/chat";
import { createClient } from "@/lib/supabase/client";
import { timeAgo } from "@/lib/time";

type Member = { userId: string; role: string; profile: Profile | null };

interface ShareDialogProps {
  boardId: string;
  boardName: string;
  myId: string;
  isOwner: boolean;
  requests: PendingRequest[];
  onRespond: (userId: string, approve: boolean) => Promise<boolean>;
  /** Called after the owner removed someone, so their open board can be closed. */
  onMemberRemoved: (userId: string) => void;
  onClose: () => void;
}

const nameOf = (profile: Profile | null) => profile?.name ?? "Someone";

/** Share link, access requests (owner) and the list of people with access. */
export default function ShareDialog({
  boardId,
  boardName,
  myId,
  isOwner,
  requests,
  onRespond,
  onMemberRemoved,
  onClose,
}: ShareDialogProps) {
  const [supabase] = useState(createClient);
  const [members, setMembers] = useState<Member[] | null>(null);
  const [membersVersion, setMembersVersion] = useState(0);
  const [copied, setCopied] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);
  const link = `${window.location.origin}/boards/${boardId}`;

  // Fresh member list whenever the dialog opens or someone is let in.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: rows, error } = await supabase
        .from("board_members")
        .select("user_id, role, created_at")
        .eq("board_id", boardId)
        .order("created_at", { ascending: true });
      if (error) console.error("Failed to load members:", error);
      const ids = (rows ?? []).map((r) => r.user_id);
      const { data: profiles } = ids.length
        ? await supabase.from("profiles").select("*").in("id", ids)
        : { data: [] };
      const byId = new Map((profiles ?? []).map((p) => [p.id, rowToProfile(p)]));
      if (!cancelled) {
        setMembers(
          (rows ?? []).map((r) => ({ userId: r.user_id, role: r.role, profile: byId.get(r.user_id) ?? null }))
        );
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [supabase, boardId, membersVersion]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !removing) onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, removing]);

  const copyLink = async () => {
    await navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const respond = async (request: PendingRequest, approve: boolean) => {
    const ok = await onRespond(request.userId, approve);
    if (!ok) return;
    if (approve) {
      toast.success(`${nameOf(request.profile)} can now open "${boardName}"`);
      setMembersVersion((v) => v + 1);
    }
  };

  const removeMember = async (member: Member) => {
    const { error, count } = await supabase
      .from("board_members")
      .delete({ count: "exact" })
      .eq("board_id", boardId)
      .eq("user_id", member.userId);
    if (error || !count) {
      if (error) console.error("Failed to remove member:", error);
      toast.error(`Couldn't remove ${nameOf(member.profile)}`);
      return;
    }
    setMembers((prev) => prev?.filter((m) => m.userId !== member.userId) ?? prev);
    onMemberRemoved(member.userId);
    toast(`${nameOf(member.profile)} no longer has access`);
  };

  return (
    <div
      className="fixed inset-0 z-[60] grid place-items-center bg-black/40 p-4 backdrop-blur-sm animate-in fade-in-0"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="share-title"
        className="flex max-h-[min(40rem,90dvh)] w-full max-w-md flex-col overflow-hidden rounded-2xl bg-card shadow-2xl ring-1 ring-border animate-in zoom-in-95"
      >
        <header className="flex items-start justify-between gap-4 px-6 pb-4 pt-6">
          <div className="min-w-0">
            <h2 id="share-title" className="text-lg font-semibold text-foreground">
              Share board
            </h2>
            <p className="truncate text-sm text-muted-foreground">{boardName}</p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close"
            className="-mr-2 grid size-8 shrink-0 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </header>

        <div className="space-y-6 overflow-y-auto px-6 pb-6">
          {/* Link */}
          <div>
            <div className="flex gap-2">
              <input
                readOnly
                value={link}
                aria-label="Board link"
                onFocus={(e) => e.currentTarget.select()}
                className="min-w-0 flex-1 truncate rounded-lg bg-muted px-3 py-2 text-sm text-foreground/80 outline-none"
              />
              <button
                onClick={copyLink}
                className="flex shrink-0 items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-2 text-sm font-medium text-white shadow-sm transition-[background-color,transform] hover:bg-blue-700 active:scale-[0.98]"
              >
                {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
                {copied ? "Copied" : "Copy link"}
              </button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
              {isOwner
                ? "Anyone with the link can ask to join. Nobody gets in until you approve them."
                : "Anyone with the link can ask the owner to let them in."}
            </p>
          </div>

          {/* Requests (owner only) */}
          {isOwner && requests.length > 0 && (
            <div>
              <h3 className="mb-2 text-sm font-medium text-foreground">
                Waiting for approval · {requests.length}
              </h3>
              <ul className="space-y-1">
                {requests.map((request) => (
                  <li
                    key={request.userId}
                    className="flex items-center gap-3 rounded-xl bg-amber-50 px-3 py-2 dark:bg-amber-400/10"
                  >
                    <UserAvatar
                      name={request.profile?.name ?? null}
                      email={null}
                      avatarUrl={request.profile?.avatarUrl ?? null}
                      className="size-8 ring-0"
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{nameOf(request.profile)}</p>
                      <p className="text-xs text-muted-foreground" suppressHydrationWarning>
                        Asked {timeAgo(request.createdAt)}
                      </p>
                    </div>
                    <button
                      onClick={() => void respond(request, false)}
                      className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-black/5 hover:text-foreground dark:hover:bg-white/10"
                    >
                      Decline
                    </button>
                    <button
                      onClick={() => void respond(request, true)}
                      className="rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-medium text-white shadow-sm transition-[background-color,transform] hover:bg-blue-700 active:scale-[0.97]"
                    >
                      Approve
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Members */}
          <div>
            <h3 className="mb-2 text-sm font-medium text-foreground">
              People with access{members ? ` · ${members.length}` : ""}
            </h3>
            {members === null ? (
              <div className="space-y-2" aria-label="Loading members">
                {[0, 1].map((i) => (
                  <div key={i} className="flex items-center gap-3 px-1 py-1.5">
                    <div className="size-8 animate-pulse rounded-full bg-muted" />
                    <div className="h-3 w-32 animate-pulse rounded bg-muted" />
                  </div>
                ))}
              </div>
            ) : (
              <ul className="space-y-0.5">
                {members.map((member) => (
                  <li key={member.userId} className="group flex items-center gap-3 rounded-xl px-1 py-1.5">
                    <UserAvatar
                      name={member.profile?.name ?? null}
                      email={null}
                      avatarUrl={member.profile?.avatarUrl ?? null}
                      className="size-8 ring-0"
                    />
                    <p className="min-w-0 flex-1 truncate text-sm text-foreground">
                      {nameOf(member.profile)}
                      {member.userId === myId && <span className="text-muted-foreground"> (you)</span>}
                    </p>
                    {isOwner && member.role !== "owner" ? (
                      <button
                        onClick={() => setRemoving(member)}
                        className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/15"
                      >
                        Remove
                      </button>
                    ) : (
                      <span className="px-2.5 text-xs text-muted-foreground">
                        {member.role === "owner" ? "Owner" : "Can edit"}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </section>

      <ConfirmDialog
        open={removing !== null}
        title={`Remove ${nameOf(removing?.profile ?? null)}?`}
        description="They lose access right away. If they open the link again, they'll have to ask you to let them back in."
        confirmLabel="Remove"
        destructive
        onConfirm={() => {
          if (removing) void removeMember(removing);
          setRemoving(null);
        }}
        onCancel={() => setRemoving(null)}
      />
    </div>
  );
}
