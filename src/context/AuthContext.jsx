import { createContext, useContext, useState, useEffect, useCallback } from "react";
import { apiFetch, setCsrfToken } from "../services/api";

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [wallet, setWallet] = useState(null);
  const [loading, setLoading] = useState(true);

  const refreshMe = useCallback(async () => {
    try {
      const data = await apiFetch("/auth/me");
      setCsrfToken(data.csrfToken);
      setUser(data.user);
      setWallet(data.wallet);
      return data;
    } catch {
      setCsrfToken(null);
      setUser(null);
      setWallet(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  const login = async (username, password) => {
    const data = await apiFetch("/auth/login", {
      method: "POST",
      body: { username, password },
    });
    setCsrfToken(data.csrfToken);
    setUser(data.user);
    setWallet(data.wallet);
    return data;
  };

  const register = async (username, password, initialBalance) => {
    const data = await apiFetch("/auth/register", {
      method: "POST",
      body: { username, password, initialBalance },
    });
    setCsrfToken(data.csrfToken);
    setUser(data.user);
    setWallet(data.wallet);
    return data;
  };

  const logout = async () => {
    try {
      await apiFetch("/auth/logout", { method: "POST" });
    } finally {
      setCsrfToken(null);
      setUser(null);
      setWallet(null);
    }
  };

  const updateWalletState = useCallback((nextWallet) => {
    if (nextWallet) setWallet(nextWallet);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        wallet,
        loading,
        login,
        register,
        logout,
        refreshMe,
        updateWalletState,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

