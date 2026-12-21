import { useEffect, useRef, useState } from "react";
import { API_BASE } from "../services/api";

/**
 * Connects to Server-Sent Events for live auction synchronization.
 * Automatically switches to fast authoritative polling in serverless
 * environments (e.g. Vercel) or when SSE drops, and resyncs on reconnect.
 */
export function useAuctionStream({
  auctionId = null,
  enabled = true,
  onEvent,
  onSyncRequired,
  fallbackIntervalMs = 2500,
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
    let serverlessMode = false;
    let reconnectTimer = null;
    let fallbackTimer = null;

    const startFallbackPolling = (intervalMs = fallbackIntervalMs) => {
      if (fallbackTimer) return;
      fallbackTimer = setInterval(() => {
        onSyncRef.current?.("poll");
      }, intervalMs);
    };

    const stopFallbackPolling = () => {
      if (fallbackTimer) {
        clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
    };

    const connect = () => {
      if (closed || serverlessMode) return;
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

      es.addEventListener("fallback", (ev) => {
        serverlessMode = true;
        let interval = fallbackIntervalMs;
        try {
          const payload = JSON.parse(ev.data);
          if (payload?.pollIntervalMs) interval = Number(payload.pollIntervalMs);
          onEventRef.current?.("connected", payload);
        } catch {
          // ignore
        }
        es.close();
        setConnectionState("polling");
        startFallbackPolling(interval);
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
        if (serverlessMode) return;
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

    const driftTimer = setInterval(() => {
      if (!serverlessMode) onSyncRef.current?.("drift");
    }, 15000);

    const handleOnline = () => {
      onSyncRef.current?.("online");
      if (!serverlessMode && (!es || es.readyState === EventSource.CLOSED)) connect();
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
