"use client";

import { useEffect, useState, useCallback } from "react";
import { useAuth, useUser } from "@clerk/nextjs";
import { initSocket, disconnectSocket, getSocket } from "@/lib/socket";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

/** Pass `enabled: false` until the user is a verified admin, so no socket is opened for anyone else. */
export function useAdminSocket(enabled = true) {
  const { getToken } = useAuth();
  const { user } = useUser();
  const [isConnected, setIsConnected] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    let mounted = true;

    const connect = async () => {
      if (!enabled || !user?.id || !mounted) return;

      const socket = initSocket(() => getToken(), user.id);

      socket.on("connect", () => {
        if (mounted) setIsConnected(true);
      });

      socket.on("disconnect", () => {
        if (mounted) setIsConnected(false);
      });

      // === User events ===
      socket.on("user:created", (data) => {
        queryClient.invalidateQueries({ queryKey: ["stats"] });
        queryClient.invalidateQueries({ queryKey: ["users"] });
        toast.info("New user signed up", {
          description: data?.email || "A new user just registered",
        });
      });

      // === Email events ===
      socket.on("email:delivered", (data) => {
        queryClient.invalidateQueries({ queryKey: ["email-stats"] });
        queryClient.invalidateQueries({ queryKey: ["email-logs"] });
      });

      // === Hot games / scheduler ===
      socket.on("hotgames:updated", () => {
        queryClient.invalidateQueries({ queryKey: ["hot-games"] });
      });

      socket.on("scheduler:completed", (data) => {
        queryClient.invalidateQueries({ queryKey: ["hot-games"] });
        queryClient.invalidateQueries({ queryKey: ["system-health"] });
        toast.info("Scheduler completed", {
          description: data?.stats
            ? `${data.stats.newlySelected || 0} new games selected`
            : "Hot games scheduler finished",
        });
      });

      // === Watchlist ===
      socket.on("watchlist:updated", (data) => {
        queryClient.invalidateQueries({ queryKey: ["watchlist-stats"] });
        queryClient.invalidateQueries({ queryKey: ["watchlist-items"] });
        toast.info("Odds watchlist updated", {
          description: data?.eventsChecked
            ? `${data.eventsChecked} events checked, ${data.selectionsWatched} selections tracked`
            : "Watchlist scheduler completed",
        });
      });

      // === Segments ===
      socket.on("segment:updated", () => {
        queryClient.invalidateQueries({ queryKey: ["segments"] });
      });

      // === Support tickets ===
      socket.on("support:new_message", (data) => {
        queryClient.invalidateQueries({ queryKey: ["support-tickets"] });
        queryClient.invalidateQueries({ queryKey: ["support-count"] });
        // Also invalidate the specific ticket if it's being viewed
        if (data?.ticketId) {
          queryClient.invalidateQueries({ queryKey: ["support-ticket", data.ticketId] });
        }
        toast.info("New support message", {
          description: data?.senderEmail
            ? `From ${data.senderEmail}: ${data.subject || "New message"}`
            : "A new support message arrived",
        });
      });

      // === Audit log ===
      socket.on("audit:action", () => {
        queryClient.invalidateQueries({ queryKey: ["audit-log"] });
      });

      // === Tremendous orders (rewards fulfillment) ===
      socket.on("tremendous:order:updated", () => {
        queryClient.invalidateQueries({ queryKey: ["reward-claims"] });
        queryClient.invalidateQueries({ queryKey: ["reward-stats"] });
        queryClient.invalidateQueries({ queryKey: ["tremendous-balance"] });
      });

      // === Reports ===
      socket.on("report:generated", () => {
        queryClient.invalidateQueries({ queryKey: ["reports"] });
      });

      // === Notifications (live broadcast received) ===
      socket.on("notification", (data) => {
        if (data?.title) {
          toast(data.title, { description: data.message });
        }
      });

      // === Email campaigns (live progress) ===
      socket.on("campaign:progress", (data) => {
        queryClient.invalidateQueries({ queryKey: ["campaigns"] });
        if (data?.campaignId) {
          queryClient.invalidateQueries({ queryKey: ["campaign", data.campaignId] });
          queryClient.invalidateQueries({ queryKey: ["campaign-stats", data.campaignId] });
          queryClient.invalidateQueries({ queryKey: ["campaign-recipients", data.campaignId] });
        }
      });
    };

    connect();

    return () => {
      mounted = false;
      disconnectSocket();
      setIsConnected(false);
    };
  }, [enabled, getToken, user?.id, queryClient]);

  return { isConnected, getSocket };
}
