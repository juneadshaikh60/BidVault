import { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Gavel, Eye, EyeOff, ArrowRight, ShieldCheck, Wallet, Sparkles } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useToast } from "../context/ToastContext";

export function AuthPage() {
  const { login, register } = useAuth();
  const { pushToast } = useToast();

  const [mode, setMode] = useState("login"); // 'login' | 'register'
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [initialBalance, setInitialBalance] = useState("25000");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setErrorMsg("");
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg("");

    const cleanUser = username.trim();
    if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(cleanUser)) {
      setErrorMsg("User ID must be 3–32 characters (letters, numbers, _, ., -).");
      return;
    }
    if (password.length < 6) {
      setErrorMsg("Password must be at least 6 characters.");
      return;
    }

    if (mode === "register") {
      const bal = Number(initialBalance);
      if (!Number.isFinite(bal) || bal < 0) {
        setErrorMsg("Initial wallet balance must be ₹0 or greater.");
        return;
      }
    }

    try {
      setSubmitting(true);
      if (mode === "login") {
        await login(cleanUser, password);
        pushToast({
          type: "success",
          title: `Welcome back, ${cleanUser}`,
          message: "Your live auction session is active.",
        });
      } else {
        await register(cleanUser, password, Number(initialBalance));
        pushToast({
          type: "success",
          title: `Account created for ${cleanUser}`,
          message: "Your personal simulated wallet is ready.",
        });
      }
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      setSubmitting(false);
    }
  };

  const fillDemo = (demoUser) => {
    setMode("login");
    setUsername(demoUser);
    setPassword("DemoPass#2026");
    setErrorMsg("");
  };

  return (
    <div className="auth-shell">
      <div className="auth-showcase">
        <div className="brand auth-brand">
          <span className="brand-icon">
            <Gavel size={22} />
          </span>
          <span>
            BID<span className="gold">VAULT</span>
          </span>
        </div>

        <div className="auth-hero">
          <div className="eyebrow">
            <span /> REAL-TIME MULTI-USER AUCTIONS
          </div>
          <h1>
            Precision Bidding. <span className="gold">Instant Settlement.</span>
          </h1>
          <p>
            Host live timed auctions, compete across devices with synchronized per-bid countdowns,
            and manage atomic escrow wallet reservations.
          </p>

          <div className="auth-highlights">
            <div className="auth-highlight-card">
              <ShieldCheck size={18} className="gold" />
              <div>
                <b>Atomic Wallet Escrow</b>
                <small>Funds reserve on winning bids and release the instant you are outbid.</small>
              </div>
            </div>
            <div className="auth-highlight-card">
              <Wallet size={18} className="gold" />
              <div>
                <b>Zero-Friction Setup</b>
                <small>Register with just a User ID, password, and starting simulated balance.</small>
              </div>
            </div>
          </div>
        </div>

        <div className="demo-quick-panel">
          <div className="demo-quick-header">
            <Sparkles size={14} className="gold" />
            <span>Try Seeded Demo Accounts (Password: <code>DemoPass#2026</code>)</span>
          </div>
          <div className="demo-chip-row">
            {["demo_aarav", "demo_meera", "demo_rohan"].map((u) => (
              <button
                key={u}
                type="button"
                className="demo-chip"
                onClick={() => fillDemo(u)}
              >
                {u}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="auth-panel-wrap">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="auth-card"
        >
          <div className="auth-tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={mode === "login"}
              className={mode === "login" ? "auth-tab active" : "auth-tab"}
              onClick={() => switchMode("login")}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === "register"}
              className={mode === "register" ? "auth-tab active" : "auth-tab"}
              onClick={() => switchMode("register")}
            >
              Create Account
            </button>
          </div>

          <AnimatePresence mode="wait">
            <motion.form
              key={mode}
              initial={{ opacity: 0, x: mode === "login" ? -10 : 10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: mode === "login" ? 10 : -10 }}
              transition={{ duration: 0.18 }}
              onSubmit={handleSubmit}
              className="auth-form"
            >
              <h2>{mode === "login" ? "Sign in to BidVault" : "Register your BidVault ID"}</h2>
              <p className="auth-subtitle">
                {mode === "login"
                  ? "Enter your User ID and password to enter live auction rooms."
                  : "No email or phone required—just pick a User ID, password, and simulated wallet."}
              </p>

              <div className="field">
                <label htmlFor="auth-username">User ID</label>
                <input
                  id="auth-username"
                  type="text"
                  autoComplete="username"
                  placeholder="e.g. vikram_99"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="auth-password">Password</label>
                <div className="password-input-wrap">
                  <input
                    id="auth-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    placeholder="Minimum 6 characters"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="eye-btn"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                  >
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </div>
              </div>

              {mode === "register" && (
                <div className="field">
                  <label htmlFor="auth-balance">Initial Wallet Balance (₹)</label>
                  <input
                    id="auth-balance"
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="e.g. 25000"
                    value={initialBalance}
                    onChange={(e) => setInitialBalance(e.target.value)}
                    required
                  />
                  <small className="field-hint">
                    Simulated academic auction balance for bidding across lots.
                  </small>
                </div>
              )}

              {errorMsg && (
                <div className="form-alert error" role="alert">
                  {errorMsg}
                </div>
              )}

              <button type="submit" className="gold-btn auth-submit" disabled={submitting}>
                {submitting
                  ? mode === "login"
                    ? "Signing in..."
                    : "Creating account..."
                  : mode === "login"
                  ? "Sign In"
                  : "Create Account & Enter"}
                <ArrowRight size={17} />
              </button>
            </motion.form>
          </AnimatePresence>
        </motion.div>
      </div>
    </div>
  );
}

