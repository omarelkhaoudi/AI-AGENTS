import { join } from "node:path";
import { existsSync } from "node:fs";
import { buildApi } from "./api/server.js";
import { loadFoundationConfig } from "./config.js";
import { createN8nClientFromConfig } from "./integrations/n8n-runtime.js";
import { loadDotEnvIfPresent } from "./load-dotenv.js";
import { createRepository } from "./persistence/repository-factory.js";
import { createMvpToolRegistry } from "./tools/mvp-tools.js";
import { createDatabasePlanStore, createFilePlanStore } from "./agent/plan-store.js";
import { storeBooksInDatabase } from "./agent/json-book.js";
import { createDatabaseConversationStore, createFileConversationStore } from "./agent/conversation-store.js";
import { createDatabaseWorkshopStore, createFileWorkshopStore } from "./agent/workshop-book.js";
import { createFileDesignProfileBook } from "./agent/design-office.js";
import { createFileAiUsageBook } from "./agent/ai-usage.js";
import { createDatabaseCashBook, createFileCashBook } from "./agent/cash-book.js";
import { createDatabaseHrBook, createFileHrBook } from "./agent/hr-book.js";
import { createFileAdminBook } from "./agent/admin-book.js";
import { createDatabaseClientBook, createFileClientBook } from "./agent/client-book.js";
import { isDatabaseUrlConfigured } from "./persistence/repository-factory.js";
import { createDatabaseStockBook, createFileStockBook } from "./agent/stock-book.js";
import { createFilePrivacyBook } from "./agent/privacy-book.js";
import { createFileBudgetBook } from "./agent/budget-book.js";
import { createFileCapacityBook } from "./agent/workshop-capacity.js";
import { DEFAULT_SETTINGS_PATH, createCompanySettingsBook } from "./company/company-settings.js";
import { applyCompanySettings, isPilotCompany } from "./company/company-profile.js";
import { createFileOnboardingBook, sectorOf } from "./company/onboarding.js";
import { createFileRightsBook } from "./security/rights.js";
import { createFileQualityGridBook } from "./agent/quality-control.js";
import { createFileBrandKitBook } from "./company/brand-kit.js";
import { createFileReportBook } from "./agent/periodic-reports.js";
import { createFileSubscriptionBook } from "./agent/subscription-book.js";
import { createFileImprovementBook } from "./agent/improvement-book.js";
import { createFileFollowUpBook } from "./agent/sales-book.js";
import { createFileTeamBook } from "./agent/team-book.js";
import { SPECIALIST_IDS } from "./agent/agent-team.js";
import { createFileEmailOutbox } from "./agent/email-outbox.js";
import { createFileEmailInbox } from "./agent/email-inbox.js";
import { createImapReader, imapSettingsFromEnv } from "./integrations/email-imap.js";
import { createFileWhatsAppInbox } from "./agent/whatsapp-inbox.js";
import { createFileSocialInbox } from "./agent/social-inbox.js";
import { createFileAgentConfig } from "./agent/agent-config.js";
import { templateFromEnv } from "./agent/team-templates.js";
import { planFromEnv } from "./company/plans.js";
import { createFileAutomationBook } from "./agent/automation.js";
import { createFileMessageDraftBook } from "./agent/message-drafts.js";
import { createFileWhatsAppLineBook } from "./agent/whatsapp-lines.js";
import { createFilePilotMeasureBook } from "./agent/pilot-measure.js";
import { createFileWhatsAppDossierBook } from "./agent/whatsapp-dossiers.js";
import { createFileClientFollowUpBook } from "./agent/client-follow-ups.js";
import { createFileAutonomyBook } from "./agent/autonomy.js";
import { createFileValidationLaterBook } from "./agent/validation-later.js";
import { createFileReceiptStore } from "./agent/receipt-store.js";
import { DATA_DIR } from "./agent/json-book.js";
import { DEFAULT_ARCHIVE_DIR } from "./agent/document-register.js";

