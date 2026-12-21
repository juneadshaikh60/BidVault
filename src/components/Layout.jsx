import { useState } from "react";
import {
  Gavel,
  LayoutDashboard,
  Compass,
  PlusCircle,
  BookmarkCheck,
  Package,
  Wallet,
  Receipt,
  LogOut,
  Menu,
  X,
  Search,
  Radio,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { formatINR } from "../utils/format";

const NAV_ITEMS = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "explore", label: "Explore Auctions", icon: Compass },
  { id: "create", label: "Create Auction", icon: PlusCircle },
  { id: "my-bids", label: "My Bids", icon: BookmarkCheck },
  { id: "my-auctions", label: "My Auctions", icon: Package },
  { id: "wallet", label: "My Wallet", icon: Wallet },
  { id: "transactions", label: "Transactions", icon: Receipt },
];

export function Layout({
  activePage,
  onNavigate,
  searchQuery,
  onSearchChange,
  connectionState,
  children,
}) {
  const { user, wallet, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleNav = (id) => {
    onNavigate(id);
    setMobileOpen(false);
  };

  const pageTitle =
    NAV_ITEMS.find((n) => n.id === activePage)?.label ||
    (activePage === "room" ? "Live Auction Room" : "BidVault");

  const initials = (user?.username || "U").slice(0, 2).toUpperCase();

  return (
    <div className="app-shell">
      {mobileOpen && (
        <div
          className="drawer-backdrop"
          onClick={() => setMobileOpen(false)}
          aria-hidden="true"
        />
      )}

      <aside className={`sidebar ${mobileOpen ? "open" : ""}`}>
        <div className="brand-row">
          <button
            type="button"
            className="brand"
            onClick={() => handleNav("dashboard")}
          >
            <span className="brand-icon">
              <Gavel size={20} />
            </span>
            <span>
              BID<span className="gold">VAULT</span>
            </span>
          </button>
          <button
            type="button"
            className="drawer-close"
            onClick={() => setMobileOpen(false)}
            aria-label="Close navigation"
          >
            <X size={20} />
          </button>
        </div>

        <div className="side-label">PLATFORM</div>

        <nav className="side-nav">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                className={`side-link ${isActive ? "active" : ""}`}
                onClick={() => handleNav(item.id)}
              >
                <Icon size={18} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="side-bottom">
          <div className="trust">
            <ShieldCheck size={18} />
            <div>
              <b>Escrow Wallet Active</b>
              <small>Atomic bid reservations</small>
            </div>
          </div>

          <div className="profile-card">
            <div className="avatar">{initials}</div>
            <div className="profile-info">
              <b>{user?.username}</b>
              <small>
                Avail: {formatINR(wallet?.available_balance ?? 0)}
              </small>
            </div>
            <button
              type="button"
              className="logout-icon-btn"
              onClick={logout}
              title="Sign out"
              aria-label="Sign out"
            >
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
            >
              <Menu size={22} />
            </button>
            <div className="breadcrumb">
              BidVault <span>/</span> <strong>{pageTitle}</strong>
            </div>
          </div>

          <div className="top-actions">
            <div className="search-box">
              <Search size={16} />
              <input
                type="search"
                placeholder="Search lots, categories..."
                value={searchQuery}
                onChange={(e) => {
                  onSearchChange(e.target.value);
                  if (activePage !== "explore" && e.target.value.trim()) {
                    onNavigate("explore");
                  }
                }}
              />
            </div>

            <div
              className={`sync-pill sync-${connectionState}`}
              title="Real-time auction synchronization status"
            >
              <Radio size={13} />
              <span>
                {connectionState === "live"
                  ? "Live Sync"
                  : connectionState === "polling"
                  ? "Auto Sync"
                  : connectionState === "reconnecting"
                  ? "Polling Fallback"
                  : "Connecting"}
              </span>
            </div>

            <button
              type="button"
              className="wallet-pill"
              onClick={() => handleNav("wallet")}
              title="View personal wallet"
            >
              <Wallet size={15} />
              <span className="tabular">
                {formatINR(wallet?.available_balance ?? 0)}
              </span>
              {Number(wallet?.reserved_balance || 0) > 0 && (
                <small className="reserved-tag">
                  +{formatINR(wallet.reserved_balance)} held
                </small>
              )}
            </button>
          </div>
        </header>

        <main className="page-content">{children}</main>

        <footer className="app-footer">
          <span>© 2026 BIDVAULT 2.0 · SUPABASE REAL-TIME AUCTIONS</span>
          <span className="gold">SIMULATED ACADEMIC WALLET PLATFORM</span>
        </footer>
      </div>
    </div>
  );
}

