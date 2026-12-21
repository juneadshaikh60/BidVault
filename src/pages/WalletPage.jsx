import { useState, useEffect, useCallback } from "react";
import { motion } from "motion/react";
import { Wallet, Lock, ArrowDownLeft, ArrowUpRight, Info, ShieldCheck } from "lucide-react";
import { apiFetch } from "../services/api";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";
import { formatINR, makeRequestId } from "../utils/format";

export function WalletPage({ onOpenAuction }) {
  const { updateWalletState } = useAuth();
  const { pushToast } = useToast();

  const [walletData, setWalletData] = useState(null);
  const [reservations, setReservations] = useState([]);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);

  const [mode, setMode] = useState("DEPOSIT");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const loadWallet = useCallback(async () => {
    try {
      const [wRes, hRes] = await Promise.all([apiFetch("/wallet"), apiFetch("/wallet/history?limit=100")]);
      setWalletData(wRes.wallet);
      setReservations(wRes.activeReservations || []);
      setHistory(hRes.history || []);
      updateWalletState(wRes.wallet);
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setLoading(false);
    }
  }, [updateWalletState]);

  useEffect(() => {
    loadWallet();
  }, [loadWallet]);

  const handleUpdate = async (e) => {
    e.preventDefault();
    setErrorMsg("");
    const num = Number(amount);
    if (!Number.isFinite(num) || (mode !== "SET_BALANCE" && num <= 0) || num < 0) {
      setErrorMsg("Enter a valid non-negative amount.");
      return;
    }

    try {
      setSubmitting(true);
      const res = await apiFetch("/wallet", {
        method: "PATCH",
        body: {
          mode,
          amount: num,
          description: note.trim() || undefined,
          idempotencyKey: makeRequestId("wallet"),
        },
      });
      setWalletData(res.wallet);
      updateWalletState(res.wallet);
      setAmount("");
      setNote("");
      pushToast({
        type: "success",
        title: "Wallet Updated",
        message: `Available balance is now ${formatINR(res.wallet.available_balance)}.`,
      });
      await loadWallet();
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
      className="wallet-stack"
    >
      <div className="section-heading">
        <div>
          <div className="eyebrow">SIMULATED ESCROW WALLET</div>
          <h2>My Wallet</h2>
          <p>Manage your simulated auction funds, active bid holds, and settlement history.</p>
        </div>
      </div>

      {/* Wallet KPI Summary */}
      <section className="stats-grid">
        <div className="stat-card">
          <div className="stat-head">
            <span>TOTAL BALANCE</span>
            <Wallet size={16} className="gold" />
          </div>
          <b className="tabular">{loading ? "—" : formatINR(walletData?.total_balance ?? 0)}</b>
          <small>Simulated total funds</small>
        </div>

        <div className="stat-card">
          <div className="stat-head">
            <span>AVAILABLE TO BID</span>
            <ShieldCheck size={16} className="text-green" />
          </div>
          <b className="tabular text-green">
            {loading ? "—" : formatINR(walletData?.available_balance ?? 0)}
          </b>
          <small>Total minus reserved holds</small>
        </div>

        <div className="stat-card">
          <div className="stat-head">
            <span>RESERVED IN AUCTIONS</span>
            <Lock size={16} className="gold" />
          </div>
          <b className="tabular gold">
            {loading ? "—" : formatINR(walletData?.reserved_balance ?? 0)}
          </b>
          <small>{reservations.length} active winning hold(s)</small>
        </div>

        <div className="stat-card">
          <div className="stat-head">
            <span>SPENT / EARNED</span>
            <ArrowUpRight size={16} className="gold" />
          </div>
          <b className="tabular">{loading ? "—" : formatINR(walletData?.total_earned ?? 0)}</b>
          <small>Spent: {formatINR(walletData?.total_spent ?? 0)}</small>
        </div>
      </section>

      <div className="wallet-split">
        {/* Adjust Balance Form */}
        <form className="panel-card" onSubmit={handleUpdate}>
          <h3>Modify Wallet Balance</h3>
          <p className="panel-sub">
            Simulated academic project wallet. You cannot reduce your total balance below active reservations.
          </p>

          <div className="mode-pills">
            {[
              { id: "DEPOSIT", label: "Add Funds" },
              { id: "WITHDRAW", label: "Withdraw" },
              { id: "SET_BALANCE", label: "Set Exact Balance" },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                className={`mode-pill ${mode === m.id ? "active" : ""}`}
                onClick={() => setMode(m.id)}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="field">
            <label htmlFor="w-amount">
              {mode === "SET_BALANCE" ? "New Total Balance (₹)" : "Amount (₹)"}
            </label>
            <input
              id="w-amount"
              type="number"
              min={mode === "SET_BALANCE" ? "0" : "0.01"}
              step="0.01"
              placeholder="e.g. 5000"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="w-note">Note (Optional)</label>
            <input
              id="w-note"
              type="text"
              maxLength={120}
              placeholder="e.g. Top-up for electronics auction"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </div>

          {errorMsg && <div className="form-alert error">{errorMsg}</div>}

          <button type="submit" className="gold-btn" disabled={submitting}>
            {submitting ? "Updating..." : "Confirm Wallet Update"}
          </button>
        </form>

        {/* Active Reservations */}
        <div className="panel-card">
          <h3>Active Bid Reservations</h3>
          <div className="timing-explainer">
            <Info size={16} className="gold" />
            <p>
              Reserved funds back your current highest bids so the same balance cannot be double-spent
              across auctions. Reservations release automatically if another user outbids you.
            </p>
          </div>

          {reservations.length === 0 ? (
            <p className="muted-empty">No funds currently reserved in live auctions.</p>
          ) : (
            <div className="compact-list">
              {reservations.map((r) => (
                <button
                  key={r.reservation_id}
                  type="button"
                  className="compact-row"
                  onClick={() => onOpenAuction(r.auction_id)}
                >
                  <div>
                    <strong>{r.product_name}</strong>
                    <small>Auction #{r.auction_id} · Held since {new Date(r.created_at).toLocaleTimeString("en-IN")}</small>
                  </div>
                  <div className="compact-right">
                    <b className="tabular gold">{formatINR(r.amount)}</b>
                    <span className="mini-badge badge-winning">RESERVED</span>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Wallet Ledger History */}
      <div className="panel-card">
        <h3>Wallet Ledger & Adjustment History</h3>
        {history.length === 0 ? (
          <p className="muted-empty">No wallet movements recorded yet.</p>
        ) : (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Event</th>
                  <th>Description</th>
                  <th>Amount</th>
                  <th>Balance After</th>
                  <th>Available After</th>
                  <th>Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {history.map((tx) => {
                  const isCredit = ["INITIAL_DEPOSIT", "DEPOSIT", "RESERVATION_RELEASE", "SALE_EARNING"].includes(
                    tx.tx_type
                  );
                  return (
                    <tr key={tx.wallet_tx_id}>
                      <td>
                        <span className={`mini-badge tx-${tx.tx_type.toLowerCase()}`}>
                          {tx.tx_type.replace(/_/g, " ")}
                        </span>
                      </td>
                      <td>{tx.description}</td>
                      <td className={`tabular ${isCredit ? "text-green" : "gold"}`}>
                        {isCredit ? <ArrowDownLeft size={13} /> : <ArrowUpRight size={13} />}{" "}
                        {formatINR(tx.amount)}
                      </td>
                      <td className="tabular">{formatINR(tx.balance_after)}</td>
                      <td className="tabular">{formatINR(tx.available_after)}</td>
                      <td className="muted">{new Date(tx.created_at).toLocaleString("en-IN")}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </motion.div>
  );
}

