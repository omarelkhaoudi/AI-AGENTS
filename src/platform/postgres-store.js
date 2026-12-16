import { randomUUID } from "node:crypto";
import { INITIAL_OFFERS } from "./offers.js";

// The portal's records in its own PostgreSQL database (PLATFORM_DATABASE_URL),
// never in a company's: the portal knows who may enter which company, nothing
// of what is inside. Same answers as memory-store.js.
//
// The schema is small and the portal's alone, so it is written here as plain
// SQL, applied in order at start-up and remembered in platform_migrations: no
// second Prisma client beside the cockpit's.

export const PLATFORM_MIGRATIONS = Object.freeze([
  Object.freeze({
    id: "001_accounts",
    sql: `
      CREATE TABLE platform_account (
        id uuid PRIMARY KEY,
        email text NOT NULL UNIQUE,
        name text NOT NULL,
        password_hash text NOT NULL,
        email_verified_at timestamptz,
        status text NOT NULL DEFAULT 'active',
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE platform_email_token (
        hash text PRIMARY KEY,
        account_id uuid NOT NULL REFERENCES platform_account(id) ON DELETE CASCADE,
        kind text NOT NULL,
        expires_at timestamptz NOT NULL,
        used_at timestamptz
      );
      CREATE INDEX platform_email_token_account ON platform_email_token (account_id, kind);
      CREATE TABLE platform_session (
        hash text PRIMARY KEY,
        account_id uuid NOT NULL REFERENCES platform_account(id) ON DELETE CASCADE,
        expires_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX platform_session_account ON platform_session (account_id);
      CREATE TABLE platform_event (
        id bigserial PRIMARY KEY,
        type text NOT NULL,
        account_id uuid,
        metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
        at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX platform_event_account ON platform_event (account_id, at);
    `
  }),
  Object.freeze({
    id: "002_companies",
    sql: `
      CREATE TABLE platform_company (
        id uuid PRIMARY KEY,
        slug text NOT NULL UNIQUE,
        legal_name text NOT NULL,
        trade_name text NOT NULL,
        country text NOT NULL,
        sector text NOT NULL,
        contact_email text NOT NULL,
        language text NOT NULL DEFAULT 'fr',
        status text NOT NULL,
        cockpit_url text,
        created_by uuid REFERENCES platform_account(id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX platform_company_created_by ON platform_company (created_by);
      CREATE TABLE platform_membership (
        account_id uuid NOT NULL REFERENCES platform_account(id) ON DELETE CASCADE,
        company_id uuid NOT NULL REFERENCES platform_company(id) ON DELETE CASCADE,
        role text NOT NULL,
        status text NOT NULL DEFAULT 'active',
        created_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (account_id, company_id)
      );
      CREATE INDEX platform_membership_company ON platform_membership (company_id);
    `
  }),
  // The offers, set without code, and the queue the creation service reads:
  // one job at a time per company (create, suspend, resume).
  Object.freeze({
    id: "003_offers_provisioning",
    sql: `
      CREATE TABLE platform_offer (
        id text PRIMARY KEY,
        label text NOT NULL,
        price_mad integer,
        agent_scope text NOT NULL,
        max_users integer,
        max_agents integer,
        ai_budget_usd numeric,
        trial_days integer NOT NULL DEFAULT 0,
        open boolean NOT NULL DEFAULT true,
        position integer NOT NULL DEFAULT 0,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      ${INITIAL_OFFERS.map((offer) => `INSERT INTO platform_offer (id, label, price_mad, agent_scope, max_users, max_agents, ai_budget_usd, trial_days, open, position)
        VALUES ('${offer.id}', '${offer.label}', ${offer.priceMad ?? "NULL"}, '${offer.agentScope}', ${offer.maxUsers ?? "NULL"}, ${offer.maxAgents ?? "NULL"}, ${offer.aiBudgetUsd ?? "NULL"}, ${offer.trialDays}, ${offer.open}, ${offer.position});`).join("\n")}
      ALTER TABLE platform_company
        ADD COLUMN offer_id text REFERENCES platform_offer(id),
        ADD COLUMN trial_ends_at timestamptz,
        ADD COLUMN status_changed_at timestamptz NOT NULL DEFAULT now();
      CREATE TABLE platform_job (
        id bigserial PRIMARY KEY,
        company_id uuid NOT NULL REFERENCES platform_company(id) ON DELETE CASCADE,
        kind text NOT NULL,
        status text NOT NULL DEFAULT 'queued',
        attempts integer NOT NULL DEFAULT 0,
        error text,
        created_at timestamptz NOT NULL DEFAULT now(),
        started_at timestamptz,
        finished_at timestamptz
      );
      CREATE UNIQUE INDEX platform_job_one_pending ON platform_job (company_id) WHERE status IN ('queued', 'running');
    `
  }),
  // What an offer opens of the cockpit (its modules, null: all) and the
  // storage it gives (in Mo, null: no limit); and the support's accesses to a
  // company, each granted by its direction for a few hours.
  Object.freeze({
    id: "005_offer_modules_support",
    sql: `
      ALTER TABLE platform_offer
        ADD COLUMN modules text,
        ADD COLUMN storage_mb integer;
      CREATE TABLE platform_support_grant (
        id uuid PRIMARY KEY,
        company_id uuid NOT NULL REFERENCES platform_company(id) ON DELETE CASCADE,
        granted_by uuid REFERENCES platform_account(id) ON DELETE SET NULL,
        reason text NOT NULL,
        expires_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        revoked_at timestamptz,
        revoked_by uuid REFERENCES platform_account(id) ON DELETE SET NULL
      );
      CREATE INDEX platform_support_grant_company ON platform_support_grant (company_id, expires_at);
    `
  }),
  // The invitations of a company: only the hash of the link's secret is kept,
  // and one waits at a time for an address.
  Object.freeze({
    id: "004_invitations",
    sql: `
      CREATE TABLE platform_invitation (
        id uuid PRIMARY KEY,
        company_id uuid NOT NULL REFERENCES platform_company(id) ON DELETE CASCADE,
        email text NOT NULL,
        role text NOT NULL,
        token_hash text NOT NULL UNIQUE,
        invited_by uuid REFERENCES platform_account(id) ON DELETE SET NULL,
        status text NOT NULL DEFAULT 'pending',
        expires_at timestamptz NOT NULL,
        created_at timestamptz NOT NULL DEFAULT now(),
        accepted_at timestamptz,
        accepted_by uuid REFERENCES platform_account(id) ON DELETE SET NULL,
        cancelled_at timestamptz
      );
      CREATE INDEX platform_invitation_company ON platform_invitation (company_id);
      CREATE UNIQUE INDEX platform_invitation_one_pending ON platform_invitation (company_id, email) WHERE status = 'pending';
    `
  }),
  // The codes for a longer free trial, and the one a company was created
  // with: its days of trial are kept on the company, as they were that day.
  Object.freeze({
    id: "006_promo_codes",
    sql: `
      CREATE TABLE platform_promo_code (
        code text PRIMARY KEY,
        trial_days integer NOT NULL,
        max_uses integer,
        expires_at timestamptz,
        active boolean NOT NULL DEFAULT true,
        note text NOT NULL DEFAULT '',
        created_at timestamptz NOT NULL DEFAULT now()
      );
      ALTER TABLE platform_company
        ADD COLUMN promo_code text REFERENCES platform_promo_code(code),
        ADD COLUMN promo_trial_days integer;
      CREATE INDEX platform_company_promo_code ON platform_company (promo_code);
    `
  }),
  // What the platform publishes of itself (site.js), and how many times a day
  // its public page was seen (audience.js): counts, never a visitor.
  Object.freeze({
    id: "007_public_site",
    sql: `
      CREATE TABLE platform_setting (
        key text PRIMARY KEY,
        value jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE platform_daily_count (
        day date NOT NULL,
        name text NOT NULL,
        language text NOT NULL,
        source text NOT NULL,
        count integer NOT NULL DEFAULT 0,
        PRIMARY KEY (day, name, language, source)
      );
    `
  })
]);

