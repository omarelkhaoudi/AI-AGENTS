import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildApi } from "../api/server.js";
import { InMemoryRepository } from "../persistence/in-memory-repository.js";
import { HkidsDocumentService } from "../documents/document-service.js";
import { createSecurityConfig } from "../security/security-config.js";
import { createApiTokenMaterial } from "../security/api-token.js";
import { SPECIALIST_IDS } from "../agent/agent-team.js";
import { createMemoryPlanStore } from "../agent/plan-store.js";
import { createMemoryConversationStore } from "../agent/conversation-store.js";
import { createMemoryWorkshopStore } from "../agent/workshop-book.js";
import { createMemoryCashBook } from "../agent/cash-book.js";
import { createMemoryImprovementBook } from "../agent/improvement-book.js";
import { createMemoryTeamBook } from "../agent/team-book.js";
import { createMemoryFollowUpBook } from "../agent/sales-book.js";
import { createMemoryHrBook } from "../agent/hr-book.js";
import { createMemoryAdminBook } from "../agent/admin-book.js";
import { createMemoryStockBook } from "../agent/stock-book.js";
import { createMemorySubscriptionBook } from "../agent/subscription-book.js";
import { createMemoryAutomationBook } from "../agent/automation.js";
import { createMemoryWhatsAppInbox } from "../agent/whatsapp-inbox.js";
import { createMemorySocialInbox } from "../agent/social-inbox.js";
import { createMemoryEmailInbox } from "../agent/email-inbox.js";
import { createMemoryEmailOutbox } from "../agent/email-outbox.js";
import { createMemoryAgentConfig } from "../agent/agent-config.js";
import { createAiUsage, createMemoryAiUsageBook } from "../agent/ai-usage.js";
import { createCompanySettingsBook } from "../company/company-settings.js";
import { COMPANY, applyCompanySettings } from "../company/company-profile.js";
import { DEMO_ACCOUNTS, DEMO_COMPANY } from "./demo-company.js";
import { seedDemo } from "./demo-seed.js";

// The public demonstration (cahier des charges de refonte, section 9): the
// real cockpit, opened to anyone without an account, on an invented company.
//
// One cockpit is built in memory — no database, no key, no service — and
// filled with two months of a workshop's life (demo-seed.js). Once filled it is
// sealed: every visitor shares one session that reads everything and writes
// nothing (buildApi's publicDemo), so nothing a visitor does reaches the next
// one, and there is nothing to protect but the server's time. Le Gérant
// answers there from the books, without a model (demo-answers.js).
//
// The cockpit's modules take the company's identity from the environment as
// they load: this module is imported by demo-server.js only, after it has set
// the demonstration's company and removed everything else.

// What an anonymous visitor may ask per minute and per route: a person
// reading the cockpit stays far below, a script is slowed.
const DEMO_RATE_LIMITS = Object.freeze({ RATE_LIMIT_READ_MAX: "150", RATE_LIMIT_WRITE_MAX: "12", RATE_LIMIT_DECISION_MAX: "12", RATE_LIMIT_LOGIN_MAX: "12" });

