const rawBase = import.meta.env.VITE_API_URL || "/api";
export const API_BASE = rawBase.replace(/\/+$/, "");

let csrfTokenStore = null;

export function setCsrfToken(token) {
  csrfTokenStore = token || null;
}

export async function apiFetch(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const headers = {
    ...(options.body ? { "Content-Type": "application/json" } : {}),
    ...(options.headers || {}),
  };

  if (!["GET", "HEAD", "OPTIONS"].includes(method) && csrfTokenStore) {
    headers["x-csrf-token"] = csrfTokenStore;
  }

  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    method,
    headers,
    credentials: "include",
    body:
      options.body && typeof options.body !== "string"
        ? JSON.stringify(options.body)
        : options.body,
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok || data.success === false) {
    const error = new Error(data.message || data.error || `Request failed (${response.status})`);
    error.status = response.status;
    error.code = data.code || "REQUEST_ERROR";
    error.payload = data;
    throw error;
  }

  return data;
}