export async function migratePlatformDatabase(pool) {
  const client = await pool.connect();
  try {
    // One portal applies the migrations at a time, even if two start together.
    await client.query("SELECT pg_advisory_lock(7310421)");
    await client.query("CREATE TABLE IF NOT EXISTS platform_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Set((await client.query("SELECT id FROM platform_migrations")).rows.map((row) => row.id));
    for (const migration of PLATFORM_MIGRATIONS) {
      if (done.has(migration.id)) {
        continue;
      }
      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        await client.query("INSERT INTO platform_migrations (id) VALUES ($1)", [migration.id]);
        await client.query("COMMIT");
      } catch (error) {
        await client.query("ROLLBACK");
        throw error;
      }
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(7310421)").catch(() => {});
    client.release();
  }
}

const iso = (value) => (value instanceof Date ? value.toISOString() : value ?? null);

function account(row) {
  return row
    ? {
        id: row.id,
        email: row.email,
        name: row.name,
        passwordHash: row.password_hash,
        emailVerifiedAt: iso(row.email_verified_at),
        status: row.status,
        createdAt: iso(row.created_at),
        updatedAt: iso(row.updated_at)
      }
    : null;
}

function company(row) {
  return row
    ? {
        id: row.id,
        slug: row.slug,
        legalName: row.legal_name,
        tradeName: row.trade_name,
        country: row.country,
        sector: row.sector,
        contactEmail: row.contact_email,
        language: row.language,
        status: row.status,
        cockpitUrl: row.cockpit_url,
        offerId: row.offer_id ?? null,
        promoCode: row.promo_code ?? null,
        promoTrialDays: row.promo_trial_days ?? null,
        trialEndsAt: iso(row.trial_ends_at),
        statusChangedAt: iso(row.status_changed_at),
        createdBy: row.created_by,
        createdAt: iso(row.created_at),
        updatedAt: iso(row.updated_at)
      }
    : null;
}

// A code with what was made of it (uses, companies: read with it).
function promoCode(row) {
  return row
    ? {
        code: row.code,
        trialDays: row.trial_days,
        maxUses: row.max_uses ?? null,
        expiresAt: iso(row.expires_at),
        active: row.active,
        note: row.note ?? "",
        createdAt: iso(row.created_at),
        uses: Number(row.uses ?? 0),
        companies: Array.isArray(row.companies) ? row.companies : []
      }
    : null;
}

function offer(row) {
  const number = (value) => (value === null || value === undefined ? null : Number(value));
  return row
    ? {
        id: row.id,
        label: row.label,
        priceMad: number(row.price_mad),
        agentScope: row.agent_scope,
        maxUsers: number(row.max_users),
        maxAgents: number(row.max_agents),
        aiBudgetUsd: number(row.ai_budget_usd),
        modules: row.modules ? String(row.modules).split(",").filter(Boolean) : null,
        storageMb: number(row.storage_mb),
        trialDays: row.trial_days,
        open: row.open,
        position: row.position
      }
    : null;
}

function supportGrant(row) {
  const iso = (value) => (value ? new Date(value).toISOString() : null);
  return row
    ? { id: row.id, companyId: row.company_id, grantedBy: row.granted_by, reason: row.reason, expiresAt: iso(row.expires_at), createdAt: iso(row.created_at), revokedAt: iso(row.revoked_at), revokedBy: row.revoked_by }
    : null;
}

function job(row) {
  return row
    ? {
        id: Number(row.id),
        companyId: row.company_id,
        kind: row.kind,
        status: row.status,
        attempts: row.attempts,
        error: row.error,
        createdAt: iso(row.created_at),
        startedAt: iso(row.started_at),
        finishedAt: iso(row.finished_at)
      }
    : null;
}

function invitation(row) {
  return row
    ? {
        id: row.id,
        companyId: row.company_id,
        email: row.email,
        role: row.role,
        hash: row.token_hash,
        invitedBy: row.invited_by,
        status: row.status,
        expiresAt: iso(row.expires_at),
        createdAt: iso(row.created_at),
        acceptedAt: iso(row.accepted_at),
        acceptedBy: row.accepted_by,
        cancelledAt: iso(row.cancelled_at)
      }
    : null;
}

function membership(row) {
  return { accountId: row.account_id, companyId: row.company_id, role: row.role, status: row.status, createdAt: iso(row.created_at) };
}

export async function createPostgresPlatformStore({ connectionString, pool = null }) {
  let ownPool = null;
  if (!pool) {
    const { default: pg } = await import("pg");
    ownPool = new pg.Pool({ connectionString, max: 5, connectionTimeoutMillis: 10_000 });
    // A connection lost while it waits (the database restarts) is opened again
    // at the next request: unheard, this event would stop the portal.
    ownPool.on("error", (error) => console.error(`Base du portail : connexion perdue (${error.message}).`));
  }
  const db = pool ?? ownPool;
  await migratePlatformDatabase(db);
  const one = async (sql, values) => (await db.query(sql, values)).rows[0] ?? null;
  // A code and the companies created with it, the oldest first.
  const PROMO_WITH_USES = `
    SELECT promo.*,
      (SELECT count(*) FROM platform_company WHERE promo_code = promo.code) AS uses,
      (SELECT coalesce(array_agg(slug ORDER BY created_at), ARRAY[]::text[]) FROM platform_company WHERE promo_code = promo.code) AS companies
    FROM platform_promo_code promo`;
  // A change to one membership, the company's active owners locked meanwhile.
  const ownerGuarded = async (accountId, companyId, change) => {
    const client = await db.connect();
    try {
      await client.query("BEGIN");
      const owners = (await client.query(
        "SELECT account_id FROM platform_membership WHERE company_id = $1 AND role = 'owner' AND status = 'active' FOR UPDATE",
        [companyId]
      )).rows.map((row) => row.account_id);
      const existing = (await client.query("SELECT * FROM platform_membership WHERE account_id = $1 AND company_id = $2 FOR UPDATE", [accountId, companyId])).rows[0];
      if (!existing) {
        await client.query("ROLLBACK");
        return { refused: "NOT_A_MEMBER" };
      }
      const result = await change(client, { role: existing.role, status: existing.status }, owners);
      await client.query(result.refused ? "ROLLBACK" : "COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  };

  return Object.freeze({
    kind: "postgres",

    async createAccount({ email, name, passwordHash }) {
      return account(await one(
        `INSERT INTO platform_account (id, email, name, password_hash) VALUES ($1, $2, $3, $4)
         ON CONFLICT (email) DO NOTHING RETURNING *`,
        [randomUUID(), email, name, passwordHash]
      ));
    },

    async findAccountByEmail(email) {
      return account(await one("SELECT * FROM platform_account WHERE email = $1", [email]));
    },

    async findAccountById(id) {
      return account(await one("SELECT * FROM platform_account WHERE id = $1", [id]));
    },

    async markEmailVerified(id) {
      return account(await one(
        "UPDATE platform_account SET email_verified_at = COALESCE(email_verified_at, now()), updated_at = now() WHERE id = $1 RETURNING *",
        [id]
      ));
    },

    async setPasswordHash(id, passwordHash) {
      return account(await one("UPDATE platform_account SET password_hash = $2, updated_at = now() WHERE id = $1 RETURNING *", [id, passwordHash]));
    },

    async createToken({ accountId, kind, hash, expiresAt }) {
      await db.query("INSERT INTO platform_email_token (hash, account_id, kind, expires_at) VALUES ($1, $2, $3, $4)", [hash, accountId, kind, expiresAt]);
    },

    // One UPDATE: two clicks on the same link at once, only one gets through.
    async consumeToken({ kind, hash }) {
      const row = await one(
        `UPDATE platform_email_token SET used_at = now()
         WHERE hash = $1 AND kind = $2 AND used_at IS NULL AND expires_at > now() RETURNING account_id`,
        [hash, kind]
      );
      return row?.account_id ?? null;
    },

    async deleteTokens({ accountId, kind }) {
      await db.query("DELETE FROM platform_email_token WHERE account_id = $1 AND kind = $2", [accountId, kind]);
    },

    async createSession({ accountId, hash, expiresAt }) {
      await db.query("INSERT INTO platform_session (hash, account_id, expires_at) VALUES ($1, $2, $3)", [hash, accountId, expiresAt]);
    },

    async findSession(hash) {
      const row = await one("SELECT * FROM platform_session WHERE hash = $1 AND expires_at > now()", [hash]);
      return row ? { hash: row.hash, accountId: row.account_id, expiresAt: iso(row.expires_at), createdAt: iso(row.created_at) } : null;
    },

    async deleteSession(hash) {
      await db.query("DELETE FROM platform_session WHERE hash = $1", [hash]);
    },

    async deleteSessions(accountId) {
      await db.query("DELETE FROM platform_session WHERE account_id = $1", [accountId]);
    },

    // In one transaction: the company and its owner, or nothing. A slug taken
    // meanwhile by another creation is retried with the next suffix.
    async createCompany({ slug, exact = false, reserved = [], legalName, tradeName, country, sector, contactEmail, language, status, cockpitUrl = null, ownerAccountId, offerId = null, job: jobKind = null, promoCode: promo = null, promoTrialDays = null }) {
      const client = await db.connect();
      try {
        for (let index = 1; index < 50; index += 1) {
          const candidate = index === 1 ? slug : `${slug}-${index}`;
          if (!exact && reserved.includes(candidate)) {
            continue;
          }
          await client.query("BEGIN");
          const row = (await client.query(
            `INSERT INTO platform_company (id, slug, legal_name, trade_name, country, sector, contact_email, language, status, cockpit_url, created_by, offer_id, promo_code, promo_trial_days)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) ON CONFLICT (slug) DO NOTHING RETURNING *`,
            [randomUUID(), candidate, legalName, tradeName, country, sector, contactEmail, language, status, cockpitUrl, ownerAccountId, offerId, promo, promoTrialDays]
          )).rows[0];
          if (!row) {
            await client.query("ROLLBACK");
            if (exact) {
              return null;
            }
            continue;
          }
          // A code is used once more only while it has uses left: the code is
          // locked, so two companies cannot take its last use together.
          if (promo) {
            const limit = (await client.query("SELECT max_uses FROM platform_promo_code WHERE code = $1 FOR UPDATE", [promo])).rows[0];
            const used = Number((await client.query("SELECT count(*) AS uses FROM platform_company WHERE promo_code = $1", [promo])).rows[0].uses);
            if (!limit || (limit.max_uses !== null && used > limit.max_uses)) {
              await client.query("ROLLBACK");
              throw Object.assign(new Error("Code promo épuisé."), { code: "PROMO_EXHAUSTED" });
            }
          }
          await client.query("INSERT INTO platform_membership (account_id, company_id, role) VALUES ($1, $2, 'owner')", [ownerAccountId, row.id]);
          // Its creation waits in the queue from the same instant: a company
          // is never left without the job that makes its cockpit.
          if (jobKind) {
            await client.query("INSERT INTO platform_job (company_id, kind) VALUES ($1, $2)", [row.id, jobKind]);
          }
          await client.query("COMMIT");
          return company(row);
        }
        return null;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async findCompanyBySlug(slug) {
      return company(await one("SELECT * FROM platform_company WHERE slug = $1", [slug]));
    },

    async findCompanyById(id) {
      return company(await one("SELECT * FROM platform_company WHERE id = $1", [id]));
    },

    async listCompanies() {
      return (await db.query("SELECT * FROM platform_company ORDER BY created_at")).rows.map(company);
    },

    // status, cockpitUrl, trialEndsAt, offerId: those given change; a new status
    // dates its change.
    async updateCompany(id, changes) {
      const columns = { status: "status", cockpitUrl: "cockpit_url", trialEndsAt: "trial_ends_at", offerId: "offer_id" };
      const sets = [];
      const values = [id];
      for (const [key, column] of Object.entries(columns)) {
        if (changes[key] !== undefined) {
          values.push(changes[key]);
          sets.push(`${column} = $${values.length}`);
        }
      }
      if (changes.status !== undefined) {
        sets.push("status_changed_at = now()");
      }
      if (sets.length === 0) {
        return company(await one("SELECT * FROM platform_company WHERE id = $1", [id]));
      }
      return company(await one(`UPDATE platform_company SET ${sets.join(", ")}, updated_at = now() WHERE id = $1 RETURNING *`, values));
    },

    async listOffers() {
      return (await db.query("SELECT * FROM platform_offer ORDER BY position, id")).rows.map(offer);
    },

    async findOffer(id) {
      return offer(await one("SELECT * FROM platform_offer WHERE id = $1", [id]));
    },

    async saveOffer(input) {
      return offer(await one(
        `INSERT INTO platform_offer (id, label, price_mad, agent_scope, max_users, max_agents, ai_budget_usd, modules, storage_mb, trial_days, open, position)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
         ON CONFLICT (id) DO UPDATE SET label = EXCLUDED.label, price_mad = EXCLUDED.price_mad, agent_scope = EXCLUDED.agent_scope,
           max_users = EXCLUDED.max_users, max_agents = EXCLUDED.max_agents, ai_budget_usd = EXCLUDED.ai_budget_usd,
           modules = EXCLUDED.modules, storage_mb = EXCLUDED.storage_mb,
           trial_days = EXCLUDED.trial_days, open = EXCLUDED.open, position = EXCLUDED.position, updated_at = now()
         RETURNING *`,
        [input.id, input.label, input.priceMad, input.agentScope, input.maxUsers, input.maxAgents, input.aiBudgetUsd, input.modules?.length ? input.modules.join(",") : null, input.storageMb ?? null, input.trialDays, input.open, input.position]
      ));
    },

    // Null when the code exists already.
    async createPromoCode({ code, trialDays, maxUses = null, expiresAt = null, note = "" }) {
      const row = await one(
        "INSERT INTO platform_promo_code (code, trial_days, max_uses, expires_at, note) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (code) DO NOTHING RETURNING *",
        [code, trialDays, maxUses, expiresAt, note]
      );
      return promoCode(row);
    },

    async findPromoCode(code) {
      return promoCode(await one(`${PROMO_WITH_USES} WHERE promo.code = $1`, [code]));
    },

    // The newest first.
    async listPromoCodes() {
      return (await db.query(`${PROMO_WITH_USES} ORDER BY promo.created_at DESC, promo.code`)).rows.map(promoCode);
    },

    async setPromoCodeActive(code, active) {
      const row = await one("UPDATE platform_promo_code SET active = $2 WHERE code = $1 RETURNING code", [code, active]);
      return row ? promoCode(await one(`${PROMO_WITH_USES} WHERE promo.code = $1`, [code])) : null;
    },

    // Null when a job of this company is already waiting or running.
    async enqueueJob({ companyId, kind }) {
      return job(await one(
        "INSERT INTO platform_job (company_id, kind) VALUES ($1, $2) ON CONFLICT (company_id) WHERE status IN ('queued', 'running') DO NOTHING RETURNING *",
        [companyId, kind]
      ));
    },

    // The oldest job waiting, taken by one service only (SKIP LOCKED); a job
    // left running since staleBefore (a service stopped mid-way) fails first.
    async claimJob({ staleBefore }) {
      await db.query(
        "UPDATE platform_job SET status = 'failed', error = 'interrompu', finished_at = now() WHERE status = 'running' AND started_at < $1",
        [staleBefore]
      );
      return job(await one(
        `UPDATE platform_job SET status = 'running', attempts = attempts + 1, started_at = now()
         WHERE id = (SELECT id FROM platform_job WHERE status = 'queued' ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1)
         RETURNING *`
      ));
    },

    async finishJob(id, { status, error = null }) {
      return job(await one(
        "UPDATE platform_job SET status = $2, error = $3, finished_at = now() WHERE id = $1 AND status = 'running' RETURNING *",
        [id, status, error]
      ));
    },

    async findJob(id) {
      return job(await one("SELECT * FROM platform_job WHERE id = $1", [id]));
    },

    async listJobs({ status = null } = {}) {
      return (await db.query("SELECT * FROM platform_job WHERE ($1::text IS NULL OR status = $1) ORDER BY id", [status])).rows.map(job);
    },

    async countCompaniesCreatedBy(accountId) {
      return Number((await one("SELECT count(*) AS n FROM platform_company WHERE created_by = $1", [accountId])).n);
    },

    async listMemberships(accountId) {
      const rows = (await db.query(
        `SELECT m.role AS member_role, m.status AS member_status, c.* FROM platform_membership m
         JOIN platform_company c ON c.id = m.company_id WHERE m.account_id = $1`,
        [accountId]
      )).rows;
      return rows
        .map((row) => ({ role: row.member_role, status: row.member_status, company: company(row) }))
        .sort((left, right) => left.company.tradeName.localeCompare(right.company.tradeName, "fr"));
    },

    async listMembers(companyId) {
      return (await db.query("SELECT * FROM platform_membership WHERE company_id = $1 ORDER BY created_at", [companyId])).rows.map(membership);
    },

    // The owners are locked while the role changes: two demotions at once
    // cannot both pass and leave the company without an owner.
    async setMembership({ accountId, companyId, role }) {
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        const owners = (await client.query(
          "SELECT account_id FROM platform_membership WHERE company_id = $1 AND role = 'owner' AND status = 'active' FOR UPDATE",
          [companyId]
        )).rows.map((row) => row.account_id);
        const existing = (await client.query("SELECT role FROM platform_membership WHERE account_id = $1 AND company_id = $2 FOR UPDATE", [accountId, companyId])).rows[0];
        if (existing?.role === "owner" && role !== "owner" && owners.length <= 1) {
          await client.query("ROLLBACK");
          return { refused: "LAST_OWNER" };
        }
        const row = (await client.query(
          `INSERT INTO platform_membership (account_id, company_id, role) VALUES ($1, $2, $3)
           ON CONFLICT (account_id, company_id) DO UPDATE SET role = EXCLUDED.role RETURNING *`,
          [accountId, companyId, role]
        )).rows[0];
        await client.query("COMMIT");
        return { membership: membership(row) };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    // The owners are locked as in setMembership: the last active one is never
    // suspended nor removed, even by two requests at once.
    async setMemberStatus({ accountId, companyId, status }) {
      return ownerGuarded(accountId, companyId, async (client, existing, owners) => {
        if (existing.role === "owner" && status !== "active" && existing.status === "active" && owners.length <= 1) {
          return { refused: "LAST_OWNER" };
        }
        const row = (await client.query("UPDATE platform_membership SET status = $3 WHERE account_id = $1 AND company_id = $2 RETURNING *", [accountId, companyId, status])).rows[0];
        return { membership: membership(row) };
      });
    },

    async removeMembership({ accountId, companyId }) {
      return ownerGuarded(accountId, companyId, async (client, existing, owners) => {
        if (existing.role === "owner" && existing.status === "active" && owners.length <= 1) {
          return { refused: "LAST_OWNER" };
        }
        const row = (await client.query("DELETE FROM platform_membership WHERE account_id = $1 AND company_id = $2 RETURNING *", [accountId, companyId])).rows[0];
        return { membership: membership(row) };
      });
    },

    async createInvitation({ companyId, email, role, hash, invitedBy, expiresAt }) {
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        await client.query("UPDATE platform_invitation SET status = 'cancelled', cancelled_at = now() WHERE company_id = $1 AND email = $2 AND status = 'pending'", [companyId, email]);
        const row = (await client.query(
          `INSERT INTO platform_invitation (id, company_id, email, role, token_hash, invited_by, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
          [randomUUID(), companyId, email, role, hash, invitedBy, expiresAt]
        )).rows[0];
        await client.query("COMMIT");
        return invitation(row);
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async listInvitations(companyId) {
      return (await db.query("SELECT * FROM platform_invitation WHERE company_id = $1 ORDER BY created_at", [companyId])).rows.map(invitation);
    },

    async findInvitation(id) {
      return invitation(await one("SELECT * FROM platform_invitation WHERE id = $1", [id]));
    },

    async findInvitationByHash(hash) {
      return invitation(await one("SELECT * FROM platform_invitation WHERE token_hash = $1", [hash]));
    },

    async renewInvitation(id, { hash, expiresAt }) {
      return invitation(await one("UPDATE platform_invitation SET token_hash = $2, expires_at = $3 WHERE id = $1 AND status = 'pending' RETURNING *", [id, hash, expiresAt]));
    },

    async cancelInvitation(id) {
      return invitation(await one("UPDATE platform_invitation SET status = 'cancelled', cancelled_at = now() WHERE id = $1 AND status = 'pending' RETURNING *", [id]));
    },

    // The invitation is taken and the membership made in one transaction: two
    // clicks on the same link make one member.
    async acceptInvitation({ hash, accountId }) {
      const client = await db.connect();
      try {
        await client.query("BEGIN");
        const entry = (await client.query(
          "UPDATE platform_invitation SET status = 'accepted', accepted_at = now(), accepted_by = $2 WHERE token_hash = $1 AND status = 'pending' AND expires_at > now() RETURNING *",
          [hash, accountId]
        )).rows[0];
        if (!entry) {
          await client.query("ROLLBACK");
          return { refused: "INVITATION_INVALID" };
        }
        const existing = (await client.query("SELECT * FROM platform_membership WHERE account_id = $1 AND company_id = $2", [accountId, entry.company_id])).rows[0];
        const row = existing ?? (await client.query(
          "INSERT INTO platform_membership (account_id, company_id, role) VALUES ($1, $2, $3) RETURNING *",
          [accountId, entry.company_id, entry.role]
        )).rows[0];
        await client.query("COMMIT");
        return { invitation: invitation(entry), membership: membership(row), already: Boolean(existing) };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    // The support's accesses to a company (support.js).
    async addSupportGrant({ id, companyId, grantedBy, reason, expiresAt }) {
      return supportGrant(await one(
        "INSERT INTO platform_support_grant (id, company_id, granted_by, reason, expires_at) VALUES ($1, $2, $3, $4, $5) RETURNING *",
        [id, companyId, grantedBy, reason, expiresAt]
      ));
    },

    async listSupportGrants(companyId) {
      return (await db.query("SELECT * FROM platform_support_grant WHERE company_id = $1 ORDER BY created_at DESC LIMIT 50", [companyId])).rows.map(supportGrant);
    },

    async revokeSupportGrants(companyId, { revokedBy, at }) {
      const result = await db.query(
        "UPDATE platform_support_grant SET revoked_at = $3, revoked_by = $2 WHERE company_id = $1 AND revoked_at IS NULL AND expires_at > $3",
        [companyId, revokedBy, at]
      );
      return result.rowCount ?? 0;
    },

    async record({ type, accountId = null, metadata = {} }) {
      await db.query("INSERT INTO platform_event (type, account_id, metadata) VALUES ($1, $2, $3)", [type, accountId, JSON.stringify(metadata)]);
    },

    async events({ accountId = null, type = null, since = null } = {}) {
      const rows = (await db.query(
        "SELECT type, account_id, metadata, at FROM platform_event WHERE ($1::uuid IS NULL OR account_id = $1) AND ($2::text IS NULL OR type = $2) AND ($3::timestamptz IS NULL OR at >= $3) ORDER BY id",
        [accountId, type, since]
      )).rows;
      return rows.map((row) => ({ type: row.type, accountId: row.account_id, metadata: row.metadata, at: iso(row.at) }));
    },

    // Entries older than a date, by type (retention.js): how many went.
    async deleteEvents({ types, before }) {
      return (await db.query("DELETE FROM platform_event WHERE type = ANY($1) AND at < $2", [types, before])).rowCount ?? 0;
    },

    // Sessions and one-time links past their date: they opened nothing more.
    async deleteExpired(before) {
      const sessions = await db.query("DELETE FROM platform_session WHERE expires_at < $1", [before]);
      const tokens = await db.query("DELETE FROM platform_email_token WHERE expires_at < $1", [before]);
      return (sessions.rowCount ?? 0) + (tokens.rowCount ?? 0);
    },

    async getSetting(key) {
      return (await one("SELECT value FROM platform_setting WHERE key = $1", [key]))?.value ?? null;
    },

    async setSetting(key, value) {
      await db.query(
        "INSERT INTO platform_setting (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()",
        [key, JSON.stringify(value)]
      );
    },

    async addCount({ day, name, language, source }) {
      await db.query(
        "INSERT INTO platform_daily_count (day, name, language, source, count) VALUES ($1, $2, $3, $4, 1) ON CONFLICT (day, name, language, source) DO UPDATE SET count = platform_daily_count.count + 1",
        [day, name, language, source]
      );
    },

    async counts({ from, to }) {
      const rows = (await db.query(
        "SELECT to_char(day, 'YYYY-MM-DD') AS day, name, language, source, count FROM platform_daily_count WHERE day BETWEEN $1 AND $2 ORDER BY day, name, language, source",
        [from, to]
      )).rows;
      return rows.map((row) => ({ ...row, count: Number(row.count) }));
    },

    async close() {
      await ownPool?.end();
    }
  });
}
