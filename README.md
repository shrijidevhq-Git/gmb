# Sri Ji Emporium — Free Full-Stack GMB Manager

A **100% free, zero-cost**, self-hosted Google Business Profile (GMB) management dashboard for **Sri Ji Emporium** (Jewelry Store / Artificial Jewellery, Vrindavan).

It has **zero paid dependencies** and **no external database bills**—all data is stored locally in [`data/db.json`](data/db.json) using standard Node.js.

## Features
- **Overview & Health Score:** Tracks profile health (0–100), review count, audit progress, directory sync status, and Vrindavan competitor benchmarks.
- **Business Profile (NAP) Editor:** Edit standardized Name, Address, Phone, Hours (**Wednesday: Closed**), categories, and business description with a live Google Maps preview card.
- **Audit & Directory Consistency Matrix:** Track fixes across Google Business Profile, Justdial, IDBF, and YouTube.
- **Reviews & Reply Manager:** Log customer reviews, draft replies, and generate one-click **WhatsApp review request messages**.
- **Posts & Product Catalog:** Plan weekly GMB updates/offers and manage your artificial jewellery product catalog.

## Run Locally (Free)
Requires Node.js 18+ (no `npm install` needed).

```bash
npm start
```

Open `http://localhost:8080` in your browser.

## API Endpoints
- `GET /api/health`
- `GET /api/dashboard`
- `GET / PUT /api/profile`
- `GET /api/audit`, `PATCH /api/audit/:id`
- `PATCH /api/directories/:id`
- `GET / POST /api/reviews`, `PATCH / DELETE /api/reviews/:id`
- `POST /api/posts`, `PATCH / DELETE /api/posts/:id`
- `POST /api/products`, `PATCH / DELETE /api/products/:id`

## Audit Summary
See [`docs/gmb-audit-report.md`](docs/gmb-audit-report.md) for the full initial audit of Sri Ji Emporium's public listings.
