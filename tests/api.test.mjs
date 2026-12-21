import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import { createApp } from "../backend/app.mjs";
import { hasValidSupabaseConfig } from "../backend/config/env.mjs";

const configured = hasValidSupabaseConfig();
const runIfConfigured = configured ? describe : describe.skip;

describe("BidVault 2.0 Configuration Check", () => {
  it("reports Supabase configuration status cleanly", async () => {
    const app = createApp();
    const res = await request(app).get("/api/health");
    if (configured) {
      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
    } else {
      expect(res.status).toBe(503);
      expect(res.body.configured).toBe(false);
    }
  });
});

runIfConfigured("BidVault 2.0 Full Multi-User Integration Suite", () => {
  const app = createApp();
  const suffix = Date.now().toString(36);
  const sellerName = `t_sell_${suffix}`;
  const bidderAName = `t_bidA_${suffix}`;
  const bidderBName = `t_bidB_${suffix}`;
  const pass = "TestPass#2026";

  const sellerAgent = request.agent(app);
  const bidderAAgent = request.agent(app);
  const bidderBAgent = request.agent(app);

  let sellerCsrf = "";
  let bidderACsrf = "";
  let bidderBCsrf = "";
  let sellerId = 0;
  let bidderAId = 0;
  let categoryId = 1;
  let auction1Id = 0;
  let auction2Id = 0;
  let scheduledAuctionId = 0;

  beforeAll(async () => {
    const catRes = await request(app).get("/api/categories");
    expect(catRes.status).toBe(200);
    categoryId = catRes.body.categories[0].category_id;
  });

  it("1-7. Registration, duplicate rejection, login, invalid password, session & logout, ownership checks", async () => {
    // Register seller
    const rSell = await sellerAgent
      .post("/api/auth/register")
      .send({ username: sellerName, password: pass, initialBalance: 10000 });
    expect(rSell.status).toBe(201);
    sellerCsrf = rSell.body.csrfToken;
    sellerId = rSell.body.user.user_id;

    // Duplicate registration rejected
    const rDup = await request(app)
      .post("/api/auth/register")
      .send({ username: sellerName, password: pass, initialBalance: 5000 });
    expect(rDup.status).toBe(409);

    // Register bidder A (₹10,000) & bidder B (₹20,000)
    const rA = await bidderAAgent
      .post("/api/auth/register")
      .send({ username: bidderAName, password: pass, initialBalance: 10000 });
    expect(rA.status).toBe(201);
    bidderACsrf = rA.body.csrfToken;
    bidderAId = rA.body.user.user_id;

    const rB = await bidderBAgent
      .post("/api/auth/register")
      .send({ username: bidderBName, password: pass, initialBalance: 20000 });
    expect(rB.status).toBe(201);
    bidderBCsrf = rB.body.csrfToken;

    // Invalid password rejected
    const badLogin = await request(app)
      .post("/api/auth/login")
      .send({ username: bidderAName, password: "WrongPassword!" });
    expect(badLogin.status).toBe(401);

    // Session persistence
    const meA = await bidderAAgent.get("/api/auth/me");
    expect(meA.status).toBe(200);
    expect(meA.body.user.username).toBe(bidderAName);

    // Unauthorized access to another user's records rejected
    const forbidden = await bidderAAgent.get(`/api/users/${sellerId}/bids`);
    expect(forbidden.status).toBe(403);

    // Logout & re-login
    const logoutRes = await bidderAAgent
      .post("/api/auth/logout")
      .set("x-csrf-token", bidderACsrf);
    expect(logoutRes.status).toBe(200);

    const afterLogout = await bidderAAgent.get("/api/auth/me");
    expect(afterLogout.status).toBe(401);

    const loginA = await bidderAAgent
      .post("/api/auth/login")
      .send({ username: bidderAName, password: pass });
    expect(loginA.status).toBe(200);
    bidderACsrf = loginA.body.csrfToken;
  });

  it("8-10. Wallet initialization, modification & negative balance rejection", async () => {
    const wGet = await bidderAAgent.get("/api/wallet");
    expect(wGet.status).toBe(200);
    expect(wGet.body.wallet.total_balance).toBe(10000);

    const wNeg = await bidderAAgent
      .patch("/api/wallet")
      .set("x-csrf-token", bidderACsrf)
      .send({ mode: "SET_BALANCE", amount: -500 });
    expect(wNeg.status).toBe(400);

    const wDep = await bidderAAgent
      .patch("/api/wallet")
      .set("x-csrf-token", bidderACsrf)
      .send({ mode: "DEPOSIT", amount: 500 });
    expect(wDep.status).toBe(200);
    expect(wDep.body.wallet.total_balance).toBe(10500);

    const wSet = await bidderAAgent
      .patch("/api/wallet")
      .set("x-csrf-token", bidderACsrf)
      .send({ mode: "SET_BALANCE", amount: 10000 });
    expect(wSet.status).toBe(200);
    expect(wSet.body.wallet.available_balance).toBe(10000);
  });

  it("11-14. Auction creation (immediate & scheduled) and manual start", async () => {
    const c1 = await sellerAgent
      .post("/api/auctions")
      .set("x-csrf-token", sellerCsrf)
      .send({
        categoryId,
        productName: `Test Watch ${suffix}`,
        condition: "NEW",
        basePrice: 8000,
        startingPrice: 4000,
        minBidIncrement: 500,
        minDurationSeconds: 120,
        maxDurationSeconds: 600,
        bidDurationSeconds: 30,
        startImmediately: true,
      });
    expect(c1.status).toBe(201);
    auction1Id = c1.body.auctionId;

    const c2 = await sellerAgent
      .post("/api/auctions")
      .set("x-csrf-token", sellerCsrf)
      .send({
        categoryId,
        productName: `Test Camera ${suffix}`,
        condition: "LIKE_NEW",
        basePrice: 9000,
        startingPrice: 3000,
        minBidIncrement: 500,
        minDurationSeconds: 120,
        maxDurationSeconds: 600,
        bidDurationSeconds: 30,
        startImmediately: true,
      });
    expect(c2.status).toBe(201);
    auction2Id = c2.body.auctionId;

    const future = new Date(Date.now() + 3600 * 1000).toISOString();
    const cSched = await sellerAgent
      .post("/api/auctions")
      .set("x-csrf-token", sellerCsrf)
      .send({
        categoryId,
        productName: `Scheduled Lot ${suffix}`,
        condition: "GOOD",
        basePrice: 5000,
        startingPrice: 2000,
        minDurationSeconds: 60,
        maxDurationSeconds: 300,
        bidDurationSeconds: 20,
        startImmediately: false,
        startTime: future,
      });
    expect(cSched.status).toBe(201);
    expect(cSched.body.auctionStatus).toBe("SCHEDULED");
    scheduledAuctionId = cSched.body.auctionId;

    // Bid on scheduled auction rejected
    const bidSched = await bidderAAgent
      .post("/api/bids")
      .set("x-csrf-token", bidderACsrf)
      .send({ auctionId: scheduledAuctionId, bidAmount: 2500, requestId: `r-sched-${suffix}` });
    expect(bidSched.status).toBe(409);

    // Seller starts scheduled auction
    const startRes = await sellerAgent
      .post(`/api/auctions/${scheduledAuctionId}/start`)
      .set("x-csrf-token", sellerCsrf);
    expect(startRes.status).toBe(200);
    expect(startRes.body.auction_status).toBe("ACTIVE");
  });

  it("15-26. Bidding rules, reservations, consecutive self-bid, outbid release, duplicate & concurrency, premature close", async () => {
    // Seller self-bidding rejected
    const selfBid = await sellerAgent
      .post("/api/bids")
      .set("x-csrf-token", sellerCsrf)
      .send({ auctionId: auction1Id, bidAmount: 5000, requestId: `r-self-${suffix}` });
    expect(selfBid.status).toBe(403);

    // Bidder A bids ₹6,000 on Auction 1 -> reserved 6,000, available 4,000
    const bidA1 = await bidderAAgent
      .post("/api/bids")
      .set("x-csrf-token", bidderACsrf)
      .send({ auctionId: auction1Id, bidAmount: 6000, requestId: `r-a1-${suffix}` });
    expect(bidA1.status).toBe(201);
    expect(bidA1.body.wallet.reserved_balance).toBe(6000);
    expect(bidA1.body.wallet.available_balance).toBe(4000);

    // Duplicate requestId rejected
    const dupReq = await bidderAAgent
      .post("/api/bids")
      .set("x-csrf-token", bidderACsrf)
      .send({ auctionId: auction1Id, bidAmount: 6500, requestId: `r-a1-${suffix}` });
    expect(dupReq.status).toBe(409);

    // Consecutive self-bidding rejected
    const consec = await bidderAAgent
      .post("/api/bids")
      .set("x-csrf-token", bidderACsrf)
      .send({ auctionId: auction1Id, bidAmount: 6500, requestId: `r-consec-${suffix}` });
    expect(consec.status).toBe(409);
    expect(consec.body.message).toContain("already the highest bidder");

    // Multi-auction insufficient available balance rejected (A has 4,000 available, tries 5,000 on Auction 2)
    const overAvail = await bidderAAgent
      .post("/api/bids")
      .set("x-csrf-token", bidderACsrf)
      .send({ auctionId: auction2Id, bidAmount: 5000, requestId: `r-over-${suffix}` });
    expect(overAvail.status).toBe(422);

    // Wallet reduction below reserved 6,000 rejected
    const belowRes = await bidderAAgent
      .patch("/api/wallet")
      .set("x-csrf-token", bidderACsrf)
      .send({ mode: "SET_BALANCE", amount: 5000 });
    expect(belowRes.status).toBe(409);

    // Bidder B outbids A on Auction 1 with ₹7,000 -> A's ₹6,000 released!
    const bidB1 = await bidderBAgent
      .post("/api/bids")
      .set("x-csrf-token", bidderBCsrf)
      .send({ auctionId: auction1Id, bidAmount: 7000, requestId: `r-b1-${suffix}` });
    expect(bidB1.status).toBe(201);

    const wAAfterOutbid = await bidderAAgent.get("/api/wallet");
    expect(wAAfterOutbid.body.wallet.reserved_balance).toBe(0);
    expect(wAAfterOutbid.body.wallet.available_balance).toBe(10000);

    // Now Bidder A can bid again on Auction 1 (₹7,500)
    const bidA2 = await bidderAAgent
      .post("/api/bids")
      .set("x-csrf-token", bidderACsrf)
      .send({ auctionId: auction1Id, bidAmount: 7500, requestId: `r-a2-${suffix}` });
    expect(bidA2.status).toBe(201);

    // Concurrent bids on Auction 2 at same amount: only one can win
    const [concA, concB] = await Promise.all([
      bidderAAgent
        .post("/api/bids")
        .set("x-csrf-token", bidderACsrf)
        .send({ auctionId: auction2Id, bidAmount: 3500, requestId: `r-cA-${suffix}` }),
      bidderBAgent
        .post("/api/bids")
        .set("x-csrf-token", bidderBCsrf)
        .send({ auctionId: auction2Id, bidAmount: 3500, requestId: `r-cB-${suffix}` }),
    ]);
    const statuses = [concA.status, concB.status].sort();
    expect(statuses).toEqual([201, 422]);

    // Manual closure before minimum duration rejected
    const earlyEnd = await sellerAgent
      .post(`/api/auctions/${auction1Id}/end`)
      .set("x-csrf-token", sellerCsrf);
    expect(earlyEnd.status).toBe(409);

    // Verify rejected attempts persisted in bidder A's audit log
    const myBids = await bidderAAgent.get("/api/me/bids");
    expect(myBids.status).toBe(200);
    expect(myBids.body.rejectedAttempts.length).toBeGreaterThanOrEqual(2);
    expect(bidderAId).toBeGreaterThan(0);
  });
});

