export function formatINR(value) {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return "₹0";
  return `₹${num.toLocaleString("en-IN", {
    minimumFractionDigits: num % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function formatCountdown(ms) {
  if (ms == null || ms <= 0) return "00:00";
  const totalSec = Math.ceil(ms / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;

  const pad = (n) => String(n).padStart(2, "0");
  if (days > 0) return `${days}d ${hours}h ${pad(minutes)}m`;
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  return `${pad(minutes)}:${pad(seconds)}`;
}

export function formatDurationLabel(seconds) {
  const sec = Number(seconds || 0);
  if (sec < 60) return `${sec}s`;
  if (sec < 3600) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return s > 0 ? `${m}m ${s}s` : `${m}m`;
  }
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

export function formatCondition(cond) {
  const map = {
    NEW: "Brand New",
    LIKE_NEW: "Like New",
    GOOD: "Good",
    FAIR: "Fair",
    POOR: "Well Worn",
  };
  return map[cond] || cond || "Good";
}

export function formatCloseReason(reason) {
  const map = {
    MANUAL_SELLER: "Closed by Seller",
    INACTIVITY_TIMEOUT: "Closed via Inactivity Timer",
    MAX_DURATION_REACHED: "Hard Max Duration Reached",
    UNSOLD_TIMEOUT: "Ended Without Bids",
    CANCELLED_BY_SELLER: "Cancelled",
  };
  return map[reason] || reason || "Completed";
}

const FALLBACK_BY_CATEGORY = {
  Electronics: "https://images.unsplash.com/photo-1517336714731-489689fd1ca8?w=900&q=80",
  Mobiles: "https://images.unsplash.com/photo-1511707171634-5f897ff02aa9?w=900&q=80",
  Vehicles: "https://images.unsplash.com/photo-1558981806-ec527fa84c39?w=900&q=80",
  Furniture: "https://images.unsplash.com/photo-1592078615290-033ee584e267?w=900&q=80",
  Collectibles: "https://images.unsplash.com/photo-1579783902614-a3fb3927b6a5?w=900&q=80",
  "Watches & Luxury": "https://images.unsplash.com/photo-1523170335258-f5ed11844a49?w=900&q=80",
};

export function getAuctionImage(item) {
  if (item?.image_url) return item.image_url;
  return FALLBACK_BY_CATEGORY[item?.category_name] || FALLBACK_BY_CATEGORY.Collectibles;
}

export function makeRequestId(prefix = "req") {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

