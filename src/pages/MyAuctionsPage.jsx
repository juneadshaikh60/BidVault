import { useState, useEffect, useCallback } from "react";
import { motion } from "motion/react";
import { PlusCircle, Play, ChevronRight, Package } from "lucide-react";
import { apiFetch } from "../services/api";
import { useToast } from "../context/ToastContext";
import { formatINR, formatCloseReason, getAuctionImage } from "../utils/format";

export function MyAuctionsPage({ onOpenAuction, onNavigateCreate }) {
  const { pushToast } = useToast();
  const [auctions, setAuctions] = useState([]);
  const [filter, setFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");

  const loadMyAuctions = useCallback(async () => {
    try {
      const res = await apiFetch("/me/auctions");
      setAuctions(res.auctions || []);
      setErrorMsg("");
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMyAuctions();
  }, [loadMyAuctions]);

  const handleQuickStart = async (e, auctionId) => {
    e.stopPropagation();
    try {
      await apiFetch(`/auctions/${auctionId}/start`, { method: "POST" });
      pushToast({
        type: "success",
        title: "Auction Started",
        message: `Auction #${auctionId} is now live!`,
      });
      loadMyAuctions();
    } catch (err) {
      pushToast({ type: "error", title: "Could not start", message: err.message });
    }
  };

  const totalEarned = auctions
    .filter((a) => a.auction_status === "COMPLETED" && a.final_amount)
    .reduce((sum, a) => sum + Number(a.final_amount), 0);

  const filtered = auctions.filter((a) => {
    if (filter === "ALL") return true;
    if (filter === "UNSOLD") return a.auction_status === "COMPLETED" && !a.winner_id;
    return a.auction_status === filter;
  });

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="activity-stack"
    >
      <div className="section-heading">
        <div>
          <div className="eyebrow">SELLER STUDIO</div>
          <h2>My Hosted Auctions</h2>
          <p>
            Manage scheduled, active, sold, and unsold lots. Total sales earnings:{" "}
            <b className="gold tabular">{formatINR(totalEarned)}</b>
          </p>
        </div>
        <button type="button" className="gold-btn" onClick={onNavigateCreate}>
          <PlusCircle size={16} /> Create New Auction
        </button>
      </div>

      <div className="status-tabs">
        {[
          { id: "ALL", label: `All (${auctions.length})` },
          { id: "ACTIVE", label: `Active (${auctions.filter((a) => a.auction_status === "ACTIVE").length})` },
          { id: "SCHEDULED", label: `Scheduled (${auctions.filter((a) => a.auction_status === "SCHEDULED").length})` },
          { id: "COMPLETED", label: `Completed (${auctions.filter((a) => a.auction_status === "COMPLETED").length})` },
          { id: "UNSOLD", label: `Unsold (${auctions.filter((a) => a.auction_status === "COMPLETED" && !a.winner_id).length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            className={`status-tab ${filter === t.id ? "active" : ""}`}
            onClick={() => setFilter(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {errorMsg && <div className="form-alert error">{errorMsg}</div>}

      {loading ? (
        <div className="skeleton-card" />
      ) : filtered.length === 0 ? (
        <div className="empty-box">
          <Package size={24} className="gold" />
          <p>No hosted auctions in this category yet.</p>
        </div>
      ) : (
        <div className="hosted-list">
          {filtered.map((a) => (
            <div
              key={a.auction_id}
              className="hosted-card"
              onClick={() => onOpenAuction(a.auction_id)}
              role="button"
              tabIndex={0}
            >
              <img src={getAuctionImage(a)} alt={a.product_name} className="hosted-thumb" />
              <div className="hosted-info">
                <div className="hosted-top">
                  <span className={`mini-badge status-${a.auction_status.toLowerCase()}`}>
                    {a.auction_status}
                  </span>
                  <small>{a.category_name}</small>
                </div>
                <h3>{a.product_name}</h3>
                <p>
                  {a.auction_status === "COMPLETED"
                    ? a.winner_username
                      ? `Sold to @${a.winner_username} · ${formatCloseReason(a.close_reason)}`
                      : `Unsold · ${formatCloseReason(a.close_reason)}`
                    : `${a.bid_count} bids · Highest: ${formatINR(
                        a.current_highest_bid ?? a.starting_price
                      )}`}
                </p>
              </div>
              <div className="hosted-actions">
                <b className="tabular gold">
                  {formatINR(a.final_amount ?? a.current_highest_bid ?? a.starting_price)}
                </b>
                {a.auction_status === "SCHEDULED" && (
                  <button
                    type="button"
                    className="gold-btn sm-btn"
                    onClick={(e) => handleQuickStart(e, a.auction_id)}
                  >
                    <Play size={13} /> Start Now
                  </button>
                )}
                <span className="card-cta">
                  Open Room <ChevronRight size={14} />
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </motion.div>
  );
}

