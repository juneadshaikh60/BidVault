import { motion } from "motion/react";
import { Clock, Gavel, ChevronRight, UserCheck, CalendarClock } from "lucide-react";
import { formatINR, formatCountdown, formatCondition, getAuctionImage } from "../utils/format";

export function AuctionCard({ item, nowMs, currentUserId, onOpen }) {
  const isLive = item.auction_status === "ACTIVE";
  const isScheduled = item.auction_status === "SCHEDULED";
  const isCompleted = item.auction_status === "COMPLETED";

  const targetIso = isLive
    ? item.effective_end_time || item.end_time
    : isScheduled
    ? item.start_time
    : item.actual_end_time || item.end_time;

  const diffMs = targetIso ? Date.parse(targetIso) - nowMs : 0;
  const displayPrice = item.current_highest_bid ?? item.starting_price;
  const isLeading = currentUserId && item.current_highest_bidder_id === currentUserId;
  const isSeller = currentUserId && item.seller_id === currentUserId;

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25 }}
      className="auction-card"
      onClick={() => onOpen(item.auction_id)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen(item.auction_id);
        }
      }}
    >
      <div className="product-image">
        <img src={getAuctionImage(item)} alt={item.product_name} loading="lazy" />
        <div className="image-overlay-gradient" />

        <span className={`status-pill status-${item.auction_status.toLowerCase()}`}>
          {isLive && <i className="pulse-dot" />}
          {isLive ? "LIVE" : isScheduled ? "UPCOMING" : item.auction_status}
        </span>

        <span className="condition-chip">{formatCondition(item.product_condition)}</span>

        {isLeading && (
          <span className="role-chip winning-chip">
            <UserCheck size={12} /> Leading
          </span>
        )}
        {isSeller && !isLeading && <span className="role-chip seller-chip">Your Lot</span>}
      </div>

      <div className="card-content">
        <div className="card-top-meta">
          <span className="product-category">{item.category_name}</span>
          <span className="seller-tag">@{item.seller_username}</span>
        </div>

        <h3 title={item.product_name}>{item.product_name}</h3>

        <div className="bid-info">
          <div>
            <small>{item.bid_count > 0 ? "CURRENT BID" : "STARTING AT"}</small>
            <b className="tabular">{formatINR(displayPrice)}</b>
          </div>

          <div className={`time ${isLive && diffMs > 0 && diffMs < 30000 ? "urgent" : ""}`}>
            {isScheduled ? <CalendarClock size={14} /> : <Clock size={14} />}
            <span className="tabular">
              {isCompleted
                ? "Closed"
                : isScheduled
                ? `Starts ${formatCountdown(diffMs)}`
                : diffMs > 0
                ? formatCountdown(diffMs)
                : "Closing..."}
            </span>
          </div>
        </div>

        <div className="card-footer">
          <span className="bid-count-tag">
            <Gavel size={13} /> {item.bid_count} {item.bid_count === 1 ? "bid" : "bids"}
          </span>

          <span className="card-cta">
            {isCompleted ? "View Results" : isSeller ? "Manage Lot" : "Enter Room"}{" "}
            <ChevronRight size={15} />
          </span>
        </div>
      </div>
    </motion.article>
  );
}