export async function createPublicDemo({ signupUrl = null, trustProxy = false, logger = false, now = () => new Date(), log = () => {} } = {}) {
  if (COMPANY.name !== DEMO_COMPANY.name) {
    throw new Error("The public demonstration must be started by src/demo-server.js: the cockpit loaded another company's identity.");
  }

  // The folder of this demonstration: the documents it issues, its company
  // sheet and its logo. Removed when the demonstration closes.
  const work = await mkdtemp(join(tmpdir(), "le-gerant-demo-"));
  await mkdir(join(work, "data"), { recursive: true });

  // The demonstration's clock: the real time, except while it is filled, when
  // each gesture is dated in the weeks before (demo-seed.js sets it and gives
  // it back). The cockpit and each of its books read this clock.
  let frozenAt = null;
  const clock = () => (frozenAt === null ? now() : new Date(frozenAt));
  const seedClock = Object.freeze({
    now: clock,
    set(value) {
      frozenAt = new Date(value).getTime();
    },
    reset() {
      frozenAt = null;
    }
  });

  const repository = new InMemoryRepository();
  for (const account of DEMO_ACCOUNTS) {
    await repository.upsertUser({ ...account, status: "active" });
  }
  // The sessions the company is filled with, and the one the visitors share.
  // No account has a password: nobody signs in, the seal aside.
  const session = async (userId, name) => {
    const material = createApiTokenMaterial({ userId, name });
    await repository.createApiToken(material.record);
    return material.secret;
  };
  const tokens = { direction: await session("direction", "demo-seed"), atelier: await session("atelier", "demo-seed") };

  const teamBook = createMemoryTeamBook({ clock, agents: SPECIALIST_IDS });
  const stores = {
    planStore: createMemoryPlanStore({ clock }),
    conversationStore: createMemoryConversationStore(),
    workshopStore: createMemoryWorkshopStore({ clock }),
    cashBook: createMemoryCashBook({ clock }),
    improvementBook: createMemoryImprovementBook({ clock }),
    teamBook,
    followUpBook: createMemoryFollowUpBook({ clock }),
    hrBook: createMemoryHrBook({ clock }),
    adminBook: createMemoryAdminBook({ clock }),
    stockBook: createMemoryStockBook({ clock }),
    subscriptionBook: createMemorySubscriptionBook({ clock }),
    automationBook: createMemoryAutomationBook(),
    whatsAppStore: createMemoryWhatsAppInbox({ clock }),
    socialStore: createMemorySocialInbox({ clock }),
    emailInbox: createMemoryEmailInbox({ clock }),
    emailOutbox: createMemoryEmailOutbox({ clock }),
    agentConfigStore: createMemoryAgentConfig({ clock, agents: SPECIALIST_IDS, templateId: "fabricant", plan: null }),
    // No model is ever called: the ledger of the AI's costs stays empty.
    aiUsage: createAiUsage({ book: createMemoryAiUsageBook(), clock, stopAtBudget: false })
  };

  let sealed = false;
  let visitor = null;
  const app = buildApi({
    repository,
    logger,
    documentService: new HkidsDocumentService({ repository, outputDir: join(work, "documents") }),
    dataDir: join(work, "data"),
    // The company's sheet in the folder of this run and not in memory: the
    // documents print the logo from its file, and there is one only there.
    companySettingsBook: createCompanySettingsBook({ path: join(work, "data", "company-settings.json"), clock, apply: applyCompanySettings }),
    loadCatalogue: async () => ({ available: false, path: "", catalogue: [] }),
    security: createSecurityConfig({ NODE_ENV: "production", AUTH_MODE: "token", DIRECTION_TWO_FACTOR: "off", TRUST_PROXY: trustProxy ? "true" : "false", ...DEMO_RATE_LIMITS }),
    ...stores,
    // No key, no service: neither model, nor voice, nor search by meaning,
    // nor portal, nor card payment. The demonstration sells no subscription.
    agentClient: null,
    whatsAppTranscriber: null,
    documentEmbedder: null,
    portalPublicKey: null,
    portalUrl: null,
    subscription: null,
    saasOperator: false,
    suspended: false,
    // The pilot's indicators cover the two months the books hold.
    pilotStart: new Date(now().getTime() - 60 * 86_400_000).toISOString().slice(0, 10),
    publicDemo: { sealed: () => sealed, visitor: () => visitor, signupUrl },
    clock
  });
  await app.ready();

  let report = null;
  try {
    report = await seedDemo({ app, repository, tokens, stores, company: DEMO_COMPANY, clock: seedClock, now: now(), log });
  } finally {
    // Whatever happened while filling, the demonstration lives at the real time.
    seedClock.reset();
  }

  // The visit opens: the sessions that filled the books are closed, and the
  // audit log stops there — a public page must not grow a journal of what its
  // visitors tried, nor keep anything about them.
  for (const token of await Promise.resolve(repository.listApiTokens?.({}) ?? [])) {
    if (token.name === "demo-seed" && typeof repository.revokeApiToken === "function") {
      await repository.revokeApiToken(token.id);
    }
  }
  repository.createAuditEvent = async () => null;
  visitor = Object.freeze({ token: await session("direction", "demo-visite"), user: Object.freeze({ name: DEMO_ACCOUNTS[0].name, role: DEMO_ACCOUNTS[0].role }) });
  sealed = true;

  return Object.freeze({
    app,
    report,
    async close() {
      await app.close();
      await rm(work, { recursive: true, force: true }).catch(() => {});
    }
  });
}
