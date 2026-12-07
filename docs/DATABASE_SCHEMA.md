# Database Schema

PostgreSQL through Prisma 7, with the `@prisma/adapter-pg` driver adapter. The
schema lives in `prisma/schema.prisma` and is applied by the eight committed
migrations under `prisma/migrations/`.

This document describes what the schema holds and how the application reaches
it. It is checked against the code by `test/documentation-consistency.test.js`,
so a model added without a line here fails the suite.

## Two families of tables

**Orchestration** records what the system did: who asked, what was planned, what
ran, what was approved, and what was audited. **Business memory** records what
the company is: customers, quotes, invoices, orders, production, purchasing.

An agent reads business memory through a tool. It never reaches orchestration
tables, and orchestration never carries business content.

## Orchestration tables (12)

| Model | Holds |
| --- | --- |
| `User` | The people the system acts for. Requests and approvals name one. |
| `ApiToken` | Bearer credentials. Only the hash is stored, never the secret. |
| `UserCredential` | Sign-in password of a user, as a salted scrypt hash, kept apart from `User`. |
| `Agent` | The ten agent rows, with their permissions. Written by `npm run db:seed`. |
| `Request` | One leader request, its payload and its final status. Carries the optional `idempotencyKey`. |
| `Plan` | The plan a planner produced for a request. |
| `PlanStep` | One step of a plan: an agent, a tool, a sequence number. |
| `Execution` | What running a step produced, or why it stopped. |
| `Approval` | A sensitive action waiting for a human decision. |
| `AuditEvent` | The trail. Twenty one event types, defined in `src/observability/audit.js`. |

| `Document` | Documents attached to a request. |
| `SocialPublication` | A social post and the state it is in, from draft to published. |

`Agent.permissions` is written from `createMvpAgentPermissions`, the source of
truth for the least privilege model. The seed overwrites it on every run: a row
that has drifted from the model is restored, never preserved.

`Request.idempotencyKey` is nullable and carries a unique index,
`Request_idempotencyKey_key`. It is what makes one business event produce one
request: the insert is the reservation, so a duplicate is refused by the
database rather than by a lookup that another writer could slip past. PostgreSQL
allows many NULLs in a unique index, so requests that carry no business identity
are unaffected. Delay alerts derive theirs as
`delay_alert:{orderId}:{delayRisk}:{UTC day}`.

`SocialPublication` holds one post per row: its channel, caption, hashtags, the
date it is meant to go out, and the decision a human took on it. Its status
follows the state machine in `src/social/publication.js`: `draft`, `prepared`,
`pending_approval`, `approved`, `scheduled`, `published`, plus `failed`,
`rejected` and `cancelled`. `approved`, `scheduled` and `published` cannot be
reached without an approval decision copied onto the row, so the existing human
validation stays the gate. The table declares no foreign key: the request and
the approval are referenced by id, which is what lets the migration be purely
additive. Its `idempotencyKey` is nullable and unique, like the one on
`Request`. Nothing in the model or its service calls a social network, an n8n
workflow or an OAuth endpoint.

## Business memory tables (16)

Fifteen business domains map to a Prisma model. `BillOfMaterialLine` is the
sixteenth table: it belongs to `BillOfMaterial` and is not a domain of its own.

| Domain | Prisma model | Table | Record type | Agents allowed to read |
| --- | --- | --- | --- | --- |
| `customers` | `Customer` | `customers` | `customer` | director, commercial, finance, after_sales, legal |
| `quotes` | `Quote` | `quotes` | `quote` | director, commercial |
| `invoices` | `Invoice` | `invoices` | `invoice` | director, finance |
| `payments` | `Payment` | `payments` | `payment` | director, finance |
| `orders` | `BusinessOrder` | `orders` | `order` | director, commercial, production, purchasing, after_sales |
| `production` | `ProductionRecord` | `production` | `production_signal` | director, production |
| `purchase_needs` | `PurchaseNeed` | `purchase_needs` | `purchase_need` | director, purchasing |
| `suppliers` | `Supplier` | `suppliers` | `supplier` | director, purchasing |
| `hr_demo_overview` | `HrSignal` | `hr_demo_overview` | `hr_signal` | director, hr |
| `after_sales_tickets` | `AfterSalesTicket` | `after_sales_tickets` | `after_sales_ticket` | director, after_sales |
| `products` | `Product` | `products` | `product` | director, commercial, production, purchasing |
| `prices` | `PriceListEntry` | `price_list_entries` | `price_entry` | director, commercial, finance |
| `stock` | `StockItem` | `stock_items` | `stock_item` | director, purchasing, production |
| `bills_of_material` | `BillOfMaterial` | `bills_of_material` | `bill_of_material` | director, production, purchasing |
| `payment_terms` | `PaymentTerm` | `payment_terms` | `payment_term` | director, finance, commercial |

