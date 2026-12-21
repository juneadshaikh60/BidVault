import { useEffect, useRef, useState } from "react";
import { API_BASE } from "../services/api";

/**
 * Connects to Server-Sent Events for live auction synchronization.
 * Automatically falls back to polling when SSE disconnects and reloads
 * authoritative state on reconnect or tab visibility return.
 */
export function useAuctionStream({
  auctionId = null,
  enabled = true,
  onEvent,
  onSyncRequired,
  fallbackIntervalMs = 5000,
}) {
  const [connectionState, setConnectionState] = useState("connecting");
  const onEventRef = useRef(onEvent);
  const onSyncRef = useRef(onSyncRequired);

  useEffect(() => {
    onEventRef.current = onEvent;
    onSyncRef.current = onSyncRequired;
  }, [onEvent, onSyncRequired]);

  useEffect(() => {
    if (!enabled) return;

    let es = null;
    let closed = false;
    let reconnectTimer = null;
    let fallbackTimer = null;

    const startFallbackPolling = () => {
      if (fallbackTimer) return;
      fallbackTimer = setInterval(() => {
        onSyncRef.current?.("poll");
      }, fallbackIntervalMs);
    };

    const stopFallbackPolling = () => {
      if (fallbackTimer) {
        clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
    };

    const connect = () => {
      if (closed) return;
      const streamUrl = auctionId
        ? `${API_BASE}/auctions/${auctionId}/stream`
        : `${API_BASE}/stream`;

      setConnectionState("connecting");
      es = new EventSource(streamUrl, { withCredentials: true });

      es.addEventListener("connected", (ev) => {
        stopFallbackPolling();
        setConnectionState("live");
        try {
          const payload = JSON.parse(ev.data);
          onEventRef.current?.("connected", payload);
        } catch {
          // ignore
        }
        onSyncRef.current?.("reconnect");
      });

      const handleMsg = (type) => (ev) => {
        try {
          const payload = JSON.parse(ev.data);
          onEventRef.current?.(type, payload);
        } catch {
          // ignore malformed payload
        }
      };

      for (const evt of [
        "bid_placed",
        "auction_updated",
        "auction_started",
        "auction_completed",
        "auction_created",
        "auction_event",
        "participant_joined",
        "heartbeat",
      ]) {
        es.addEventListener(evt, handleMsg(evt));
      }

      es.onerror = () => {
        setConnectionState("reconnecting");
        es.close();
        startFallbackPolling();
        if (!closed && !reconnectTimer) {
          reconnectTimer = setTimeout(() => {
            reconnectTimer = null;
            connect();
          }, 3000);
        }
      };
    };

    connect();

    // Periodic drift check even while live
    const driftTimer = setInterval(() => {
      onSyncRef.current?.("drift");
    }, 15000);

    const handleOnline = () => {
      onSyncRef.current?.("online");
      if (!es || es.readyState === EventSource.CLOSED) connect();
    };
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        onSyncRef.current?.("visibility");
      }
    };

    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      closed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      stopFallbackPolling();
      clearInterval(driftTimer);
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibility);
      if (es) es.close();
    };
  }, [auctionId, enabled, fallbackIntervalMs]);

  return { connectionState };
}

