import { useState, useEffect, useCallback, useRef } from "react";
import { motion } from "motion/react";
import { Search, SlidersHorizontal } from "lucide-react";
import { apiFetch } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { AuctionCard } from "../components/AuctionCard";

const STATUS_TABS = [
  { id: "ALL", label: "All Auctions" },
  { id: "ACTIVE", label: "Live Now" },
  { id: "SCHEDULED", label: "Upcoming" },
  { id: "COMPLETED", label: "Completed" },
];

export function ExplorePage({
  nowMs,
  syncServerTime,
  searchQuery,
  onSearchChange,
  onOpenAuction,
  streamSignal,
}) {
  const { user } = useAuth();
  const [categories, setCategories] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState("All Items");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sortBy, setSortBy] = useState("ending_soon");
  const [auctions, setAuctions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");
  const inFlightRef = useRef(false);

  useEffect(() => {
    apiFetch("/categories")
      .then((res) => setCategories(res.categories || []))
      .catch(() => {});
  }, []);

  const loadAuctions = useCallback(async () => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const params = new URLSearchParams();
      if (statusFilter !== "ALL") params.set("status", statusFilter);
      if (selectedCategory !== "All Items") params.set("category", selectedCategory);
      if (searchQuery.trim()) params.set("search", searchQuery.trim());
      params.set("sort", sortBy);

      const data = await apiFetch(`/auctions?${params.toString()}`);
      syncServerTime(data.serverTime);
      setAuctions(data.auctions || []);
      setErrorMsg("");
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }, [statusFilter, selectedCategory, searchQuery, sortBy, syncServerTime]);

  useEffect(() => {
    loadAuctions();
  }, [loadAuctions, streamSignal]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="explore-stack"
    >
      <div className="section-heading">
        <div>
          <div className="eyebrow">MARKETPLACE DISCOVERY</div>
          <h2>Explore Auctions</h2>
          <p>Browse live, upcoming, and completed lots across every category.</p>
        </div>
      </div>

      <div className="explore-controls">
        <div className="status-tabs">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={`status-tab ${statusFilter === tab.id ? "active" : ""}`}
              onClick={() => setStatusFilter(tab.id)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="explore-right-controls">
          <div className="inline-search">
            <Search size={15} />
            <input
              type="search"
              placeholder="Filter by product or seller..."
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
            />
          </div>

          <div className="sort-select-wrap">
            <SlidersHorizontal size={14} />
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} aria-label="Sort auctions">
              <option value="ending_soon">Ending Soonest</option>
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="most_bids">Most Active</option>
              <option value="newest">Newest Listed</option>
            </select>
          </div>
        </div>
      </div>

      <div className="categories">
        <button
          type="button"
          className={selectedCategory === "All Items" ? "category selected" : "category"}
          onClick={() => setSelectedCategory("All Items")}
        >
          All Items
        </button>
        {categories.map((c) => (
          <button
            key={c.category_id}
            type="button"
            className={selectedCategory === c.category_name ? "category selected" : "category"}
            onClick={() => setSelectedCategory(c.category_name)}
          >
            {c.category_name}
          </button>
        ))}
      </div>

      {errorMsg && <div className="form-alert error">{errorMsg}</div>}

      {loading ? (
        <div className="auction-grid">
          {[1, 2, 3, 4, 5, 6].map((k) => (
            <div key={k} className="skeleton-card" />
          ))}
        </div>
      ) : auctions.length === 0 ? (
        <div className="empty-box">
          No matching auctions found. Try clearing your filters or create a new lot.
        </div>
      ) : (
        <div className="auction-grid">
          {auctions.map((item) => (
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
    </motion.div>
  );
}

