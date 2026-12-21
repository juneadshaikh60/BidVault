# BidVault 2.0 Deployment Guide

BidVault 2.0 deploys directly on **Vercel (free Hobby plan)** with **zero separate backend hosting needed**, powered by Vercel Serverless Functions ([api/index.mjs](api/index.mjs)) + **Supabase PostgreSQL**.

## 1. Supabase Database (Already Provisioned)

- Project: `BidVault` (`djgqenaxcbzyomdyuqxc`, `ap-south-1`).
- Migrations applied: `supabase/migrations/202612210001` through `0005`.
- Background scheduler: `pg_cron` job `bidvault_refresh_auction_statuses` runs every **10 seconds** directly inside Supabase PostgreSQL, closing expired auctions even when no browsers or serverless containers are active.

## 2. One-Project Vercel Deployment (No Separate Backend Server Needed)

1. Go to [Vercel](https://vercel.com/new) and import **`juneadshaikh60/BidVault`**.
2. Keep the detected settings (configured in [vercel.json](vercel.json)):
   - **Framework Preset**: `Vite`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
   - `/api/*` automatically routes to the Express serverless entrypoint [api/index.mjs](api/index.mjs) on the exact same origin (no CORS issues, same-origin HttpOnly cookies work natively).
3. Add these **Environment Variables** in Vercel Project Settings → **Environment Variables**:
   - `SUPABASE_URL` = `https://djgqenaxcbzyomdyuqxc.supabase.co`
   - `SUPABASE_PUBLISHABLE_KEY` = `sb_publishable_uLwvJbQxdlWftgvciYWV9Q_qdRNqAF5`
   - `SUPABASE_SERVICE_ROLE_KEY` = *(your Supabase Secret `sb_secret_...` or `service_role` key)*
   - `SESSION_SECRET` = *(a 64-char random hex string)*
   - **Important**: Do **NOT** set `VITE_API_URL` on Vercel (leave it unset so the frontend uses same-origin `/api`).
4. Click **Deploy**.
   - On Vercel, `/api/stream` automatically negotiates into fast `2.5s` authoritative polling (`Auto Sync`), while `pg_cron` handles background auction closing in Supabase.

## 3. Alternative: Single-Service Persistent Node on Render

If you prefer persistent SSE streams instead of serverless polling, deploy with [render.yaml](render.yaml) on Render (`npm ci && npm run build`, `npm start`) with the same environment variables plus `FRONTEND_URL`.
