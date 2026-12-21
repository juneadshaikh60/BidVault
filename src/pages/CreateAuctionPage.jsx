import { useState, useEffect } from "react";
import { motion } from "motion/react";
import { ArrowUpRight, Clock, Info, Sparkles } from "lucide-react";
import { apiFetch } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { formatINR, formatDurationLabel, getAuctionImage } from "../utils/format";

const TIMING_PRESETS = [
  {
    label: "Quick Demo (1m / 5m / 20s)",
    min: 60,
    max: 300,
    bid: 20,
  },
  {
    label: "Standard (5m / 20m / 30s)",
    min: 300,
    max: 1200,
    bid: 30,
  },
  {
    label: "Extended (15m / 1h / 45s)",
    min: 900,
    max: 3600,
    bid: 45,
  },
];

export function CreateAuctionPage({ onCreated }) {
  const { user } = useAuth();
  const { pushToast } = useToast();
  const [categories, setCategories] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const [form, setForm] = useState({
    productName: "",
    description: "",
    categoryId: "",
    condition: "LIKE_NEW",
    imageUrl: "",
    basePrice: "",
    startingPrice: "",
    minBidIncrement: "100",
    minDurationSeconds: "300",
    maxDurationSeconds: "1200",
    bidDurationSeconds: "30",
    startImmediately: true,
    startTime: "",
  });

  useEffect(() => {
    apiFetch("/categories")
      .then((res) => {
        const list = res.categories || [];
        setCategories(list);
        if (list.length > 0) {
          setForm((f) => ({ ...f, categoryId: String(list[0].category_id) }));
        }
      })
      .catch((err) => setErrorMsg(err.message));
  }, []);

  const selectedCategoryName =
    categories.find((c) => String(c.category_id) === String(form.categoryId))?.category_name ||
    "Collectibles";

  const applyPreset = (p) => {
    setForm((f) => ({
      ...f,
      minDurationSeconds: String(p.min),
      maxDurationSeconds: String(p.max),
      bidDurationSeconds: String(p.bid),
    }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg("");

    const basePrice = Number(form.basePrice);
    const startingPrice = Number(form.startingPrice);
    const minBidIncrement = Number(form.minBidIncrement || 0);
    const minDur = Number(form.minDurationSeconds);
    const maxDur = Number(form.maxDurationSeconds);
    const bidDur = Number(form.bidDurationSeconds);

    if (!form.productName.trim()) {
      setErrorMsg("Product name is required.");
      return;
    }
    if (!Number.isFinite(basePrice) || basePrice <= 0 || !Number.isFinite(startingPrice) || startingPrice <= 0) {
      setErrorMsg("Base price and starting price must be positive numbers.");
      return;
    }
    if (!Number.isInteger(minDur) || minDur < 30 || !Number.isInteger(maxDur) || maxDur < minDur) {
      setErrorMsg("Minimum duration must be >= 30s and maximum duration must be >= minimum duration.");
      return;
    }
    if (!Number.isInteger(bidDur) || bidDur < 10 || bidDur > maxDur) {
      setErrorMsg("Per-bid inactivity timer must be >= 10s and <= maximum duration.");
      return;
    }
    if (!form.startImmediately) {
      const dt = new Date(form.startTime);
      if (Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now() + 5000) {
        setErrorMsg("Scheduled start time must be in the future.");
        return;
      }
    }

    try {
      setSubmitting(true);
      const res = await apiFetch("/auctions", {
        method: "POST",
        body: {
          categoryId: Number(form.categoryId),
          productName: form.productName.trim(),
          description: form.description.trim(),
          condition: form.condition,
          imageUrl: form.imageUrl.trim() || null,
          basePrice,
          startingPrice,
          minBidIncrement,
          minDurationSeconds: minDur,
          maxDurationSeconds: maxDur,
          bidDurationSeconds: bidDur,
          startImmediately: form.startImmediately,
          startTime: form.startImmediately ? null : new Date(form.startTime).toISOString(),
        },
      });

      pushToast({
        type: "success",
        title: "Auction Published",
        message: `${form.productName.trim()} is now ${res.auctionStatus === "ACTIVE" ? "live" : "scheduled"}.`,
      });
      onCreated(res.auctionId);
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="create-page-grid"
    >
      <form className="create-form-card" onSubmit={handleSubmit}>
        <div className="section-heading">
          <div>
            <div className="eyebrow">HOST AN AUCTION AS @{user?.username?.toUpperCase()}</div>
            <h2>Create Auction Lot</h2>
            <p>Configure product details, bidding floor, and server-authoritative timers.</p>
          </div>
        </div>

        {/* Section 1: Product Information */}
        <div className="form-section">
          <h3>1. Product Information</h3>
          <div className="form-grid-2">
            <div className="field span-2">
              <label htmlFor="c-name">Product Name *</label>
              <input
                id="c-name"
                type="text"
                maxLength={120}
                placeholder="e.g. Vintage Seiko Chronograph"
                value={form.productName}
                onChange={(e) => setForm({ ...form, productName: e.target.value })}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="c-cat">Category *</label>
              <select
                id="c-cat"
                value={form.categoryId}
                onChange={(e) => setForm({ ...form, categoryId: e.target.value })}
                required
              >
                {categories.map((c) => (
                  <option key={c.category_id} value={c.category_id}>
                    {c.category_name}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="c-cond">Condition *</label>
              <select
                id="c-cond"
                value={form.condition}
                onChange={(e) => setForm({ ...form, condition: e.target.value })}
              >
                <option value="NEW">Brand New</option>
                <option value="LIKE_NEW">Like New</option>
                <option value="GOOD">Good</option>
                <option value="FAIR">Fair</option>
                <option value="POOR">Well Worn</option>
              </select>
            </div>

            <div className="field span-2">
              <label htmlFor="c-img">Product Image URL (Optional)</label>
              <input
                id="c-img"
                type="url"
                placeholder="https://images.unsplash.com/..."
                value={form.imageUrl}
                onChange={(e) => setForm({ ...form, imageUrl: e.target.value })}
              />
            </div>

            <div className="field span-2">
              <label htmlFor="c-desc">Description</label>
              <textarea
                id="c-desc"
                rows={3}
                maxLength={2000}
                placeholder="Condition notes, accessories included, provenance..."
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
              />
            </div>
          </div>
        </div>

        {/* Section 2: Pricing */}
        <div className="form-section">
          <h3>2. Pricing & Bid Rules</h3>
          <div className="form-grid-3">
            <div className="field">
              <label htmlFor="c-base">Estimated Value / Base Price (₹) *</label>
              <input
                id="c-base"
                type="number"
                min="1"
                step="0.01"
                placeholder="50000"
                value={form.basePrice}
                onChange={(e) => setForm({ ...form, basePrice: e.target.value })}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="c-start-price">Starting Bid Price (₹) *</label>
              <input
                id="c-start-price"
                type="number"
                min="1"
                step="0.01"
                placeholder="10000"
                value={form.startingPrice}
                onChange={(e) => setForm({ ...form, startingPrice: e.target.value })}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="c-inc">Min Bid Increment (₹)</label>
              <input
                id="c-inc"
                type="number"
                min="0"
                step="0.01"
                placeholder="0 for any higher bid"
                value={form.minBidIncrement}
                onChange={(e) => setForm({ ...form, minBidIncrement: e.target.value })}
              />
            </div>
          </div>
        </div>

        {/* Section 3: Auction Timing */}
        <div className="form-section">
          <div className="form-section-head">
            <h3>3. Auction Timing Engine</h3>
            <div className="preset-row">
              {TIMING_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  className="preset-chip"
                  onClick={() => applyPreset(p)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="timing-explainer">
            <Info size={16} className="gold" />
            <p>
              <b>Minimum duration</b> locks the auction open before manual or inactivity closure.{" "}
              <b>Per-bid countdown</b> resets after every accepted bid.{" "}
              <b>Maximum duration</b> is the hard deadline that closes & settles automatically.
            </p>
          </div>

          <div className="form-grid-3">
            <div className="field">
              <label htmlFor="c-min-dur">Min Duration (seconds) *</label>
              <input
                id="c-min-dur"
                type="number"
                min="30"
                max="2592000"
                value={form.minDurationSeconds}
                onChange={(e) => setForm({ ...form, minDurationSeconds: e.target.value })}
                required
              />
              <small className="field-hint">{formatDurationLabel(form.minDurationSeconds)}</small>
            </div>

            <div className="field">
              <label htmlFor="c-max-dur">Max Duration (seconds) *</label>
              <input
                id="c-max-dur"
                type="number"
                min="30"
                max="2592000"
                value={form.maxDurationSeconds}
                onChange={(e) => setForm({ ...form, maxDurationSeconds: e.target.value })}
                required
              />
              <small className="field-hint">{formatDurationLabel(form.maxDurationSeconds)}</small>
            </div>

            <div className="field">
              <label htmlFor="c-bid-dur">Per-Bid Timer (seconds) *</label>
              <input
                id="c-bid-dur"
                type="number"
                min="10"
                max="86400"
                value={form.bidDurationSeconds}
                onChange={(e) => setForm({ ...form, bidDurationSeconds: e.target.value })}
                required
              />
              <small className="field-hint">{formatDurationLabel(form.bidDurationSeconds)} inactivity limit</small>
            </div>
          </div>

          <div className="start-mode-row">
            <label className="radio-pill">
              <input
                type="radio"
                checked={form.startImmediately}
                onChange={() => setForm({ ...form, startImmediately: true })}
              />
              <span>Start Immediately (Go Live Now)</span>
            </label>
            <label className="radio-pill">
              <input
                type="radio"
                checked={!form.startImmediately}
                onChange={() => setForm({ ...form, startImmediately: false })}
              />
              <span>Schedule for Later</span>
            </label>
          </div>

          {!form.startImmediately && (
            <div className="field" style={{ maxWidth: 320, marginTop: 12 }}>
              <label htmlFor="c-start-time">Scheduled Start Date & Time *</label>
              <input
                id="c-start-time"
                type="datetime-local"
                value={form.startTime}
                onChange={(e) => setForm({ ...form, startTime: e.target.value })}
                required
              />
            </div>
          )}
        </div>

        {errorMsg && <div className="form-alert error">{errorMsg}</div>}

        <button type="submit" className="gold-btn" disabled={submitting}>
          {submitting ? "Publishing Lot..." : "Publish Auction"}
          <ArrowUpRight size={17} />
        </button>
      </form>

      {/* Section 4: Live Preview */}
      <aside className="create-preview-panel">
        <div className="preview-sticky">
          <div className="eyebrow">
            <Sparkles size={12} /> LIVE LOT PREVIEW
          </div>
          <div className="auction-card preview-card">
            <div className="product-image">
              <img
                src={getAuctionImage({
                  image_url: form.imageUrl.trim(),
                  category_name: selectedCategoryName,
                })}
                alt="Preview"
              />
              <span className={`status-pill ${form.startImmediately ? "status-active" : "status-scheduled"}`}>
                {form.startImmediately ? "LIVE" : "UPCOMING"}
              </span>
            </div>
            <div className="card-content">
              <div className="card-top-meta">
                <span className="product-category">{selectedCategoryName}</span>
                <span className="seller-tag">@{user?.username}</span>
              </div>
              <h3>{form.productName.trim() || "Your Product Title"}</h3>
              <div className="bid-info">
                <div>
                  <small>STARTING AT</small>
                  <b className="tabular">{formatINR(form.startingPrice || 0)}</b>
                </div>
                <div className="time">
                  <Clock size={14} />
                  <span>{formatDurationLabel(form.maxDurationSeconds)} max</span>
                </div>
              </div>
              <div className="preview-timing-summary">
                <div>
                  <small>Min Lock</small>
                  <b>{formatDurationLabel(form.minDurationSeconds)}</b>
                </div>
                <div>
                  <small>Per-Bid Reset</small>
                  <b>{formatDurationLabel(form.bidDurationSeconds)}</b>
                </div>
                <div>
                  <small>Increment</small>
                  <b>{Number(form.minBidIncrement) > 0 ? formatINR(form.minBidIncrement) : "Any >"}</b>
                </div>
              </div>
            </div>
          </div>
        </div>
      </aside>
    </motion.div>
  );
}

