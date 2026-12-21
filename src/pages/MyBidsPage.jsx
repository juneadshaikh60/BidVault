import { useState, useEffect } from "react";
import { motion } from "motion/react";
import { Gavel, Trophy, AlertCircle, ChevronRight } from "lucide-react";
import { apiFetch } from "../services/api";
import { formatINR } from "../utils/format";

export function MyBidsPage({ onOpenAuction }) {
  const [bids, setBids] = useState([]);
  const [rejectedAttempts, setRejectedAttempts] = useState([]);
  const [tab, setTab] = useState("all"); // 'all' | 'winning' | 'outbid' | 'won' | 'rejected'
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    apiFetch("/me/bids")
      .then((res) => {
        setBids(res.bids || []);
        setRejectedAttempts(res.rejectedAttempts || []);
      })
      .catch((err) => setErrorMsg(err.message))
      .finally(() => setLoading(false));
  }, []);

  const filteredBids = bids.filter((b) => {
    if (tab === "winning") return b.bid_status === "WINNING" && b.auction_status === "ACTIVE";
    if (tab === "outbid") return b.bid_status === "OUTBID";
    if (tab === "won") return b.is_winner;
    return true;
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
          <div className="eyebrow">BIDDING PORTFOLIO</div>
          <h2>My Bids</h2>
          <p>Track active leading bids, outbid notices, auctions won, and personal rejected attempt logs.</p>
        </div>
      </div>

      <div className="status-tabs">
        {[
          { id: "all", label: `All Bids (${bids.length})` },
          {
            id: "winning",
            label: `Leading (${bids.filter((b) => b.bid_status === "WINNING" && b.auction_status === "ACTIVE").length})`,
          },
          { id: "outbid", label: `Outbid (${bids.filter((b) => b.bid_status === "OUTBID").length})` },
          { id: "won", label: `Won (${bids.filter((b) => b.is_winner).length})` },
          { id: "rejected", label: `Rejected Attempts (${rejectedAttempts.length})` },
        ].map((t) => (
          <button
            key={t.id}
            type="button"
            className={`status-tab ${tab === t.id ? "active" : ""}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {errorMsg && <div className="form-alert error">{errorMsg}</div>}

      {loading ? (
        <div className="skeleton-card" />
      ) : tab === "rejected" ? (
        rejectedAttempts.length === 0 ? (
          <div className="empty-box">No rejected bid attempts recorded on your account.</div>
        ) : (
          <div className="panel-card">
            <div className="compact-list">
              {rejectedAttempts.map((att) => (
                <button
                  key={att.attempt_id}
                  type="button"
                  className="compact-row"
                  onClick={() => onOpenAuction(att.auction_id)}
                >
                  <div>
                    <strong>
                      <AlertCircle size={14} className="text-red" /> {att.product_name}
                    </strong>
                    <small>
                      {att.rejection_reason} — {att.detail_message}
                    </small>
                    <small>{new Date(att.attempted_at).toLocaleString("en-IN")}</small>
                  </div>
                  <div className="compact-right">
                    <b className="tabular">{formatINR(att.attempted_amount)}</b>
                    <span className="mini-badge badge-rejected">REJECTED</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )
      ) : filteredBids.length === 0 ? (
        <div className="empty-box">No bids match this filter yet.</div>
      ) : (
        <div className="panel-card">
          <div className="compact-list">
            {filteredBids.map((b) => (
              <button
                key={b.bid_id}
                type="button"
                className="compact-row"
                onClick={() => onOpenAuction(b.auction_id)}
              >
                <div className="bid-list-left">
                  <div>
                    <strong>
                      {b.is_winner ? <Trophy size={14} className="gold" /> : <Gavel size={14} className="gold" />}{" "}
                      {b.product_name}
                    </strong>
                    <small>
                      Auction #{b.auction_id} ({b.auction_status}) ·{" "}
                      {new Date(b.bid_time).toLocaleString("en-IN")}
                    </small>
                  </div>
                </div>
                <div className="compact-right">
                  <b className="tabular">{formatINR(b.bid_amount)}</b>
                  <div className="badge-row">
                    <span className={`mini-badge badge-${b.bid_status.toLowerCase()}`}>
                      {b.is_winner ? "WON" : b.bid_status}
                    </span>
                    <ChevronRight size={14} className="muted" />
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      )}
    </motion.div>
  );
}

