import { useState, useEffect, useCallback } from "react";
import { MotionConfig } from "motion/react";
import { AuthProvider, useAuth } from "./context/AuthContext";
import { ToastProvider } from "./context/ToastContext";
import { useServerClock } from "./hooks/useServerClock";
import { useAuctionStream } from "./hooks/useAuctionStream";
import { Layout } from "./components/Layout";
import { AuthPage } from "./pages/AuthPage";
import { DashboardPage } from "./pages/DashboardPage";
import { ExplorePage } from "./pages/ExplorePage";
import { AuctionRoomPage } from "./pages/AuctionRoomPage";
import { CreateAuctionPage } from "./pages/CreateAuctionPage";
import { MyBidsPage } from "./pages/MyBidsPage";
import { MyAuctionsPage } from "./pages/MyAuctionsPage";
import { WalletPage } from "./pages/WalletPage";
import { TransactionsPage } from "./pages/TransactionsPage";
import "./App.css";

function parseHashRoute() {
  const hash = window.location.hash.replace(/^#\/?/, "");
  if (hash.startsWith("auction/")) {
    const id = Number(hash.split("/")[1]);
    if (Number.isInteger(id) && id > 0) {
      return { page: "room", auctionId: id };
    }
  }
  const valid = ["dashboard", "explore", "create", "my-bids", "my-auctions", "wallet", "transactions"];
  if (valid.includes(hash)) {
    return { page: hash, auctionId: null };
  }
  return { page: "dashboard", auctionId: null };
}

function BidVaultShell() {
  const { user, loading, refreshMe } = useAuth();
  const { nowMs, syncServerTime } = useServerClock(500);

  const initial = parseHashRoute();
  const [activePage, setActivePage] = useState(initial.page);
  const [selectedAuctionId, setSelectedAuctionId] = useState(initial.auctionId);
  const [searchQuery, setSearchQuery] = useState("");
  const [streamSignal, setStreamSignal] = useState(0);

  const navigate = useCallback((page, auctionId = null) => {
    setActivePage(page);
    setSelectedAuctionId(auctionId);
    const nextHash = page === "room" && auctionId ? `#auction/${auctionId}` : `#${page}`;
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, []);

  useEffect(() => {
    const onHashChange = () => {
      const parsed = parseHashRoute();
      setActivePage(parsed.page);
      setSelectedAuctionId(parsed.auctionId);
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const { connectionState } = useAuctionStream({
    auctionId: null,
    enabled: Boolean(user && activePage !== "room"),
    fallbackIntervalMs: 6000,
    onEvent: (type, payload) => {
      if (payload?.serverTime) syncServerTime(payload.serverTime);
      if (type !== "heartbeat" && type !== "connected") {
        setStreamSignal((s) => s + 1);
        if (type === "auction_completed") refreshMe();
      }
    },
    onSyncRequired: () => {
      setStreamSignal((s) => s + 1);
    },
  });

  if (loading) {
    return (
      <div className="boot-screen">
        <div className="boot-spinner" />
        <p>Connecting to BidVault...</p>
      </div>
    );
  }

  if (!user) {
    return <AuthPage />;
  }

  const openAuction = (auctionId) => navigate("room", auctionId);

  return (
    <Layout
      activePage={activePage}
      onNavigate={(p) => navigate(p)}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      connectionState={connectionState}
    >
      {activePage === "dashboard" && (
        <DashboardPage
          nowMs={nowMs}
          syncServerTime={syncServerTime}
          onOpenAuction={openAuction}
          onNavigate={(p) => navigate(p)}
          streamSignal={streamSignal}
        />
      )}

      {activePage === "explore" && (
        <ExplorePage
          nowMs={nowMs}
          syncServerTime={syncServerTime}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
          onOpenAuction={openAuction}
          streamSignal={streamSignal}
        />
      )}

      {activePage === "room" && selectedAuctionId && (
        <AuctionRoomPage
          auctionId={selectedAuctionId}
          nowMs={nowMs}
          syncServerTime={syncServerTime}
          onBack={() => navigate("explore")}
        />
      )}

      {activePage === "create" && (
        <CreateAuctionPage onCreated={(newAuctionId) => navigate("room", newAuctionId)} />
      )}

      {activePage === "my-bids" && <MyBidsPage onOpenAuction={openAuction} />}

      {activePage === "my-auctions" && (
        <MyAuctionsPage
          onOpenAuction={openAuction}
          onNavigateCreate={() => navigate("create")}
        />
      )}

      {activePage === "wallet" && <WalletPage onOpenAuction={openAuction} />}

      {activePage === "transactions" && <TransactionsPage onOpenAuction={openAuction} />}
    </Layout>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ToastProvider>
        <AuthProvider>
          <BidVaultShell />
        </AuthProvider>
      </ToastProvider>
    </MotionConfig>
  );
}