// The first statement, because everything below reads process.env: the port, the
// configuration, the repository factory and the workflow client. Without this the
// file was never read at all, and a .env setting AUTH_MODE or WORKFLOW_ENABLED
// was silently ignored by the server while npm run db:seed honoured it.
//
// Imports are hoisted, so the modules above are evaluated before this runs. That
// is safe only because none of them reads process.env at import time; each reads
// it when called, below. Keep it that way.
loadDotEnvIfPresent();

const port = Number.parseInt(process.env.PORT ?? "3000", 10);
const host = process.env.HOST ?? "127.0.0.1";
const config = loadFoundationConfig();
const repository = await createRepository();
// With a database, every book of data/ is kept in it (json-book.js): each file
// is copied in once at its first reading and left in place.
const booksInDatabase = isDatabaseUrlConfigured(process.env.DATABASE_URL);
if (booksInDatabase) {
  storeBooksInDatabase(repository);
}

// The workflow bridge is opened here or nowhere. With WORKFLOW_ENABLED off there
// is no client, so no registry is injected and buildApi keeps exactly the
// behaviour it had: twenty one tools, none of them able to leave the process.
const workflowClient = createN8nClientFromConfig(config);
const toolRegistry = workflowClient
  ? createMvpToolRegistry({ repository, workflowClient })
  : null;

// The Director's action plans are kept in data/ (ignored by git), so they
// survive a restart and can be followed over several days.
const planStore = booksInDatabase ? createDatabasePlanStore({ repository }) : createFilePlanStore(process.env.HKIDS_PLANS_PATH ? { path: process.env.HKIDS_PLANS_PATH } : {});

// The Director's conversations, under data/conversations/, so a restart does
// not make it forget what it was just told.
const conversationStore = booksInDatabase ? createDatabaseConversationStore({ repository }) : createFileConversationStore();

// The workshop book, in data/atelier.json: what happened to each order.
// In the database when there is one (cockpit_books, « atelier »), as the clients.
const workshopStore = isDatabaseUrlConfigured(process.env.DATABASE_URL)
  ? createDatabaseWorkshopStore({ repository, onImport: (orders) => console.log(`Carnet d'atelier copié de data/atelier.json dans la base : ${Object.keys(orders ?? {}).length} commande(s) (le fichier reste en place).`) })
  : createFileWorkshopStore();

// The workshop profile the dessinateur méthodes draws with, in
// data/atelier-profil.json: real thicknesses, assembly clearances.
const designProfileBook = createFileDesignProfileBook();

// What the AI costs, counted at each call to the model (data/couts-ia.json).
// HKIDS_AI_BUDGET_USD sets a monthly budget, alerted at 80 % and 100 %.
const aiUsageBook = createFileAiUsageBook();

// The cash book (data/caisse.json), the anomalies and their rules
// (data/amelioration.json), and the team with its feed (data/equipe.json).
// An expense of HKIDS_EXPENSE_ALERT_DH or more (2 000 DH by default) waits
// for the direction's approval; its receipts go to data/justificatifs/.
// In the database when there is one (cockpit_books, « caisse »), as the clients.
const cashOptions = Number(process.env.HKIDS_EXPENSE_ALERT_DH) > 0 ? { expenseThreshold: Number(process.env.HKIDS_EXPENSE_ALERT_DH) } : {};
const cashBook = isDatabaseUrlConfigured(process.env.DATABASE_URL)
  ? createDatabaseCashBook({ repository, ...cashOptions, onImport: (state) => console.log(`Mouvements de caisse copiés de data/caisse.json dans la base : ${state.entries?.length ?? 0} (le fichier reste en place).`) })
  : createFileCashBook(cashOptions);
const improvementBook = createFileImprovementBook();
const teamBook = createFileTeamBook({ agents: SPECIALIST_IDS });

