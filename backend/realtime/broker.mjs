import { getSupabaseAdmin } from "../config/supabase.mjs";
import { hasValidSupabaseConfig } from "../config/env.mjs";

class RealtimeBroker {
  constructor() {
    this.globalClients = new Set();
    this.auctionClients = new Map(); // auctionId -> Set(res)
    this.channel = null;
    this.heartbeatTimer = null;
  }

  addGlobalClient(res) {
    this.globalClients.add(res);
    return () => this.globalClients.delete(res);
  }

  addAuctionClient(auctionId, res) {
    const key = Number(auctionId);
    if (!this.auctionClients.has(key)) {
      this.auctionClients.set(key, new Set());
    }
    this.auctionClients.get(key).add(res);
    return () => {
      const set = this.auctionClients.get(key);
      if (set) {
        set.delete(res);
        if (set.size === 0) this.auctionClients.delete(key);
      }
    };
  }

  sendEvent(res, eventName, payload) {
    try {
      res.write(`event: ${eventName}\n`);
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {
      // Client disconnected
    }
  }

  broadcastGlobal(eventName, payload) {
    for (const res of this.globalClients) {
      this.sendEvent(res, eventName, payload);
    }
  }

  broadcastAuction(auctionId, eventName, payload) {
    const key = Number(auctionId);
    const clients = this.auctionClients.get(key);
    if (clients) {
      for (const res of clients) {
        this.sendEvent(res, eventName, payload);
      }
    }
    this.broadcastGlobal(eventName, { ...payload, auction_id: key });
  }

  start() {
    if (!this.heartbeatTimer) {
      this.heartbeatTimer = setInterval(() => {
        const ping = { serverTime: new Date().toISOString() };
        for (const res of this.globalClients) {
          this.sendEvent(res, "heartbeat", ping);
        }
        for (const set of this.auctionClients.values()) {
          for (const res of set) {
            this.sendEvent(res, "heartbeat", ping);
          }
        }
      }, 20000);
    }

    if (!hasValidSupabaseConfig() || this.channel) return;

    try {
      const supabase = getSupabaseAdmin();
      this.channel = supabase
        .channel("bidvault-db-changes")
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "auctions" },
          (payload) => {
            const row = payload.new || payload.old;
            if (!row?.auction_id) return;
            this.broadcastAuction(row.auction_id, "auction_updated", {
              auction_id: row.auction_id,
              auction_status: row.auction_status,
              current_highest_bid: row.current_highest_bid,
              current_highest_bidder_id: row.current_highest_bidder_id,
              effective_end_time: row.effective_end_time,
              bid_count: row.bid_count,
              winner_id: row.winner_id,
              final_amount: row.final_amount,
              close_reason: row.close_reason,
              serverTime: new Date().toISOString(),
            });
          }
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "bids" },
          (payload) => {
            const row = payload.new;
            if (!row?.auction_id) return;
            this.broadcastAuction(row.auction_id, "bid_placed", {
              auction_id: row.auction_id,
              bid_id: row.bid_id,
              bidder_id: row.bidder_id,
              bid_amount: row.bid_amount,
              serverTime: new Date().toISOString(),
            });
          }
        )
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "auction_events" },
          (payload) => {
            const row = payload.new;
            if (!row?.auction_id || row.event_type === "BID_REJECTED") return;
            this.broadcastAuction(row.auction_id, "auction_event", {
              auction_id: row.auction_id,
              event_id: row.event_id,
              event_type: row.event_type,
              summary: row.summary,
              created_at: row.created_at,
            });
          }
        )
        .subscribe((status) => {
          if (status === "SUBSCRIBED") {
            console.log("Subscribed to Supabase Realtime changes.");
          }
        });
    } catch (err) {
      console.error("Realtime subscription warning:", err.message);
    }
  }

  async stop() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.channel) {
      try {
        const supabase = getSupabaseAdmin();
        await supabase.removeChannel(this.channel);
      } catch {
        // Ignore cleanup errors
      }
      this.channel = null;
    }
  }
}

export const realtimeBroker = new RealtimeBroker();

