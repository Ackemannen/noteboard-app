import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { createClient } from "@/lib/supabase/client";
import type { Tables } from "@/lib/supabase/database.types";
import { rowToProfile, type Profile } from "@/lib/chat";

export interface PendingRequest {
  userId: string;
  createdAt: string;
  profile: Profile | null;
}

/**
 * The owner's view of people asking to join a board: live list of pending
 * requests, plus approve/decline. Does nothing for non-owners.
 */
export function useAccessRequests(
  boardId: string,
  isOwner: boolean,
  initial: PendingRequest[],
  onNewRequest?: (request: PendingRequest) => void
) {
  const [supabase] = useState(createClient);
  const [requests, setRequests] = useState(initial);
  const requestsRef = useRef(requests);
  const onNewRef = useRef(onNewRequest);
  useLayoutEffect(() => {
    requestsRef.current = requests;
    onNewRef.current = onNewRequest;
  });

  useEffect(() => {
    if (!isOwner) return;
    const onChange = async ({ new: row }: { new: Tables<"board_access_requests"> }) => {
      if (row.status !== "pending") {
        setRequests((prev) => prev.filter((r) => r.userId !== row.user_id));
        return;
      }
      const { data } = await supabase.from("profiles").select("*").eq("id", row.user_id).maybeSingle();
      const request: PendingRequest = {
        userId: row.user_id,
        createdAt: row.created_at,
        profile: data ? rowToProfile(data) : null,
      };
      setRequests((prev) => [...prev.filter((r) => r.userId !== row.user_id), request]);
      onNewRef.current?.(request);
    };

    const filter = `board_id=eq.${boardId}`;
    const channel = supabase
      .channel(`access-requests:${boardId}`)
      .on<Tables<"board_access_requests">>(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "board_access_requests", filter },
        onChange
      )
      .on<Tables<"board_access_requests">>(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "board_access_requests", filter },
        onChange
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [supabase, boardId, isOwner]);

  /** Approve or decline. Resolves to whether it worked (rolls back if not). */
  const respond = useCallback(
    async (userId: string, approve: boolean) => {
      const request = requestsRef.current.find((r) => r.userId === userId);
      setRequests((prev) => prev.filter((r) => r.userId !== userId));
      const { error } = await supabase.rpc("respond_to_access_request", {
        p_board_id: boardId,
        p_user_id: userId,
        p_approve: approve,
      });
      if (error) {
        console.error("respond_to_access_request:", error);
        if (request) setRequests((prev) => [...prev, request]);
        toast.error(approve ? "Couldn't approve that request" : "Couldn't decline that request");
        return false;
      }
      return true;
    },
    [supabase, boardId]
  );

  return { requests, respond };
}
