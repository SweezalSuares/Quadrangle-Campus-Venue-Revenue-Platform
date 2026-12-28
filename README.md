# Quadrangle — Smart Campus Venue & Revenue Platform

A full MERN-stack implementation of the **Smart Campus Infrastructure & Resource
Monetization** brief: universities have empty venues during off-peak hours and a
manual booking process for clubs. Quadrangle turns that into a managed
marketplace — AI-priced by real demand, cleared of double-bookings automatically,
open to clubs and outside partners, with a manager/finance view of revenue.

**Stack:** Node.js + Express (REST API) · MongoDB + Mongoose · vanilla HTML/CSS/JS
frontend (native ES modules, no build step) · JWT auth · Chart.js · `qrcode` for
payment QR codes.

```
User → HTML/CSS/JS frontend → Express REST API → MongoDB
                                     ↓
                     AI service (dynamic pricing, conflict
                     detection, demand labels, slot suggestions)
```

---

## 1. Project structure

```
quadrangle/
├── server/                    Node + Express + MongoDB API
│   ├── src/
│   │   ├── config/db.js           Mongo connection
│   │   ├── models/                Mongoose schemas (User, Venue, Booking, Notification, PricingRule)
│   │   ├── middleware/            JWT auth guard, role guard, error handler
│   │   ├── services/
│   │   │   ├── pricing.service.js     Pure AI logic: dynamic pricing, demand, conflicts, slot suggestions
│   │   │   └── qrcode.service.js      Builds the UPI-style payment QR code
│   │   ├── controllers/           One file per resource
│   │   ├── routes/                One file per resource, mounted under /api/*
│   │   ├── seed/seed.js           Clears venue/booking data and ensures the campus admin
│   │   └── index.js               App entry point — also serves the frontend statically
│   ├── test/pricing.test.js   Plain-Node assertion tests for the AI logic (no DB needed)
│   ├── package.json
│   └── .env.example
└── client/                    Static frontend served by the same Express app
    ├── index.html
    ├── css/styles.css
    └── js/
        ├── api.js              fetch wrapper (attaches JWT, parses errors)
        ├── state.js            session + nav config
        ├── router.js           swaps #main content between views
        ├── ui.js                small render helpers (toast, modal, money/date formatting)
        ├── main.js              entry point, wires auth + router together
        └── views/                one module per screen (dashboard, venues, bookings, revenue, notifications, users, pricing)
```

Both are **one app on one port** — `server/src/index.js` mounts the API under
`/api/*` and serves `client/` as static files, so you don't need a separate
frontend server or CORS setup for local use.

---

## 2. Setup

### Prerequisites
- Node.js 20.19+
- MongoDB is **optional** — Quadrangle uses the same 3-tier connection fallback as QuickCrave:
  1. **Configured URI:** connects to `MONGO_URI` (or `MONGODB_URI`) if set and reachable.
  2. **Local MongoDB:** tries `mongodb://127.0.0.1:27017/quadrangle` if running locally.
  3. **Embedded MongoDB:** automatically starts `mongodb-memory-server` with atomic snapshot persistence (`server/data/quadrangle-store.json`) and seeds the campus admin when empty.

### Install & configure

```bash
cd server
npm install
cp .env.example .env
```

Edit `.env`:

```
PORT=5000
MONGO_URI=mongodb://127.0.0.1:27017/quadrangle
JWT_SECRET=replace_this_with_a_long_random_secret
JWT_EXPIRES_IN=7d
CLIENT_ORIGIN=http://localhost:5000
BREVO_API_KEY=your_brevo_api_key
BREVO_SENDER_EMAIL=verified-sender@example.com
BREVO_SENDER_NAME=Quadrangle
```

Configure the Brevo API key and a verified sender address to deliver registration
verification and password reset emails. Registration remains pending until the
recipient verifies the email address. Verification links expire after 24 hours;
password reset links expire after one hour. Public registration is limited to
external clients and student clubs; manager and admin accounts are not
self-service roles.

If `MONGO_URI` / `MONGODB_URI` is unset or unreachable, the app falls back to
local MongoDB (`127.0.0.1:27017/quadrangle`) and then to an embedded
`mongodb-memory-server` instance synced with `server/data/quadrangle-store.json`.
If you point to a real MongoDB instance, data is stored directly there without
writing local snapshot files.

### Deploy on Render

1. Create a **Web Service** for this repository and set its root directory to
   `server`, build command to `npm install`, and start command to `npm start`.
2. In the service's **Environment** settings, add `NODE_ENV=production`, a
   strong random `JWT_SECRET`, `BREVO_API_KEY`, and `BREVO_SENDER_EMAIL`.
   Render's public service URL is used automatically for email links; set
   `CLIENT_ORIGIN` only when using a custom domain.
3. `MONGO_URI` (or `MONGODB_URI`) is **optional**:
   - If you provide a reachable MongoDB URI, Quadrangle connects to it directly.
   - If `MONGO_URI` is unset or unreachable, Quadrangle automatically falls back
     to embedded `mongodb-memory-server` (with snapshot persistence to
     `server/data/quadrangle-store.json`) and seeds the campus admin on first
     boot. Legacy manager, club, and external demo accounts are removed at
     startup. Note that Render's default filesystem is ephemeral across redeploys;
     attach a Render Persistent Disk mounted at `/opt/render/project/src/server/data`
     (or configure an external `MONGO_URI`) if you need embedded data to persist
     across redeploys.