// The quotes' follow-ups (data/relances.json). A quote with no news for
// HKIDS_FOLLOW_UP_DAYS days (5 by default) is to follow up.
const followUpBook = createFileFollowUpBook(Number(process.env.HKIDS_FOLLOW_UP_DAYS) > 0 ? { days: Number(process.env.HKIDS_FOLLOW_UP_DAYS) } : {});

// A late or blocked step is analysed by its agent as soon as it is found;
// HKIDS_AUTO_ANALYSIS=off leaves it for the direction to ask.
const autoAnalyseAnomalies = process.env.HKIDS_AUTO_ANALYSIS !== "off";

// What went through the company's WhatsApp Business number (data/whatsapp.json).
// The number itself is configured by the WHATSAPP_* keys of .env.
const whatsAppStore = createFileWhatsAppInbox();
// What left the company's e-mail address (data/emails.json).
const emailOutbox = createFileEmailOutbox();
// The company's mailbox (IMAP_* in .env), read every IMAP_POLL_MINUTES.
const emailInbox = createFileEmailInbox();
const imapSettings = imapSettingsFromEnv(process.env);
const imapReader = imapSettings.configured ? createImapReader(imapSettings) : null;
// Instagram and Facebook messages, replies and prospects (data/reseaux.json).
const socialStore = createFileSocialInbox();
// Each agent's settings and reference documents (data/agents.json, data/agents-documents/).
// Its team follows the template chosen at creation (HKIDS_TEAM_TEMPLATE) and
// what the plan opens (HKIDS_PLAN): an unknown template stops the start.
const agentConfigStore = createFileAgentConfig({ agents: SPECIALIST_IDS, templateId: templateFromEnv(), plan: planFromEnv() });
const automationBook = createFileAutomationBook();
// The messages the agents prepared, waiting for a person's decision.
const messageDraftBook = createFileMessageDraftBook();
const whatsAppLineBook = createFileWhatsAppLineBook();
const pilotMeasureBook = createFilePilotMeasureBook();
const whatsAppDossierBook = createFileWhatsAppDossierBook();
const clientFollowUpBook = createFileClientFollowUpBook();
const whatsAppPieceStore = createFileReceiptStore({ dir: join(DATA_DIR, "whatsapp-pieces"), extensions: ["jpg", "png", "webp", "pdf", "docx", "xlsx", "ogg", "mp3", "m4a", "aac", "amr", "mp4", "3gp"] });
// The day each validation put off comes back.
const validationLaterBook = createFileValidationLaterBook();
// The tasks' proofs: the photos and PDFs sent when a task is finished.
const taskProofStore = createFileReceiptStore({ dir: join(DATA_DIR, "preuves") });
// The team's employees, absences and leave (data/rh.json).
// In the database when there is one (cockpit_books, « rh »), as the clients.
const hrBook = isDatabaseUrlConfigured(process.env.DATABASE_URL)
  ? createDatabaseHrBook({ repository, onImport: (state) => console.log(`Équipe copiée de data/rh.json dans la base : ${state.employees?.length ?? 0} salarié(s), ${state.events?.length ?? 0} événement(s), ${state.leaves?.length ?? 0} congé(s) (le fichier reste en place).`) })
  : createFileHrBook();
const adminBook = createFileAdminBook();
// The clients' and prospects' sheets: in the database when there is one (the
// cockpit_books table, data/clients.json copied in once and left in place),
// else in data/clients.json.
const clientBook = booksInDatabase
  ? createDatabaseClientBook({ repository, onImport: (state) => console.log(`Fiches clients copiées de data/clients.json dans la base : ${state.clients?.length ?? 0} (le fichier reste en place).`) })
  : createFileClientBook();

