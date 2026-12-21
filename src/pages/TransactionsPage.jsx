import { useState, useEffect } from "react";
import { motion } from "motion/react";
import { Receipt, ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { apiFetch } from "../services/api";
import { formatINR } from "../utils/format";

export function TransactionsPage({ onOpenAuction }) {
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    apiFetch("/me/transactions")
      .then((res) => setTransactions(res.transactions || []))
      .catch((err) => setErrorMsg(err.message))
      .finally(() => setLoading(false));
  }, []);

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      className="activity-stack"
    >
      <div className="section-heading">
        <div>
          <div className="eyebrow">SETTLED TRADES</div>
          <h2>Transactions</h2>
          <p>Verified auction settlements across your purchases and sales.</p>
        </div>
      </div>

      {errorMsg && <div className="form-alert error">{errorMsg}</div>}

      {loading ? (
        <div className="skeleton-card" />
      ) : transactions.length === 0 ? (
        <div className="empty-box">
          <Receipt size={24} className="gold" />
          <p>No completed auction transactions yet.</p>
        </div>
      ) : (
        <div className="panel-card">
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>TX ID</th>
                  <th>Product</th>
                  <th>Role</th>
                  <th>Buyer</th>
                  <th>Seller</th>
                  <th>Final Amount</th>
                  <th>Method & Ref</th>
                  <th>Status</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((tx) => (
                  <tr
                    key={tx.transaction_id}
                    className="clickable-row"
                    onClick={() => onOpenAuction(tx.auction_id)}
                  >
                    <td className="tabular">#{tx.transaction_id}</td>
                    <td>
                      <strong>{tx.product_name}</strong>
                    </td>
                    <td>
                      <span className={`mini-badge ${tx.role === "SELLER" ? "badge-winning" : "badge-outbid"}`}>
                        {tx.role === "SELLER" ? <ArrowDownLeft size={11} /> : <ArrowUpRight size={11} />}{" "}
                        {tx.role}
                      </span>
                    </td>
                    <td>@{tx.buyer_username}</td>
                    <td>@{tx.seller_username}</td>
                    <td className={`tabular ${tx.role === "SELLER" ? "text-green" : "gold"}`}>
                      {tx.role === "SELLER" ? "+" : "-"}
                      {formatINR(tx.final_amount)}
                    </td>
                    <td>
                      <small>
                        {tx.payment_method} · {tx.transaction_reference || "—"}
                      </small>
                    </td>
                    <td>
                      <span className="mini-badge badge-completed">{tx.transaction_status}</span>
                    </td>
                    <td className="muted">{new Date(tx.transaction_date).toLocaleString("en-IN")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </motion.div>
  );
}

