import { useState, useEffect, useCallback, useRef } from "react";

export function useServerClock(tickMs = 500) {
  const offsetRef = useRef(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const syncServerTime = useCallback((isoString) => {
    if (!isoString) return;
    const serverMs = Date.parse(isoString);
    if (!Number.isNaN(serverMs)) {
      offsetRef.current = serverMs - Date.now();
      setNowMs(Date.now() + offsetRef.current);
    }
  }, []);

  useEffect(() => {
    const id = setInterval(() => {
      setNowMs(Date.now() + offsetRef.current);
    }, tickMs);
    return () => clearInterval(id);
  }, [tickMs]);

  return { nowMs, syncServerTime };
}