The domain list is `BUSINESS_DOMAINS` in `src/business-memory/domain-contract.js`.
The domain to model mapping is `DOMAIN_MODEL_MAP` in
`src/business-memory/prisma-business-memory-repository.js`.

`prices` and `payment_terms` are modelled and migrated but no tool reads them
yet, so they stay empty after a business seed.

## The shape every business row shares

Whatever the domain, a row carries the same envelope:

- `businessId` — the identifier the business uses, not the database key
- `source` — `demo_mock` or `future_real_data`
- `status` — the business status of the record
- `data` — the business payload, as JSON
- `metadata` — storage metadata, as JSON
- `createdAt` / `updatedAt`
- domain specific relation and date columns, indexed

`@@unique([source, businessId])` is what makes a seed idempotent: the same
record from the same source updates in place instead of duplicating. It is also
what keeps sources apart, so asking for `demo_mock` never returns a
`future_real_data` row.

### Record order

A business record carries a `sequence`, a rank inside its domain. The in memory
provider returns records in declaration order while PostgreSQL returns rows
sorted by identifier, so the same company produced two different reports until
the rank existed. Both providers now sort by it through
`filterBusinessRecords`.

No column carries the rank: it travels inside the `metadata` JSON under
`__sequence`, and is lifted back out when the record is read. That avoids a
migration on fifteen models, at the cost of sorting in application code rather
than through an indexed `ORDER BY`. With real volume and pagination it should
become a column.

## Company books (1)

| Model | Holds |
| --- | --- |
| `CockpitBook` | One book of the company that lived in `data/*.json`, whole, as JSONB (table `cockpit_books`, one row per book). |

The clients' sheets (row `clients`), the cash book (row `caisse`, its receipts staying files in `data/justificatifs/`) the team's book (row `rh`), the stock (row `stock`) and the workshop book (row `atelier`, its photos, machine files and signatures staying files in `data/`) are the books moved there so far. The
cockpit reads and writes a book through the repository (`readBook`,
`writeBook`), one statement per write. At its first start with a database it
copies the book's JSON file in, once, and records it in `importedFrom`; the
file stays in `data/`, untouched, as the way back to the previous version.
Without `DATABASE_URL` the books stay in their JSON files.

## Migrations

| Migration | Adds |
| --- | --- |
| `20260813000000_init_core` | Orchestration tables |
| `20260815000000_business_memory_mvp` | First business domains |
| `20260818000000_add_hr_business_memory` | `hr_demo_overview` |
| `20260819000000_add_api_tokens` | `ApiToken` |
| `20260820000000_add_business_reference_models` | Products, prices, stock, bills of material, payment terms |
| `20260824000000_add_request_idempotency_key` | `Request.idempotencyKey` and its unique index |
| `20260929000000_add_social_publications` | `social_publications`, the state of a social post |
| `20261105000000_add_user_credentials` | `UserCredential`, sign-in passwords |
| `20261114000000_add_two_factor` | `UserCredential` two-step sign-in: app secret, last code step, recovery code hashes |
| `20261207000000_add_cockpit_books` | `cockpit_books`, the company's books that lived in `data/*.json` (the clients first) |

Apply them with `npm run db:migrate`. Never edit a committed migration: add a
new one. See `docs/POSTGRESQL_SETUP.md` for the full install path and
`docs/BACKUP_AND_RESTORE.md` for backups.

## Reading the schema yourself

```bash
npm run db:validate
```

Prisma validates the schema against the datasource. It needs `DATABASE_URL` in
the environment: Prisma 7 resolves `prisma.config.js` through `process.env` and
no longer reads `.env` on its own.