4. Save the environment changes and deploy. Check the Render logs for
   `[db] connected` and `db mode:` on `/api/health`; connection URIs are
   intentionally redacted and never logged. Never commit `.env`, `data/`, or
   credentials to source control.

### Seed demo data

```bash
npm run seed
```

This clears venues, bookings (all statuses) and notifications while preserving
other users and existing pricing rules. Legacy demo manager, club, and external
accounts are removed. A default pricing-rules document and the campus admin
below are created only when missing. Add your own venues after running the seed
command. The listed password applies only if the campus admin account is newly
created; an existing account's password is unchanged.

| Role        | Email                    | Password |
|-------------|--------------------------|----------|
| Campus Admin | admin@christuniversity.in | admin123 |

### Run

```bash
npm start          # production
npm run dev         # auto-restart on change (nodemon)
```

Open **http://localhost:5000** — that's the whole app, frontend and API together.

### Run the logic tests

```bash
npm test
```

Runs assertions against the pricing/conflict-detection/demand engine in
`pricing.service.js` — pure functions, no database required. Run
`npm run test:auth` for the database-backed registration verification and
password reset test; it uses in-memory MongoDB and stubs Brevo delivery.

---

## 3. Feature coverage (mapped to the brief)

**1. User & Access Management** — email-verified registration, login with JWT,
one-time password reset links, 4 roles (external, club, manager, admin),
role-based dashboards and navigation, profile shown in the sidebar.

**2. Campus Venue Management** — CRUD for venues (manager/admin), capacity,

**3. Venue Booking** — search/filter, request/approve/reject/cancel workflow,
booking history, status badges (pending/approved/rejected/cancelled).

**4. AI/ML features** (`pricing.service.js`):
- **Dynamic pricing** — multiplier built from weekday/weekend, time-of-day slot,
  recent demand at that venue, and category popularity; weights are editable by
  the admin ("Pricing Rules" page) and applied live in the booking quote.
- **Conflict detection** — checks time-overlap against existing active bookings
  for that venue/date before a request can be submitted.
- **Suggested alternative slots** — when a conflict is found, computes the open
  gaps in that day's schedule.
- **Alternative venue recommendation** — when a conflict is found, ranks other
  venues by category match then price.
- **Demand prediction / labels** — `low` / `medium` / `high` per venue, based on
  bookings in the surrounding week, shown on venue cards and the utilisation table.
- **AI utilisation insight** — the manager dashboard surfaces the
  worst-performing venue as a plain-language nudge.

**5. Revenue & Finance Management** — price computed automatically per booking,
paid/unpaid tracking, revenue-by-venue and pending-revenue aggregation, QR-code
UPI-style payment simulation.

**6–9. Dashboards, external/student-club features, notifications** — role-scoped
views for each persona; a notification is created on submit / approve / reject /
cancel / payment, with an unread badge in the sidebar.

**10–11. Analytics & smart recommendations** — Chart.js: revenue by venue,
bookings by category, weekly booking volume, club-vs-external split, and a
utilisation table with demand outlook per venue.

**12. Admin & System Management** — user list with booking counts, venue CRUD,
booking oversight, and a live-editable pricing-rules panel.

---

## 4. API overview

All routes are under `/api` and (except public authentication routes and
`/health`) require `Authorization: Bearer <token>`.

| Method | Route                              | Access          | Purpose |
|--------|-------------------------------------|-----------------|---------|
| POST   | /auth/register                     | public          | Create account |
| POST   | /auth/login                        | public          | Get a JWT |
| POST   | /auth/verify-email                 | public          | Verify an email link |
| POST   | /auth/resend-verification          | public          | Send a fresh verification link |
| POST   | /auth/forgot-password              | public          | Send a password reset link |
| POST   | /auth/reset-password               | public          | Set a password with a reset token |
| GET    | /auth/me                           | any             | Current user |
| GET    | /venues                            | any             | List/search/filter venues |

| DELETE | /venues/:id                        | manager, admin  | Remove venue |
| GET    | /bookings/quote                    | any             | Live AI price + conflict + suggestions |
| POST   | /bookings                          | any             | Submit a booking request |
| GET    | /bookings                          | any (scoped)    | List bookings (own, or all for manager/admin) |

| PATCH  | /bookings/:id/status                | owner / manager | approve / reject / cancel |
| PATCH  | /bookings/:id/pay                  | owner / manager | Mark paid |
| GET    | /bookings/:id/payment-qr           | owner / manager | Payment QR code (data URL) |
| GET    | /notifications                     | any             | Own notifications |
| PATCH  | /notifications/read-all            | any             | Mark all read |
| GET    | /users                             | admin           | All users + booking counts |
| GET/PUT| /pricing-rules                     | admin           | View/edit the AI pricing weights |


---

## 5. Notes & possible next steps

- Booking `date` is stored as an ISO `YYYY-MM-DD` string (not a `Date`) to keep
  the demand-window and conflict comparisons simple and readable — fine at this
  scale, worth revisiting with a real `Date` + timezone strategy for production.
- Payment is **simulated**: the QR code encodes a UPI-style deep link and
  "mark as paid" is a manual confirmation — there's no real payment gateway
  wired in (Razorpay/Stripe would be the natural next step).
- The AI logic is covered by `npm test` (DB-free); auth flows are covered by
  `npm run test:auth` using in-memory MongoDB. Configure Brevo to test actual
  email delivery.
  Run `npm run seed && npm start` against your own MongoDB for full end-to-end
  verification.

