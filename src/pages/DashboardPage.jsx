import { useState, useEffect, useCallback, useRef } from "react";
import { motion } from "motion/react";
import {
  ArrowUpRight,
  Gavel,
  Wallet,
  Trophy,
  Package,
  TrendingUp,
  Lock,
  PlusCircle,
} from "lucide-react";
import { apiFetch } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { formatINR } from "../utils/format";
import { AuctionCard } from "../components/AuctionCard";

export function DashboardPage({
  nowMs,
  syncServerTime,
  onOpenAuction,
  onNavigate,
  streamSignal = 0,
}) {
  const { user, wallet, updateWalletState } = useAuth();
  const [stats, setStats] = useState(null);
  const [liveAuctions, setLiveAuctions] = useState([]);
  const [recentBids, setRecentBids] = useState([]);
  const [recentTx, setRecentTx] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const inFlightRef = useRef(false);

  const loadDashboard = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const [statsRes, aucRes, bidsRes, txRes] = await Promise.allSettled([
        apiFetch("/dashboard-stats"),
        apiFetch("/auctions?status=ACTIVE&sort=ending_soon"),
        apiFetch("/me/bids"),
        apiFetch("/me/transactions"),
      ]);

      const failures = [];
      if (statsRes.status === "fulfilled") {
        setStats(statsRes.value.stats);
        if (statsRes.value.stats?.wallet) updateWalletState(statsRes.value.stats.wallet);
      } else {
        failures.push(statsRes.reason?.message || "stats");
      }

      if (aucRes.status === "fulfilled") {
        syncServerTime(aucRes.value.serverTime);
        setLiveAuctions((aucRes.value.auctions || []).slice(0, 6));
      } else {
        failures.push(aucRes.reason?.message || "auctions");
      }

      if (bidsRes.status === "fulfilled") {
        setRecentBids((bidsRes.value.bids || []).slice(0, 4));
      } else {
        failures.push(bidsRes.reason?.message || "bids");
      }

      if (txRes.status === "fulfilled") {
        setRecentTx((txRes.value.transactions || []).slice(0, 4));
      } else {
        failures.push(txRes.reason?.message || "transactions");
      }

      setErrorMsg(failures.length === 4 ? `Could not load dashboard: ${failures[0]}` : "");
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, [syncServerTime, updateWalletState]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard, streamSignal]);

  const w = stats?.wallet || wallet;

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="dashboard-stack"
    >
      {errorMsg && <div className="form-alert error">{errorMsg}</div>}

      {/* Hero Banner */}
      <section className="welcome">
        <div>
          <div className="eyebrow">
            <span /> WELCOME BACK, {user?.username?.toUpperCase()}
          </div>
          <h1>
            Discover. Bid. <span>Own.</span>
          </h1>
          <p>
            Real-time synchronized auctions with atomic wallet reservations and automatic settlement.
          </p>
          <div className="hero-actions">
            <button type="button" className="gold-btn" onClick={() => onNavigate("explore")}>
              Explore Live Auctions <ArrowUpRight size={17} />
            </button>
            <button type="button" className="ghost-btn" onClick={() => onNavigate("create")}>
              <PlusCircle size={16} /> Host an Auction
            </button>
          </div>
        </div>

        <div className="hero-wallet-panel">
          <div className="hero-wallet-top">
            <span>AVAILABLE SPENDING POWER</span>
            <Wallet size={18} className="gold" />
          </div>
          <b className="tabular hero-wallet-amount">{formatINR(w?.available_balance ?? 0)}</b>
          <div className="hero-wallet-split">
            <div>
              <small>Total Balance</small>
              <span className="tabular">{formatINR(w?.total_balance ?? 0)}</span>
            </div>
            <div>
              <small>
                <Lock size={11} /> Reserved
              </small>
              <span className="tabular gold">{formatINR(w?.reserved_balance ?? 0)}</span>
            </div>
          </div>
        </div>
      </section>

      {/* KPI Cards */}
      <section className="stats-grid">
        <div className="stat-card" onClick={() => onNavigate("explore")} role="button" tabIndex={0}>
          <div className="stat-head">
            <span>LIVE AUCTIONS</span>
            <Gavel size={16} className="gold" />
          </div>
          <b className="tabular">{loading && !stats ? "—" : stats?.activeAuctions ?? 0}</b>
          <small>
            <i className="live-dot" /> {stats?.scheduledAuctions ?? 0} upcoming
          </small>
        </div>

        <div className="stat-card" onClick={() => onNavigate("my-bids")} role="button" tabIndex={0}>
          <div className="stat-head">
            <span>LEADING BIDS</span>
            <TrendingUp size={16} className="gold" />
          </div>
          <b className="tabular">{loading && !stats ? "—" : stats?.activeBids ?? 0}</b>
          <small>{stats?.totalBidsPlaced ?? 0} total bids placed</small>
        </div>

        <div className="stat-card" onClick={() => onNavigate("my-bids")} role="button" tabIndex={0}>
          <div className="stat-head">
            <span>AUCTIONS WON</span>
            <Trophy size={16} className="gold" />
          </div>
          <b className="tabular">{loading && !stats ? "—" : stats?.successfulWins ?? 0}</b>
          <small>Completed purchases</small>
        </div>

        <div className="stat-card" onClick={() => onNavigate("my-auctions")} role="button" tabIndex={0}>
          <div className="stat-head">
            <span>AUCTIONS HOSTED</span>
            <Package size={16} className="gold" />
          </div>
          <b className="tabular">{loading && !stats ? "—" : stats?.auctionsHosted ?? 0}</b>
          <small>Earned {formatINR(w?.total_earned ?? 0)}</small>
        </div>
      </section>

      {/* Live Auctions Preview */}
      <section className="panel-section">
        <div className="section-heading">
          <div>
            <div className="eyebrow">ACTIVE NOW</div>
            <h2>Live Auction Rooms</h2>
          </div>
          <button type="button" className="ghost-btn" onClick={() => onNavigate("explore")}>
            View All <ArrowUpRight size={15} />
          </button>
        </div>

        {loading && liveAuctions.length === 0 ? (
          <div className="auction-grid">
            {[1, 2, 3].map((k) => (
              <div key={k} className="skeleton-card" />
            ))}
          </div>
        ) : liveAuctions.length === 0 ? (
          <div className="empty-box">
            No auctions are currently live. Start one from Create Auction or check Upcoming lots.
          </div>
        ) : (
          <div className="auction-grid">
            {liveAuctions.map((item) => (
              <AuctionCard
                key={item.auction_id}
                item={item}
                nowMs={nowMs}
                currentUserId={user?.user_id}
                onOpen={onOpenAuction}
              />
            ))}
          </div>
        )}
      </section>

      {/* Recent Activity & Transactions Split */}
      <section className="dashboard-split">
        <div className="panel-card">
          <div className="panel-card-header">
            <h3>Recent Bids</h3>
            <button type="button" className="text-link" onClick={() => onNavigate("my-bids")}>
              See all
            </button>
          </div>
          {recentBids.length === 0 ? (
            <p className="muted-empty">No bids placed yet.</p>
          ) : (
            <div className="compact-list">
              {recentBids.map((b) => (
                <button
                  key={b.bid_id}
                  type="button"
                  className="compact-row"
                  onClick={() => onOpenAuction(b.auction_id)}
                >
                  <div>
                    <strong>{b.product_name}</strong>
                    <small>{new Date(b.bid_time).toLocaleString("en-IN")}</small>
                  </div>
                  <div className="compact-right">
                    <b className="tabular">{formatINR(b.bid_amount)}</b>
                    <span className={`mini-badge badge-${b.bid_status.toLowerCase()}`}>
                      {b.bid_status}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="panel-card">
          <div className="panel-card-header">
            <h3>Recent Transactions</h3>
            <button type="button" className="text-link" onClick={() => onNavigate("transactions")}>
              See all
            </button>
          </div>
          {recentTx.length === 0 ? (
            <p className="muted-empty">No settled transactions yet.</p>
          ) : (
            <div className="compact-list">
              {recentTx.map((t) => (
                <button
                  key={t.transaction_id}
                  type="button"
                  className="compact-row"
                  onClick={() => onOpenAuction(t.auction_id)}
                >
                  <div>
                    <strong>{t.product_name}</strong>
                    <small>
                      {t.role === "BUYER" ? `From @${t.seller_username}` : `Sold to @${t.buyer_username}`}
                    </small>
                  </div>
                  <div className="compact-right">
                    <b className={`tabular ${t.role === "SELLER" ? "text-green" : ""}`}>
                      {t.role === "SELLER" ? "+" : "-"}
                      {formatINR(t.final_amount)}
                    </b>
                    <span className="mini-badge badge-completed">{t.role}</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>
    </motion.div>
  );
}