// The company's sheet, applied to the cockpit each time it is saved.
// Inside its container, the cockpit is started again by Docker when it ends:
// the direction applies the plans of its sheet so (POST /api/company/restart).
const restartable = existsSync("/.dockerenv") || process.env.COCKPIT_CAN_RESTART === "true";
const companySettingsBook = createCompanySettingsBook({ path: process.env.COMPANY_SETTINGS_PATH?.trim() || DEFAULT_SETTINGS_PATH, apply: applyCompanySettings });
// In the database when there is one (cockpit_books, « stock »), as the clients.
const stockBook = isDatabaseUrlConfigured(process.env.DATABASE_URL)
  ? createDatabaseStockBook({ repository, onImport: (state) => console.log(`Stock copié de data/stock.json dans la base : ${state.items?.length ?? 0} matière(s), ${state.movements?.length ?? 0} mouvement(s) (le fichier reste en place).`) })
  : createFileStockBook();
const budgetBook = createFileBudgetBook();
const reportBook = createFileReportBook();
const capacityBook = createFileCapacityBook();
// What each role of the company may do, set by its owner (data/droits.json).
const rightsBook = createFileRightsBook();
const qualityGridBook = createFileQualityGridBook();
const brandKitBook = createFileBrandKitBook();
const onboardingBook = createFileOnboardingBook({ sector: () => sectorOf({ pilot: isPilotCompany() }) });
// The client companies' subscriptions, when this cockpit sells them (data/abonnements.json).
const subscriptionBook = createFileSubscriptionBook();

// The Administratif files each devis, bon and facture in a folder per client:
// DocumentsH-KIDS Administratif unless HKIDS_ARCHIVE_DIR says where.
const archiveDir = process.env.HKIDS_ARCHIVE_DIR?.trim() || DEFAULT_ARCHIVE_DIR;

// exampleData: false — a company reads its own books, never the invented ones.
const app = buildApi({ exampleData: false, repository, companyId: process.env.HKIDS_COMPANY_ID?.trim() || "hkids", config, toolRegistry, planStore, conversationStore, workshopStore, designProfileBook, aiUsageBook, cashBook, improvementBook, teamBook, followUpBook, hrBook, adminBook, clientBook, companySettingsBook, onboardingBook, rightsBook, restart: restartable ? () => app.close().catch(() => {}).finally(() => process.exit(0)) : null, stockBook, privacyBook: createFilePrivacyBook(), budgetBook, capacityBook, qualityGridBook, brandKitBook, reportBook, subscriptionBook, autoAnalyseAnomalies, whatsAppStore, emailOutbox, emailInbox, imapReader, booksInDatabase, socialStore, agentConfigStore, automationBook, messageDraftBook, whatsAppLineBook, pilotMeasureBook, whatsAppDossierBook, whatsAppPieceStore, clientFollowUpBook, autonomyBook: createFileAutonomyBook(), validationLaterBook, taskProofStore, archiveDir });

// Every half hour, the workshop book is read for steps that became late, and
// the quotes for follow-ups that became due.
const sweep = setInterval(() => {
  app.sweepAnomalies().catch((error) => app.log.error(error));
  app.sweepFollowUps().catch((error) => app.log.error(error));
  app.sweepClientFollowUps().catch((error) => app.log.error(error));
  app.sweepAutonomy().catch((error) => app.log.error(error));
  app.sweepTasks().catch((error) => app.log.error(error));
  app.sweepSubscriptions().catch((error) => app.log.error(error));
  app.sweepReports().catch((error) => app.log.error(error));
  app.syncArchive();
}, 30 * 60 * 1000);
sweep.unref();

// On a stop (a new version deployed), the server stops taking requests, lets
// those on their way finish (an agent's answer takes a while), and only then
// lets go of the database they still need.
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, async () => {
    await app.close();
    await repository.disconnect();
    process.exit(0);
  });
}

try {
  await app.listen({ port, host });
  app.syncArchive();
  app.subscribeSocialPage().catch((error) => app.log.error(error));
  app.subscribeWhatsAppAccount().catch((error) => app.log.error(error));
} catch (error) {
  app.log.error(error);
  process.exit(1);
}
