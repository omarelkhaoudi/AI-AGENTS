import { DirectorAgentError, createDirectorAgentFromEnv, withObjectiveMeasure } from "../agent/director-agent.js";
import { DOCUMENT_LABELS, createDocumentArchive, frenchDate } from "../agent/document-register.js";
import { renderXlsx, xlsxFileName } from "../documents/xlsx-writer.js";
import { OBJECTIVE_DOMAINS } from "../agent/sales-objective.js";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createMvpAgentHierarchy } from "../agents/default-agents.js";
import { createBusinessMemoryRepository } from "../business-memory/repository-factory.js";
import { seedMvpAgents } from "../agents/seed.js";
import { loadFoundationConfig } from "../config.js";
import { PlannerConfigurationError, createPlannerFromConfig } from "../director/planner-factory.js";
import { PlannerContractError, PlanningError } from "../director/planner-contract.js";
import { orchestrateRequest } from "../director/request-orchestration.js";
import { AUDIT_EVENT_LABELS, AUDIT_EVENT_TYPES, AUDIT_SENSITIVE_TYPES, createAuditEvent } from "../observability/audit.js";
import { InMemoryRepository } from "../persistence/in-memory-repository.js";
import { IdempotencyConflictError, assertRepositoryContract } from "../persistence/repository-contract.js";
import { ApprovalStateError } from "../security/approval.js";
import {
  approveApprovalRequest,
  executeApprovedApproval,
  rejectApprovalRequest
} from "../security/approval-flow.js";
import { applyPublicationApprovalDecision, isPublicationApproval } from "../social/publication-service.js";
import { SocialServiceError, createSocialService, isSocialReplyApproval } from "../social/social-service.js";
import { clientExchanges } from "../agent/client-exchanges.js";
import { approvedContent, isDiscountApproval, needsDiscountApproval, requestDiscountApproval } from "../documents/discount-approval.js";
import { createMemorySocialInbox } from "../agent/social-inbox.js";
import { createMetaSocialClient, loadMetaSocialConfig } from "../integrations/meta-social.js";
import { agentPhotos, sendAgentMedia } from "../agent/agent-photos.js";
import { AGENT_AVATARS, AGENT_COLORS, AgentConfigError, MAX_AGENT_NAME_CHARS, checkAnswer, createMemoryAgentConfig } from "../agent/agent-config.js";
import { AGENT_REQUIRES, TEAM_TEMPLATES, allowedAgents, maxAgents, templateFromEnv } from "../agent/team-templates.js";
import { MAX_REFERENCE_BYTES, ReferenceReadError, readReferenceFile } from "../agent/reference-reader.js";
import { ToolExecutionService, ToolExecutionServiceError } from "../tools/execution-service.js";
import { createMvpToolRegistry } from "../tools/mvp-tools.js";
import { CONSISTENCY_DOMAINS, checkConsistency } from "../agent/consistency.js";
import { PlanStoreError, createMemoryPlanStore } from "../agent/plan-store.js";
import { ORDER_ROLE_IDS, WORKSHOP_STEPS, WorkshopError, applyWorkshopRoute, createMemoryWorkshopStore, createWorkshop, workshopRoute, workshopStepLabel } from "../agent/workshop-book.js";
import { COMPANY, FILE_TAG, applyCompanySettings, brandPage, currencyText, isPilotCompany, missingForIssue, moneySymbol, priceMode, privacyMention, setAgentBrief, setPriceMode } from "../company/company-profile.js";
import { OnboardingError, agentBrief, createMemoryOnboardingBook, onboardingProgress, sectionsFor, sectorOf, welcomeConversation } from "../company/onboarding.js";
import { COMPANY_IMAGES, CONFIDENTIAL_FIELDS, CompanySettingsError, FONT_FAMILIES, MAX_LOGO_BYTES, SETTING_FIELDS, STAMP_MODES, createCompanySettingsBook } from "../company/company-settings.js";
import { ACTIVE_PAYMENT_SCHEDULE_RULES, STANDARD_PAYMENT_SCHEDULE_RULE_ID } from "../documents/payment-schedule.js";
import { PURCHASE_ORDER_PAYMENT_PLANS } from "../documents/purchase-order.js";
import { companyLogoPath } from "../documents/hkids-template.js";
import { EXPORT_README, buildDataExport, exportFileName } from "../company/data-export.js";
import { DATA_DIR } from "../agent/json-book.js";
import { assertSeatAvailable, planFromEnv } from "../company/plans.js";
import { AUTOMATION_ACTIONS, AUTOMATION_EVENTS, AutomationError, MAX_RUNS_PER_RULE_PER_DAY, createAutomation, createMemoryAutomationBook } from "../agent/automation.js";
import { HrBookError, LEAVE_STATUSES as HR_LEAVE_STATUSES, createMemoryHrBook } from "../agent/hr-book.js";
import { AdminBookError, createMemoryAdminBook } from "../agent/admin-book.js";
import { CLIENT_STATUSES, ClientBookError, clientReference, clientView, createMemoryClientBook, nameKey, searchClients } from "../agent/client-book.js";
import { letterhead } from "../agent/admin-tools.js";
import { SubscriptionError, createMemorySubscriptionBook } from "../agent/subscription-book.js";
import { CASH_CATEGORIES, CASH_METHODS, CONFIDENTIAL_CATEGORIES, CashBookError, EXPENSE_STATUSES, OPENING_CATEGORY, createMemoryCashBook, describeEntry, localDay } from "../agent/cash-book.js";

export const DEFAULT_COMPANY_ID = "hkids";
import { readClientReply, readingActions } from "../agent/reply-reading.js";
import { LANGUAGES, detectLanguage, languageOfMessages } from "../agent/languages.js";
import { ANOMALY_STATUSES, ImprovementError, LINKED_CHOICES, RULE_STATUSES, SEVERITIES, TASK_STATUSES, createMemoryImprovementBook, instructionGroups, linkedTroubles, taskBoard, taskMessageText, taskStatus } from "../agent/improvement-book.js";
import { createMemoryReceiptStore } from "../agent/receipt-store.js";
import { TeamBookError, createMemoryTeamBook } from "../agent/team-book.js";
import { minutesPerMissionFromEnv, pilotIndicators, pilotPeriod } from "../agent/pilot-indicators.js";
import { PILOT_ACTS, PilotMeasureError, createMemoryPilotMeasureBook, createPilotMeasureSettings, pilotMeasure } from "../agent/pilot-measure.js";
import { COMMERCIAL_RULE_LIMITS, commercialFacts, readCommercialRules } from "../agent/commercial-alerts.js";
import { StockBookError, createMemoryStockBook, stockFacts } from "../agent/stock-book.js";
import { supplierOrdersOverview } from "../agent/supplier-orders.js";
import { delayRiskFacts, workingDaysUntil } from "../agent/delay-risks.js";
import { performanceRecommendations, performanceReport } from "../agent/performance.js";
import { AUTHORISABLE_KINDS, AUTONOMY_CHANNELS, AUTONOMY_LEVELS, AutonomyError, RECIPIENT_SCOPES, createMemoryAutonomyBook } from "../agent/autonomy.js";
import { PRIVACY_REQUEST_KINDS, PrivacyBookError, createMemoryPrivacyBook, processingRegister } from "../agent/privacy-book.js";
import { REPORT_FIRST_HOUR, REPORT_FORMS, REPORT_KINDS, REPORT_LAST_HOUR, REPORT_SECTIONS, ReportError, composeReport, createMemoryReportBook, reportDue, reportPeriod, reportRecipients } from "../agent/periodic-reports.js";
import { activityModule, anomalyModule, composeDayBrief } from "../agent/day-brief.js";
import { composeDemoAnswer } from "../agent/demo-answers.js";
import { BUDGET_CATEGORIES, BudgetBookError, budgetFacts, budgetStatus, createMemoryBudgetBook } from "../agent/budget-book.js";
import { QUALITY_GRID_MODELS, QualityError, createMemoryQualityGridBook } from "../agent/quality-control.js";
import { BRAND_FORMATS, BrandKitError, MAX_BRAND_IMAGES, createMemoryBrandKitBook } from "../company/brand-kit.js";
import { CapacityError, stepLabels as capacityStepLabels, capacityFacts, createMemoryCapacityBook, workshopSchedule } from "../agent/workshop-capacity.js";
import { orderMargins, receivables } from "../agent/business-analysis.js";
import { FOLLOW_UP_FIELDS, FOLLOW_UP_MODES, FOLLOW_UP_RULE_KINDS, FollowUpRuleError, createClientFollowUps, createMemoryClientFollowUpBook, followUpCandidates } from "../agent/client-follow-ups.js";
import { SPECIALISTS, SPECIALIST_IDS } from "../agent/agent-team.js";
import { createMemoryWhatsAppInbox } from "../agent/whatsapp-inbox.js";
import { DOSSIER_LABELS, LINK_STATUSES, WhatsAppDossierError, createWhatsAppDossiers, withDossiers } from "../agent/whatsapp-dossiers.js";
import { createMemoryConversationStore } from "../agent/conversation-store.js";
import { retryingFetch } from "../integrations/retry.js";
import { purgeConversations } from "../agent/retention.js";
import { dataProcessingNotice } from "../agent/data-processing.js";
import { createMemoryEmailOutbox } from "../agent/email-outbox.js";
import { createMemoryEmailInbox } from "../agent/email-inbox.js";
import { createEmailPoller } from "../agent/email-poller.js";
import { imapSettingsFromEnv } from "../integrations/email-imap.js";
import { EmailError, MAX_ATTACHMENTS, createSmtpMailer, emailSettingsFromEnv, isEmailAddress } from "../integrations/email-smtp.js";
import { createWhatsAppGateway } from "../agent/whatsapp-gateway.js";
import { MessageDraftError, createMemoryMessageDraftBook, createMessageDrafts } from "../agent/message-drafts.js";
import { LINE_STATUSES, WhatsAppLineError, createMemoryWhatsAppLineBook, createWhatsAppLines } from "../agent/whatsapp-lines.js";
import { createMemoryValidationLaterBook, createValidationLater, postponeDate } from "../agent/validation-later.js";
import { WHATSAPP_MESSAGE_TOOL, normalizeWhatsAppNumber, whatsAppLink } from "../agent/whatsapp.js";
import { EMAIL_MESSAGE_TOOL } from "../agent/email-messages.js";
import { FOLLOW_UP_CHANNELS, SALE_CHANNELS, SalesBookError, createMemoryFollowUpBook, dueReminders, isoDay, quotePipeline, salesReport } from "../agent/sales-book.js";
import { createCatalogueLoader } from "../agent/catalogue.js";
import { REPORT_AXES, commercialReport } from "../agent/commercial-report.js";
import { assignTask, recordFollowUp, updateTask } from "../agent/company-tools.js";
import { createOpenAiTranscriberFromEnv } from "../agent/transcriber.js";
import { createOpenAiEmbedderFromEnv } from "../agent/semantic-search.js";
import { WhatsAppCloudError, createWhatsAppCloudClient, loadWhatsAppCloudConfig, verifyWebhookSignature } from "../integrations/whatsapp-cloud.js";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { AuthenticationError, authenticatePrincipal, createPrincipal, extractBearerToken } from "../security/authentication.js";
import { assertCapability, roleSatisfiesCapability } from "../security/authorization.js";
import { DEFAULT_RATE_LIMITS, createSecurityConfig } from "../security/security-config.js";
import { createApiTokenMaterial, hashApiTokenSecret } from "../security/api-token.js";
import { burnPasswordCheck, hashPassword, verifyPassword } from "../security/password.js";
import { createOwnership, teamOf } from "../security/ownership.js";
import { COMPANY_ROLE_LABELS, SCOPES as RIGHT_SCOPES, RightsError, MODULES as RIGHT_MODULES, ACTIONS as RIGHT_ACTIONS, AGENT_LABELS as RIGHT_AGENTS, ADJUSTABLE_ROLES, createMemoryRightsBook, limitToPlan, moduleInPlan, rightsFor, routeRight } from "../security/rights.js";
import { planRightsModules } from "../company/plans.js";
import { createStorageMeter, storageFull } from "../company/storage-usage.js";
import { PortalBillingError, createPortalBilling } from "../integrations/portal-billing.js";
import { StripeError, createStripeClient, stripeSettingsFromEnv, verifyStripeSignature } from "../integrations/stripe.js";
import { COCKPIT_ROLE_OF, PortalTokenError, createUsedTicketBook, publicKeyFrom, verifyPortalNotice, verifyPortalTicket } from "../security/portal-token.js";
import QRCode from "qrcode";
import {
  createRecoveryCodes,
  createTotpSecret,

  hashRecoveryCode,
  looksLikeRecoveryCode,
  otpauthUri,
  useRecoveryCode,
  verifyTotp
} from "../security/two-factor.js";
import { HkidsDocumentService, normalizeDocumentError } from "../documents/document-service.js";
import { renderPreviewPdf } from "../documents/preview-pdf.js";
import { createAiUsageFromEnv, createMemoryAiUsageBook } from "../agent/ai-usage.js";
import { JOURNAL_COLUMNS, accountsFromEnv, buildJournal, journalRows } from "../agent/accounting-export.js";
import { AccountingPackError, buildAccountingPack, packFileName } from "../agent/accounting-pack.js";
import { sageExport } from "../agent/sage-export.js";
import { createCommercialFileService, normalizeCommercialFileError } from "../documents/commercial-file-service.js";
import { companyRecords } from "../agent/company-records.js";
import { BUSINESS_DATA_SOURCES } from "../business-memory/source.js";

// The one outbound tool. It is never routed by a planner, so the only way to
// raise it is the dedicated endpoint below, and the only way to send it is a
// human approval.
const DELAY_ALERT_TOOL_ID = "notify_delay_alert";
const PRODUCT_DATASHEET_TOOL_ID = "get_product_datasheet";
const DATASHEET_QUOTE_TOOL_ID = "prepare_quote_from_datasheet";

// A document generated for good, as the automations name it.
const DOCUMENT_EVENTS = Object.freeze({
  quote: "devis_emis",
  purchase_order: "devis_accepte",
  invoice: "facture_emise",
  delivery_note: "bl_emis",
  credit_note: "avoir_emis",
  payment_receipt: "recu_emis"
});

function dirhams(amount) {
  const value = Number(amount);
  return Number.isFinite(value) ? `${value.toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, " ")} ${moneySymbol()}` : "";
}

const FRONTEND_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "frontend");
const APP_ICONS = new Set(["icone-192.png", "icone-512.png", "icone-maskable-512.png", "apple-touch-icon.png", "favicon-32.png"]);
// The fonts and the browser libraries the pages need, copied into the
// frontend folder by scripts/vendor-frontend.mjs and served from here: the
// cockpit calls no other site.
const APP_FONTS = new Set(["inter-latin.woff2", "inter-latin-ext.woff2", "noto-sans-arabic.woff2"]);
const APP_VENDOR = new Set(["chart.umd.min.js"]);
const FRONTEND_ASSETS = Object.freeze({
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/app/styles.css": { file: "styles.css", type: "text/css; charset=utf-8" },
  "/app/interface-language.js": { file: "interface-language.js", type: "text/javascript; charset=utf-8" },
  "/app/shell.js": { file: "shell.js", type: "text/javascript; charset=utf-8" },
  "/app/charts.js": { file: "charts.js", type: "text/javascript; charset=utf-8" },
  "/app/welcome.js": { file: "welcome.js", type: "text/javascript; charset=utf-8" },
  "/app/avatars.js": { file: "avatars.js", type: "text/javascript; charset=utf-8" },
  "/app/demo-tour.js": { file: "demo-tour.js", type: "text/javascript; charset=utf-8" },
  "/suivi/": { file: "suivi.html", type: "text/html; charset=utf-8" },
  "/app/suivi.js": { file: "suivi.js", type: "text/javascript; charset=utf-8" }
});

export function buildApi({
  repository = new InMemoryRepository(),
  // The company this server holds the data of. An account of another company
  // is refused, whatever its role (CDC recette scenario 7).
  companyId = DEFAULT_COMPANY_ID,
  logger = false,
  seedAgents = true,
  planner = null,
  config = null,
  toolRegistry = null,
  security = null,
  businessMemory = null,
  documentService = null,
  directorAgent = null,
  // A stand-in for the OpenAI client, for tests: the agent is then built by
  // the server itself, with the real team tools behind it.
  agentClient = null,
  // Where the Director's action plans are kept. The server process passes a
  // file store; a test gets a store of its own in memory.
  planStore = null,
  // Where the Director's conversations are kept, the same way: a file store for
  // the server process, memory for a test.
  conversationStore = undefined,
  // Where the workshop book is kept, the same way again.
  workshopStore = null,
  // The cash book, the continuous-improvement book and the team book: files
  // for the server process, memory for a test.
  cashBook = null,
  improvementBook = null,
  teamBook = null,
  // The quotes' follow-ups (data/relances.json for the server process).
  followUpBook = null,
  // The team's book: employees, absences, leave (data/rh.json for the server process).
  hrBook = null,
  adminBook = null,
  // The clients' and prospects' sheets (data/clients.json for the server process).
  clientBook = null,
  // The company's own sheet (data/entreprise.json for the server process).
  companySettingsBook = null,
  // The start of the company: its questionnaire and steps (data/demarrage.json for the server process).
  onboardingBook = null,
  // The rights of the company's roles (data/droits.json for the server process).
  rightsBook = null,
  // Restarts this cockpit so that the plans of the sheet apply (the server
  // process gives it when something starts it again: Docker); null otherwise.
  restart = null,
  // The register of the materials in stock (data/stock.json for the server process).
  stockBook = null,
  // The direction's budgets and minimum cash (data/budgets.json for the server process).
  budgetBook = null,
  privacyBook = null,
  // The direction's scheduled reports and their settings (data/rapports.json).
  reportBook = null,
  // The workshop's step durations and capacity (data/capacite-atelier.json for the server process).
  capacityBook = null,
  // The direction's quality-control grid (data/controle-qualite.json for the server process).
  qualityGridBook = null,
  // The brand kit the marketing agent follows (data/kit-marque.json).
  brandKitBook = null,
  // The workshop profile of the dessinateur méthodes (data/atelier-profil.json).
  designProfileBook = null,
  // What the AI costs, call by call (data/couts-ia.json), or a ledger a test gives.
  aiUsageBook = null,
  aiUsage = null,
  // A new anomaly is handed to its agent for analysis at once. The server
  // process turns it on; a test does it by hand.
  autoAnalyseAnomalies = false,
  // The company's WhatsApp Business number: its settings (read from .env when
  // not given), where its messages are kept, and the fetch it calls Meta with.
  whatsAppConfig = null,
  whatsAppStore = null,
  // The company's e-mail: the mail server (SMTP_* in .env) and what left
  // through it (data/emails.json).
  emailMailer = null,
  emailOutbox = null,
  // What arrives at the company's address: the mailbox (IMAP_* in .env), read
  // by the server process only, and the e-mails kept (data/emails-recus.json).
  imapReader = null,
  emailInbox = null,
  whatsAppFetch = null,
  // Turns voice notes into text; from OPENAI_API_KEY when not given, null for none.
  whatsAppTranscriber = undefined,
  // The search by meaning in the agents' documents: from the OpenAI key by
  // default, null to keep the search by words alone.
  documentEmbedder = undefined,
  // The company's Facebook Page and Instagram account, the same way: settings
  // (from .env when not given), the inbox of messages and prospects
  // (data/reseaux.json for the server process) and the fetch Meta is called with.
  socialConfig = null,
  socialStore = null,
  socialFetch = null,
  // Each agent's settings: instructions, reference documents, forbidden
  // tools and notes (data/agents.json for the server process).
  agentConfigStore = null,
  // The direction's automations and their waiting actions
  // (data/automatisations.json for the server process).
  automationBook = null,
  // The messages the agents prepared, waiting for a person's decision
  // (data/messages-a-valider.json for the server process).
  messageDraftBook = null,
  // The company's WhatsApp numbers, their state (data/whatsapp-numeros.json
  // for the server process).
  whatsAppLineBook = null,
  // The hypotheses of the pilot's measure (data/mesure-pilote.json).
  pilotMeasureBook = null,
  // Which file each WhatsApp exchange belongs to (data/whatsapp-dossiers.json),
  // and the files the clients send there (data/whatsapp-pieces).
  whatsAppDossierBook = null,
  whatsAppPieceStore = null,
  // The clients' follow-ups the direction authorises (data/regles-relance.json).
  clientFollowUpBook = null,
  autonomyBook = null,
  // The tasks' proofs: photos and documents (data/preuves for the server).
  taskProofStore = null,
  // The day each validation of the repository put off comes back
  // (data/validations-reportees.json for the server process).
  validationLaterBook = null,
  // The subscription of this instance (HKIDS_PLAN); null for the pilot.
  subscription = planFromEnv(),
  // The pilot's indicators: the day it started (HKIDS_PILOT_START, AAAA-MM-JJ),
  // the default start of their period, and the minutes an agent's mission is
  // taken to save (HKIDS_PILOT_MINUTES_PER_MISSION), the direction's hypothesis.
  pilotStart = String(process.env.HKIDS_PILOT_START ?? "").trim(),
  minutesPerMission = minutesPerMissionFromEnv(),
  // The company's team template (HKIDS_TEAM_TEMPLATE, set by tenant.sh
  // create --modele=…): fabricant, H-KIDS' own, unless told otherwise.
  teamTemplate = templateFromEnv(),
  // Suspended for an unpaid subscription (HKIDS_SUSPENDED=on, set by
  // scripts/tenant.sh suspend): the cockpit is read only.
  suspended = String(process.env.HKIDS_SUSPENDED ?? "").trim().toLowerCase() === "on",
  // The public demonstration (demo/public-demo.js): anyone enters without an
  // account, as the direction of an invented company, and changes nothing.
  // { sealed(), visitor(), signupUrl }: sealed() is false while the company is
  // being filled through these same routes, true once visitors are let in;
  // visitor() gives the session they all share. Null: an ordinary cockpit.
  publicDemo = null,
  // The client companies' subscriptions, kept by the company selling the
  // cockpit (data/abonnements.json for the server process). Only an instance
  // with no plan of its own sells it: H-KIDS.
  subscriptionBook = null,
  // The portal, for the subscriptions this cockpit invoices (portal-billing.js);
  // made from PORTAL_URL and PLATFORM_BILLING_KEY when not given.
  portalBilling = null,
  // Card payment of the subscription invoices (integrations/stripe.js), from
  // STRIPE_* when not given; a test gives its own settings and client.
  stripeSettings = stripeSettingsFromEnv(),
  stripeClient = null,
  saasOperator = undefined,
  // The site's own address, for the links sent to clients. Left empty, a link
  // made from the cockpit takes the address the cockpit was opened at.
  publicBaseUrl = process.env.PUBLIC_BASE_URL ?? "",
  documentOutputDir = null,
  // Where the Administratif files the PDFs, one folder per client. Null (a
  // test): the register is read and searched, nothing is copied on the PC.
  archiveDir = null,
  // The folder of the company's books, for the export of its data. Null: the
  // project's data/ folder, as the books themselves use.
  dataDir = null,
  // The books kept in the database instead of data/: the export takes them
  // from there, never a stale file left in data/.
  booksInDatabase = false,
  // The platform's portal: the public key that checks its entry tickets
  // (PORTAL_PUBLIC_KEY) and its address, for « Changer d'entreprise »
  // (PORTAL_URL). Without the key nobody enters through the portal.
  portalPublicKey = publicKeyFrom(process.env.PORTAL_PUBLIC_KEY),
  portalUrl = String(process.env.PORTAL_URL ?? "").trim().replace(/\/+$/, "") || null,
  usedPortalTickets = null,
  // The product catalogue (data/catalogue-hkids.xlsx, or HKIDS_CATALOGUE_PATH):
  // its costs of revient give the margin planned on a quote.
  loadCatalogue = createCatalogueLoader(String(process.env.HKIDS_CATALOGUE_PATH ?? "").trim() ? { path: String(process.env.HKIDS_CATALOGUE_PATH).trim() } : {}),
  // Whether the invented records of src/demo may answer. A company's cockpit
  // (src/server.js) says no: its figures come from its own books or are
  // said to be missing.
  exampleData = true,
  // A seam, not a feature: the derived idempotency key names a day, and a test
  // cannot cross a day boundary by waiting for one.
  clock = () => new Date()
} = {}) {
  assertRepositoryContract(repository);
  const portalTickets = usedPortalTickets ?? createUsedTicketBook({ clock });
  const foundationConfig = config ?? loadFoundationConfig();
  const selectedPlanner = planner ?? createPlannerFromConfig(foundationConfig.planner);
  // Same factory as the tools: BUSINESS_MEMORY_PROVIDER moves the reports and
  // the customer directory to PostgreSQL together, never one without the other.
  const directoryMemory = businessMemory ?? createBusinessMemoryRepository();
  const examplesOff = !exampleData && directoryMemory.getBusinessDataSource?.()?.recordSource === BUSINESS_DATA_SOURCES.DEMO_MOCK;
  const securityConfig = security ?? foundationConfig.security ?? createSecurityConfig();
  const hkidsDocuments = documentService ?? new HkidsDocumentService({ repository, outputDir: documentOutputDir });
  const archive = createDocumentArchive({ documentService: hkidsDocuments, dir: archiveDir });
  // What the offer opens (its modules) and the room it gives (its storage).
  limitToPlan(planRightsModules(subscription));
  const storage = createStorageMeter({ dirs: [dataDir ?? DATA_DIR, hkidsDocuments.outputDir, archiveDir] });
  // The conversational Director. Its "point entreprise" tool runs the same
  // orchestration as POST /api/director/requests, so both answer alike.
  const runDirectorRequest = async ({ message, userId, confidential = true, rights: person = null }) => {
    if (examplesOff) {
      return { companyBrief: await composeBrief({ can: (module) => moduleInPlan(module) && (person ? person.can(module) : true), own: null, direction: confidential }) };
    }
    const orchestratedRequest = await createAndOrchestrateRequest({
      request: { message, createdById: userId, source: "director_agent" },
      repository,
      planner: selectedPlanner,
      toolRegistry,
      seedAgents,
      getSeedPromise: () => seedPromise,
      setSeedPromise: (promise) => {
        seedPromise = promise;
      }
    });
    return createDirectorDemoResponse(orchestratedRequest, await createBusinessDirectory(directoryMemory));
  };
  // The specialised agents read through the same tools, permissions and audit
  // as the planner. A tool call by an agent is recorded under a request of its
  // own, so the trail says which agent read what, and when.
  const everyTool = toolRegistry ?? createMvpToolRegistry({ repository, businessMemory: directoryMemory });
  const teamToolRegistry = examplesOff ? withoutExampleTools(everyTool) : everyTool;
  const teamExecutionService = new ToolExecutionService({ repository, toolRegistry: teamToolRegistry });
  const executeTeamTool = async (agentId, toolId) => {
    try {
      if (seedAgents) {
        await runSeedOnce({
          repository,
          getSeedPromise: () => seedPromise,
          setSeedPromise: (promise) => {
            seedPromise = promise;
          }
        });
      }
      const agentRecord = await repository.getAgent(agentId);
      const request = await repository.createRequest({
        title: `Mission ${agentId} : ${toolId}`,
        source: "agent_team",
        payload: { agentId, toolId }
      });
      const execution = await teamExecutionService.execute({
        agentId,
        agentPermissions: agentRecord?.permissions ?? [],
        toolId,
        input: { requestId: request.id },
        requestId: request.id,
        metadata: { source: "agent_team" }
      });
      return { ok: true, donnees: execution.output?.result ?? null };
    } catch (error) {
      return { ok: false, erreur: error.message, code: error.code ?? null };
    }
  };
  // The Director's cross-check reads the trades together from the same source
  // the tools read, and reports only its findings.
  const readCompanyRecords = async () => {
    const [issued, followUpState, orders, entries, stockState] = await Promise.all([hkidsDocuments.listIssued(), followUps.state(), workshop.book(), cashRecords.entries(), stock.state()]);
    return companyRecords({ issued, followUpState, followUpDays: followUps.days, orders, entries, purchases: supplierOrdersOverview(stockState ?? {}, localDay(clock())).orders, today: clock() });
  };
  const checkTeamCoherence = async () => {
    if (examplesOff) {
      const own = await readCompanyRecords();
      return { findings: checkConsistency(own), empty: CONSISTENCY_DOMAINS.every((domain) => own[domain].length === 0) };
    }
    const source = directoryMemory.getBusinessDataSource?.()?.recordSource;
    const records = {};
    for (const domain of CONSISTENCY_DOMAINS) {
      records[domain] = await directoryMemory.listBusinessRecords({ domain, agentId: "director", ...(source ? { source } : {}) });
    }
    return checkConsistency(records);
  };
  // An objective is measured on the same records: quotes, orders, payments.
  const loadObjectiveRecords = async () => {
    if (examplesOff) {
      return readCompanyRecords();
    }
    const source = directoryMemory.getBusinessDataSource?.()?.recordSource;
    const records = {};
    for (const domain of OBJECTIVE_DOMAINS) {
      records[domain] = await directoryMemory.listBusinessRecords({ domain, agentId: "director", ...(source ? { source } : {}) });
    }
    return records;
  };
  const measured = (plan) => withObjectiveMeasure(plan, { loadObjectiveRecords });
  const plans = planStore ?? createMemoryPlanStore();
  // The direction's automations (« quand un devis est accepté, prévenir la
  // production »). The events come from the books below; the actions go to
  // the team feed, to an agent's mission, to the direction or to a person on
  // WhatsApp, never to a client and never past a validation.
  const automation = createAutomation({
    book: automationBook ?? createMemoryAutomationBook(),
    agents: SPECIALIST_IDS,
    clock,
    halted: () => stoppedNow(),
    log: (error) => app.log.error(error),
    executors: {
      async informer({ agent: agentId, text, rule }) {
        await teamFeed.log({ agent: agentId, kind: "automatisation", text, detail: `Règle n° ${rule.number} : ${rule.name}`, by: "automatisation" });
        return "noté au fil de l'équipe";
      },
      async mission({ agent: agentId, text, rule }) {
        if (typeof agent.runMission !== "function") {
          throw new Error("Le Gérant de ce serveur ne prend pas de mission automatique.");
        }
        return agent.runMission(agentId, text, { rule: `règle n° ${rule.number}, ${rule.name}` });
      },
      async direction({ text, rule }) {
        await teamFeed.log({ agent: "director", kind: "automatisation", text, detail: `Règle n° ${rule.number} : ${rule.name}`, by: "automatisation" });
        if (!whatsApp.configured) {
          return "noté au fil ; WhatsApp n'est pas configuré";
        }
        await whatsApp.tellDirection(text);
        return "envoyé à la direction sur WhatsApp";
      },
      async task({ agent: agentId, text, dueDays, rule }) {
        const due = new Date(clock().getTime() + dueDays * 86_400_000).toISOString().slice(0, 10).split("-").reverse().join("/");
        const line = `${text} (avant le ${due})`;
        await teamFeed.log({ agent: agentId, kind: "automatisation", text: `Tâche : ${line}`, detail: `Règle n° ${rule.number} : ${rule.name}`, by: "automatisation" });
        const member = await teamFeed.member(agentId);
        if (!member?.phone) {
          return "notée au fil ; personne n'est reliée à cet agent";
        }
        if (!whatsApp.configured) {
          return `notée au fil ; WhatsApp n'est pas configuré pour prévenir ${member.name}`;
        }
        await whatsApp.send({ to: member.phone, text: `Bonjour ${member.name}, tâche de la direction : ${line}`, name: member.name, by: "director", kind: "tache" });
        return `envoyée à ${member.name} sur WhatsApp`;
      }
    }
  });
  const automate = (event, payload) => {
    automation.emit(event, payload).catch((error) => app.log.error(error));
  };
  // Each document issued enters the journal, wherever it was validated.
  const documentJournal = ({ document, replaced = false, createdById = null, channel = "cockpit" }) => auditSecurityEvent(repository, {
    type: "document_issued",
    actorUserId: createdById,
    resourceType: "document",
    resourceId: `${DOCUMENT_LABELS[document.documentType] ?? "Document"} n° ${document.documentNumber}`,
    metadata: {
      recipient: document.client?.name ?? null,
      amount: document.totals?.totalTtc === undefined ? null : `${dirhams(document.totals.totalTtc)} TTC`,
      channel,
      permission: channel === "whatsapp" ? "Numéro de la direction sur WhatsApp, code de l'application vérifié" : null,
      result: replaced ? "version_remplacee" : "emis"
    }
  });
  const stopDocumentEvents = hkidsDocuments.onGenerated?.(async ({ document, replaced, createdById, channel }) => {
    await documentJournal({ document, replaced, createdById, channel });
    const event = DOCUMENT_EVENTS[document.documentType];
    if (!event || replaced) {
      return;
    }
    automate(event, {
      numero: String(document.documentNumber),
      client: document.client?.name ?? "",
      montant: dirhams(document.totals?.totalTtc),
      montant_valeur: Number(document.totals?.totalTtc ?? 0),
      reference_devis: String(document.quoteReference ?? ""),
      reference_facture: String(document.invoiceReference ?? ""),
      objet: String(document.object ?? "")
    });
  });
  const workshopRecords = workshopStore ?? createMemoryWorkshopStore();
  // Every step moved, by the cockpit, the Director or WhatsApp, goes through
  // here: a step finished or blocked starts the rules that wait for it.
  const workshopBook = Object.freeze({
    ...workshopRecords,
    async updateStep(number, stepId, fields) {
      const result = await workshopRecords.updateStep(number, stepId, fields);
      const event = { terminee: "etape_terminee", bloquee: "etape_bloquee" }[result?.statusChange?.to];
      if (event) {
        orderClient(number).then((client) => automate(event, {
          commande: String(number),
          etape: workshopStepLabel(stepId),
          etape_id: stepId,
          client,
          raison: result.statusChange.note ?? ""
        }));
      }
      return result;
    }
  });
  async function orderClient(number) {
    try {
      const order = (await hkidsDocuments.listIssued()).find((entry) => entry.type === "purchase_order" && String(entry.number) === String(number));
      return order?.client ?? "";
    } catch {
      return "";
    }
  }
  const workshop = createWorkshop({ store: workshopBook, documentService: hkidsDocuments, clock, publicBaseUrl, depositRequired: () => COMPANY.depositBeforeProduction === true, cashEntries: () => cashRecords.entries() });
  const cashRecords = cashBook ?? createMemoryCashBook({ clock });
  // A confidential expense (salaries) never starts a rule: what a rule writes
  // is read by the team.
  const cash = Object.freeze({
    ...cashRecords,
    async record(input) {
      const entry = await cashRecords.record(input);
      if (!entry.confidential) {
        automate(entry.kind === "entree" ? "encaissement" : "depense", {
          montant: dirhams(entry.amount),
          montant_valeur: Number(entry.amount),
          libelle: entry.label ?? "",
          ...(entry.kind === "entree" ? { client: entry.party ?? "" } : { fournisseur: entry.party ?? "" }),
          reference_devis: String(entry.quoteNumber ?? ""),
          commande: String(entry.orderNumber ?? ""),
          moyen: entry.method ?? ""
        });
      }
      return entry;
    }
  });
  const followUps = followUpBook ?? createMemoryFollowUpBook({ clock });
  const hr = hrBook ?? createMemoryHrBook({ clock });
  const admin = adminBook ?? createMemoryAdminBook({ clock });
  const clients = clientBook ?? createMemoryClientBook({ clock });
  const companySettings = companySettingsBook ?? createCompanySettingsBook({ clock, apply: applyCompanySettings });
  const onboarding = onboardingBook ?? createMemoryOnboardingBook({ clock, sector: () => sectorOf({ pilot: isPilotCompany() }) });
  // What the company answered at its start is told to its agents from now on.
  // So is whether it announces its prices before or after tax.
  // The language its team works in names the cockpit's menu (the screens
  // themselves stay in French, frontend/interface-language.js).
  let teamLanguage = "fr";
  const tellAgents = (state) => {
    setAgentBrief(agentBrief(state));
    setPriceMode(state.answers?.["vente.prix"]);
    teamLanguage = ["ar", "en"].includes(state.answers?.["langues.interface"]) ? state.answers["langues.interface"] : "fr";
  };
  onboarding.state().then(tellAgents).catch(() => {});
  const rights = rightsBook ?? createMemoryRightsBook({ clock });
  // What one person may do, from their company's role; null for an account of
  // the cockpit itself.
  const rightsSummary = (allowed) => (allowed ? { role: allowed.role, roleLabel: COMPANY_ROLE_LABELS[allowed.role] ?? allowed.role, modules: allowed.modules, agents: allowed.agents, scope: allowed.scope, exception: allowed.exception } : null);
  // A person's rights: their role's, with the owner's exception for them.
  const personRights = (state, principal) => rightsFor(state, principal.companyRole, { principal, today: isoDay(clock()) });
  // What one person held to « ses propres dossiers » owns (ownership.js);
  // null for a person who sees the whole company.
  // A person held to « son équipe ou service » owns what the people of their
  // services own.
  const ownershipFor = async (principal) => {
    const rightsState = principal?.companyRole ? await rights.state() : null;
    const allowed = rightsState ? personRights(rightsState, principal) : null;
    if (!allowed?.ownOnly) {
      return null;
    }
    const [list, state] = await Promise.all([clients.list(), followUps.state()]);
    const team = allowed.scope === "equipe" ? teamOf(principal, rightsState.services ?? []) : [];
    return createOwnership({ principal, clients: list, salesState: state, team });
  };
// The routes a person held to their own records reaches only for those: an
  // order by its number, a document issued on someone else's quote. The
  // inboxes (WhatsApp, e-mail) cannot be sorted by seller: they stay closed.
  const outOfScope = async (request) => {
    const pattern = request.routeOptions?.url ?? "";
    if (pattern.startsWith("/api/whatsapp") || pattern === "/api/email" || pattern.startsWith("/api/email/")) {
      return { status: 403, code: "NOT_IN_SCOPE", error: "Les messageries de l'entreprise ne se lisent pas avec « ses propres dossiers ». Voyez avec le responsable." };
    }
    const own = await ownershipFor(request.principal);
    if (!own) {
      return null;
    }
    if (pattern.startsWith("/api/workshop/:number")) {
      const order = await workshop.order(request.params.number).catch(() => null);
      return order && !own.ownOrder(order) ? { status: 404, code: "NOT_IN_SCOPE", error: "Commande introuvable." } : null;
    }
    if (pattern === "/api/documents/preview" || pattern === "/api/documents/generate" || pattern === "/api/documents/from-quote") {
      const body = request.body ?? {};
      const quote = body.quoteReference ?? body.quoteNumber ?? null;
      // What was issued says whose it is; the client named in the request is
      // read only for a document the cockpit never issued.
      const issued = await hkidsDocuments.listIssued();
      const kept = (type, number) => issued.find((entry) => entry.type === type && sameNumber(entry.number, number)) ?? null;
      const keptQuote = quote ? kept("quote", quote) : null;
      if (quote && !(keptQuote ? own.ownDocument(keptQuote) : own.ownQuote(quote) || own.ownClientName(body.client?.name))) {
        return { status: 404, code: "NOT_IN_SCOPE", error: `Le devis n° ${quote} n'est pas dans vos dossiers.` };
      }
      const replaced = body.replaceExisting === true ? kept(body.documentType, body.documentNumber) ?? { type: body.documentType, number: body.documentNumber, client: body.client?.name, quoteReference: quote } : null;
      if (replaced && !own.ownDocument(replaced)) {
        return { status: 404, code: "NOT_IN_SCOPE", error: "Ce document n'est pas dans vos dossiers." };
      }
    }
    if (pattern === "/api/commercial/quotes/:number/sent" || pattern === "/api/commercial/quotes/:number/follow-ups") {
      const issued = (await hkidsDocuments.listIssued()).find((entry) => entry.type === "quote" && sameNumber(entry.number, request.params.number));
      return issued && !own.ownDocument(issued) ? { status: 404, code: "NOT_IN_SCOPE", error: "Devis introuvable." } : null;
    }
    return null;
  };
  // A record outside the person's own is answered as if it did not exist.
  const notYours = (reply, what = "Introuvable.") => reply.code(404).send({ error: what, details: { code: "NOT_IN_SCOPE" } });
  // An anomaly is read by who may open the module it was found in.
  const readableAnomaly = async (principal) => {
    const allowed = await rightsOfPrincipal(principal);
    return (anomaly) => !allowed || allowed.can(anomalyModule(anomaly));
  };
  const rightsOfPrincipal = async (principal) => (principal?.companyRole ? personRights(await rights.state(), principal) : null);
  const stock = stockBook ?? createMemoryStockBook({ clock });
  const privacy = privacyBook ?? createMemoryPrivacyBook({ clock });
  const budgets = budgetBook ?? createMemoryBudgetBook({ clock });
  const capacity = capacityBook ?? createMemoryCapacityBook({ clock });
  const qualityGrid = qualityGridBook ?? createMemoryQualityGridBook({ clock });
  const brandKit = brandKitBook ?? createMemoryBrandKitBook({ clock });
  const reports = reportBook ?? createMemoryReportBook({ clock });
  const sellsSubscriptions = saasOperator ?? subscription === null;
  const subscriptions = subscriptionBook ?? createMemorySubscriptionBook({ clock });
  const billingLink = portalBilling ?? createPortalBilling({ url: portalUrl, key: process.env.PLATFORM_BILLING_KEY });
  const stripe = stripeClient ?? createStripeClient(stripeSettings);
  // An invoice paid (by transfer or by card): the company of the portal is
  // active there again once nothing of it stays unpaid.
  const afterInvoicePaid = async (invoice, by) => {
    const state = await subscriptions.state();
    const client = state.clients.find((entry) => entry.slug === invoice.slug);
    const stillUnpaid = state.invoices.some((entry) => entry.slug === invoice.slug && entry.status === "emise");
    if (client?.source !== "portail" || stillUnpaid) {
      return null;
    }
    const portal = await billingLink.setStatus(invoice.slug, "active", `facture n° ${invoice.number} payée`).catch((error) => ({ error: error.message }));
    if (portal?.changed && client.status === "suspendu") {
      await subscriptions.setStatus(invoice.slug, { status: "actif", reason: "facture payée", by });
    }
    return portal;
  };
  // The companies of the portal into the subscriptions, then the month's
  // invoices prepared (issued by the direction only).
  const syncSubscriptions = async (by = "portail") => {
    const companies = await billingLink.companies();
    const changes = await subscriptions.syncFromPortal(companies, { by });
    const prepared = await subscriptions.prepareMonth(isoDay(clock()).slice(0, 7));
    return { changes, prepared, companies: companies.length };
  };
  // Every six hours on its own, when this cockpit sells the subscriptions and
  // the portal is linked; a failure waits for the next turn.
  const billingTimer = sellsSubscriptions && billingLink.configured
    ? setInterval(() => {
      syncSubscriptions().then(async ({ changes, prepared }) => {
        if (changes.length + prepared.length > 0) {
          await teamFeed.log({ agent: "finance", kind: "abonnement", text: `Abonnements suivis depuis le portail : ${changes.length} changement(s), ${prepared.length} facture(s) du mois préparée(s), à émettre.`, by: "portail" });
        }
      }).catch(() => {});
    }, 6 * 3600 * 1000)
    : null;
  billingTimer?.unref?.();
  const improvementRecords = improvementBook ?? createMemoryImprovementBook({ clock });
  // Wherever the workshop book is read (the Director, the cockpit, the timer),
  // a step newly blocked or late is told to its order's chef de charge.
  // A grave anomaly is told to the direction, a task to its person, a task
  // resolved or reopened to whom it concerns, from wherever it happens.
  // The commercial alerts, read from the documents issued, the follow-ups,
  // Every quote where it stands for the client: approved, sent, accepted,
  // refused or expired (the direction's validity), and its version.
  const quoteStages = async (issued, state) => {
    const [rules, versions] = await Promise.all([
      followUps.rules(),
      typeof hkidsDocuments.versionsOf === "function" ? hkidsDocuments.versionsOf("quote").catch(() => ({})) : {}
    ]);
    return quotePipeline(issued, state, { today: clock(), days: followUps.days, validityDays: rules.validityDays, versions });
  };

  // A quote of the register says where it stands, and its version; a register
  // that cannot read the follow-ups keeps its own words.
  const withQuoteStages = async (entries) => {
    if (!entries.some((entry) => entry.type === "quote") || typeof hkidsDocuments.listIssued !== "function") {
      return entries;
    }
    try {
      const stages = new Map((await quoteStages(await hkidsDocuments.listIssued(), await followUps.state())).map((quote) => [quote.number, quote]));
      return entries.map((entry) => {
        const quote = entry.type === "quote" ? stages.get(entry.number) : null;
        return quote ? { ...entry, status: quote.stageLabel, version: quote.version } : entry;
      });
    } catch {
      return entries;
    }
  };

  // the direction's rules and the margins measured on the cash book. A failure
  // to read them leaves the commercial alerts as they were.
  const readCommercialFacts = async (orders) => {
    try {
      const [issued, state, rules, entries] = await Promise.all([hkidsDocuments.listIssued(), followUps.state(), followUps.rules(), cashRecords.entries()]);
      const margins = Number.isFinite(rules.marginFloorPercent) ? orderMargins(orders, entries, { from: "0000-01-01", to: "9999-12-31", confidential: true }) : null;
      // A catalogue that cannot be read gives no planned margin, and the other
      // alerts as they are.
      const catalogue = Number.isFinite(rules.marginFloorPercent) ? (await loadCatalogue().catch(() => ({ catalogue: [] }))).catalogue : [];
      return commercialFacts(issued, state, { today: clock(), rules, margins, entries, workshopOrders: orders, catalogue });
    } catch {
      return undefined;
    }
  };
  // The materials under the minimum the direction set (stock-book.js).
  const readStockFacts = async () => {
    try {
      return stockFacts(await stock.overview());
    } catch {
      return undefined;
    }
  };
  // The budgets overrun and the cash forecast under the minimum (budget-book.js).
  const readBudgetFacts = async (orders) => {
    try {
      const [state, entries] = await Promise.all([budgets.state(), cashRecords.entries()]);
      return budgetFacts(budgetStatus(state, entries, orders, { today: clock() }));
    } catch {
      return undefined;
    }
  };
  // The workshop's schedule from the direction's step durations, with the
  // public holidays of the RH book (workshop-capacity.js).
  const readSchedule = async (orders) => {
    const [settings, team] = await Promise.all([capacity.state(), hr.state()]);
    return { settings, schedule: workshopSchedule(orders, settings, { today: clock(), holidays: team.holidays ?? [] }) };
  };
  // What the direction's reports are made of, read afresh each time
  // (periodic-reports.js).
  const readReportData = async () => {
    const [issued, state, entries, orders, team, improvementState, overview, pending, settings] = await Promise.all([
      hkidsDocuments.listIssued().catch(() => []),
      followUps.state(),
      cashRecords.entries(),
      workshop.book().catch(() => []),
      hr.state(),
      improvementRecords.state(),
      stock.overview().catch(() => null),
      cashRecords.pending({ confidential: true }).catch(() => null),
      capacity.state()
    ]);
    const holidays = team.holidays ?? [];
    const schedule = workshopSchedule(orders, settings, { today: clock(), holidays });
    return { holidays, data: { issued, followUps: state, followUpDays: followUps.days, entries, orders, schedule, anomalies: improvementState.anomalies, stockAlerts: overview?.alerts ?? [], pending, whatsapp: await reportWhatsApp(improvementState.anomalies).catch(() => null) } };
  };
  // The report's « WhatsApp et équipe » part, as the day's brief reads it:
  // the messages to validate, the contacts waiting, the client answers to
  // confirm, the tasks held, the agents' actions since yesterday and the
  // pilot's estimate of the time saved.
  const reportWhatsApp = async (anomalies) => {
    const quiet = (promise) => Promise.resolve(promise).catch(() => null);
    const [drafts, waiting, feed, measure] = await Promise.all([
      quiet(messageDrafts.list({ settled: 0 }).then((list) => list.waiting.filter((draft) => draft.status !== "reporte"))),
      quiet(whatsAppWaiting()),
      quiet(teamFeed.activity({ limit: 300, since: new Date(clock().getTime() - 86_400_000).toISOString() })),
      pilotMeasureNow ? quiet(pilotMeasureNow()) : null
    ]);
    const today = clock();
    const byAgent = new Map();
    for (const entry of feed ?? []) {
      if (entry.agent && entry.agent !== "whatsapp") {
        byAgent.set(entry.agent, (byAgent.get(entry.agent) ?? 0) + 1);
      }
    }
    const decided = ["accord", "refus", "paiement", "reclamation"];
    return {
      drafts: drafts?.length ?? 0,
      waiting: waiting?.length ?? 0,
      urgent: (waiting ?? []).filter((entry) => entry.since && today.getTime() - Date.parse(entry.since) >= 24 * 3_600_000).length,
      readings: (waiting ?? []).filter((entry) => decided.includes(entry.reading?.intent)).map((entry) => ({ name: entry.name, label: entry.reading.label, dossier: entry.reading.dossier?.label ?? null })),
      held: (anomalies ?? []).filter((anomaly) => anomaly.task?.status === "a_valider" && linkedTroubles(anomalies, anomaly.number, today).length > 0).length,
      agents: [...byAgent.entries()].sort((a, b) => b[1] - a[1]).map(([agent, count]) => ({ label: agent === "director" ? "Le Gérant" : SPECIALISTS[agent]?.label ?? agent, count })),
      timeSaved: measure?.timeSaved?.hours ?? 0,
      confirmed: Boolean(measure?.confirmed)
    };
  };
  const periodicReport = async (kind) => {
    const { holidays, data } = await readReportData();
    const { options } = await reports.state();
    return composeReport(kind, reportPeriod(kind, clock(), holidays), data, { today: clock(), options });
  };
  // The day's brief of one person (day-brief.js). A book is read only when the
  // person's role opens its module; a person held to their own records reads
  // their own orders and quotes, never the company's figures; the actions the
  // agents left for validation are the direction's.
  // The contacts whose last WhatsApp message is still unanswered, the
  // longest waiting first (day-brief.js).
  // A client's message read (reply-reading.js): what it seems to say, the
  // document it is linked to, and what the direction may do from it. Always
  // to confirm; nothing is done from it on its own.
  const readingOf = (message, link = null) => {
    if (message.direction !== "in" || message.sender !== "contact") {
      return null;
    }
    const reading = readClientReply(message.text ?? message.excerpt);
    if (!reading) {
      return null;
    }
    const dossier = link?.dossier && link.status !== "detache" ? link.dossier : null;
    return { ...reading, dossier: dossier ? { type: dossier.type, number: dossier.number, label: dossier.label } : null, actions: readingActions(reading, dossier) };
  };
  const whatsAppWaiting = async () => {
    const last = new Map();
    for (const message of await whatsAppInbox.messages({ limit: 2000 })) {
      if (!last.has(message.number)) {
        last.set(message.number, message);
      }
    }
    const waiting = [...last.values()].filter((message) => message.direction === "in" && message.sender === "contact");
    const contacts = await whatsAppContacts(waiting.map((message) => message.number));
    const links = await whatsAppDossiers.of(waiting.map((message) => message.id)).catch(() => ({}));
    return waiting
      .map((message) => ({ number: message.number, name: contacts[message.number]?.name || message.name || `+${message.number}`, reference: contacts[message.number]?.reference ?? null, since: message.at, reading: readingOf(message, links[message.id]) }))
      .sort((a, b) => String(a.since).localeCompare(String(b.since)));
  };
  // The pilot's measure, set once its routes are registered.
  let pilotMeasureNow = null;
  const readDayBrief = async (request) => {
    const principal = request.principal;
    const allowed = await rightsOfPrincipal(principal);
    const can = (module) => moduleInPlan(module) && (allowed ? allowed.can(module) : true);
    const own = await ownershipFor(principal);
    return composeBrief({ can, own, direction: seesConfidential(request) });
  };
  const composeBrief = async ({ can, own, direction }) => {
    const whole = !own;
    const quiet = (promise) => Promise.resolve(promise).catch(() => null);
    const allOrders = can("atelier") ? await quiet(workshop.book()) : null;
    if (allOrders) {
      await quiet(syncAnomalies(allOrders));
    }
    const orders = allOrders && own ? allOrders.filter((order) => own.ownOrder(order)) : allOrders;
    const [approvals, held, entries, pending, issued, salesState, records, overview, activePlans, feed, team, settings, personas] = await Promise.all([
      can("validations") && whole ? quiet(repository.listPendingApprovals({})) : null,
      direction && typeof agentSettings.heldActions === "function" ? quiet(agentSettings.heldActions({ status: "en_attente" })) : null,
      can("finance") && whole ? quiet(cashRecords.entries()) : null,
      can("finance") && whole ? quiet(cashRecords.pending({ confidential: direction })) : null,
      can("ventes") ? quiet(hkidsDocuments.listIssued()) : null,
      can("ventes") ? quiet(followUps.state()) : null,
      can("pilotage") && whole ? quiet(improvement.state()) : null,
      can("atelier") && whole ? quiet(stock.overview()) : null,
      can("pilotage") && whole ? quiet(plans.list({ status: "active" })) : null,
      can("pilotage") && whole ? quiet(teamFeed.activity({ limit: 120, since: new Date(clock().getTime() - 2 * 86_400_000).toISOString() })) : null,
      orders && whole ? quiet(hr.state()) : null,
      orders && whole ? quiet(capacity.state()) : null,
      typeof agentSettings.personas === "function" ? quiet(agentSettings.personas()) : null
    ]);
    const [drafts, waitingClients, measure] = await Promise.all([
      can("clients") && whole ? quiet(messageDrafts.list({ settled: 0 }).then((list) => list.waiting.filter((draft) => draft.status !== "reporte"))) : null,
      can("whatsapp") && whole ? quiet(whatsAppWaiting()) : null,
      direction && pilotMeasureNow ? quiet(pilotMeasureNow()) : null
    ]);
    const quotes = issued && salesState ? quotePipeline(own ? issued.filter((entry) => own.ownDocument(entry)) : issued, salesState, { today: clock(), days: followUps.days }) : null;
    const schedule = orders && settings ? workshopSchedule(orders, settings, { today: clock(), holidays: team?.holidays ?? [] }) : null;
    return composeDayBrief({
      approvals,
      held,
      orders,
      schedule,
      entries,
      pending,
      pipeline: quotes,
      anomalies: records?.anomalies ?? null,
      rules: records?.rules ?? null,
      stockAlerts: overview ? overview.alerts ?? [] : null,
      plans: activePlans,
      activity: feed ? feed.filter((entry) => can(activityModule(entry.kind))) : null,
      drafts,
      waitingClients,
      measure
    }, {
      today: clock(),
      agentLabel: (id) => personas?.[id]?.name || (id === "director" ? "Le Gérant" : SPECIALISTS[id]?.label ?? id)
    });
  };
  const readCapacityFacts = async (orders) => {
    try {
      return capacityFacts((await readSchedule(orders)).schedule);
    } catch {
      return undefined;
    }
  };
  // The risks of a delay, before the day (delay-risks.js): a step coming
  // without the one before it done, material coming too late, a task of the
  // order not taken, a promise with no room left.
  const readDelayRisks = async (orders) => {
    try {
      const [{ schedule }, stockState, team, records] = await Promise.all([
        readSchedule(orders).catch(() => ({ schedule: null })),
        stock.state().catch(() => ({})),
        hr.state(),
        improvementRecords.state()
      ]);
      const today = localDay(clock());
      return delayRiskFacts({ orders, schedule, purchases: supplierOrdersOverview(stockState ?? {}, today).orders, anomalies: records.anomalies, today, holidays: team.holidays ?? [] });
    } catch {
      return undefined;
    }
  };
  // The contracts ending, the trials ending, the trainings to renew and the
  // candidates' data kept too long (hr-book.js).
  const readHrFacts = async () => {
    try {
      return await hr.facts();
    } catch {
      return undefined;
    }
  };
  // The deadlines, the contracts to renew or give notice on, and the letters
  // waiting for an answer (admin-book.js).
  const readAdminFacts = async () => {
    try {
      return await admin.facts();
    } catch {
      return undefined;
    }
  };
  const improvement = Object.freeze({
    ...improvementRecords,
    async sync(orders) {
      const [commercial, stockAlerts, budgetAlerts, planning, rh, administratif, anticipation] = await Promise.all([readCommercialFacts(orders), readStockFacts(), readBudgetFacts(orders), readCapacityFacts(orders), readHrFacts(), readAdminFacts(), readDelayRisks(orders)]);
      const found = await improvementRecords.sync(orders, { commercial, stock: stockAlerts, budget: budgetAlerts, planning, rh, administratif, anticipation });
      // A risk is not a delay: it is read in the cockpit, sent to nobody.
      const told = found.filter((anomaly) => anomaly.source !== "anticipation");
      await whatsApp.alertLeads(told, orders);
      await whatsApp.alertSevere(told);
      for (const anomaly of found.filter((entry) => entry.kind === "retard")) {
        automate("retard_atelier", {
          commande: String(anomaly.orderNumber ?? ""),
          etape: anomaly.step ? workshopStepLabel(anomaly.step) : "",
          etape_id: anomaly.step ?? "",
          client: anomaly.client ?? "",
          fait: anomaly.fact ?? ""
        });
      }
      return found;
    },
    async report(input) {
      const anomaly = await improvementRecords.report(input);
      await whatsApp.alertSevere([anomaly]);
      return anomaly;
    },
    // Given by a person, the task's message leaves now; prepared by an agent,
    // it waits in the validation centre (company-tools.js assignTask).
    async assign(reference, input) {
      const anomaly = await improvementRecords.assign(reference, input);
      return anomaly.task.status === "a_envoyer" ? sendTask(anomaly) : anomaly;
    },
    async updateTask(reference, action, input) {
      const anomaly = await improvementRecords.updateTask(reference, action, input);
      if (anomaly.task.status === "terminee") {
        releaseLinked(anomaly.number);
        await whatsApp.taskResolved(anomaly);
      } else if (action === "rouvrir") {
        await whatsApp.taskReopened(anomaly);
        await reopenLinked(anomaly);
      } else if (anomaly.task.status === "bloquee") {
        await whatsApp.taskBlocked(anomaly);
        await checkLinked();
      }
      return anomaly;
    }
  });
  // The agents' coordination when a task waited for goes wrong (CDC section
  // 9): a task waiting for one refused, cancelled, blocked or late is told to
  // the direction once per cause, on the team feed and in the day's brief,
  // until it chooses to wait, to go on without it, or to cancel.
  async function checkLinked() {
    try {
      const { anomalies } = await improvementRecords.state();
      const today = clock();
      const held = anomalies.flatMap((anomaly) => linkedTroubles(anomalies, anomaly.number, today).map((trouble) => ({ anomaly, trouble })));
      if (held.length === 0) {
        return [];
      }
      const fresh = await improvementRecords.claimNotices(held.map(({ anomaly, trouble }) => `lien:${anomaly.number}:${trouble.key}`));
      const told = held.filter(({ anomaly, trouble }) => fresh.includes(`lien:${anomaly.number}:${trouble.key}`));
      for (const { anomaly, trouble } of told) {
        await teamFeed.log({
          agent: "director",
          kind: "amelioration",
          text: `Tâche n° ${anomaly.number} (${anomaly.task.client ? "message au client" : anomaly.fact}) : elle attend la tâche n° ${trouble.number}, ${trouble.reason}. À décider dans Amélioration : attendre, préparer sans elle ou annuler.`,
          ref: `anomalie:${anomaly.number}`,
          by: "cockpit"
        });
      }
      return told.map(({ anomaly, trouble }) => ({ task: anomaly.number, waited: trouble.number, trouble: trouble.trouble }));
    } catch (error) {
      app.log.error(error);
      return [];
    }
  }
  // A task finished then reopened: what waited for it waits again; a message
  // prepared with its old answer leaves « Validations »; one already gone is
  // told to the direction.
  async function reopenLinked(anomaly) {
    try {
      for (const touched of await improvementRecords.reopenLinked(anomaly.number)) {
        if (touched.state === "reprise" && touched.wasPrepared) {
          for (const draft of (await messageDrafts.all()).filter((entry) => entry.task === touched.number && entry.status === "a_valider")) {
            await messageDrafts.refuse(draft.number, { reason: `La tâche n° ${anomaly.number} est rouverte : ce message reposait sur son ancienne réponse.`, by: "cockpit" });
          }
        }
        if (touched.state === "partie") {
          await teamFeed.log({ agent: "director", kind: "amelioration", text: `Tâche n° ${anomaly.number} rouverte : la tâche n° ${touched.number}${touched.client ? ", le message au client," : ""} est déjà partie avec son ancienne réponse. À vérifier.`, ref: `anomalie:${touched.number}`, by: "cockpit" });
        }
      }
    } catch (error) {
      app.log.error(error);
    }
  }
  // Linked tasks (CDC section 3): a task finished frees those that waited for
  // it; each is prepared with what the others found, in the background, one
  // at a time, and waits in the validation centre. A message to a client is
  // written by its agent from those answers only; an answer missing, or
  // answers the agent finds contradictory, are told to the direction instead.
  let linkedWork = Promise.resolve();
  function releaseLinked(number) {
    linkedWork = linkedWork
      .then(async () => {
        for (const task of await improvementRecords.releaseLinked(number)) {
          await prepareLinkedTask(task);
        }
      })
      .catch((error) => app.log.error(error));
    return linkedWork;
  }
  async function prepareLinkedTask(task) {
    const { number } = task;
    const instruction = task.group?.instruction ?? "";
    const tell = async (line) => {
      await improvementRecords.taskNote(number, line, { prepared: false });
      await teamFeed.log({ agent: SPECIALISTS[task.task.agent] ? task.task.agent : "director", kind: "amelioration", text: `Tâche n° ${number} : ${line}`, ref: `anomalie:${number}`, by: "cockpit" });
      // The direction gave the instruction on WhatsApp: it learns there too
      // that something waits for it.
      await whatsApp.linkedTaskStopped(number, line);
    };
    const silent = task.answers.filter((answer) => answer.result === "terminée sans précision");
    if (silent.length > 0) {
      await tell(`la tâche n° ${silent.map((answer) => answer.number).join(", ")} est terminée sans dire ce qu'elle a trouvé : rien n'est préparé, la direction demande la réponse ou décide.`);
      return;
    }
    // The tasks the direction chose to do without are said, never guessed.
    const without = task.without ?? [];
    const answered = [
      task.answers.length > 0 ? `${task.answers.map((answer) => `tâche n° ${answer.number}`).join(" et ")} ${task.answers.length === 1 ? "terminée" : "terminées"}` : "",
      without.length > 0 ? `sans ${without.map((entry) => `la tâche n° ${entry.number}`).join(" ni ")} (choix de la direction)` : ""
    ].filter(Boolean).join(", ");
    if (!task.task.client) {
      if (!task.task.phone) {
        await improvementRecords.updateTask(number, "valider", { by: "cockpit" });
        await tell(`${answered} : la tâche est à remettre en main propre (aucun numéro WhatsApp), avec leurs réponses.`);
        return;
      }
      const message = taskMessageText(task, task.answers);
      const [kept] = await messageDrafts.record([{ agent: SPECIALISTS[task.task.agent] ? task.task.agent : "director", recipient: task.task.person || task.task.phone, kind: "tache_equipe", phone: task.task.phone, message, task: number, priority: task.severity === "haute" ? "haute" : "normale" }], { origin: "tache", objective: instruction, by: "cockpit" });
      await improvementRecords.taskNote(number, `${answered} : message préparé avec leurs réponses, en attente dans le centre de validation (n° ${kept.number}).`, { prepared: true });
      return;
    }
    const writer = SPECIALISTS[task.task.agent] ? task.task.agent : "commercial";
    if (typeof agent.runMission !== "function" || agent.isConfigured?.() === false) {
      await tell(`${answered} : le message au client est à rédiger par la direction (l'agent IA n'est pas disponible). Réponses : ${task.answers.map((answer) => `n° ${answer.number} : ${answer.result}`).join(" ; ")}.`);
      return;
    }
    const mission = [
      `Tâche n° ${number} : ${task.fact}${task.task.person ? ` (client : ${task.task.person})` : ""}${task.orderNumber ? `, commande ${task.orderNumber}` : ""}.`,
      instruction ? `Instruction de la direction : « ${instruction} ».` : "",
      `Réponses des tâches dont elle dépend : ${task.answers.map((answer) => `tâche n° ${answer.number} (${answer.fact}${answer.person ? `, ${answer.person}` : ""}) : ${answer.result}`).join(" ; ")}.`,
      task.answers.some((answer) => answer.corrected) ? `Réponse corrigée par l'équipe : ${task.answers.filter((answer) => answer.corrected).map((answer) => `tâche n° ${answer.number}`).join(", ")}. Seule la réponse ci-dessus compte ; toute réponse antérieure de cette tâche lue ailleurs (fil de l'équipe) est annulée et n'est pas une contradiction.` : "",
      without.length > 0 ? `La direction a choisi d'écrire sans ${without.map((entry) => `la tâche n° ${entry.number} (${entry.fact})`).join(" ni ")}, qui n'a pas abouti : n'écris rien de ce qu'elle devait vérifier, ni date ni montant ni promesse sur ce point.` : "",
      "Prépare avec preparer_message_whatsapp le message au client, en n'écrivant que ce que ces réponses disent : aucune date, aucun montant, aucune promesse qu'elles ne donnent pas. Si elles se contredisent, ou ne suffisent pas à répondre au client, ne prépare aucun message et dis en une phrase ce qui manque ou se contredit."
    ].filter(Boolean).join("\n");
    const run = await agent.runMission(writer, mission, { rule: `tâche liée n° ${number}`, withMessages: true });
    const drafted = typeof run === "object" && Array.isArray(run?.messages) ? run.messages : [];
    const said = String(typeof run === "object" ? run?.answer ?? "" : run ?? "").trim().slice(0, 600);
    if (drafted.length === 0) {
      await tell(`le message au client n'est pas rédigé${said ? ` : ${said}` : "."}`);
      return;
    }
    const [kept] = await messageDrafts.record([{ ...drafted[0], agent: writer, task: number }], { origin: "tache", objective: instruction, by: "cockpit" });
    await improvementRecords.taskNote(number, `${answered} : message au client rédigé avec leurs réponses, en attente de la validation de la direction (n° ${kept.number}).`, { prepared: true });
  }
  // The task's message from the company's number: sent (Meta's id kept for
  // its receipts), or waiting behind the template for the person's answer.
  async function sendTask(anomaly) {
    const line = await whatsApp.taskAssigned(anomaly);
    if (line?.metaId) {
      return improvementRecords.taskSent(anomaly.number, { messageId: line.metaId, by: anomaly.task.assignedBy });
    }
    if (line?.status === "waiting") {
      return improvementRecords.taskHeld(anomaly.number, line.id);
    }
    return anomaly;
  }
  // A task given by a message of the validation centre follows it: refused,
  // the attribution is refused; validated, the task is to send, then sent.
  async function taskOfDraft(draft, { line } = {}) {
    if (!draft.task) {
      return;
    }
    const by = draft.settledBy ?? "direction";
    if (draft.status === "refuse") {
      // A message withdrawn because a task it waited for was reopened is not
      // the task refused: it waits again.
      const waiting = (await improvementRecords.state()).anomalies.find((entry) => entry.number === draft.task)?.task?.waitingFor?.length > 0;
      if (!waiting) {
        await improvementRecords.refuseTask(draft.task, { reason: draft.reason, by });
        await checkLinked();
      }
      return;
    }
    const current = (await improvementRecords.state()).anomalies.find((entry) => entry.number === draft.task)?.task;
    if (current?.status === "a_valider") {
      await improvementRecords.updateTask(draft.task, "valider", { by });
    }
    if (draft.status === "ouvert") {
      await improvementRecords.updateTask(draft.task, "envoyee", { note: "WhatsApp du téléphone", by });
    } else if (line?.metaId) {
      await improvementRecords.taskSent(draft.task, { messageId: line.metaId, by });
    } else if (line?.status === "waiting") {
      await improvementRecords.taskHeld(draft.task, line.id);
    }
    // Informing a client is done once the validated message left.
    if (current?.client && (draft.status === "ouvert" || line?.metaId)) {
      await improvementRecords.updateTask(draft.task, "terminee", { note: `Message au client parti après validation : « ${String(draft.message ?? "").slice(0, 300)} »`, by });
    }
  }
  // A photo or a PDF kept as a task's proof.
  const taskProofs = taskProofStore ?? createMemoryReceiptStore();
  async function keepTaskProof({ bytes, mimeType, name }) {
    const extension = TASK_PROOF_TYPES[String(mimeType ?? "").split(";")[0].trim().toLowerCase()];
    if (!extension) {
      throw Object.assign(new Error("Seules les photos JPEG ou PNG et les PDF sont gardés comme preuve."), { code: "TASK_PROOF_TYPE" });
    }
    if (!bytes?.length || bytes.length > TASK_PROOF_MAX_BYTES) {
      throw Object.assign(new Error("La pièce est vide ou dépasse 5 Mo."), { code: "TASK_PROOF_TYPE" });
    }
    const id = `${randomUUID()}.${extension}`;
    await taskProofs.put(id, bytes);
    return { id, name: String(name || "preuve").slice(0, 120), mimeType: Object.keys(TASK_PROOF_TYPES).find((type) => TASK_PROOF_TYPES[type] === extension) };
  }
  const taskContext = () => ({ books: { improvement, team: teamFeed } });

  // Salaries and confidential expenses: the direction only.
  const seesConfidential = (request) => roleSatisfiesCapability(request.principal?.role, "view_confidential");
  // Accounts already seen with two-step sign-in on: they are not read again on
  // every request. Turning it off removes the account from the set.
  const twoFactorOn = new Set();
  const twoFactorRequiredFor = (role) => securityConfig.directionTwoFactor && roleSatisfiesCapability(role, "view_confidential");
  async function mustEnableTwoFactor(principal) {
    if (!twoFactorRequiredFor(principal?.role) || !principal.userId || twoFactorOn.has(principal.userId)) {
      return false;
    }
    const state = await repository.getTwoFactor?.(principal.userId);
    if (state?.secret) {
      twoFactorOn.add(principal.userId);
    }
    return Boolean(state) && !state.secret;
  }
  async function refusedConfidential(request, number) {
    await auditSecurityEvent(repository, { type: "authorization_denied", actorUserId: request.principal.userId, resourceType: "cash_entry", resourceId: String(number), metadata: { method: request.method, code: "CONFIDENTIAL" } });
  }
  async function confidentialRefused(request, reply) {
    if (seesConfidential(request)) {
      return false;
    }
    const entry = (await cash.entries()).find((other) => String(other.number) === String(request.params.number) || other.id === request.params.number);
    if (!entry?.confidential) {
      return false;
    }
    await refusedConfidential(request, entry.number);
    reply.code(403).send({ error: "Réservé à la direction : cette dépense est confidentielle." });
    return true;
  }
  const teamFeed = teamBook ?? createMemoryTeamBook({ clock, agents: SPECIALIST_IDS });
  // Each call to the model is counted; a budget reached is written to the
  // team feed and told to the direction on WhatsApp.
  const usage = aiUsage ?? createAiUsageFromEnv({
    book: aiUsageBook ?? createMemoryAiUsageBook(),
    clock,
    onAlert: async (alert) => {
      await teamFeed.log({ agent: "director", kind: "alerte", text: alert.text, by: "cockpit" });
      await whatsApp.tellDirection(alert.text);
    }
  });
  // Instagram and Facebook: what people write comes in by /webhooks/meta, and
  // a reply or a post leaves only once the direction approved it.
  const socialSettings = socialConfig ?? loadMetaSocialConfig();
  const socialService = createSocialService({
    inbox: socialStore ?? createMemorySocialInbox({ clock }),
    client: createMetaSocialClient({ config: socialSettings, ...(socialFetch ? { fetchImpl: socialFetch } : {}) }),
    config: socialSettings,
    repository,
    teamBook: teamFeed,
    clock
  });
  const social = Object.freeze({
    ...socialService,
    async handOver(input) {
      const prospect = await socialService.handOver(input);
      // The prospect the Commercial now follows has its client sheet.
      await clients.fromProspect(prospect, { by: input?.by ?? "community_manager" })
        .then(({ client, created }) => created ? teamFeed.log({ agent: "commercial", kind: "client", text: `Fiche client C-${String(client.number).padStart(3, "0")} ouverte pour le prospect ${prospect.id} : ${client.name}.`, ref: `client:${client.number}`, by: "community_manager" }) : null)
        .catch((error) => app.log.error(error));
      automate("nouveau_prospect", { prospect: String(prospect.id), nom: prospect.nom || prospect.compte || "", ville: prospect.ville ?? "", besoin: prospect.besoin ?? "", reseau: prospect.reseau ?? "" });
      return prospect;
    }
  });
  const agentSettings = agentConfigStore ?? createMemoryAgentConfig({ clock, agents: SPECIALIST_IDS, templateId: teamTemplate, plan: subscription });
  // The direction's general stop (agent-config.js): read each time, so a stop
  // holds from the next thing that would have left.
  const stoppedNow = async () => typeof agentSettings.stopState === "function" && (await agentSettings.stopState()).stopped === true;
  // Its cost goes in the AI ledger like the agents' own, under « recherche ».
  let semanticFailures = 0;
  agentSettings.useEmbedder?.(
    documentEmbedder === undefined ? createOpenAiEmbedderFromEnv({ onUsage: ({ model, usage: used }) => usage.record({ agent: "recherche_documents", model, usage: used }) }) : documentEmbedder,
    {
      onError: (error) => {
        semanticFailures += 1;
        if (semanticFailures === 1 || semanticFailures % 50 === 0) {
          console.warn(`Recherche par le sens indisponible, recherche par mots seule : ${error?.message ?? error}`);
        }
      }
    }
  );
  const receivedEmails = emailInbox ?? createMemoryEmailInbox({ clock });
  // Held here too: the retention's purge goes through them (retention.js).
  const conversations = conversationStore ?? createMemoryConversationStore();
  const agent = directorAgent ?? createDirectorAgentFromEnv({
    documentService: hkidsDocuments,
    runDirectorRequest,
    toolRegistry: teamToolRegistry,
    executeTool: executeTeamTool,
    checkCoherence: checkTeamCoherence,
    loadObjectiveRecords,
    planStore: plans,
    conversationStore: conversations,
    workshopStore: workshopBook,
    cashBook: cash,
    improvementBook: improvement,
    teamBook: teamFeed,
    followUpBook: followUps,
    hrBook: hr,
    adminBook: admin,
    clientBook: clients,
    emailBook: receivedEmails,
    stockBook: stock,
    budgetBook: budgets,
    capacityBook: capacity,
    qualityGridBook: qualityGrid,
    brandKitBook: brandKit,
    periodicReport,
    documentArchive: archive,
    designProfileBook,
    aiUsage: usage,
    social,
    agentConfig: agentSettings,
    automation,
    autoAnalyse: autoAnalyseAnomalies,
    publicBaseUrl,
    client: agentClient
  });
  // The workshop book read anywhere is where anomalies are found. An agent
  // given by a test may not know them: the book is then synced directly.
  const whatsAppSettings = whatsAppConfig ?? loadWhatsAppCloudConfig();
  let whatsAppAccountLink = null;
  // Every line the inbox keeps is linked to the document it is about
  // (whatsapp-dossiers.js): the documents issued, the workshop's orders and
  // the client sheet of the number tell how sure the link is.
  const whatsAppPieces = whatsAppPieceStore ?? createMemoryReceiptStore();
  const whatsAppDossiers = createWhatsAppDossiers({
    ...(whatsAppDossierBook ? { book: whatsAppDossierBook } : {}),
    pieces: whatsAppPieces,
    clock,
    issued: () => hkidsDocuments.listIssued(),
    orders: async () => (await workshop.book()) ?? [],
    clientOf: async (number) => (await clients.list()).find((sheet) => sheet.phone === number) ?? null
  });
  const whatsAppInbox = withDossiers(whatsAppStore ?? createMemoryWhatsAppInbox({ clock }), whatsAppDossiers, { log: (error) => app.log.error(error) });
  // A client's file received on WhatsApp, kept as it came, by its type.
  const keepWhatsAppPiece = async (messageId, file) => {
    const fallback = { image: "photo", audio: "vocal", document: "document", video: "video" }[file.type] ?? "fichier";
    if (file.error) {
      return whatsAppDossiers.attach(messageId, { error: file.error, kind: file.type ?? null });
    }
    const mimeType = String(file.mimeType ?? "").split(";")[0].trim().toLowerCase();
    const extension = WHATSAPP_PIECE_TYPES[mimeType];
    if (!extension || !file.bytes?.length) {
      return whatsAppDossiers.attach(messageId, { error: `type non pris en charge (${mimeType || "inconnu"}) ; le cockpit garde les photos, les PDF, les fichiers Word et Excel, les vocaux et les vidéos.`, kind: file.type ?? null });
    }
    const id = `${randomUUID()}.${extension}`;
    await whatsAppPieces.put(id, file.bytes);
    const name = String(file.name ?? "").replace(/[\u0000-\u001f"\\/]/g, " ").trim().slice(0, 120) || `${fallback}.${extension}`;
    return whatsAppDossiers.attach(messageId, { id, name, mimeType, size: file.bytes.length, kind: file.type ?? null });
  };
  // Who a number is, read again each time: a client sheet, a supplier of the
  // register, or nobody the books know.
  const whatsAppContacts = async (numbers) => {
    const wanted = [...new Set(numbers)];
    const sheets = await clients.list();
    const suppliers = ((await admin.state())?.suppliers ?? []).filter((supplier) => !supplier.removed && supplier.phone);
    return Object.fromEntries(wanted.map((number) => {
      const sheet = sheets.find((entry) => entry.phone === number);
      if (sheet) {
        return [number, { kind: "client", reference: `C-${String(sheet.number).padStart(3, "0")}`, name: sheet.name }];
      }
      const supplier = suppliers.find((entry) => normalizeWhatsAppNumber(entry.phone) === number);
      return [number, supplier ? { kind: "fournisseur", reference: null, name: supplier.name } : null];
    }).filter(([, contact]) => contact));
  };
  const emailSettings = emailSettingsFromEnv(process.env, { companyEmail: COMPANY.email ?? "", companyName: COMPANY.name });
  const mailer = emailMailer ?? createSmtpMailer(emailSettings, { clock });
  const emails = emailOutbox ?? createMemoryEmailOutbox({ clock });
  const imapSettings = imapSettingsFromEnv(process.env);
  const emailPoller = imapReader ? createEmailPoller({ reader: imapReader, inbox: receivedEmails, clients, teamFeed, log: (line) => app.log.warn(line) }) : null;
  const stopEmailPoller = emailPoller && imapReader.configured ? emailPoller.start(imapSettings.pollMinutes) : null;
  // Voice into text: WhatsApp's voice notes and the cockpit's microphone use
  // the same transcriber, and the same OpenAI key as the agents.
  const voiceTranscriber = whatsAppTranscriber === undefined ? createOpenAiTranscriberFromEnv({ onUsage: (heard) => usage.recordTranscription(heard) }) : whatsAppTranscriber;
  // The validation centre's messages (message-drafts.js). Before one leaves,
  // the rights are read again: its number, and its agent, still in the team
  // and still allowed to prepare messages. The person's own right to send is
  // the route's, read at that moment too.
  // Each message sent, failed or refused enters the audit journal with what
  // the spec asks (CDC section 11). The key « permission »: a key naming an
  // authorization is masked by the journal (observability/logger.js).
  const draftJournal = async (draft, { event, permission = "", error = "", line = null, actor = null, by = null }) => {
    const type = event === "echec" ? "message_send_failed" : event === "refuse" ? "message_refused" : "message_sent";
    const instruction = draft.objective || "";
    await auditSecurityEvent(repository, {
      type,
      actorUserId: actor,
      resourceType: "message",
      resourceId: String(draft.number),
      metadata: {
        agent: draft.agent,
        recipient: draft.recipient,
        phone: draft.phone,
        channel: draft.channel ?? "whatsapp",
        ...(draft.channel === "email" ? { email: draft.email ?? null, subject: draft.subject ?? null, documents: (draft.documents ?? []).map((entry) => `${entry.type} ${entry.number}`) } : {}),
        kind: draft.kind,
        origin: draft.origin,
        task: draft.task ?? null,
        instruction: instruction || null,
        voice: instruction.startsWith("(Message vocal)"),
        prepared: draft.original ?? draft.message,
        sent: event === "refuse" ? null : draft.message,
        edited: draft.edited === true,
        changes: (draft.history ?? []).filter((step) => step.action === "modifie").map((step) => `${step.by} : ${step.detail ?? ""}`),
        validator: by ?? draft.settledBy ?? null,
        permission: permission || null,
        result: event === "echec" ? (draft.unsure ? "incertain" : "echec") : event,
        via: draft.via ?? null,
        metaId: line?.metaId ?? draft.messageId ?? null,
        line: line?.line ?? null,
        error: error || null,
        reason: event === "refuse" ? draft.reason ?? null : null
      }
    });
  };
  const messageDrafts = createMessageDrafts({ book: messageDraftBook ?? createMemoryMessageDraftBook(), clock, onDecided: taskOfDraft, onJournal: draftJournal });
  // What allowed a person of the cockpit to send: their role and its right,
  // or the owner's exception that gave it, or an account of the cockpit.
  const permissionOf = async (principal, module = "clients", action = "envoyer") => {
    const allowed = await rightsOfPrincipal(principal);
    if (!allowed) {
      return `Compte du cockpit (${principal?.role ?? "direction"})`;
    }
    const given = (allowed.exception?.grant?.modules?.[module] ?? []).includes(action);
    return `${COMPANY_ROLE_LABELS[allowed.role] ?? allowed.role} : ${RIGHT_MODULES[module] ?? module}, ${action}${given ? ` — par une exception du propriétaire${allowed.exception.until ? ` jusqu'au ${allowed.exception.until}` : ""}` : ""}`;
  };
  const validationLater = createValidationLater({ book: validationLaterBook ?? createMemoryValidationLaterBook(), clock });
  const draftRefused = async (draft) => {
    const isEmail = draft.channel === "email";
    if (isEmail && !draft.email) {
      return "Adresse e-mail à compléter : modifiez l'e-mail pour l'ajouter.";
    }
    if (!isEmail && !draft.phone) {
      return "Numéro WhatsApp à compléter : modifiez le message pour l'ajouter.";
    }
    if (SPECIALIST_IDS.includes(draft.agent)) {
      if (typeof agentSettings.isActive === "function" && !(await agentSettings.isActive(draft.agent))) {
        return `L'agent « ${draft.agent} » n'est plus dans l'équipe : ce message ne part pas. Refusez-le, ou demandez-le à nouveau.`;
      }
      const settings = typeof agentSettings.settings === "function" ? await agentSettings.settings(draft.agent) : null;
      if ((settings?.forbiddenTools ?? []).includes(isEmail ? EMAIL_MESSAGE_TOOL.name : WHATSAPP_MESSAGE_TOOL.name)) {
        return `L'agent « ${draft.agent} » n'a plus le droit de préparer des messages : ce message ne part pas.`;
      }
    }
    return null;
  };
  const whatsAppLines = createWhatsAppLines({ book: whatsAppLineBook ?? createMemoryWhatsAppLineBook(), primaryId: whatsAppSettings.phoneNumberId, clock });
  const whatsAppClient = createWhatsAppCloudClient({ config: whatsAppSettings, fetchImpl: whatsAppFetch ?? retryingFetch(globalThis.fetch, { once: (url, options) => options?.method === "POST" && /\/messages$/.test(String(url)), onRetry: (error, attempt) => app.log.warn({ attempt, cause: error.message }, "WhatsApp: nouvelle tentative") }) });
  const whatsApp = createWhatsAppGateway({
    config: whatsAppSettings,
    lines: whatsAppLines,
    audit: ({ type, from, heard, at, said = null }) => auditSecurityEvent(repository, {
      type,
      actorUserId: whatsAppSettings.ownerAccounts?.[from] ?? null,
      resourceType: "whatsapp",
      resourceId: from,
      metadata: said === null ? { heard, saidAt: at } : { instruction: said, misheard: heard, saidAt: at }
    }),
    suspended,
    halted: () => stoppedNow(),
    // Meta failing for a moment is tried again (retry.js); a test's own
    // fetch is called as it is.
    client: whatsAppClient,
    inbox: whatsAppInbox,
    teamBook: teamFeed,
    agent,
    workshop,
    messageDrafts,
    draftCheck: async (number) => draftRefused(await messageDrafts.get(number)),
    // A follow-up a team member reports (« relance du devis 170 faite »).
    // A task's person and the direction move tasks from WhatsApp.
    tasks: {
      // Only the person the task was given to moves it from WhatsApp.
      async update(number, action, { note, by, proof = null, from = null }) {
        const task = from ? (await improvementRecords.state()).anomalies.find((anomaly) => String(anomaly.number) === String(number))?.task : null;
        if (task?.phone && task.phone !== from) {
          return { ok: false, erreur: `La tâche n° ${number} est confiée à ${task.person || "une autre personne"} : elle seule peut la mettre à jour.` };
        }
        return updateTask({ anomalie: number, action, note }, taskContext(), by, { proof });
      },
      async personOf(number) {
        const found = (await improvementRecords.state()).anomalies.find((anomaly) => anomaly.task?.phone === number && !["a_valider", "verifiee"].includes(anomaly.task.status));
        return found ? { name: found.task.person || "Équipe", agent: SPECIALIST_IDS.includes(found.task.agent) ? found.task.agent : found.owner } : null;
      },
      // A free answer (analyse des réponses): the tasks still worked by this
      // number, the task whose message was answered with « Répondre », and a
      // line on a task's history.
      async openOf(number) {
        return (await improvementRecords.state()).anomalies
          .filter((anomaly) => anomaly.task?.phone === number && ["a_envoyer", "envoyee", "recue", "acceptee", "en_cours", "bloquee"].includes(anomaly.task.status))
          .map((anomaly) => ({ number: anomaly.number, fact: anomaly.fact }));
      },
      async ofMessage(metaId) {
        return (await improvementRecords.state()).anomalies.find((anomaly) => metaId && anomaly.task?.messageId === metaId)?.number ?? null;
      },
      noteReply: (number, line, { by }) => improvementRecords.taskNote(number, line, { by }),
      released: (lineId, messageId) => improvementRecords.taskSent(null, { lineId, messageId, by: "WhatsApp" }),
      receipt: ({ metaId, status, at, error }) => improvementRecords.taskReceipt(metaId, { status, ...(at ? { at } : {}), ...(error ? { error } : {}) }),
      keepProof: keepTaskProof
    },
    recordFollowUp: (number, { note, by }) => recordFollowUp({ devis: number, canal: "autre", date: "", note, perdu: false, motif: "" }, { books: { followUps, team: teamFeed }, documentService: hkidsDocuments, clock }, by),
    transcriber: voiceTranscriber,
    // The files of the Director's answers, and the generation of a document
    // the direction validated by its word on WhatsApp: the same confirmed
    // step as « Valider et générer » in the cockpit.
    documents: {
      previewPdf: (prepared) => renderPreviewPdf(prepared.preview.document),
      async generate(item, { from }) {
        const replaceExisting = item.replaces === true;
        try {
          const preview = await hkidsDocuments.preview(item.input, { replaceExisting });
          const generated = await hkidsDocuments.generate({ ...item.input, previewToken: preview.previewToken, userConfirmation: true }, { createdById: whatsAppSettings.ownerAccounts?.[from] ?? null, replaceExisting, channel: "whatsapp" });
          await app.syncArchive();
          return { ok: true, pdf: await hkidsDocuments.readIssuedPdf(generated.document.documentType, generated.document.documentNumber) };
        } catch (error) {
          const normalized = normalizeDocumentError(error);
          if (!normalized) {
            throw error;
          }
          const { code, missing } = normalized.body.details ?? {};
          // The sheet can be completed in a minute: the document keeps waiting.
          if (code === "COMPANY_PROFILE_INCOMPLETE") {
            return { ok: false, keep: true, erreur: `la fiche de l'entreprise est incomplète (${missing.join(", ")}). Complétez-la dans le cockpit, vue « Entreprise », puis validez de nouveau avec un nouveau code. Il attend toujours.` };
          }
          const known = WHATSAPP_DOCUMENT_REFUSALS[code];
          if (!known) {
            app.log.error({ err: error }, "A document validated on WhatsApp was refused");
          }
          return { ok: false, erreur: known ?? `le cockpit l'a refusé (${code ?? "raison inconnue"}). Donnez ce code à la personne qui gère le cockpit.` };
        }
      },
      async issuedPdf(found) {
        const file = await archive.pdf(String(found.stem));
        return file ? { bytes: file.bytes } : null;
      }
    },
    // A document validated on WhatsApp needs the code of the authenticator app
    // of the direction's account linked to the number: the number alone never
    // proves who validates (CDC section 4). A code is used once, here or at
    // sign-in; a recovery code is not accepted on WhatsApp.
    clients,
    pieces: { maxBytes: WHATSAPP_PIECE_MAX_BYTES, keep: keepWhatsAppPiece },
    // The account linked to a number of the direction, and what its role
    // opens: on WhatsApp the Director reads and does what that person may in
    // the cockpit, no more (CDC section 4). Null for a number linked to none.
    identity: {
      async of(number) {
        const userId = whatsAppSettings.ownerAccounts?.[number];
        if (!userId) {
          return null;
        }
        const user = await repository.getUser(userId);
        // An account that does not exist is a number linked to none: the
        // direction named at installation, which can give no code.
        if (!user) {
          return null;
        }
        if (user.status !== "active") {
          return { active: false };
        }
        const principal = createPrincipal({ user });
        return {
          active: true,
          name: principal.name ?? "",
          rights: await rightsOfPrincipal(principal),
          ownership: await ownershipFor(principal),
          confidential: roleSatisfiesCapability(principal.role, "view_confidential")
        };
      }
    },
    secondFactor: {
      async check(number, code) {
        const userId = whatsAppSettings.ownerAccounts?.[number];
        const user = userId ? await repository.getUser(userId) : null;
        if (!user || user.status !== "active" || !roleSatisfiesCapability(user.role, "view_confidential")) {
          return "no_account";
        }
        const twoFactor = await repository.getTwoFactor(userId);
        if (!twoFactor?.secret) {
          return "not_enabled";
        }
        const step = verifyTotp(twoFactor.secret, code, { now: clock(), lastStep: twoFactor.lastStep });
        if (step === null) {
          await auditSecurityEvent(repository, { type: "whatsapp_code_refused", actorUserId: userId, resourceType: "whatsapp", resourceId: number });
          return "wrong";
        }
        await repository.updateTwoFactor(userId, { lastStep: step });
        await auditSecurityEvent(repository, { type: "whatsapp_code_accepted", actorUserId: userId, resourceType: "whatsapp", resourceId: number });
        return "ok";
      }
    },
    clock,
    log: (error) => app.log.error(error)
  });
  const syncAnomalies = async (orders) => (typeof agent.syncAnomalies === "function" ? agent.syncAnomalies(orders) : improvement.sync(orders));
  // Writes to the same directory as the document service, so both kinds of
  // produced file land where the generated documents already live.
  const commercialFiles = createCommercialFileService({ repository, outputDir: documentOutputDir, documentService: hkidsDocuments });

  const app = Fastify({ logger, bodyLimit: securityConfig.bodyLimitBytes, trustProxy: securityConfig.trustProxy === true });
  // The workshop's route as the company named it, in place before the first
  // request; one that no longer reads leaves the trade's route.
  app.addHook("onReady", async () => {
    try {
      applyWorkshopRoute((await capacity.state()).route ?? {});
    } catch (error) {
      applyWorkshopRoute({});
      app.log.warn({ code: error.code }, "Workshop route left as the trade's.");
    }
  });
  let seedPromise = null;
  let demoSessionPromise = null;
  // A step becomes late when its day passes, with nobody reading the book: the
  // server process calls this on a timer, so the anomaly is found anyway.
  app.decorate("sweepAnomalies", async () => syncAnomalies(await workshop.book()));
  app.decorate("whatsApp", whatsApp);
  // The Facebook Page subscribed to the application, at each start of the
  // server process: without it Meta sends no message nor comment. A failure
  // is told to the direction on the team's feed, with what to do.
  app.decorate("subscribeSocialPage", async () => {
    const result = await social.subscribePage();
    if (result && !result.ok) {
      await teamFeed.log({ agent: "community_manager", kind: "reseaux", text: `Réseaux : la Page Facebook n'a pas pu être abonnée chez Meta, aucun message ni commentaire n'arrivera (${result.erreur}). Vérifier le jeton de la Page et ses autorisations (guide de branchement des réseaux), puis redémarrer le cockpit.`, by: "meta" }).catch(() => {});
    }
    return result;
  });
  // The WhatsApp account linked to the application, at each start too: seen
  // on 25/12/2026, everything was set and no message arrived until it was.
  // Null when WhatsApp is not set, or when its account is not named.
  app.decorate("subscribeWhatsAppAccount", async () => {
    if (!whatsAppClient || !whatsAppSettings.accountId) {
      return null;
    }
    try {
      await whatsAppClient.subscribeAccount();
      whatsAppAccountLink = { ok: true, at: clock().toISOString(), error: null };
    } catch (error) {
      whatsAppAccountLink = { ok: false, at: clock().toISOString(), error: error.message ?? String(error) };
      await teamFeed.log({ agent: "director", kind: "whatsapp", text: `WhatsApp : le compte n'a pas pu être relié à l'application chez Meta, les messages reçus peuvent ne pas arriver (${error.message}). Vérifier le jeton d'accès et l'identifiant du compte (guide de branchement WhatsApp), puis redémarrer le cockpit.`, by: "meta" }).catch(() => {});
    }
    return { ...whatsAppAccountLink };
  });
  // For tests and a clean shutdown: resolves once the linked tasks freed are prepared.
  app.decorate("linkedTasksIdle", () => linkedWork);
  // Files every document in its client's folder; run after each document,
  // at start and on the timer. A failure is logged, never in the way.
  app.decorate("syncArchive", () => archive.sync().catch((error) => {
    app.log.error(error);
    return null;
  }));
  // The quotes with no news for too long, told on WhatsApp during working
  // hours (Casablanca), each once; the server process calls it on a timer.
  // Each working day: the summary of the anomalies to the direction, and a
  // reminder to each person whose task is past its deadline, once a day.
  // A task waited for that went late is found by the same timer, WhatsApp or
  // not: the direction is told on the team feed.
  app.decorate("checkLinkedTasks", () => checkLinked());
  app.decorate("sweepTasks", async () => {
    await checkLinked();
    if (!whatsApp.configured || !workingHours(clock()) || await stoppedNow()) {
      return { summary: false, reminded: [] };
    }
    const today = clock();
    const day = today.toISOString().slice(0, 10);
    const board = taskBoard((await improvementRecords.state()).anomalies, today);
    const summary = board.open.length > 0 && (await improvementRecords.claimNotices([`resume:${day}`])).length > 0;
    if (summary) {
      await whatsApp.anomalySummary(board, today);
    }
    const due = await improvementRecords.claimNotices(board.late.map((anomaly) => `retard:${anomaly.number}:${day}`));
    const reminded = board.late.filter((anomaly) => due.includes(`retard:${anomaly.number}:${day}`));
    await whatsApp.taskReminders(reminded);
    // From the level 2: the day before a task's deadline, its person is
    // asked where it stands; a task said done without a piece, for one.
    // Each once.
    const asked = [];
    const { level, team } = await autonomyState();
    if (level >= 2) {
      const holidays = (await hr.state().catch(() => ({}))).holidays ?? [];
      const progress = team.progress ? board.open.filter((anomaly) => anomaly.task?.phone && ["acceptee", "en_cours"].includes(anomaly.task.status) && anomaly.task.dueDate >= day && workingDaysUntil(day, anomaly.task.dueDate, holidays) <= 1) : [];
      const proofs = team.proofs ? board.open.filter((anomaly) => anomaly.task?.phone && anomaly.task.status === "terminee" && !(anomaly.task.proofs ?? []).some((proof) => proof.file)) : [];
      const claimed = await improvementRecords.claimNotices([...progress.map((anomaly) => `avancement:${anomaly.number}`), ...proofs.map((anomaly) => `preuve:${anomaly.number}`)]);
      for (const anomaly of progress.filter((entry) => claimed.includes(`avancement:${entry.number}`))) {
        const { task } = anomaly;
        const words = `Bonjour${task.person ? ` ${task.person}` : ""}, où en est la tâche n° ${anomaly.number} (${anomaly.fact.slice(0, 120)}) ? Elle est à régler pour le ${task.dueDate.split("-").reverse().join("/")}. Répondez ici « tâche ${anomaly.number} en cours », « tâche ${anomaly.number} bloquée : … » ou « tâche ${anomaly.number} terminée : … ».`;
        const sent = await whatsApp.send({ to: task.phone, text: words, name: task.person, by: "director", kind: "tache" }).then(() => true, () => false);
        await teamFeed.log({ agent: SPECIALISTS[task.agent] ? task.agent : anomaly.owner, kind: "amelioration", text: `Tâche n° ${anomaly.number} : demande d'avancement ${sent ? "envoyée" : "non envoyée"} à ${task.person || task.phone} (niveau d'autonomie 2).`, by: "director" }).catch(() => {});
        asked.push(`avancement:${anomaly.number}`);
      }
      for (const anomaly of proofs.filter((entry) => claimed.includes(`preuve:${entry.number}`))) {
        const { task } = anomaly;
        const words = `Merci${task.person ? ` ${task.person}` : ""} pour la tâche n° ${anomaly.number}. Pouvez-vous envoyer ici une photo ou un document qui montre qu'elle est faite ? La direction la vérifiera avec.`;
        const sent = await whatsApp.send({ to: task.phone, text: words, name: task.person, by: "director", kind: "tache" }).then(() => true, () => false);
        await teamFeed.log({ agent: SPECIALISTS[task.agent] ? task.agent : anomaly.owner, kind: "amelioration", text: `Tâche n° ${anomaly.number} : preuve demandée à ${task.person || task.phone} ${sent ? "" : "(non envoyée) "}(niveau d'autonomie 2).`, by: "director" }).catch(() => {});
        asked.push(`preuve:${anomaly.number}`);
      }
    }
    return { summary, reminded: reminded.map((anomaly) => anomaly.number), asked };
  });

  // From the 1st of each month, the month's subscription invoices are
  // prepared, waiting for the direction to issue them.
  app.decorate("sweepSubscriptions", async () => (sellsSubscriptions ? subscriptions.prepareMonth(isoDay(clock()).slice(0, 7)) : []));

  // The clients' follow-ups by the direction's rules (client-follow-ups.js):
  // in working hours, never under the general stop. One authorised in
  // advance leaves alone within its cap of the day, journaled with that
  // authorisation; any other waits in « Validations », one per client and kind.
  const clientFollowUps = createClientFollowUps({ book: clientFollowUpBook ?? createMemoryClientFollowUpBook(), clock });
  // The levels of autonomy (autonomy.js). Never chosen, a company with a
  // client follow-up authorised in advance is at 2, as it was; else at 1.
  const autonomy = autonomyBook ?? createMemoryAutonomyBook({ clock });
  const autonomyState = async () => {
    const rules = await clientFollowUps.rules().catch(() => ({}));
    return autonomy.state({ levelIfUnset: Object.values(rules).some((rule) => rule.preauthorised) ? 2 : 1 });
  };
  const autonomyLevel = async () => (await autonomyState()).level;
  // The team's numbers: the people of the RH book and those given tasks.
  const teamNumbers = async () => {
    const [team, records] = await Promise.all([hr.state().catch(() => ({})), improvementRecords.state().catch(() => ({ anomalies: [] }))]);
    return new Set([...(team.employees ?? []).map((person) => normalizeWhatsAppNumber(person.phone)), ...records.anomalies.map((anomaly) => anomaly.task?.phone)].filter(Boolean));
  };
  // The day each address last wrote by e-mail, and each prospect of the
  // networks on Instagram or Facebook: a client who answered there is not
  // followed up elsewhere.
  const heardElsewhere = async () => {
    const heardEmail = {};
    for (const entry of await receivedEmails.list({ limit: 5000 }).catch(() => [])) {
      const address = String(entry.from?.address ?? "").toLowerCase();
      const at = String(entry.receivedAt ?? entry.date ?? "").slice(0, 10);
      if (address && /^\d{4}-\d{2}-\d{2}$/.test(at) && (!heardEmail[address] || heardEmail[address] < at)) {
        heardEmail[address] = at;
      }
    }
    const heardSocial = {};
    for (const item of await social.inbox({ limit: 5000 }).catch(() => [])) {
      const at = String(item.at ?? item.receivedAt ?? "").slice(0, 10);
      if (item.prospect && /^\d{4}-\d{2}-\d{2}$/.test(at) && (!heardSocial[item.prospect] || heardSocial[item.prospect] < at)) {
        heardSocial[item.prospect] = at;
      }
    }
    return { heardEmail, heardSocial };
  };
  const followUpCandidatesNow = async () => {
    const issued = await hkidsDocuments.listIssued();
    const pipeline = quotePipeline(issued, await followUps.state(), { today: clock(), days: followUps.days });
    const owed = receivables(await workshop.book(), await cashRecords.entries());
    const heard = {};
    for (const message of await whatsAppInbox.messages({ limit: 5000 })) {
      if (message.direction === "in" && message.sender === "contact" && !heard[message.number]) {
        heard[message.number] = String(message.at).slice(0, 10);
      }
    }
    const { heardEmail, heardSocial } = await heardElsewhere();
    return followUpCandidates({ state: await clientFollowUps.state(), pipeline, receivables: owed.lines, issued, sheets: await clients.list(), heard, heardEmail, heardSocial, today: clock(), company: COMPANY.name ?? "" });
  };
  app.decorate("sweepClientFollowUps", async () => {
    if (!workingHours(clock()) || await stoppedNow()) {
      return [];
    }
    const done = [];
    const waiting = (await messageDrafts.list({ settled: 0 })).waiting;
    for (const candidate of (await followUpCandidatesNow()).filter((entry) => entry.status === "a_relancer")) {
      const rule = (await clientFollowUps.rules())[candidate.kind];
      const { label, agent, document } = FOLLOW_UP_RULE_KINDS[candidate.kind];
      if (waiting.some((draft) => draft.kind === candidate.kind && draft.recipient.toLowerCase() === candidate.sheet.name.toLowerCase())) {
        continue;
      }
      const instruction = `${label} : ${document} n° ${candidate.number}, sans nouvelles depuis ${candidate.silent} jours (relance ${candidate.count + 1} sur ${rule.maxCount}).`;
      // Authorised in advance, it leaves alone from the level 2 only.
      const alone = candidate.channel === "whatsapp" && candidate.mode === "preautorise" && whatsApp.configured && (await autonomyLevel()) >= 2 && (await clientFollowUps.sentToday(candidate.kind)) < rule.dailyCap;
      if (alone) {
        let line = null;
        let error = null;
        try {
          line = await whatsApp.send({ to: candidate.sheet.phone, text: candidate.text, name: candidate.sheet.name, by: "regle", kind: candidate.kind });
        } catch (failure) {
          error = failure.message;
        }
        await auditSecurityEvent(repository, {
          type: error ? "message_send_failed" : "message_sent",
          resourceType: "message",
          resourceId: candidate.key,
          metadata: {
            agent, recipient: candidate.sheet.name, phone: candidate.sheet.phone, kind: candidate.kind, origin: "regle", instruction,
            prepared: candidate.text, sent: error ? null : candidate.text, validator: rule.setBy ?? "direction",
            permission: `relance préautorisée par ${rule.setBy ?? "la direction"} le ${String(rule.setAt ?? "").slice(0, 10).split("-").reverse().join("/")}, jusqu'au ${rule.until.split("-").reverse().join("/")}`,
            result: error ? "echec" : "envoye", via: line?.status === "waiting" ? "modèle Meta : part à la réponse du client" : "WhatsApp", metaId: line?.metaId ?? null, error
          }
        });
        if (!error) {
          await clientFollowUps.mark(candidate, { how: "envoye" });
          if (candidate.kind === "relance_devis") {
            await followUps.record(candidate.number, { channel: "whatsapp", note: "Relance envoyée par la règle préautorisée", by: "regle de relance" }).catch(() => {});
          }
          await teamFeed.log({ agent, kind: "relance", text: `Relance envoyée à ${candidate.sheet.name} (règle préautorisée) : ${document} n° ${candidate.number}.`, by: "regle de relance" }).catch(() => {});
          done.push({ key: candidate.key, how: "envoye" });
          continue;
        }
      }
      // To validate, as any message an agent prepares; a failed send too.
      const byEmail = candidate.channel === "email";
      const draftOf = byEmail
        ? { agent, recipient: candidate.sheet.name, channel: "email", email: candidate.sheet.email, subject: `${document.charAt(0).toUpperCase()}${document.slice(1)} n° ${candidate.number}${COMPANY.name ? ` — ${COMPANY.name}` : ""}`, documents: [{ type: candidate.kind === "relance_devis" ? "quote" : "invoice", number: candidate.number }], kind: candidate.kind, message: candidate.text }
        : { agent, recipient: candidate.sheet.name, phone: candidate.sheet.phone, kind: candidate.kind, message: candidate.text };
      await messageDrafts.record([draftOf], { origin: "regle", objective: instruction, by: "regle de relance" });
      await clientFollowUps.mark(candidate, { how: "a_valider" });
      waiting.push({ kind: candidate.kind, recipient: candidate.sheet.name });
      done.push({ key: candidate.key, how: "a_valider" });
    }
    return done;
  });

  app.decorate("sweepFollowUps", async () => {
    if (!whatsApp.configured || !workingHours(clock()) || await stoppedNow()) {
      return [];
    }
    const pipeline = quotePipeline(await hkidsDocuments.listIssued(), await followUps.state(), { today: clock(), days: followUps.days });
    const fresh = await followUps.claimReminders(dueReminders(pipeline));
    await whatsApp.remindFollowUps(fresh.map((reminder) => reminder.quote), { days: followUps.days });
    return fresh;
  });

  // The direction's reports, on the timer during working hours: each kind
  // turned on and due today is composed once for its period, kept for the
  // cockpit and sent to the direction on WhatsApp when the number is set.
  app.decorate("sweepReports", async () => {
    if (!workingHours(clock()) || await stoppedNow()) {
      return [];
    }
    const { settings, options } = await reports.state();
    // At the hour the direction chose (Casablanca), or on the first sweep after it.
    if (localHour(clock()) < options.hour) {
      return [];
    }
    const { holidays, data } = await readReportData();
    const sent = [];
    for (const kind of Object.keys(REPORT_KINDS)) {
      if (!settings[kind] || !reportDue(kind, clock(), holidays)) {
        continue;
      }
      const report = composeReport(kind, reportPeriod(kind, clock(), holidays), data, { today: clock(), options });
      if (!(await reports.keep(report))) {
        continue;
      }
      const to = reportRecipients(options, whatsAppSettings.ownerNumbers);
      if (whatsApp.configured && to.length > 0) {
        await whatsApp.tellDirection(report.text, to);
        await reports.markSent(report.key, "whatsapp");
      }
      sent.push(report.key);
    }
    return sent;
  });

  // C1 - Edge. The limiter is global and runs BEFORE authentication, so an
  // anonymous flood is capped instead of reaching the credential lookup. It
  // keys on the presented credential rather than on the resolved principal,
  // because the principal does not exist yet at this point.
  const auditedRateLimitKeys = new Map();
  app.register(rateLimit, {
    global: false,
    max: (request) => rateLimitForRoute(securityConfig, request).max,
    // The demonstration is filled through its own routes before it opens:
    // those gestures are not a visitor's and are not counted as one's.
    ...(publicDemo ? { allowList: () => !publicDemo.sealed() } : {}),
    timeWindow: securityConfig.rateLimits.read.timeWindow,
    keyGenerator: publicDemo ? (request) => `peer:${request.ip}:${rateLimitBucket(request)}` : rateLimitKey,
    onExceeded: async (request, key) => {
      // One audit row per key and per window: auditing every rejected request
      // would turn the limiter itself into an amplification vector.
      if (!shouldAuditRateLimit(auditedRateLimitKeys, key, securityConfig.rateLimits.read.timeWindow)) {
        return;
      }
      await auditSecurityEvent(repository, {
        type: "rate_limit_exceeded",
        actorUserId: request.principal?.userId ?? null,
        resourceType: "endpoint",
        resourceId: routeIdentifier(request),
        metadata: { method: request.method }
      });
    }
  });

  // The journal of the social networks (CDC section 11, « chaque action est
  // traçable »), as the WhatsApp messages and the e-mails: each reply sent,
  // failed or refused, each post decided, published or failed.
  const socialReplyJournal = async (approval, socialReply, { actor = null, permission = "" } = {}) => {
    const reply = socialReply?.reply;
    if (!reply || reply.status === "a_valider") {
      return;
    }
    const replaced = approval.decisionReason === "Remplacée par une version modifiée.";
    const result = reply.status === "envoyee" ? "envoye" : reply.status === "refusee" ? (replaced ? "remplace" : "refuse") : "echec";
    await auditSecurityEvent(repository, {
      type: result === "envoye" ? "message_sent" : result === "echec" ? "message_send_failed" : "message_refused",
      actorUserId: actor,
      resourceType: "message",
      resourceId: approval.id,
      metadata: {
        agent: approval.requestingAgent ?? "community_manager", channel: "reseaux", platform: reply.platform, recipient: approval.metadata?.recipient || null,
        kind: reply.kind === "comment" ? "reponse_commentaire" : "reponse_message", origin: "reseaux",
        prepared: approval.metadata?.prepared ?? reply.text, sent: result === "envoye" ? reply.text : null,
        edited: Boolean(approval.metadata?.revisedFrom), revisedBy: approval.metadata?.revisedBy ?? null,
        validator: approval.approverId ?? null, permission: permission || null, result, metaId: reply.externalId ?? null, error: reply.error ?? null
      }
    });
  };
  const publicationJournal = async (publication, type, { actor = null } = {}) => {
    if (!publication?.id) {
      return;
    }
    await auditSecurityEvent(repository, {
      type,
      actorUserId: actor,
      resourceType: "publication",
      resourceId: publication.id,
      metadata: { channel: publication.channel ?? null, caption: publication.caption ?? null, scheduledAt: publication.scheduledAt ?? null, decision: publication.approvalDecision ?? null, externalId: publication.externalId ?? null, error: publication.error?.message ?? publication.error ?? null }
    });
  };
  const journalDue = async (due) => {
    for (const publication of due?.published ?? []) {
      await publicationJournal(publication, "publication_published");
    }
    for (const publication of due?.failed ?? []) {
      await publicationJournal(publication, "publication_failed");
    }
    return due;
  };

  // The posts the direction approved go out at their time: checked every
  // minute while Meta is connected. Under the general stop they wait.
  const publishTimer = social.connected
    ? setInterval(() => {
        stoppedNow().then((stopped) => (stopped ? null : social.publishDue().then(journalDue))).catch((error) => app.log.error(error));
      }, 60_000)
    : null;
  publishTimer?.unref();
  // The conversations past the duration the company set leave once a day,
  // and a few minutes after a start. Nothing is set: nothing is purged.
  const purgeOldConversations = async () => {
    const result = await purgeConversations({ days: COMPANY.conversationRetentionDays, conversations, whatsApp: whatsAppInbox, now: clock() });
    if (result.conversations + result.whatsAppMessages > 0) {
      await auditSecurityEvent(repository, { type: "conversations_purged", resourceType: "company", resourceId: companyId, metadata: { retentionDays: COMPANY.conversationRetentionDays, conversations: result.conversations, whatsAppMessages: result.whatsAppMessages, before: result.before } });
    }
    return result;
  };
  const purgeNow = () => purgeOldConversations().catch((error) => app.log.error(error));
  const purgeFirst = setTimeout(purgeNow, 5 * 60_000);
  purgeFirst.unref();
  const purgeTimer = setInterval(purgeNow, 24 * 3600 * 1000);
  purgeTimer.unref();
  app.decorate("retention", Object.freeze({ purge: purgeOldConversations }));
  // The automations' actions set for a later day leave when it comes.
  const automationTimer = setInterval(() => {
    automation.tick().catch((error) => app.log.error(error));
  }, 5 * 60_000);
  automationTimer.unref();
  app.decorate("automation", automation);

  app.addHook("onClose", async () => {
    stopEmailPoller?.();
    if (publishTimer) {
      clearInterval(publishTimer);
    }
    clearInterval(automationTimer);
    clearTimeout(purgeFirst);
    clearInterval(purgeTimer);
    if (billingTimer) {
      clearInterval(billingTimer);
    }
    stopDocumentEvents?.();
    await repository.disconnect();
  });

  // A company that issues in another currency than the dirham reads its
  // figures in it everywhere: what the agents, the books and the team feed
  // wrote « 1 200 DH » reaches its pages as « 1 200 € ». Unchanged in dirhams.
  app.addHook("onSend", async (_request, reply, payload) => {
    if (typeof payload !== "string" || moneySymbol() === "DH" || !String(reply.getHeader("content-type") ?? "").includes("application/json")) {
      return payload;
    }
    return currencyText(payload);
  });

  // The demonstration shows an invented company: no search engine lists it.
  if (publicDemo) {
    app.addHook("onSend", async (_request, reply, payload) => {
      reply.header("X-Robots-Tag", "noindex, nofollow");
      return payload;
    });
  }

  // Authentication and authorization hooks are added after the limiter has
  // loaded, so the limiter runs first and caps anonymous traffic before any
  // credential lookup happens.
  app.after(() => {
    // The plugin only attaches its limiters through onRoute, and route-level
    // hooks run after global ones. Its own hook factory is used here so the
    // limiter is a global hook placed BEFORE authentication: an anonymous
    // flood is capped without ever reaching a credential lookup.
    app.addHook("onRequest", app.rateLimit());

    // The public demonstration is read, never written: whatever would change
    // something is refused before anything else looks at it, the sign-in
    // included, so that no visitor leaves a word the next one would read. Its
    // conversation is the one exception: answered from the books, kept nowhere.
    if (publicDemo) {
      app.addHook("onRequest", async (request, reply) => {
        if (!publicDemo.sealed()) {
          return;
        }
        // A HEAD runs the reading's handler: it is closed where the reading is.
        const method = request.method === "HEAD" ? "GET" : request.method;
        const route = `${method} ${routeIdentifier(request)}`;
        if (DEMO_CLOSED_ROUTES.has(route) || (!["GET", "OPTIONS"].includes(method) && !DEMO_OPEN_ROUTES.has(route))) {
          return reply.code(403).send({ error: DEMO_READ_ONLY_MESSAGE, details: { code: "DEMO_READ_ONLY" } });
        }
      });
    }

    // C2 - Authentication. Deny by default: every /api route requires a valid
    // bearer token unless it is explicitly listed as public.
    app.addHook("onRequest", async (request, reply) => {
      if (!isApiRoute(request) || isPublicApiRoute(request)) {
        return;
      }

      try {
        request.principal = await authenticatePrincipal({
          repository,
          authorizationHeader: request.headers.authorization,
          now: clock()
        });
        if (request.principal.companyId && request.principal.companyId !== companyId) {
          throw new AuthenticationError("Invalid API token.", "OTHER_COMPANY");
        }
      } catch (error) {
        // The database did not answer: the session may be good. Saying 401 here
        // would sign everybody out.
        if (!(error instanceof AuthenticationError)) {
          request.log.error(error);
          return reply.code(503).send({ error: "Le cockpit est momentanément indisponible. Réessayez dans un instant.", details: { code: "TEMPORARILY_UNAVAILABLE" } });
        }
        await auditSecurityEvent(repository, {
          type: "authentication_failed",
          resourceType: "endpoint",
          resourceId: routeIdentifier(request),
          metadata: { method: request.method, code: error.code ?? "AUTHENTICATION_REQUIRED" }
        });
        return reply.code(401).send({
          error: "Authentication required.",
          details: { code: error.code ?? "AUTHENTICATION_REQUIRED" }
        });
      }
      // A temporary password opens nothing but the change of password (and
      // signing out): the person chooses their own first.
      if (request.principal.mustChangePassword && !PASSWORD_CHANGE_ROUTES.has(`${request.method} ${routeIdentifier(request)}`)) {
        return reply.code(403).send({
          error: "Choisissez d'abord votre propre mot de passe.",
          details: { code: "PASSWORD_CHANGE_REQUIRED" }
        });
      }
      // The direction's account holds everything: with DIRECTION_TWO_FACTOR on,
      // it opens nothing but the setting up of two-step sign-in until it is on.
      // An account without a password (a service token) is not concerned.
      if (await mustEnableTwoFactor(request.principal) && !TWO_FACTOR_SETUP_ROUTES.has(`${request.method} ${routeIdentifier(request)}`)) {
        return reply.code(403).send({
          error: "Activez d'abord la double authentification : elle est obligatoire pour la direction.",
          details: { code: "TWO_FACTOR_SETUP_REQUIRED" }
        });
      }
      // A company suspended for an unpaid subscription reads its cockpit and
      // exports it; it changes nothing until its seller lifts the suspension.
      if (suspended && !["GET", "HEAD"].includes(request.method) && !PASSWORD_CHANGE_ROUTES.has(`${request.method} ${routeIdentifier(request)}`)) {
        return reply.code(403).send({
          error: "Cockpit en lecture seule : l'abonnement est suspendu. Contactez votre fournisseur pour le réactiver.",
          details: { code: "SUBSCRIPTION_SUSPENDED" }
        });
      }
    });

    // C3 - User authorization. A route that declares no capability is refused
    // rather than silently exposed.
    app.addHook("preHandler", async (request, reply) => {
      if (!isApiRoute(request) || isPublicApiRoute(request)) {
        return;
      }

      const capability = request.routeOptions?.config?.capability ?? null;
      if (!capability) {
        await auditSecurityEvent(repository, {
          type: "authorization_denied",
          actorUserId: request.principal?.userId ?? null,
          resourceType: "endpoint",
          resourceId: routeIdentifier(request),
          metadata: { code: "AUTHORIZATION_MISCONFIGURED" }
        });
        return reply.code(500).send({
          error: "Endpoint is not authorized.",
          details: { code: "AUTHORIZATION_MISCONFIGURED" }
        });
      }

      try {
        assertCapability(request.principal, capability);
      } catch (error) {
        await auditSecurityEvent(repository, {
          type: "authorization_denied",
          actorUserId: request.principal?.userId ?? null,
          resourceType: "endpoint",
          resourceId: routeIdentifier(request),
          metadata: { code: error.code ?? "AUTHORIZATION_DENIED", capability }
        });
        return reply.code(403).send({
          error: "Authorization denied.",
          details: { code: error.code ?? "AUTHORIZATION_DENIED", capability }
        });
      }

      // A module the offer does not open is closed to everyone.
      // The route the router chose, never the address as written: « %72ights »
      // and « rights » are the same route, and the same right.
      const routed = routeRight(request.method, routeIdentifier(request));
      if (routed && !moduleInPlan(routed.module)) {
        await auditSecurityEvent(repository, { type: "authorization_denied", actorUserId: request.principal?.userId ?? null, resourceType: "endpoint", resourceId: routeIdentifier(request), metadata: { code: "MODULE_NOT_IN_OFFER", module: routed.module } });
        return reply.code(403).send({ error: `Le module « ${RIGHT_MODULES[routed.module] ?? routed.module} » n'est pas inclus dans l'offre ${subscription?.label ?? ""} de l'entreprise. Voyez l'offre dans le portail.`, details: { code: "MODULE_NOT_IN_OFFER", module: routed.module } });
      }
      // A full storage takes no new file: an upload or a document to issue.
      const sending = ["POST", "PUT"].includes(request.method) && (Number(request.headers["content-length"] ?? 0) > 64 * 1024 || /^\/api\/(documents\/generate|commercial-files)/.test(routeIdentifier(request)));
      if (sending && typeof subscription?.storageMb === "number" && storageFull(await storage.usage(), subscription.storageMb)) {
        return reply.code(507).send({ error: `L'espace de stockage de l'offre est plein (${subscription.storageMb} Mo). Exportez puis supprimez d'anciens fichiers, ou passez à une offre supérieure.`, details: { code: "STORAGE_FULL", limitMb: subscription.storageMb } });
      }

      // The company's rights matrix (rights.js): the module of the route and
      // what the request does there, for a person who came by the portal.
      const right = request.principal?.companyRole ? routed : null;
      if (right) {
        const allowed = await rightsOfPrincipal(request.principal);
        if (!allowed?.can(right.module, right.action)) {
          await auditSecurityEvent(repository, {
            type: "authorization_denied",
            actorUserId: request.principal.userId,
            resourceType: "endpoint",
            resourceId: routeIdentifier(request),
            metadata: { code: "RIGHTS_DENIED", module: right.module, action: right.action, role: request.principal.companyRole }
          });
          return reply.code(403).send({
            error: `Votre rôle (${COMPANY_ROLE_LABELS[request.principal.companyRole] ?? request.principal.companyRole}) ne permet pas de ${RIGHT_ACTIONS[right.action].toLowerCase()} dans « ${RIGHT_MODULES[right.module]} ». Voyez avec le responsable de l'entreprise.`,
            details: { code: "RIGHTS_DENIED", module: right.module, action: right.action }
          });
        }
        // « Ses propres dossiers » (ownership.js): what is not the person's is
        // answered as if it did not exist.
        if (allowed.ownOnly) {
          const refusal = await outOfScope(request);
          if (refusal) {
            await auditSecurityEvent(repository, { type: "authorization_denied", actorUserId: request.principal.userId, resourceType: "endpoint", resourceId: routeIdentifier(request), metadata: { code: "NOT_IN_SCOPE" } });
            return reply.code(refusal.status).send({ error: refusal.error, details: { code: refusal.code } });
          }
        }
      }
    });

    if (securityConfig.demoModeEnabled) {
      // Demo mode automates token DISTRIBUTION only. Verification is never
      // bypassed: the cockpit still authenticates with a real stored token.
      app.get("/api/auth/demo-session", async (_request, reply) => {
        try {
          const session = await runDemoSessionOnce({
            repository,
            getDemoSessionPromise: () => demoSessionPromise,
            setDemoSessionPromise: (promise) => {
              demoSessionPromise = promise;
            }
          });
          return { token: session.token, user: session.user };
        } catch (error) {
          return reply.code(500).send(createErrorResponse("Demo session provisioning failed.", error));
        }
      });
    }

    // The public demonstration's way in: the one session every visitor shares,
    // handed to whoever asks. It reads and never writes (the seal above), so
    // it is no secret; the development demo mode, which hands out a session
    // that writes, stays refused in production (security-config.js).
    if (publicDemo && !securityConfig.demoModeEnabled) {
      app.get("/api/auth/demo-session", async (_request, reply) => {
        const visitor = publicDemo.sealed() ? publicDemo.visitor() : null;
        if (!visitor) {
          return reply.code(503).header("Retry-After", "5").send({ error: "La démonstration se prépare. Réessayez dans un instant.", details: { code: "DEMO_NOT_READY" } });
        }
        return { token: visitor.token, user: visitor.user };
      });
    }

    // Sign-in for the hosted cockpit: an email and a password give a session
    // token, an ordinary API token that expires and is revoked at sign-out. One
    // answer for every failure, so the page never tells which emails exist.
    app.post("/api/auth/login", { config: { login: true } }, async (request, reply) => {
      const email = typeof request.body?.email === "string" ? request.body.email : "";
      const password = typeof request.body?.password === "string" ? request.body.password : "";
      const found = typeof repository.findUserCredentialByEmail === "function"
        ? await repository.findUserCredentialByEmail(email)
        : null;
      const valid = found && found.passwordHash !== PORTAL_ONLY_PASSWORD ? await verifyPassword(password, found.passwordHash) : await burnPasswordCheck(password);
      const otherCompany = valid && typeof found.user.metadata?.companyId === "string" && found.user.metadata.companyId.trim() !== "" && found.user.metadata.companyId.trim() !== companyId;
      if (!valid || otherCompany || (found.user.status ?? "active") !== "active") {
        await auditSecurityEvent(repository, {
          type: "authentication_failed",
          resourceType: "endpoint",
          resourceId: "/api/auth/login",
          metadata: { method: "POST", code: otherCompany ? "OTHER_COMPANY" : "INVALID_LOGIN" }
        });
        return reply.code(401).send({ error: "Email ou mot de passe incorrect.", details: { code: "INVALID_LOGIN" } });
      }
      // Two-step sign-in: with the right password, an account that turned it
      // on also needs the code of its authenticator app, or a recovery code.
      if (found.twoFactor?.secret) {
        const code = typeof request.body?.code === "string" ? request.body.code.trim() : "";
        if (code === "") {
          return reply.code(401).send({ error: "Entrez le code à 6 chiffres de votre application d'authentification.", details: { code: "TWO_FACTOR_REQUIRED" } });
        }
        const accepted = await acceptSecondFactor(repository, found.user.id, found.twoFactor, code, clock());
        if (!accepted) {
          await auditSecurityEvent(repository, {
            type: "authentication_failed",
            actorUserId: found.user.id,
            resourceType: "endpoint",
            resourceId: "/api/auth/login",
            metadata: { method: "POST", code: "INVALID_TWO_FACTOR" }
          });
          return reply.code(401).send({ error: "Code incorrect ou déjà utilisé. Entrez le code affiché maintenant.", details: { code: "INVALID_TWO_FACTOR" } });
        }
        if (accepted === "recovery") {
          await auditSecurityEvent(repository, { type: "recovery_code_used", actorUserId: found.user.id, resourceType: "endpoint", resourceId: "/api/auth/login" });
        }
      }
      const expiresAt = new Date(clock().getTime() + (securityConfig.sessionDays ?? 30) * 24 * 60 * 60 * 1000).toISOString();
      const material = createApiTokenMaterial({ userId: found.user.id, name: "session", expiresAt });
      await repository.createApiToken(material.record);
      await auditSecurityEvent(repository, { type: "login_succeeded", actorUserId: found.user.id, resourceType: "endpoint", resourceId: "/api/auth/login" });
      return reply.code(200).send({ token: material.secret, expiresAt, user: { name: found.user.name, role: found.user.role }, mustChangePassword: found.user.metadata?.mustChangePassword === true, mustEnableTwoFactor: twoFactorRequiredFor(found.user.role) && !found.twoFactor?.secret, portalUrl });
    });

    // Entry through the platform's portal: a ticket it signed, for this
    // company, a minute old at most and used once, opens a session as the
    // sign-in does. The person is the portal's: met the first time with the
    // role their company gave them there, and kept in step at each entry.
    app.post("/api/auth/portal", { config: { login: true } }, async (request, reply) => {
      const refuse = async (status, error, code, actorUserId) => {
        await auditSecurityEvent(repository, {
          type: "authentication_failed",
          ...(actorUserId ? { actorUserId } : {}),
          resourceType: "endpoint",
          resourceId: "/api/auth/portal",
          metadata: { method: "POST", code }
        });
        return reply.code(status).send({ error, details: { code } });
      };
      if (!portalPublicKey) {
        return reply.code(404).send({ error: "Ce cockpit ne s'ouvre pas depuis le portail.", details: { code: "PORTAL_DISABLED" } });
      }
      let claims;
      try {
        claims = verifyPortalTicket(request.body?.token, { publicKey: portalPublicKey, audience: companyId, now: clock() });
      } catch (error) {
        if (error instanceof PortalTokenError) {
          return refuse(401, error.message, error.code);
        }
        throw error;
      }
      const role = COCKPIT_ROLE_OF[claims.role];
      if (!role) {
        return refuse(401, "Ce lien d'entrée n'est pas valable. Repassez par le portail.", "PORTAL_TOKEN_INVALID");
      }
      // The support, let in by the company's direction for a few hours
      // (platform/support.js): an account of its own, in reading only, never
      // counted among the seats, its session ending with the access.
      if (claims.support) {
        const until = Date.parse(claims.support.until ?? "");
        if (claims.role !== "viewer" || !Number.isFinite(until) || until <= clock().getTime()) {
          return refuse(401, "L'accès du support à cette entreprise a pris fin. Demandez à sa direction de le rouvrir.", "SUPPORT_ACCESS_ENDED");
        }
        if (!portalTickets.consume(claims.jti, claims.exp)) {
          return refuse(401, "Ce lien d'entrée a déjà servi. Repassez par le portail.", "PORTAL_TOKEN_USED");
        }
        const supportId = `support-${claims.sub}`;
        const existing = await repository.getUser(supportId);
        const supportUser = await repository.upsertUser({
          ...(existing ?? {}),
          id: supportId,
          email: null,
          name: `Support de la plateforme (${typeof claims.name === "string" && claims.name.trim() ? claims.name.trim().slice(0, 80) : claims.email})`,
          role: COCKPIT_ROLE_OF.viewer,
          status: "active",
          metadata: { companyId, portalAccountId: claims.sub, companyRole: "viewer", support: true, supportGrant: claims.support.grant, supportUntil: claims.support.until },
          updatedAt: clock().toISOString()
        });
        // One hour at most: an access the direction closes early is over within
        // the hour, the next entry asking the portal again.
        const supportExpiresAt = new Date(Math.min(until, clock().getTime() + 3600 * 1000)).toISOString();
        const supportToken = createApiTokenMaterial({ userId: supportUser.id, name: "support", expiresAt: supportExpiresAt });
        await repository.createApiToken(supportToken.record);
        await auditSecurityEvent(repository, { type: "support_access_entered", actorUserId: supportUser.id, resourceType: "company", resourceId: companyId, metadata: { via: "portail", grant: claims.support.grant, until: claims.support.until, portalAccountId: claims.sub } });
        await teamFeed.log({ agent: "administration", kind: "equipe", text: `Le support de la plateforme est entré dans le cockpit en lecture seule (accès ouvert par la direction jusqu'au ${claims.support.until.slice(0, 16).replace("T", " à ")} UTC).`, by: supportUser.id });
        return reply.code(200).send({ token: supportToken.secret, expiresAt: supportExpiresAt, user: { name: supportUser.name, role: supportUser.role }, mustChangePassword: false, mustEnableTwoFactor: false, portalUrl, support: { until: claims.support.until }, rights: rightsSummary(rightsFor(await rights.state(), "viewer")) });
      }
      const found = typeof repository.findUserCredentialByEmail === "function"
        ? await repository.findUserCredentialByEmail(claims.email)
        : null;
      const otherCompany = Boolean(found) && typeof found.user.metadata?.companyId === "string" && found.user.metadata.companyId.trim() !== "" && found.user.metadata.companyId.trim() !== companyId;
      // An access the portal closed is opened again by a ticket it signed:
      // the portal signs one only for an active member. One closed in the
      // cockpit itself stays closed.
      const closedByPortal = (found?.user.status ?? "active") !== "active" && found?.user.metadata?.disabledBy === "portail";
      if (otherCompany || (found && (found.user.status ?? "active") !== "active" && !closedByPortal)) {
        return refuse(403, "Ce compte n'a pas accès à ce cockpit. Voyez avec la direction.", otherCompany ? "OTHER_COMPANY" : "ACCOUNT_DISABLED", found.user.id);
      }
      // The second step stays the cockpit's: an account that turned it on
      // gives its code here too, before the ticket is spent.
      if (found?.twoFactor?.secret) {
        const code = typeof request.body?.code === "string" ? request.body.code.trim() : "";
        if (code === "") {
          return reply.code(401).send({ error: "Entrez le code à 6 chiffres de votre application d'authentification.", details: { code: "TWO_FACTOR_REQUIRED" } });
        }
        const accepted = await acceptSecondFactor(repository, found.user.id, found.twoFactor, code, clock());
        if (!accepted) {
          return refuse(401, "Code incorrect ou déjà utilisé. Entrez le code affiché maintenant.", "INVALID_TWO_FACTOR", found.user.id);
        }
        if (accepted === "recovery") {
          await auditSecurityEvent(repository, { type: "recovery_code_used", actorUserId: found.user.id, resourceType: "endpoint", resourceId: "/api/auth/portal" });
        }
      }
      if (!portalTickets.consume(claims.jti, claims.exp)) {
        return refuse(401, "Ce lien d'entrée a déjà servi. Repassez par le portail.", "PORTAL_TOKEN_USED", found?.user.id);
      }
      let user = found?.user ?? null;
      try {
        if (user) {
          if (closedByPortal) {
            const { disabledBy: _closed, disabledAt: _when, ...metadata } = user.metadata ?? {};
            user = await repository.upsertUser({ ...user, status: "active", role, metadata: { ...metadata, companyId, portalAccountId: claims.sub, companyRole: claims.role }, updatedAt: clock().toISOString() });
            await auditSecurityEvent(repository, { type: "portal_access_reopened", actorUserId: user.id, resourceType: "user", resourceId: user.id });
          } else if (user.role !== role || user.metadata?.portalAccountId !== claims.sub || user.metadata?.companyRole !== claims.role) {
            user = await repository.upsertUser({ ...user, role, metadata: { ...user.metadata, companyId, portalAccountId: claims.sub, companyRole: claims.role }, updatedAt: clock().toISOString() });
          }
        } else {
          const userId = `portail-${claims.sub}`;
          await assertSeatAvailable(repository, { userId, plan: subscription });
          user = await repository.upsertUser({
            id: userId,
            email: claims.email,
            name: typeof claims.name === "string" && claims.name.trim() !== "" ? claims.name.trim().slice(0, 120) : claims.email,
            role,
            status: "active",
            metadata: { companyId, portalAccountId: claims.sub, companyRole: claims.role }
          });
          // No password of its own: this mark never matches one, so the person
          // enters through the portal only, and is counted among the seats.
          await repository.setUserPassword(userId, PORTAL_ONLY_PASSWORD);
        }
      } catch (error) {
        if (error?.code === "PLAN_USERS_FULL") {
          return refuse(409, error.message, "PLAN_USERS_FULL");
        }
        throw error;
      }
      // A session opened from the portal lasts the working day: a member the
      // portal suspends is out by the next one even if its notice never came.
      const expiresAt = new Date(clock().getTime() + Math.min(PORTAL_SESSION_HOURS, (securityConfig.sessionDays ?? 30) * 24) * 60 * 60 * 1000).toISOString();
      const material = createApiTokenMaterial({ userId: user.id, name: "session", expiresAt });
      await repository.createApiToken(material.record);
      await auditSecurityEvent(repository, { type: "login_succeeded", actorUserId: user.id, resourceType: "endpoint", resourceId: "/api/auth/portal", metadata: { via: "portail" } });
      return reply.code(200).send({ token: material.secret, expiresAt, user: { name: user.name, role: user.role }, mustChangePassword: false, mustEnableTwoFactor: twoFactorRequiredFor(user.role) && !found?.twoFactor?.secret, portalUrl, rights: rightsSummary(rightsFor(await rights.state(), claims.role)) });
    });

    // The portal closes a member's access here when it suspends or removes
    // them: a notice it signed for this company and that person, used once.
    // Their account is turned off and every session of it closed; their work
    // stays. Nothing to close is no error.
    // The portal asks which AI packs this company's direction added, with a
    // notice it signed for this company: what H-KIDS then invoices.
    app.post("/api/auth/portal/ai-packs", { config: { login: true } }, async (request, reply) => {
      if (!portalPublicKey) {
        return reply.code(404).send({ error: "Ce cockpit ne s'ouvre pas depuis le portail.", details: { code: "PORTAL_DISABLED" } });
      }
      try {
        const claims = verifyPortalNotice(request.body?.token, { publicKey: portalPublicKey, audience: companyId, now: clock() });
        if (claims.use !== "packs" || !portalTickets.consume(claims.jti, claims.exp)) {
          return reply.code(401).send({ error: "Avis du portail invalide.", details: { code: "PORTAL_NOTICE_INVALID" } });
        }
      } catch (error) {
        if (error instanceof PortalTokenError) {
          return reply.code(401).send({ error: error.message, details: { code: error.code } });
        }
        throw error;
      }
      return { packs: await usage.packs() };
    });

    app.post("/api/auth/portal/revoke", { config: { login: true } }, async (request, reply) => {
      if (!portalPublicKey) {
        return reply.code(404).send({ error: "Ce cockpit ne s'ouvre pas depuis le portail.", details: { code: "PORTAL_DISABLED" } });
      }
      let claims;
      try {
        claims = verifyPortalNotice(request.body?.token, { publicKey: portalPublicKey, audience: companyId, now: clock() });
      } catch (error) {
        if (error instanceof PortalTokenError) {
          await auditSecurityEvent(repository, { type: "authentication_failed", resourceType: "endpoint", resourceId: "/api/auth/portal/revoke", metadata: { method: "POST", code: error.code } });
          return reply.code(401).send({ error: error.message, details: { code: error.code } });
        }
        throw error;
      }
      if (!portalTickets.consume(claims.jti, claims.exp)) {
        return reply.code(401).send({ error: "Avis du portail déjà reçu.", details: { code: "PORTAL_NOTICE_USED" } });
      }
      // The account the portal made, or one the cockpit already had, tied to
      // the portal at its first entry.
      const user = await repository.findUserByPortalAccount(claims.sub);
      if (!user) {
        return reply.code(200).send({ ok: true, closed: 0 });
      }
      await repository.upsertUser({ ...user, status: "disabled", metadata: { ...user.metadata, disabledBy: "portail", disabledAt: clock().toISOString() }, updatedAt: clock().toISOString() });
      const sessions = (await repository.listApiTokens({ userId: user.id })).filter((token) => !token.revokedAt);
      for (const token of sessions) {
        await repository.revokeApiToken(token.id);
      }
      await auditSecurityEvent(repository, { type: "portal_access_revoked", actorUserId: user.id, resourceType: "user", resourceId: user.id, metadata: { sessionsClosed: sessions.length } });
      return reply.code(200).send({ ok: true, closed: sessions.length });
    });

    // Routes are declared after the rate limiter has loaded, so its per-route
    // onRoute hook can attach a limiter to each of them.
  });

  app.after(() => {
    app.get("/health", async () => ({
      status: "ok",
      service: "ai-agents",
      timestamp: new Date().toISOString()
    }));

    app.get("/", async (request, reply) => serveFrontendAsset(request, reply, "/"));
    app.get("/app/", async (request, reply) => serveFrontendAsset(request, reply, "/app/"));
    app.get("/app/app.js", async (request, reply) => serveFrontendAsset(request, reply, "/app/app.js"));
    app.get("/app/styles.css", async (request, reply) => serveFrontendAsset(request, reply, "/app/styles.css"));
    app.get("/app/interface-language.js", async (request, reply) => serveFrontendAsset(request, reply, "/app/interface-language.js"));
    app.get("/app/shell.js", async (request, reply) => serveFrontendAsset(request, reply, "/app/shell.js"));
    app.get("/app/charts.js", async (request, reply) => serveFrontendAsset(request, reply, "/app/charts.js"));
    app.get("/app/welcome.js", async (request, reply) => serveFrontendAsset(request, reply, "/app/welcome.js"));
    app.get("/app/avatars.js", async (request, reply) => serveFrontendAsset(request, reply, "/app/avatars.js"));
    app.get("/app/demo-tour.js", async (request, reply) => serveFrontendAsset(request, reply, "/app/demo-tour.js"));
    // The client's follow-up page. The token in the address is read by the page
    // itself; nothing here tells whether it is valid.
    app.get("/suivi/:token", async (request, reply) => serveFrontendAsset(request, clientPageHeaders(reply), "/suivi/"));
    app.get("/app/suivi.js", async (request, reply) => serveFrontendAsset(request, reply, "/app/suivi.js"));

    // Installed on a phone or a computer as an app (« Ajouter à l'écran
    // d'accueil »), under the company's own name. No service worker: the
    // cockpit is never served from a stale copy, and nothing private is kept
    // on the device.
    app.get("/manifest.webmanifest", async (_request, reply) => reply.type("application/manifest+json; charset=utf-8").header("Cache-Control", "no-cache").send({
      name: `Le Gérant · ${COMPANY.shortName}`,
      short_name: COMPANY.shortName.slice(0, 12),
      description: `Le cockpit de ${COMPANY.name} : Le Gérant et son équipe d'agents IA.`,
      lang: "fr",
      start_url: "/app/",
      scope: "/",
      display: "standalone",
      background_color: "#f5f7fb",
      theme_color: "#f5f7fb",
      icons: [
        { src: "/app/icons/icone-192.png", sizes: "192x192", type: "image/png" },
        { src: "/app/icons/icone-512.png", sizes: "512x512", type: "image/png" },
        { src: "/app/icons/icone-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
      ]
    }));
    app.get("/app/fonts/:name", async (request, reply) => {
      if (!APP_FONTS.has(request.params.name)) {
        return reply.code(404).send({ error: "Police introuvable." });
      }
      return reply.type("font/woff2").header("Cache-Control", "public, max-age=2592000").send(await readFile(join(FRONTEND_DIR, "fonts", request.params.name)));
    });

    app.get("/app/vendor/:name", async (request, reply) => {
      if (!APP_VENDOR.has(request.params.name)) {
        return reply.code(404).send({ error: "Bibliothèque introuvable." });
      }
      return reply.type("text/javascript; charset=utf-8").header("Cache-Control", "public, max-age=604800").send(await readFile(join(FRONTEND_DIR, "vendor", request.params.name)));
    });

    app.get("/app/icons/:name", async (request, reply) => {
      if (!APP_ICONS.has(request.params.name)) {
        return reply.code(404).send({ error: "Icône introuvable." });
      }
      return reply.type("image/png").header("Cache-Control", "public, max-age=604800").send(await readFile(join(FRONTEND_DIR, "icons", request.params.name)));
    });

    app.get("/api/approvals", readRouteOptions(), async (request, reply) => {
      try {
        const pending = await repository.listPendingApprovals({
          requestId: typeof request.query?.requestId === "string" ? request.query.requestId : undefined,
          planStepId: typeof request.query?.planStepId === "string" ? request.query.planStepId : undefined
        });
        // Those put off say until when (validation-later.js).
        const later = await validationLater.untilOf(pending.map((approval) => approval.id));
        const approvals = pending.map((approval) => (later[approval.id] ? { ...approval, postponedUntil: later[approval.id] } : approval));
        return { approvals };
      } catch (error) {
        return sendDomainError(reply, "Approval listing failed.", error);
      }
    });

    app.get("/api/approvals/:id", readRouteOptions(), async (request, reply) => {
      try {
        const approval = await repository.getApproval(request.params.id);
        if (!approval) {
          return reply.code(404).send({
            error: "Approval not found.",
            details: { code: "APPROVAL_NOT_FOUND" }
          });
        }
        return { approval };
      } catch (error) {
        return sendDomainError(reply, "Approval retrieval failed.", error);
      }
    });

    app.post("/api/approvals/:id/approve", decisionRouteOptions(), async (request, reply) => {
      try {
        const decision = normalizeApprovalDecisionBody(request.body);
        if (!decision.ok) {
          return reply.code(400).send({ error: decision.error, details: { code: "IDENTITY_NOT_ACCEPTED_FROM_BODY" } });
        }
        // A document past a discount limit is checked before the approval is
        // recorded: its content as asked, its number still free. An approval
        // never stands without its document.
        const pending = await repository.getApproval(request.params.id);
        if (isDiscountApproval(pending) && pending.metadata.requestedBy && pending.metadata.requestedBy === request.principal.userId) {
          return reply.code(403).send({ error: "Une remise au-delà du seuil est acceptée par une autre personne que celle qui la demande.", details: { code: "DISCOUNT_SELF_APPROVAL" } });
        }
        if (isDiscountApproval(pending) && pending.status === "pending") {
          try {
            await hkidsDocuments.preview(approvedContent(pending));
          } catch (error) {
            if (error.code === "DISCOUNT_CONTENT_CHANGED") {
              return reply.code(409).send({ error: error.message, details: { code: error.code } });
            }
            const normalized = normalizeDocumentError(error);
            if (normalized) {
              return reply.code(normalized.statusCode).send(normalized.body);
            }
            throw error;
          }
        }
        const approval = await approveApprovalRequest({
          repository,
          approvalId: request.params.id,
          approverId: request.principal.userId,
          decisionReason: decision.value.decisionReason
        });
        // A publication approval is the editorial gate, not a tool action: it
        // references no plan step, so executing it is neither possible nor
        // wanted. The decision is carried to the publication instead, and
        // nothing is published here. Every other approval keeps its exact
        // previous path.
        if (isPublicationApproval(approval)) {
          const publication = await applyPublicationApprovalDecision(repository, approval.id);
          await publicationJournal(publication, "publication_approved", { actor: request.principal.userId ?? null });
          // A post whose time has already come leaves now rather than at the
          // next minute; a later one waits for its time.
          const due = social.connected ? await social.publishDue().then(journalDue).catch(() => null) : null;
          const sent = due?.published.find((entry) => entry.id === publication.id) ?? due?.failed.find((entry) => entry.id === publication.id);
          return { approval: await repository.getApproval(approval.id), publication: sent ?? publication };
        }
        // A reply to a message or a comment on Instagram or Facebook: the
        // direction's approval is what sends it.
        if (isSocialReplyApproval(approval)) {
          const socialReply = await social.decideReply(approval);
          await socialReplyJournal(approval, socialReply, { actor: request.principal.userId ?? null, permission: await permissionOf(request.principal, "marketing") });
          return { approval: await repository.getApproval(approval.id), socialReply };
        }

        if (isDiscountApproval(approval)) {
          const content = approvedContent(approval);
          const preview = await hkidsDocuments.preview(content);
          const generated = await hkidsDocuments.generate({ ...content, previewToken: preview.previewToken, userConfirmation: true }, { createdById: approval.metadata.requestedBy ?? request.principal.userId });
          await app.syncArchive();
          await teamFeed.log({ agent: "commercial", kind: "document", text: `Remise de ${approval.metadata.percent} % acceptée par la direction : ${generated.document.documentType === "quote" ? "devis" : "document"} n° ${generated.document.documentNumber} émis pour ${approval.metadata.requestedByName}.`, by: request.principal.name ?? request.principal.userId ?? "direction" });
          return { approval: await repository.getApproval(approval.id), document: generated };
        }

        const execution = await executeApprovedApproval({
          repository,
          approval,
          toolRegistry
        });
        const savedApproval = await repository.getApproval(approval.id);
        return { approval: savedApproval, execution };
      } catch (error) {
        return sendDomainError(reply, "Approval approval failed.", error);
      }
    });

    // « Reporter »: the approval stays as it is, out of the count until its
    // day. Valider and Refuser keep their own routes.
    app.post("/api/approvals/:id/decision", decisionRouteOptions(), async (request, reply) => {
      if (request.body?.decision !== "reporter") {
        return reply.code(400).send({ error: "Décision : reporter (valider et refuser ont leurs propres boutons).", details: { code: "APPROVAL_DECISION" } });
      }
      const approval = await repository.getApproval(request.params.id);
      if (!approval || approval.status !== "pending") {
        return reply.code(approval ? 409 : 404).send({ error: approval ? "Cette validation est déjà décidée." : "Validation introuvable.", details: { code: approval ? "APPROVAL_DECIDED" : "APPROVAL_NOT_FOUND" } });
      }
      const date = postponeDate(request.body?.until, clock().getTime());
      if (date.error) {
        return reply.code(400).send({ error: date.error, details: { code: "APPROVAL_POSTPONE_DATE" } });
      }
      await validationLater.postpone(approval.id, date.at, { by: request.principal.userId ?? "direction" });
      return { approval: { ...approval, postponedUntil: date.at } };
    });

    app.post("/api/approvals/:id/reject", decisionRouteOptions(), async (request, reply) => {
      try {
        const decision = normalizeApprovalDecisionBody(request.body);
        if (!decision.ok) {
          return reply.code(400).send({ error: decision.error, details: { code: "IDENTITY_NOT_ACCEPTED_FROM_BODY" } });
        }
        const approval = await rejectApprovalRequest({
          repository,
          approvalId: request.params.id,
          approverId: request.principal.userId,
          decisionReason: decision.value.decisionReason
        });

        // A refusal reaches the publication for the same reason an approval
        // does: the decision is Hiba's, and the publication must follow it.
        if (isPublicationApproval(approval)) {
          const publication = await applyPublicationApprovalDecision(repository, approval.id);
          await publicationJournal(publication, "publication_refused", { actor: request.principal.userId ?? null });
          return { approval, publication };
        }
        if (isSocialReplyApproval(approval)) {
          const socialReply = await social.decideReply(approval);
          await socialReplyJournal(approval, socialReply, { actor: request.principal.userId ?? null });
          return { approval, socialReply };
        }
        if (isDiscountApproval(approval)) {
          await teamFeed.log({ agent: "commercial", kind: "document", text: `Remise de ${approval.metadata.percent} % refusée par la direction : document n° ${approval.metadata.input?.documentNumber} non émis${approval.decisionReason ? ` (${approval.decisionReason})` : ""}.`, by: request.principal.name ?? request.principal.userId ?? "direction" });
        }

        return { approval };
      } catch (error) {
        return sendDomainError(reply, "Approval rejection failed.", error);
      }
    });

    app.post("/api/requests", writeRouteOptions(), async (request, reply) => {
      if (examplesOff) {
        return reply.code(503).send({ error: EXAMPLES_OFF_MESSAGE, details: { code: "EXAMPLE_DATA_OFF" } });
      }
      const validation = normalizeRequestBody(request.body);
      if (!validation.ok) {
        return reply.code(400).send({ error: validation.error });
      }

      try {
        const orchestratedRequest = await createAndOrchestrateRequest({
          request: { ...validation.value, createdById: request.principal.userId },
          repository,
          planner: selectedPlanner,
          toolRegistry,
          seedAgents,
          getSeedPromise: () => seedPromise,
          setSeedPromise: (promise) => {
            seedPromise = promise;
          }
        });

        return reply.code(201).send({ request: orchestratedRequest });
      } catch (error) {
        return sendDomainError(reply, "Request orchestration failed.", error);
      }
    });

    app.post("/api/director/requests", writeRouteOptions(), async (request, reply) => {
      if (examplesOff) {
        return reply.code(503).send({ error: EXAMPLES_OFF_MESSAGE, details: { code: "EXAMPLE_DATA_OFF" } });
      }
      const validation = normalizeRequestBody(request.body);
      if (!validation.ok) {
        return reply.code(400).send({ error: validation.error });
      }

      try {
        const orchestratedRequest = await createAndOrchestrateRequest({
          request: {
            ...validation.value,
            createdById: request.principal.userId,
            source: "director_demo"
          },
          repository,
          planner: selectedPlanner,
          toolRegistry,
          seedAgents,
          getSeedPromise: () => seedPromise,
          setSeedPromise: (promise) => {
            seedPromise = promise;
          }
        });

        const directory = await createBusinessDirectory(directoryMemory);
        return reply.code(201).send(createDirectorDemoResponse(orchestratedRequest, directory));
      } catch (error) {
        return sendDomainError(reply, "Le Gérant n'a pas pu traiter la demande.", error);
      }
    });

    // The entries for the accountant, in Excel: invoices and credit notes, then
    // the cash movements, on the CGNC accounts. ?from=AAAA-MM-JJ&to=AAAA-MM-JJ.
    app.get("/api/accounting/journal.xlsx", readRouteOptions(), async (request, reply) => {
      const day = (value) => (/^\d{4}-\d{2}-\d{2}$/.test(String(value ?? "")) ? String(value) : "");
      const from = day(request.query?.from);
      const to = day(request.query?.to);
      const journal = await buildJournal({
        issued: await hkidsDocuments.listIssued(),
        readIssued: (type, number) => hkidsDocuments.readIssued(type, number),
        cashEntries: await cash.entries(),
        accounts: accountsFromEnv(),
        from,
        to,
        confidential: seesConfidential(request)
      });
      const rows = [...journalRows(journal), ...journal.notes.map((note) => ["", "NOTE", "", "", "", note, "", ""])];
      const bytes = await renderXlsx({ title: `Écritures comptables ${COMPANY.shortName}`, columns: [...JOURNAL_COLUMNS], rows, total: true, sheetName: "Journal" });
      return reply
        .type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        .header("Content-Disposition", `attachment; filename="${xlsxFileName("ecritures comptables", clock())}"`)
        .header("X-Journal-Balanced", String(journal.totals.balanced))
        .send(bytes);
    });

    // The month's entries in the file Sage 100 imports (sage-export.js), on
    // their own: ?month=AAAA-MM, last month by default. Direction only, as the
    // pack: it holds the confidential expenses.
    app.get("/api/accounting/sage.txt", readRouteOptions(), async (request, reply) => {
      if (!seesConfidential(request)) {
        return reply.code(403).send({ error: "Seule la direction exporte les écritures vers Sage.", details: { code: "ACCOUNTING_DIRECTION_ONLY" } });
      }
      const given = String(request.query?.month ?? "");
      const today = clock();
      const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(given) ? given : new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
      const [year, monthNumber] = month.split("-").map(Number);
      const last = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
      const accounts = accountsFromEnv();
      const journal = await buildJournal({
        issued: await hkidsDocuments.listIssued(),
        readIssued: (type, number) => hkidsDocuments.readIssued(type, number),
        cashEntries: await cash.entries(),
        accounts,
        from: `${month}-01`,
        to: `${month}-${String(last).padStart(2, "0")}`,
        confidential: true
      });
      const sage = sageExport(journal, { accounts });
      await auditSecurityEvent(repository, { type: "accounting_pack_exported", actorUserId: request.principal.userId ?? null, resourceType: "company", resourceId: companyId, metadata: { month, format: "sage", lines: sage.lines } });
      return reply
        .type("text/plain; charset=windows-1252")
        .header("Content-Disposition", `attachment; filename="ecritures-sage-${month}.txt"`)
        .header("Cache-Control", "no-store")
        .header("X-Sage-Lines", String(sage.lines))
        .header("X-Sage-Skipped", String(sage.skipped.length))
        .send(sage.bytes);
    });

    // The month's pack for the accountant, in one ZIP: the entries, the sales
    // register, cash and bank with their proofs, the payroll variables and the
    // PDF of each invoice, credit note and receipt. ?month=AAAA-MM. Direction
    // only: it holds the confidential expenses and the team's absences.
    app.get("/api/accounting/pack", readRouteOptions(), async (request, reply) => {
      if (!seesConfidential(request)) {
        return reply.code(403).send({ error: "Seule la direction prépare le pack du comptable.", details: { code: "ACCOUNTING_DIRECTION_ONLY" } });
      }
      const month = typeof request.query?.month === "string" && request.query.month !== "" ? request.query.month : clock().toISOString().slice(0, 7);
      try {
        const { stream, files, summary } = await buildAccountingPack({
          month,
          issued: await hkidsDocuments.listIssued(),
          readIssued: (type, number) => hkidsDocuments.readIssued(type, number),
          readPdf: (stem) => readFile(join(hkidsDocuments.outputDir, `${stem}.pdf`)).catch(() => null),
          cashEntries: (await cash.entries()).map(describeEntry),
          readReceipt: (number, id) => cash.receipt(number, id),
          payroll: await hr.payroll(month).catch(() => null),
          accounts: accountsFromEnv(),
          company: COMPANY.name,
          at: clock().toISOString()
        });
        await auditSecurityEvent(repository, { type: "accounting_pack_exported", actorUserId: request.principal.userId ?? null, resourceType: "company", resourceId: companyId, metadata: { month, files: files.length } });
        return reply
          .type("application/zip")
          .header("Content-Disposition", `attachment; filename="${packFileName(month)}"`)
          .header("Cache-Control", "no-store")
          .header("X-Pack-Files", String(files.length))
          .header("X-Pack-To-Complete", String(summary.toComplete.length))
          .send(stream);
      } catch (error) {
        if (error instanceof AccountingPackError) {
          return reply.code(400).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Accounting pack failed.", error);
      }
    });

    // What the AI cost this month (or the month asked): an estimate, by agent
    // and by day, with the budget when one is set.
    app.get("/api/ai-usage", readRouteOptions(), async (request) => usage.summary({ month: typeof request.query?.month === "string" ? request.query.month : "" }));

    // An extra pack of AI credit for this month, accepted by the direction
    // alone: the budget grows at once, and the pack is invoiced with the next
    // subscription (the portal reads it from /api/auth/portal/ai-packs).
    app.post("/api/ai-usage/pack", writeRouteOptions(), async (request, reply) => {
      if (!seesConfidential(request)) {
        return reply.code(403).send({ error: "Seule la direction ajoute un pack de crédit IA : il est facturé à l'entreprise.", details: { code: "AI_PACK_DIRECTION_ONLY" } });
      }
      if (request.body?.accept !== true) {
        return reply.code(400).send({ error: "Le pack s'ajoute seulement une fois son prix accepté.", details: { code: "AI_PACK_NOT_ACCEPTED" } });
      }
      try {
        const pack = await usage.addPack({ by: request.principal.userId ?? "direction" });
        await teamFeed.log({ agent: "finance", kind: "abonnement", text: `Pack de crédit IA ajouté par la direction : +${pack.mad ?? pack.usd} ${pack.mad ? "DH" : "$"} pour ${pack.month}, facturé avec l'abonnement suivant.`, by: request.principal.userId ?? "direction" });
        await auditSecurityEvent(repository, { type: "ai_pack_added", actorUserId: request.principal.userId ?? null, resourceType: "company", resourceId: companyId, metadata: { month: pack.month, usd: pack.usd, mad: pack.mad } });
        return reply.code(201).send({ pack, usage: await usage.summary() });
      } catch (error) {
        if (error?.code === "AI_PACK_UNAVAILABLE") {
          return reply.code(409).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "AI pack failed.", error);
      }
    });

    // The company of this instance and its subscription (none for the pilot).
    app.get("/api/company", readRouteOptions(), async (request) => ({
      name: COMPANY.name,
      shortName: COMPANY.shortName,
      city: COMPANY.city,
      // The company's own payment plans, when it set them; null for the pilot's.
      paymentPlans: COMPANY.paymentPlans ? COMPANY.paymentPlans.map((plan) => ({ id: plan.id, label: plan.label, standard: plan.standard })) : null,
      // The VAT rates of its sheet, the usual one first.
      vatRates: COMPANY.vatRates?.length ? [...COMPANY.vatRates] : [20],
      plan: subscription ? { ...subscription, usersUsed: typeof repository.countSignInUsers === "function" ? await repository.countSignInUsers() : null, storage: await storage.usage() } : null,
      suspended,
      // The public demonstration: the page says so and offers the way to an
      // account of one's own.
      publicDemo: publicDemo ? { signupUrl: publicDemo.signupUrl ?? null } : null,
      // This cockpit sells the subscriptions, and this person is its direction
      // (the « Abonnements » view).
      saas: sellsSubscriptions && seesConfidential(request)
    }));

    // All the company's data in one ZIP, for the direction: its books, its
    // documents, its classified copies and the audit log. It works while the
    // subscription is suspended too: the data stays the company's.
    app.get("/api/company/export", readRouteOptions(), async (request, reply) => {
      if (!seesConfidential(request)) {
        return reply.code(403).send({ error: "Seule la direction exporte les données de l'entreprise.", details: { code: "EXPORT_DIRECTION_ONLY" } });
      }
      const at = clock().toISOString();
      const audit = typeof repository.listAuditEvents === "function" ? await Promise.resolve().then(() => repository.listAuditEvents({})).catch(() => []) : [];
      const rows = booksInDatabase && typeof repository.listBooks === "function" ? await repository.listBooks() : [];
      const fromDatabase = rows.map((row) => ({ name: `donnees/${row.name}.json`, content: JSON.stringify(row.state, null, 2) }));
      const { stream, files } = await buildDataExport({
        roots: [
          { dir: dataDir ?? DATA_DIR, as: "donnees", skip: rows.map((row) => `${row.name}.json`) },
          { dir: hkidsDocuments.outputDir, as: "documents" },
          ...(archiveDir ? [{ dir: archiveDir, as: "classement" }] : [])
        ],
        extras: [
          { name: "LISEZ-MOI.txt", content: EXPORT_README(COMPANY.name, at) },
          { name: "journal-d-audit.json", content: JSON.stringify(audit, null, 2) },
          ...fromDatabase
        ]
      });
      await auditSecurityEvent(repository, { type: "data_exported", actorUserId: request.principal.userId ?? null, resourceType: "company", resourceId: companyId, metadata: { files: files.length } });
      return reply
        .type("application/zip")
        .header("Content-Disposition", `attachment; filename="${exportFileName(companyId, at)}"`)
        .header("Cache-Control", "no-store")
        .header("X-Export-Files", String(files.length))
        .send(stream);
    });

    app.get("/api/agent/status", readRouteOptions(), async () => ({
      configured: publicDemo ? true : agent.isConfigured(),
      model: publicDemo ? null : agent.model,
      voice: publicDemo ? false : Boolean(voiceTranscriber)
    }));

    // The Briefing's microphone: what was said comes back as text, which the
    // cockpit sends at once, as a WhatsApp voice note. Nothing is kept: the
    // recording is passed to the transcriber and dropped.
    app.post("/api/agent/transcribe", { ...writeRouteOptions(), bodyLimit: Math.max(securityConfig.bodyLimitBytes, VOICE_BODY_LIMIT_BYTES) }, async (request, reply) => {
      if (!voiceTranscriber) {
        return reply.code(503).send({ error: "La voix n'est pas disponible : la clé OpenAI manque sur le serveur.", details: { code: "VOICE_NOT_CONFIGURED" } });
      }
      const mimeType = String(request.body?.mimeType ?? "").split(";")[0].trim().toLowerCase();
      const audio = typeof request.body?.audio === "string" ? request.body.audio.replace(/^data:[^,]*,/, "") : "";
      const bytes = /^[A-Za-z0-9+/=\s]+$/.test(audio) ? Buffer.from(audio, "base64") : Buffer.alloc(0);
      if (!VOICE_MIME_TYPES.includes(mimeType) || bytes.length < 200 || bytes.length > VOICE_MAX_BYTES) {
        return reply.code(400).send({ error: bytes.length > VOICE_MAX_BYTES ? "Enregistrement trop long : 3 minutes au plus." : "Enregistrement illisible : réessayez.", details: { code: "VOICE_AUDIO_INVALID" } });
      }
      try {
        const text = await voiceTranscriber.transcribe({ bytes, mimeType });
        if (!text) {
          return reply.code(422).send({ error: "Rien n'a été entendu : parlez plus près du micro et réessayez.", details: { code: "VOICE_NOTHING_HEARD" } });
        }
        const heardIn = detectLanguage(text);
        return { text, language: heardIn ? { code: heardIn, label: LANGUAGES[heardIn] } : null };
      } catch (error) {
        return reply.code(502).send({ error: error.message || "La voix n'a pas pu être transcrite.", details: { code: error.code ?? "TRANSCRIPTION_FAILED" } });
      }
    });

    // The day's brief of the briefing: the priorities, the decisions waiting,
    // the delays, the alerts, the figures, what Le Gérant recommends and what
    // the team did, from the books the person may read (day-brief.js).
    app.get("/api/director/brief", readRouteOptions(), async (request, reply) => {
      try {
        return { brief: await readDayBrief(request), at: clock().toISOString() };
      } catch (error) {
        return sendDomainError(reply, "Day brief unavailable.", error);
      }
    });

    app.get("/api/plans", readRouteOptions(), async (request) => {
      const status = ["active", "done", "abandoned"].includes(request.query?.status) ? request.query.status : null;
      return { plans: await Promise.all((await plans.list({ status })).map(measured)) };
    });

    // Hiba can move a step herself from the cockpit; the journal says it was her.
    app.patch("/api/plans/:id/steps/:index", writeRouteOptions(), async (request, reply) => {
      try {
        const plan = await plans.updateStep(request.params.id, Number(request.params.index), {
          status: typeof request.body?.status === "string" ? request.body.status : null,
          result: typeof request.body?.result === "string" && request.body.result.trim() !== "" ? request.body.result.trim() : null,
          by: request.principal.userId ?? "direction"
        });
        return reply.code(200).send({ plan: await measured(plan) });
      } catch (error) {
        if (error instanceof PlanStoreError) {
          return reply.code(error.code === "PLAN_NOT_FOUND" ? 404 : 400).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Plan update failed.", error);
      }
    });

    app.post("/api/plans/:id/close", writeRouteOptions(), async (request, reply) => {
      try {
        const status = { terminer: "done", abandonner: "abandoned", reouvrir: "active" }[request.body?.action];
        if (!status) {
          return reply.code(400).send({ error: "action must be terminer, abandonner or reouvrir." });
        }
        return reply.code(200).send({ plan: await measured(await plans.close(request.params.id, status, { by: request.principal.userId ?? "direction" })) });
      } catch (error) {
        if (error instanceof PlanStoreError) {
          return reply.code(404).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Plan update failed.", error);
      }
    });

    app.get("/api/workshop", readRouteOptions(), async (request, reply) => {
      try {
        const allOrders = await workshop.book();
        await syncAnomalies(allOrders);
        const own = await ownershipFor(request.principal);
        const orders = own ? allOrders.filter((order) => own.ownOrder(order)) : allOrders;
        const canDecide = seesConfidential(request);
        return { orders, qualityGrid: { ...(await qualityGrid.grid()), canDecide, ...(canDecide ? { models: QUALITY_GRID_MODELS } : {}) } };
      } catch (error) {
        return sendDomainError(reply, "Workshop book unavailable.", error);
      }
    });

    // The quality-control grid: everyone signed in reads it, the direction
    // sets it (an empty list puts back the model grid of the company's trade).
    app.put("/api/workshop-quality-grid", decisionRouteOptions(), async (request, reply) => {
      const by = request.principal.userId ?? "direction";
      try {
        const grid = await qualityGrid.set(request.body?.points, { by });
        await teamFeed.log({ agent: "production", kind: "equipe", text: `Grille de contrôle qualité modifiée par la direction (cockpit) : ${grid.points.length} points.`, by });
        return { qualityGrid: { ...grid, canDecide: true, models: QUALITY_GRID_MODELS } };
      } catch (error) {
        if (error instanceof QualityError) {
          return reply.code(400).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Quality grid unavailable.", error);
      }
    });

    // The time spent on an order, step by step, as the team says it; a wrong
    // line is withdrawn, saying why.
    app.post("/api/workshop/:number/time", writeRouteOptions(), async (request, reply) => {
      const by = request.principal.userId ?? "direction";
      const field = (name) => (typeof request.body?.[name] === "string" || typeof request.body?.[name] === "number" ? request.body[name] : "");
      try {
        const { line, order } = await workshop.addTime(request.params.number, { step: field("step"), who: field("who"), hours: field("hours"), day: field("day"), note: field("note"), by });
        await teamFeed.log({ agent: "production", kind: "atelier", text: `BC ${order.number} (${order.client}) — ${order.journal.at(-1).text}`, ref: `bc:${order.number}`, by });
        return reply.code(201).send({ line, order });
      } catch (error) {
        return sendWorkshopError(reply, error, "Workshop time failed.");
      }
    });

    app.post("/api/workshop/:number/time/:id/remove", writeRouteOptions(), async (request, reply) => {
      const by = request.principal.userId ?? "direction";
      try {
        const { line, order } = await workshop.removeTime(request.params.number, request.params.id, { reason: typeof request.body?.reason === "string" ? request.body.reason : "", by });
        await teamFeed.log({ agent: "production", kind: "atelier", text: `BC ${order.number} (${order.client}) — ${order.journal.at(-1).text}`, ref: `bc:${order.number}`, by });
        return reply.code(200).send({ line, order });
      } catch (error) {
        return sendWorkshopError(reply, error, "Workshop time removal failed.");
      }
    });

    // A quality control made at the workshop, point by point against the
    // grid, and who checked.
    app.post("/api/workshop/:number/quality-controls", writeRouteOptions(), async (request, reply) => {
      const by = request.principal.userId ?? "direction";
      try {
        const { control, order } = await workshop.controlQuality(request.params.number, {
          points: (await qualityGrid.grid()).points,
          answers: Array.isArray(request.body?.results) ? request.body.results : [],
          controller: typeof request.body?.controller === "string" ? request.body.controller : "",
          by
        });
        await teamFeed.log({ agent: "production", kind: "atelier", text: `BC ${order.number} (${order.client}) — ${order.journal.findLast((entry) => entry.text.startsWith("Contrôle qualité n°"))?.text ?? `contrôle qualité n° ${control.number}`}`, ref: `bc:${order.number}`, by });
        await syncAnomalies(await workshop.book());
        return reply.code(201).send({ control, order });
      } catch (error) {
        return sendWorkshopError(reply, error, "Quality control failed.");
      }
    });

    app.post("/api/workshop/:number/technical-sheet", writeRouteOptions(), async (request, reply) => {
      try {
        const result = await workshop.saveTechnicalSheet(request.params.number, request.body?.sheet, { by: request.principal.userId });
        return reply.code(result.ok ? 201 : 400).send(result);
      } catch (error) { return sendWorkshopError(reply, error, "Technical sheet preparation failed."); }
    });

    app.post("/api/workshop/:number/technical-sheet/:id/decision", decisionRouteOptions(), async (request, reply) => {
      if (!["valider", "refuser"].includes(request.body?.decision)) return reply.code(400).send({ error: "decision must be valider or refuser." });
      try {
        const sheet = await workshop.decideTechnicalSheet(request.params.number, request.params.id, { approve: request.body.decision === "valider", reason: request.body.reason, by: request.principal.name ?? request.principal.userId });
        return { sheet, order: await workshop.order(request.params.number) };
      } catch (error) { return sendWorkshopError(reply, error, "Technical sheet decision failed."); }
    });

    app.post("/api/workshop/:number/fabrication", writeRouteOptions(), async (request, reply) => {
      try { return reply.code(201).send({ dossier: await workshop.prepareFabrication(request.params.number, { by: request.principal.userId }) }); }
      catch (error) { return sendWorkshopError(reply, error, "Fabrication preparation failed."); }
    });

    app.get("/api/workshop/:number/fabrication/files/:id", readRouteOptions(), async (request, reply) => {
      try {
        const file = await workshop.readManufacturingFile(request.params.number, request.params.id);
        if (!file) return reply.code(404).send({ error: "Fichier de fabrication introuvable." });
        return reply.type("application/octet-stream").header("Content-Disposition", `attachment; filename="${basenameForHeader(file.name)}"`).header("X-Content-Type-Options", "nosniff").header("Cache-Control", "private, no-store").send(file.bytes);
      } catch (error) { return sendWorkshopError(reply, error, "Fabrication file unavailable."); }
    });

    // Hiba moves a step from the cockpit as she would tell the Director; the
    // journal says it was her.
    app.patch("/api/workshop/:number/steps/:step", writeRouteOptions(), async (request, reply) => {
      const field = (name) => (typeof request.body?.[name] === "string" ? request.body[name] : "");
      try {
        const { order } = await workshop.advance(request.params.number, request.params.step, {
          status: field("status"),
          responsible: field("responsible"),
          plannedDate: field("plannedDate"),
          doneDate: field("doneDate"),
          note: field("note"),
          by: request.principal.userId ?? "direction"
        });
        return reply.code(200).send({ order });
      } catch (error) {
        if (error instanceof WorkshopError) {
          return reply.code(error.code === "WORKSHOP_ORDER_NOT_FOUND" ? 404 : 400).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Workshop update failed.", error);
      }
    });

    // The direction lets an order start though no deposit was received.
    app.post("/api/workshop/:number/deposit-waiver", writeRouteOptions(), async (request, reply) => {
      if (!seesConfidential(request)) {
        await auditSecurityEvent(repository, { type: "authorization_denied", actorUserId: request.principal.userId, resourceType: "workshop_order", resourceId: String(request.params.number), metadata: { method: request.method, route: "deposit-waiver" } });
        return reply.code(403).send({ error: "Réservé à la direction : elle seule autorise un lancement sans acompte." });
      }
      try {
        return { order: await workshop.allowWithoutDeposit(request.params.number, { reason: typeof request.body?.reason === "string" ? request.body.reason : "", by: request.principal.userId ?? "direction" }) };
      } catch (error) {
        return sendWorkshopError(reply, error, "Deposit waiver failed.");
      }
    });

    // The client's link, made or switched off from the cockpit.
    app.post("/api/workshop/:number/portal", writeRouteOptions(), async (request, reply) => {
      const by = request.principal.userId ?? "direction";
      try {
        if (request.body?.action === "fermer") {
          return reply.code(200).send({ order: await workshop.closePortal(request.params.number, { by }) });
        }
        if (request.body?.action !== "ouvrir") {
          return reply.code(400).send({ error: "action must be ouvrir or fermer." });
        }
        const link = await workshop.openPortal(request.params.number, { by });
        return reply.code(200).send({ link: { ...link, url: link.url ?? `${request.protocol}://${request.host}${link.path}` } });
      } catch (error) {
        return sendWorkshopError(reply, error, "Client link update failed.");
      }
    });

    app.post("/api/workshop/:number/photos", { ...writeRouteOptions(), bodyLimit: Math.max(securityConfig.bodyLimitBytes, DOCUMENT_BODY_LIMIT_BYTES) }, async (request, reply) => {
      try {
        const id = await workshop.publishPhoto(request.params.number, request.body?.photo, {
          caption: typeof request.body?.caption === "string" ? request.body.caption : "",
          by: request.principal.userId ?? "direction"
        });
        return reply.code(201).send({ id });
      } catch (error) {
        return sendWorkshopError(reply, error, "Photo publication failed.");
      }
    });

    app.delete("/api/workshop/:number/photos/:id", writeRouteOptions(), async (request, reply) => {
      try {
        const removed = await workshop.removePhoto(request.params.number, request.params.id, { by: request.principal.userId ?? "direction" });
        return removed ? reply.code(204).send() : reply.code(404).send({ error: "Photo introuvable." });
      } catch (error) {
        return sendWorkshopError(reply, error, "Photo removal failed.");
      }
    });

    // Who answers for the order: chef de charge, architect, who deals with
    // them, draughtsman. Only the roles sent change; an empty one is removed.
    app.patch("/api/workshop/:number/team", writeRouteOptions(), async (request, reply) => {
      const roles = Object.fromEntries(ORDER_ROLE_IDS.filter((id) => typeof request.body?.[id] === "string").map((id) => [id, request.body[id]]));
      try {
        const { order } = await workshop.setTeam(request.params.number, roles, { by: request.principal.userId ?? "direction" });
        return reply.code(200).send({ order });
      } catch (error) {
        return sendWorkshopError(reply, error, "Order team update failed.");
      }
    });

    // The draughtsman's machine file, sent as base64; it waits for the
    // direction's validation.
    app.post("/api/workshop/:number/cnc", { ...writeRouteOptions(), bodyLimit: Math.max(securityConfig.bodyLimitBytes, CNC_BODY_LIMIT_BYTES) }, async (request, reply) => {
      try {
        const id = await workshop.depositCncFile(request.params.number, {
          content: typeof request.body?.content === "string" ? request.body.content : "",
          name: typeof request.body?.name === "string" ? request.body.name : "",
          note: typeof request.body?.note === "string" ? request.body.note : "",
          technicalSheetId: typeof request.body?.technicalSheetId === "string" ? request.body.technicalSheetId : null,
          dossierId: typeof request.body?.dossierId === "string" ? request.body.dossierId : null,
          by: request.principal.userId ?? "direction"
        });
        return reply.code(201).send({ id });
      } catch (error) {
        return sendWorkshopError(reply, error, "CNC file deposit failed.");
      }
    });

    // Always a download, never shown in the page.
    // A delivery note the client signed on their link: the note as signed,
    // followed by the page of the signature.
    app.get("/api/workshop/:number/signatures/:id/pdf", readRouteOptions(), async (request, reply) => {
      try {
        const file = await workshop.signedDocument(request.params.number, request.params.id);
        if (!file) {
          return reply.code(404).send({ error: "Bon de livraison signé introuvable." });
        }
        return reply.type("application/pdf").header("Content-Disposition", `attachment; filename="${basenameForHeader(file.name)}"`).send(file.bytes);
      } catch (error) {
        return sendWorkshopError(reply, error, "Signed delivery note unavailable.");
      }
    });

    // The réserves of the delivery: the team notes one the client gave off
    // the link, and lifts one once fixed, saying what was done.
    app.post("/api/workshop/:number/reserves", writeRouteOptions(), async (request, reply) => {
      try {
        const by = request.principal.userId ?? "direction";
        const { reserve, order } = await workshop.addReserve(request.params.number, {
          deliveryNote: typeof request.body?.deliveryNote === "string" ? request.body.deliveryNote : "",
          text: typeof request.body?.text === "string" ? request.body.text : "",
          by
        });
        await teamFeed.log({ agent: "after_sales", kind: "atelier", text: `BC ${order.number} (${order.client}) — ${order.journal.at(-1).text}`, ref: `bc:${order.number}`, by });
        await syncAnomalies(await workshop.book());
        return reply.code(201).send({ reserve, order });
      } catch (error) {
        return sendWorkshopError(reply, error, "Delivery reserve failed.");
      }
    });

    app.post("/api/workshop/:number/reserves/:reserve/lift", writeRouteOptions(), async (request, reply) => {
      try {
        const by = request.principal.userId ?? "direction";
        const { reserve, order } = await workshop.liftReserve(request.params.number, request.params.reserve, {
          note: typeof request.body?.note === "string" ? request.body.note : "",
          by
        });
        await teamFeed.log({ agent: "after_sales", kind: "atelier", text: `BC ${order.number} (${order.client}) — ${order.journal.at(-1).text}`, ref: `bc:${order.number}`, by });
        await syncAnomalies(await workshop.book());
        return reply.code(200).send({ reserve, order });
      } catch (error) {
        return sendWorkshopError(reply, error, "Delivery reserve lift failed.");
      }
    });

    app.get("/api/workshop/:number/cnc/:id", readRouteOptions(), async (request, reply) => {
      try {
        const file = await workshop.readCncFile(request.params.number, request.params.id);
        if (!file) {
          return reply.code(404).send({ error: "Fichier CNC introuvable." });
        }
        return reply
          .code(200)
          .header("content-type", "application/octet-stream")
          .header("content-disposition", `attachment; filename="${file.name.replace(/[^\w.\- ()]/g, "_")}"`)
          .header("x-content-type-options", "nosniff")
          .header("cache-control", "private, no-store")
          .send(file.bytes);
      } catch (error) {
        return sendWorkshopError(reply, error, "CNC file unavailable.");
      }
    });

    // Validating a file for the machine is a decision of the direction, never
    // an agent's.
    app.post("/api/workshop/:number/cnc/:id/decision", decisionRouteOptions(), async (request, reply) => {
      const decision = request.body?.decision;
      if (decision !== "valider" && decision !== "refuser") {
        return reply.code(400).send({ error: "decision must be valider or refuser." });
      }
      const by = request.principal.name ?? request.principal.userId ?? "direction";
      try {
        const file = await workshop.decideCncFile(request.params.number, request.params.id, {
          approve: decision === "valider",
          reason: typeof request.body?.reason === "string" ? request.body.reason : "",
          workshopValidation: typeof request.body?.workshopValidation === "string" ? request.body.workshopValidation : "",
          by
        });
        await teamFeed.log({ agent: "production", kind: "atelier", text: `BC ${request.params.number} : fichier CNC « ${file.name} » ${decision === "valider" ? "validé" : `refusé (${file.reason})`} par ${by}.`, ref: `bc:${request.params.number}`, by });
        return reply.code(200).send({ file, order: await workshop.order(request.params.number) });
      } catch (error) {
        return sendWorkshopError(reply, error, "CNC file decision failed.");
      }
    });

    // --- Cash book: the balance of a day, the month, and the lines ---------
    // Salaries and confidential expenses are masked for whoever has not the
    // right to see them, and refused to them line by line.
    app.get("/api/cash", readRouteOptions(), async (request, reply) => {
      const confidential = seesConfidential(request);
      try {
        const day = await cash.day(typeof request.query?.day === "string" ? request.query.day : "", { confidential });
        return {
          today: cash.today(),
          day,
          month: await cash.month(day.day.slice(0, 7), { confidential }),
          // The expenses still to put in order, whatever their day.
          pending: await cash.pending({ confidential }),
          confidential,
          statuses: EXPENSE_STATUSES,
          categories: { ...CASH_CATEGORIES, opening: OPENING_CATEGORY },
          methods: CASH_METHODS
        };
      } catch (error) {
        return sendBookError(reply, error, "Cash book unavailable.");
      }
    });

    // A movement typed in the cockpit, as Hiba would tell the Director.
    app.post("/api/cash", writeRouteOptions(), async (request, reply) => {
      const body = request.body ?? {};
      const field = (name) => (typeof body[name] === "string" ? body[name] : "");
      const by = request.principal.userId ?? "direction";
      if (!seesConfidential(request) && field("kind") === "sortie" && (body.confidential === true || CONFIDENTIAL_CATEGORIES.includes(field("category")))) {
        await refusedConfidential(request, "new");
        return reply.code(403).send({ error: "Les salaires et les dépenses confidentielles sont saisis par la direction." });
      }
      try {
        const entry = await cash.record({
          kind: field("kind"),
          amount: body.amount,
          category: field("category"),
          label: field("label"),
          method: field("method"),
          party: field("party"),
          quoteNumber: field("quoteNumber"),
          orderNumber: field("orderNumber"),
          campaign: field("campaign"),
          day: field("day"),
          announcedBy: "cockpit",
          by,
          confirmDuplicate: body.confirmDuplicate === true,
          confidential: body.confidential === true
        });
        await teamFeed.log({ agent: "finance", kind: "caisse", text: entry.confidential ? `Sortie confidentielle n° ${entry.number} saisie au cockpit (détail réservé à la direction).` : `${entry.kind === "entree" ? "Entrée" : "Sortie"} n° ${entry.number} saisie au cockpit : ${entry.amount} DH — ${entry.label}${entry.party ? ` (${entry.party})` : ""}.`, ref: `caisse:${entry.number}`, by });
        return reply.code(201).send({ entry, day: await cash.day(entry.day, { confidential: seesConfidential(request) }) });
      } catch (error) {
        return sendBookError(reply, error, "Cash movement failed.");
      }
    });

    app.post("/api/cash/:number/cancel", writeRouteOptions(), async (request, reply) => {
      const by = request.principal.userId ?? "direction";
      if (await confidentialRefused(request, reply)) {
        return reply;
      }
      try {
        const entry = await cash.cancel(request.params.number, { reason: typeof request.body?.reason === "string" ? request.body.reason : "", by });
        await teamFeed.log({ agent: "finance", kind: "caisse", text: entry.confidential ? `Mouvement confidentiel n° ${entry.number} annulé au cockpit.` : `Mouvement n° ${entry.number} annulé au cockpit : ${entry.cancelled.reason}.`, ref: `caisse:${entry.number}`, by });
        return reply.code(200).send({ entry, day: await cash.day(entry.day, { confidential: seesConfidential(request) }) });
      } catch (error) {
        return sendBookError(reply, error, "Cash cancellation failed.");
      }
    });

    // The proof of an expense, joined from the cockpit: a photo or a PDF, sent
    // as a data URL like the workshop photos.
    app.post("/api/cash/:number/receipts", { ...writeRouteOptions(), bodyLimit: Math.max(securityConfig.bodyLimitBytes, RECEIPT_BODY_LIMIT_BYTES) }, async (request, reply) => {
      const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/.exec(typeof request.body?.data === "string" ? request.body.data.trim() : "");
      const by = request.principal.userId ?? "direction";
      if (await confidentialRefused(request, reply)) {
        return reply;
      }
      try {
        const entry = await cash.attachReceipt(request.params.number, {
          bytes: match ? Buffer.from(match[2], "base64") : Buffer.alloc(0),
          mimeType: match?.[1] ?? "",
          name: typeof request.body?.name === "string" ? request.body.name.slice(0, 160) : "",
          by
        });
        await teamFeed.log({ agent: "finance", kind: "caisse", text: `Justificatif joint au cockpit à la dépense n° ${entry.number}${entry.confidential ? " (confidentielle)" : ` (${entry.label})`}.`, ref: `caisse:${entry.number}`, by });
        return reply.code(201).send({ entry });
      } catch (error) {
        return sendBookError(reply, error, "Receipt upload failed.");
      }
    });

    app.get("/api/cash/:number/receipts/:id", readRouteOptions(), async (request, reply) => {
      if (await confidentialRefused(request, reply)) {
        return reply;
      }
      try {
        const receipt = await cash.receipt(request.params.number, request.params.id);
        return reply
          .code(200)
          .header("content-type", receipt.mimeType)
          .header("content-disposition", `inline; filename="${receipt.name.replace(/[^\w.\- ]/g, "_")}"`)
          .header("x-content-type-options", "nosniff")
          .header("cache-control", "private, no-store")
          .send(receipt.bytes);
      } catch (error) {
        return sendBookError(reply, error, "Receipt unavailable.");
      }
    });

    // Approving and reconciling are decisions: a person of the direction
    // takes them, never an agent, with the right to decide approvals.
    app.post("/api/cash/:number/approve", decisionRouteOptions(), async (request, reply) => {
      const by = request.principal.name ?? request.principal.userId ?? "direction";
      if (await confidentialRefused(request, reply)) {
        return reply;
      }
      try {
        const entry = await cash.approve(request.params.number, { by });
        await teamFeed.log({ agent: "finance", kind: "caisse", text: `Dépense n° ${entry.number} approuvée par ${by}${entry.confidential ? " (confidentielle)" : ` (${entry.label}, ${entry.amount} DH)`}.`, ref: `caisse:${entry.number}`, by });
        return reply.code(200).send({ entry });
      } catch (error) {
        return sendBookError(reply, error, "Expense approval failed.");
      }
    });

    app.post("/api/cash/:number/reconcile", decisionRouteOptions(), async (request, reply) => {
      const by = request.principal.name ?? request.principal.userId ?? "direction";
      if (await confidentialRefused(request, reply)) {
        return reply;
      }
      try {
        const entry = await cash.reconcile(request.params.number, { by, note: typeof request.body?.note === "string" ? request.body.note : "" });
        await teamFeed.log({ agent: "finance", kind: "caisse", text: `Dépense n° ${entry.number} rapprochée par ${by}.`, ref: `caisse:${entry.number}`, by });
        return reply.code(200).send({ entry });
      } catch (error) {
        return sendBookError(reply, error, "Expense reconciliation failed.");
      }
    });

    // --- Tasks: assigned, moved, and closed by the direction only ----------
    app.post("/api/improvement/anomalies/:number/assign", writeRouteOptions(), async (request, reply) => {
      const field = (name) => (typeof request.body?.[name] === "string" ? request.body[name] : "");
      const result = await assignTask({ anomalie: request.params.number, agent: field("agent"), personne: field("person"), telephone: field("phone"), echeance: field("dueDate"), gravite: field("severity"), consigne: field("instruction") }, taskContext(), request.principal.userId ?? "direction");
      return result.ok ? reply.code(200).send({ task: result.tache, notified: result.prevenu }) : reply.code(/introuvable/.test(result.erreur) ? 404 : 400).send({ error: result.erreur });
    });

    // The task's moves from the cockpit, with a photo or a PDF as proof if
    // given. Verifying and opening again stay the direction's (closure).
    app.post("/api/improvement/anomalies/:number/task", { ...writeRouteOptions(), bodyLimit: Math.max(securityConfig.bodyLimitBytes, RECEIPT_BODY_LIMIT_BYTES) }, async (request, reply) => {
      const action = request.body?.action;
      if (!["envoyee", "acceptee", "en_cours", "bloquee", "terminee", "prise_en_charge", "resolue"].includes(action)) {
        return reply.code(400).send({ error: "Action : envoyee, acceptee, en_cours, bloquee ou terminee." });
      }
      let proof = null;
      if (request.body?.proof) {
        const match = /^data:([^;,]+);base64,([A-Za-z0-9+/=]+)$/.exec(typeof request.body.proof.data === "string" ? request.body.proof.data.trim() : "");
        try {
          proof = await keepTaskProof({ bytes: match ? Buffer.from(match[2], "base64") : Buffer.alloc(0), mimeType: match?.[1] ?? "", name: typeof request.body.proof.name === "string" ? request.body.proof.name : "" });
        } catch (error) {
          return reply.code(400).send({ error: error.message, details: { code: "TASK_PROOF_TYPE" } });
        }
      }
      const result = await updateTask({ anomalie: request.params.number, action, note: typeof request.body?.note === "string" ? request.body.note : "" }, taskContext(), request.principal.name ?? request.principal.userId ?? "direction", { proof });
      return result.ok ? reply.code(200).send({ task: result.tache }) : reply.code(/introuvable/.test(result.erreur) ? 404 : 400).send({ error: result.erreur });
    });

    // A task's proof, for whoever reads the anomaly.
    app.get("/api/improvement/anomalies/:number/proofs/:id", readRouteOptions(), async (request, reply) => {
      const anomaly = (await improvement.state()).anomalies.find((entry) => String(entry.number) === String(request.params.number));
      const proof = anomaly && (await readableAnomaly(request.principal))(anomaly) ? (anomaly.task?.proofs ?? []).find((entry) => entry.file?.id === request.params.id) : null;
      const bytes = proof ? await taskProofs.get(proof.file.id) : null;
      if (!bytes) {
        return reply.code(404).send({ error: "Preuve introuvable." });
      }
      return reply
        .code(200)
        .header("content-type", proof.file.mimeType || "application/octet-stream")
        .header("content-disposition", `inline; filename="${proof.file.name.replace(/[^\w.\- ]/g, "_")}"`)
        .header("x-content-type-options", "nosniff")
        .header("cache-control", "private, no-store")
        .send(bytes);
    });

    // Confirming a closure, or opening a task again, is the direction's decision.
    app.post("/api/improvement/anomalies/:number/closure", decisionRouteOptions(), async (request, reply) => {
      const decision = request.body?.decision;
      if (decision !== "confirmer" && decision !== "rouvrir") {
        return reply.code(400).send({ error: "decision must be confirmer or rouvrir." });
      }
      const by = request.principal.name ?? request.principal.userId ?? "direction";
      const result = await updateTask({ anomalie: request.params.number, action: decision === "confirmer" ? "cloturer" : "rouvrir", note: typeof request.body?.note === "string" ? request.body.note : "" }, taskContext(), by);
      return result.ok ? reply.code(200).send({ task: result.tache }) : reply.code(/introuvable/.test(result.erreur) ? 404 : 400).send({ error: result.erreur });
    });

    // A linked task whose answers came back but nothing was prepared (an
    // answer short, or the agent found them contradictory): prepared again,
    // once the direction completed what was missing.
    // A task waiting for a task that went wrong (refused, cancelled, blocked,
    // late): the direction waits for it, goes on without it, or cancels.
    app.post("/api/improvement/anomalies/:number/linked", decisionRouteOptions(), async (request, reply) => {
      const choice = typeof request.body?.choice === "string" ? request.body.choice : "";
      if (!LINKED_CHOICES.includes(choice)) {
        return reply.code(400).send({ error: `choice must be one of ${LINKED_CHOICES.join(", ")}.` });
      }
      try {
        const by = request.principal.name ?? request.principal.userId ?? "direction";
        const { anomaly, ready } = await improvementRecords.decideLinked(request.params.number, choice, { by, note: typeof request.body?.note === "string" ? request.body.note.slice(0, 300) : "" });
        const said = { attendre: "la direction attend les tâches qui la retiennent", sans: "la direction la fait préparer sans les tâches qui n'ont pas abouti", annuler: "annulée par la direction" }[choice];
        await teamFeed.log({ agent: "director", kind: "amelioration", text: `Tâche n° ${anomaly.number} : ${said}.`, ref: `anomalie:${anomaly.number}`, by });
        if (ready) {
          const run = linkedWork.then(() => prepareLinkedTask(anomaly));
          linkedWork = run.catch((error) => app.log.error(error));
          await run;
        }
        if (choice === "annuler") {
          await checkLinked();
        }
        const after = (await improvementRecords.state()).anomalies.find((entry) => entry.number === anomaly.number);
        return reply.code(200).send({ choice, ready, status: after?.task ? after.task.status : "annulee", prepared: after?.task?.prepared === true, note: after?.journal.at(-1)?.text ?? "" });
      } catch (error) {
        return sendBookError(reply, error, "Improvement book unavailable.");
      }
    });

    app.post("/api/improvement/anomalies/:number/prepare", writeRouteOptions(), async (request, reply) => {
      try {
        const task = await improvementRecords.linked(request.params.number);
        if (task.task?.status !== "a_valider" || !(task.task.dependsOn?.length > 0) || task.task.waitingFor?.length > 0) {
          return reply.code(409).send({ error: "Seule une tâche liée dont les tâches attendues sont terminées se prépare à nouveau." });
        }
        const run = linkedWork.then(() => prepareLinkedTask(task));
        linkedWork = run.catch((error) => app.log.error(error));
        await run;
        const after = await improvementRecords.linked(task.number);
        return reply.code(200).send({ prepared: after.task.prepared === true, note: after.journal.at(-1)?.text ?? "" });
      } catch (error) {
        return sendBookError(reply, error, "Improvement book unavailable.");
      }
    });

    // --- Commercial: the report of a period and the quotes' follow-ups -----
    app.get("/api/commercial", readRouteOptions(), async (request, reply) => {
      const today = clock();
      const month = isoDay(today).slice(0, 7);
      const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
      const from = isoDay(typeof request.query?.from === "string" ? request.query.from : "") ?? `${month}-01`;
      const to = isoDay(typeof request.query?.to === "string" ? request.query.to : "") ?? `${month}-${String(last).padStart(2, "0")}`;
      try {
        const [allIssued, state, allOrders] = await Promise.all([hkidsDocuments.listIssued(), followUps.state(), workshop.book()]);
        await syncAnomalies(allOrders);
        // A person held to their own records reads their own sales only.
        const own = await ownershipFor(request.principal);
        const issued = own ? allIssued.filter((entry) => own.ownDocument(entry)) : allIssued;
        const orders = own ? allOrders.filter((order) => own.ownOrder(order)) : allOrders;
        const [rules, records] = await Promise.all([followUps.rules(), improvement.state()]);
        return {
          report: salesReport(issued, state, { from, to, today, days: followUps.days, workshopOrders: orders }),
          quotes: await quoteStages(issued, state),
          // The commercial alerts still open; they are followed in Amélioration.
          alerts: own ? [] : records.anomalies.filter((anomaly) => anomaly.source === "commercial" && (anomaly.task ? anomaly.task.status !== "verifiee" : anomaly.status !== "levee")).reverse(),
          rules,
          ruleLimits: COMMERCIAL_RULE_LIMITS
        };
      } catch (error) {
        return sendDomainError(reply, "Commercial report unavailable.", error);
      }
    });

    // The complete report: totals against the period before and the month's
    // target, and each axis (commercial-report.js). Everyone signed in reads
    // it; the direction alone sets the target.
    app.get("/api/commercial/report", readRouteOptions(), async (request, reply) => {
      const today = clock();
      const month = isoDay(today).slice(0, 7);
      const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
      const from = isoDay(typeof request.query?.from === "string" ? request.query.from : "") ?? `${month}-01`;
      const to = isoDay(typeof request.query?.to === "string" ? request.query.to : "") ?? `${month}-${String(last).padStart(2, "0")}`;
      if (from > to) {
        return reply.code(400).send({ error: "Le début de la période est après sa fin.", details: { code: "PERIOD_INVALID" } });
      }
      try {
        const [allIssued, state, allEntries, allProspects] = await Promise.all([hkidsDocuments.listIssued(), followUps.state(), cashRecords.entries(), social.prospects({ limit: 5000 }).catch(() => [])]);
        const own = await ownershipFor(request.principal);
        const issued = own ? allIssued.filter((entry) => own.ownDocument(entry)) : allIssued;
        const ownNumbers = new Set(issued.map((entry) => `${entry.type}:${entry.number}`));
        const entries = own ? allEntries.filter((entry) => own.ownQuote(entry.quoteNumber) || ownNumbers.has(`purchase_order:${entry.orderNumber}`)) : allEntries;
        const prospects = own ? [] : allProspects;
        return {
          report: commercialReport({ issued, followUps: state, entries, prospects, from, to, today, days: followUps.days }),
          axes: REPORT_AXES,
          channels: SALE_CHANNELS,
          targets: state.targets ?? {},
          canDecide: seesConfidential(request)
        };
      } catch (error) {
        return sendDomainError(reply, "Commercial report unavailable.", error);
      }
    });

    app.put("/api/commercial/targets", decisionRouteOptions(), async (request, reply) => {
      try {
        const by = request.principal.userId ?? "direction";
        const targets = await followUps.setTarget(String(request.body?.month ?? ""), request.body?.amount ?? "", { by });
        await teamFeed.log({ agent: "commercial", kind: "equipe", text: `Objectif commercial ${request.body?.month} modifié par la direction (cockpit).`, by });
        return { targets };
      } catch (error) {
        if (error instanceof SalesBookError) {
          return reply.code(400).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Commercial target unavailable.", error);
      }
    });

    app.get("/api/commercial/rules", readRouteOptions(), async () => ({ rules: await followUps.rules(), limits: COMMERCIAL_RULE_LIMITS }));

    // The direction's commercial rules: an empty field is a rule not set.
    app.put("/api/commercial/rules", decisionRouteOptions(), async (request, reply) => {
      const { rules, errors } = readCommercialRules(request.body ?? {});
      if (errors.length > 0) {
        return reply.code(400).send({ error: errors.join(" "), details: { code: "COMMERCIAL_RULES_INVALID" } });
      }
      const by = request.principal.userId ?? "direction";
      const saved = await followUps.setRules(rules, { by });
      const described = Object.entries(COMMERCIAL_RULE_LIMITS).map(([name, limit]) => `${limit.label} : ${Number.isFinite(rules[name]) ? rules[name] : "non fixée"}`).join(" ; ");
      await teamFeed.log({ agent: "commercial", kind: "equipe", text: `Règles commerciales modifiées par la direction. ${described}.`, by });
      await syncAnomalies(await workshop.book());
      return reply.code(200).send({ rules: saved });
    });

    // A follow-up made, or a quote the client turned down, as told from the cockpit.
    // A quote given to the client another way than the cockpit's e-mail (by
    // hand, on WhatsApp…): it is sent from that day.
    app.post("/api/commercial/quotes/:number/sent", writeRouteOptions(), async (request, reply) => {
      const number = String(request.params.number ?? "").trim();
      const channel = typeof request.body?.channel === "string" && request.body.channel ? request.body.channel : "autre";
      const day = typeof request.body?.day === "string" ? request.body.day : "";
      const quote = (await quotePipeline(await hkidsDocuments.listIssued(), await followUps.state(), { today: clock() })).find((entry) => entry.number === number);
      if (!quote) {
        return reply.code(404).send({ error: `Aucun devis n° ${number} n'a été généré par le cockpit.` });
      }
      try {
        const sent = await followUps.markSent(number, { channel, day, by: request.principal.userId ?? "direction" });
        await teamFeed.log({ agent: "commercial", kind: "relance", text: `Devis n° ${number} (${quote.client}) remis au client par ${FOLLOW_UP_CHANNELS[sent.channel]} le ${sent.day.split("-").reverse().join("/")}.`, ref: `devis:${number}`, by: request.principal.userId ?? "direction" });
        return reply.code(200).send({ sent });
      } catch (error) {
        if (error instanceof SalesBookError) {
          return reply.code(400).send({ error: error.message, details: { code: error.code } });
        }
        throw error;
      }
    });

    app.post("/api/commercial/quotes/:number/follow-ups", writeRouteOptions(), async (request, reply) => {
      const field = (name) => (typeof request.body?.[name] === "string" ? request.body[name] : "");
      const result = await recordFollowUp({
        devis: request.params.number,
        canal: field("channel") || "autre",
        date: field("day"),
        note: field("note"),
        perdu: request.body?.lost === true,
        motif: field("reason")
      }, { books: { followUps, team: teamFeed }, documentService: hkidsDocuments, clock }, request.principal.userId ?? "direction");
      if (!result.ok) {
        return reply.code(result.erreur.startsWith("Aucun devis") ? 404 : 400).send({ error: result.erreur });
      }
      return reply.code(200).send({ recorded: result.enregistre });
    });

    // --- Continuous improvement: anomalies, causes and rules ---------------
    app.get("/api/improvement", readRouteOptions(), async (request, reply) => {
      try {
        await syncAnomalies(await workshop.book());
        const { anomalies, rules } = await improvement.state();
        const today = clock();
        const readable = anomalies.filter(await readableAnomaly(request.principal));
        return {
          // Each task with the status a person reads (« en retard » once its
          // deadline passed while it is worked).
          // A task waiting for others says which of them went wrong, and why.
          anomalies: [...readable].reverse().map((anomaly) => (anomaly.task ? { ...anomaly, task: { ...anomaly.task, shown: taskStatus(anomaly.task, today), ...(anomaly.task.waitingFor?.length > 0 ? { troubles: linkedTroubles(anomalies, anomaly.number, today, { all: true }) } : {}) } } : anomaly)),
          // Each instruction of the direction as one block: T1, T2, T3…
          groups: instructionGroups(readable, today).slice(0, 30),
          rules: [...rules].reverse(),
          labels: { anomalies: ANOMALY_STATUSES, rules: RULE_STATUSES, tasks: TASK_STATUSES, severities: SEVERITIES, owners: [...SPECIALIST_IDS, "director"] },
          analysis: agent.isConfigured()
        };
      } catch (error) {
        return sendBookError(reply, error, "Improvement book unavailable.");
      }
    });

    // Only the direction validates, refuses or withdraws a rule.
    app.post("/api/improvement/rules/:number/decision", writeRouteOptions(), async (request, reply) => {
      const by = request.principal.userId ?? "direction";
      try {
        const rule = await improvement.decide(request.params.number, request.body?.decision, { by, note: typeof request.body?.note === "string" ? request.body.note : "" });
        await teamFeed.log({ agent: SPECIALISTS[rule.owner] ? rule.owner : "director", kind: "amelioration", text: `Règle n° ${rule.number} « ${rule.title} » ${{ active: "validée", refusee: "refusée", retiree: "retirée" }[rule.status]} par la direction.`, ref: `regle:${rule.number}`, by });
        return reply.code(200).send({ rule });
      } catch (error) {
        return sendBookError(reply, error, "Rule decision failed.");
      }
    });

    // The agent in charge analyses an anomaly now, rather than waiting.
    app.post("/api/improvement/anomalies/:number/analyse", writeRouteOptions(), async (request, reply) => {
      if (typeof agent.analyseAnomaly !== "function") {
        return reply.code(503).send({ error: "L'analyse par les agents n'est pas disponible." });
      }
      try {
        return reply.code(200).send(await agent.analyseAnomaly(request.params.number));
      } catch (error) {
        if (error instanceof DirectorAgentError) {
          return reply.code(error.code === "AGENT_ANOMALY_NOT_FOUND" ? 404 : 503).send({ error: error.message, details: { code: error.code } });
        }
        return sendBookError(reply, error, "Anomaly analysis failed.");
      }
    });

    // --- The measure of the WhatsApp pilot (pilot-measure.js) ----------------
    // The direction's: it tells what an hour costs. Counted from the books,
    // estimated from hypotheses the direction confirms.
    const pilotSettings = createPilotMeasureSettings({ book: pilotMeasureBook ?? createMemoryPilotMeasureBook(), clock });
    const measureOf = async (request) => {
      const today = clock();
      const period = pilotPeriod({ from: typeof request.query?.from === "string" ? request.query.from : "", to: typeof request.query?.to === "string" ? request.query.to : "", start: pilotStart, today });
      const months = new Set();
      for (let day = Date.parse(`${period.from}T00:00:00Z`); day <= Date.parse(`${period.to}T00:00:00Z`); day += 86_400_000) {
        months.add(new Date(day).toISOString().slice(0, 7));
      }
      const summaries = await Promise.all([...months].map((month) => usage.summary({ month }).catch(() => null)));
      const [settings, messages, drafts, { anomalies }] = await Promise.all([pilotSettings.get(), whatsAppInbox.messages({ limit: 1000 }), messageDrafts.all(), improvement.state()]);
      return {
        measure: pilotMeasure({ ...period, settings, messages, drafts, anomalies, aiDays: summaries.flatMap((summary) => summary?.byDay ?? []), today }),
        settings,
        acts: PILOT_ACTS,
        pilotStart: pilotStart || null
      };
    };
    // --- The clients' follow-ups by rule (client-follow-ups.js) ------------
    // Read with the sales; set by the direction only: a rule authorised in
    // advance speaks for the company without anyone reading each message.
    app.get("/api/commercial/follow-up-rules", readRouteOptions(), async (request) => {
      // A person held to their own records does not read the others' clients.
      const own = await ownershipFor(request.principal);
      const candidates = own ? [] : (await followUpCandidatesNow()).filter((entry) => entry.status !== "regle_inactive" || entry.count > 0);
      return { rules: await clientFollowUps.rules(), modes: FOLLOW_UP_MODES, fields: FOLLOW_UP_FIELDS, candidates: candidates.slice(0, 60), canEdit: seesConfidential(request), stopped: await stoppedNow() };
    });
    app.put("/api/commercial/follow-up-rules/:kind", decisionRouteOptions(), async (request, reply) => {
      if (!seesConfidential(request)) {
        await auditSecurityEvent(repository, { type: "authorization_denied", actorUserId: request.principal.userId, resourceType: "follow_up_rule", resourceId: request.params.kind, metadata: { method: request.method } });
        return reply.code(403).send({ error: "Réservé à la direction : une règle de relance parle au nom de l'entreprise." });
      }
      try {
        const { before, rule } = await clientFollowUps.set(request.params.kind, request.body ?? {}, { by: request.principal.name ?? request.principal.userId ?? "direction" });
        await auditSecurityEvent(repository, {
          type: "follow_up_rule_changed",
          actorUserId: request.principal.userId ?? null,
          resourceType: "follow_up_rule",
          resourceId: request.params.kind,
          metadata: { active: rule.active, mode: rule.mode, until: rule.until, before: { active: before.active, mode: before.mode, until: before.until }, textChanged: before.text !== rule.text, afterDays: rule.afterDays, everyDays: rule.everyDays, maxCount: rule.maxCount, dailyCap: rule.dailyCap }
        });
        return { rule };
      } catch (error) {
        if (error instanceof FollowUpRuleError) {
          return reply.code(error.code === "FOLLOW_UP_RULE_UNKNOWN" ? 404 : 400).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Règle de relance : l'enregistrement a échoué.", error);
      }
    });

    pilotMeasureNow = async () => (await measureOf({ query: {} })).measure;
    const directionOnly = async (request, reply, what) => {
      if (seesConfidential(request)) {
        return true;
      }
      await auditSecurityEvent(repository, { type: "authorization_denied", actorUserId: request.principal.userId, resourceType: "pilot_measure", resourceId: what, metadata: { method: request.method } });
      reply.code(403).send({ error: "Réservé à la direction : la mesure du pilote dit ce que coûte une heure de travail." });
      return false;
    };
    app.get("/api/pilot/measure", readRouteOptions(), async (request, reply) => {
      if (!(await directionOnly(request, reply, "measure"))) {
        return reply;
      }
      try {
        return await measureOf(request);
      } catch (error) {
        return sendDomainError(reply, "Mesure du pilote indisponible.", error);
      }
    });
    // The performances over a period (performance.js): the workshop's steps,
    // the team's tasks, the agents, the follow-ups. The direction's only: it
    // reads how each person works.
    app.get("/api/performance", readRouteOptions(), async (request, reply) => {
      if (!(await directionOnly(request, reply, "performance"))) {
        return reply;
      }
      try {
        const today = clock();
        const period = pilotPeriod({ from: typeof request.query?.from === "string" ? request.query.from : "", to: typeof request.query?.to === "string" ? request.query.to : "", start: "", today });
        const orders = await workshop.book();
        const [settings, { anomalies }, followUpState, issued, salesState, entries] = await Promise.all([capacity.state(), improvement.state(), clientFollowUps.state(), hkidsDocuments.listIssued().catch(() => []), followUps.state(), cashRecords.entries()]);
        const planned = Object.fromEntries(Object.entries(settings.steps ?? {}).map(([id, step]) => [id, step?.days ?? null]));
        const report = performanceReport({
          orders,
          planned,
          anomalies,
          followUps: followUpState,
          quotes: quotePipeline(issued, salesState, { today, days: followUps.days }),
          owed: receivables(orders, entries).lines,
          ...period,
          labels: Object.fromEntries(WORKSHOP_STEPS.map((step) => [step.id, step.label])),
          agents: Object.fromEntries(Object.entries(SPECIALISTS).map(([id, agent]) => [id, agent.label]))
        });
        return { performance: report, recommendations: performanceRecommendations(report) };
      } catch (error) {
        return sendDomainError(reply, "Performances indisponibles.", error);
      }
    });
    app.put("/api/pilot/measure/settings", decisionRouteOptions(), async (request, reply) => {
      if (!(await directionOnly(request, reply, "settings"))) {
        return reply;
      }
      try {
        const by = request.principal.name ?? request.principal.userId ?? "direction";
        const body = request.body && typeof request.body === "object" ? request.body : {};
        const settings = await pilotSettings.set(body, { by });
        await auditSecurityEvent(repository, { type: "pilot_settings_changed", actorUserId: request.principal.userId ?? null, resourceType: "pilot_measure", resourceId: "settings", metadata: { fields: Object.keys(body), confirmed: body.confirm === true, hourlyCostMad: settings.hourlyCostMad, minutes: settings.minutes } });
        return { settings };
      } catch (error) {
        if (error instanceof PilotMeasureError) {
          return reply.code(400).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Mesure du pilote : l'enregistrement a échoué.", error);
      }
    });
    // The measure as a file, for Hiba's sales and investors: the summary,
    // each hypothesis beside its figure, then day by day.
    app.get("/api/pilot/measure/export", readRouteOptions(), async (request, reply) => {
      if (!(await directionOnly(request, reply, "export"))) {
        return reply;
      }
      try {
        const { measure } = await measureOf(request);
        const cell = (value) => {
          const text = value === null || value === undefined ? "" : String(value).replace(/\r?\n/g, " ");
          const safe = /^[=+\-@\t]/.test(text) ? `'${text}` : text;
          return /[";]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
        };
        const row = (...values) => values.map(cell).join(";");
        const said = measure.confirmed ? `hypothèses confirmées par ${measure.confirmedBy} le ${measure.confirmedAt.slice(0, 10)}` : "hypothèses proposées par le cockpit, pas encore confirmées par la direction";
        const lines = [
          row("Mesure du pilote WhatsApp", `du ${measure.period.from} au ${measure.period.to}`, `${measure.period.days} jours`, said),
          "",
          row("Temps gagné (estimation)", "Nombre", "Minutes par acte (hypothèse)", "Heures"),
          ...measure.timeSaved.acts.map((act) => row(act.label, act.count, act.minutes, act.hours)),
          row("Total", measure.adminWork.acts, "", measure.timeSaved.hours),
          row("Par semaine", "", "", measure.timeSaved.perWeek),
          row("Heures administratives par semaine avant le pilote (déclarées)", "", "", measure.timeSaved.baselineHoursPerWeek),
          row("Part du temps administratif d'avant", "", "", measure.timeSaved.shareOfBaseline === null ? "" : `${measure.timeSaved.shareOfBaseline} %`),
          "",
          row("Travail administratif (compté)", "Valeur"),
          row("Messages préparés par les agents et envoyés après validation", measure.adminWork.preparedByAgents),
          row("Messages écrits par une personne", measure.adminWork.writtenByPeople),
          row("Part préparée par les agents (%)", measure.adminWork.agentShare),
          row("Validés sans modification", measure.adminWork.validatedAsIs),
          row("Part validée sans modification (%)", measure.adminWork.asIsShare),
          row("Messages refusés", measure.adminWork.refused),
          "",
          row("Suivi des clients (compté)", "Valeur"),
          row("Messages de clients reçus", measure.clients.received),
          row("Répondus", measure.clients.answered),
          row("Part répondue (%)", measure.clients.answeredShare),
          row("Délai médian de réponse (minutes)", measure.clients.medianReplyMinutes),
          row("Sans réponse en 24 h, ou répondus après 24 h", measure.clients.over24h),
          row("Relances de devis envoyées", measure.clients.quoteFollowUps),
          row("Tâches à échéance", measure.clients.tasksDue),
          row("Terminées à temps", measure.clients.tasksOnTime),
          row("Part à temps (%)", measure.clients.onTimeShare),
          "",
          row("Argent (estimation, MAD)", "Valeur"),
          row("Coût d'une heure de travail administratif (hypothèse)", measure.money.hourlyCostMad),
          row("Valeur du temps gagné", measure.money.timeValueMad),
          row("Coût de l'IA (compté)", measure.money.aiMad),
          row("Coût Meta (tarifs partenaires, à vérifier sur la facture)", measure.money.metaMad),
          row("Économie nette", measure.money.netMad),
          row("Cours du dollar (hypothèse)", measure.money.usdToMad),
          "",
          row("Jour", "Messages envoyés", "Non partis", "Validés", "dont modifiés", "Refusés", "Tâches données", "Tâches terminées", "Messages de clients", "Coût IA ($)", "Coût Meta ($)"),
          ...measure.daily.map((day) => row(day.day, day.sent, day.failed, day.validated, day.editedValidated, day.refused, day.tasks, day.tasksFinished, day.clientMessages, day.aiUsd, day.metaUsd))
        ];
        return reply
          .header("content-type", "text/csv; charset=utf-8")
          .header("content-disposition", `attachment; filename="mesure-pilote-${measure.period.from}-au-${measure.period.to}.csv"`)
          .header("cache-control", "private, no-store")
          .send(`\uFEFF${lines.join("\r\n")}\r\n`);
      } catch (error) {
        return sendDomainError(reply, "Mesure du pilote indisponible.", error);
      }
    });

    // The pilot's indicators over a period (CDC V2 annex), from the books.
    app.get("/api/improvement/pilot", readRouteOptions(), async (request, reply) => {
      try {
        const today = clock();
        const period = pilotPeriod({ from: typeof request.query?.from === "string" ? request.query.from : "", to: typeof request.query?.to === "string" ? request.query.to : "", start: pilotStart, today });
        const orders = await workshop.book();
        await syncAnomalies(orders);
        const [{ anomalies, rules }, byDay] = await Promise.all([improvement.state(), typeof teamFeed.missionsByDay === "function" ? teamFeed.missionsByDay() : {}]);
        const missions = Object.entries(byDay).flatMap(([day, count]) => Array.from({ length: count }, () => ({ at: day })));
        return { indicators: pilotIndicators({ anomalies, rules, orders, missions, ...period, today, minutesPerMission }), pilotStart: pilotStart || null };
      } catch (error) {
        return sendBookError(reply, error, "Pilot indicators unavailable.");
      }
    });

    // A false alarm, said by the direction: counted apart, never analysed again.
    app.post("/api/improvement/anomalies/:number/false-alarm", decisionRouteOptions(), async (request, reply) => {
      const by = request.principal.userId ?? "direction";
      try {
        const anomaly = await improvement.dismiss(request.params.number, { note: typeof request.body?.note === "string" ? request.body.note : "", by });
        await teamFeed.log({ agent: SPECIALISTS[anomaly.owner] ? anomaly.owner : "director", kind: "amelioration", text: `Anomalie n° ${anomaly.number} marquée fausse alerte par la direction : ${anomaly.falseAlarm.note}.`, ref: `anomalie:${anomaly.number}`, by });
        return reply.code(200).send({ anomaly });
      } catch (error) {
        return sendBookError(reply, error, "False alarm failed.");
      }
    });

    app.post("/api/improvement/anomalies/:number/lift", writeRouteOptions(), async (request, reply) => {
      try {
        return reply.code(200).send({ anomaly: await improvement.lift(request.params.number, { by: request.principal.userId ?? "direction" }) });
      } catch (error) {
        return sendBookError(reply, error, "Anomaly update failed.");
      }
    });

    // --- The team: each agent, the person behind it, its missions, its feed --
    app.get("/api/team", readRouteOptions(), async (request, reply) => {
      try {
        const allowed = await rightsOfPrincipal(request.principal);
        const [members, feed, active, rules] = await Promise.all([teamFeed.members(), teamFeed.activity({ limit: 60 }), plans.list({ status: "active" }), improvement.activeRules()]);
        const activity = feed.filter((entry) => !allowed || allowed.can(activityModule(entry.kind)));
        return {
          agents: SPECIALIST_IDS.map((id) => ({
            id,
            label: SPECIALISTS[id].label,
            mission: SPECIALISTS[id].mission,
            member: members[id] ?? null,
            // A mission is a step of a plan in progress that this agent carries.
            missions: active.flatMap((plan) => plan.steps
              .filter((step) => step.agent === id && step.status !== "done")
              .map((step) => ({ plan: plan.number, objective: plan.objective, task: step.task, status: step.status, dueDate: step.dueDate, overdue: step.overdue }))),
            rules: rules.filter((rule) => rule.owner === id).map((rule) => ({ number: rule.number, title: rule.title, action: rule.action })),
            activity: activity.filter((entry) => entry.agent === id).slice(0, 6)
          })),
          activity: activity.slice(0, 40)
        };
      } catch (error) {
        return sendBookError(reply, error, "Team unavailable.");
      }
    });

    app.put("/api/team/:agent/member", writeRouteOptions(), async (request, reply) => {
      const field = (name) => (typeof request.body?.[name] === "string" ? request.body[name] : "");
      try {
        const member = await teamFeed.link(request.params.agent, { name: field("name"), role: field("role"), phone: field("phone"), by: request.principal.userId ?? "direction" });
        return reply.code(200).send({ member });
      } catch (error) {
        return sendBookError(reply, error, "Team update failed.");
      }
    });

    // --- Each agent's settings, without programming (CDC section 9) --------
    // Read by the team; changed by the direction only.
    const agentConfigRefused = async (request, reply) => {
      if (seesConfidential(request)) {
        return false;
      }
      await auditSecurityEvent(repository, { type: "authorization_denied", actorUserId: request.principal.userId, resourceType: "agent_config", resourceId: String(request.params.agent ?? ""), metadata: { method: request.method, code: "DIRECTION_ONLY" } });
      reply.code(403).send({ error: "Réservé à la direction : seule la direction règle les agents." });
      return true;
    };
    const knownAgent = (request, reply) => {
      if (SPECIALIST_IDS.includes(request.params.agent)) {
        return true;
      }
      reply.code(404).send({ error: "Agent inconnu.", details: { code: "AGENT_UNKNOWN" } });
      return false;
    };
    const sendAgentConfigError = (reply, error) => {
      if (error instanceof AgentConfigError || error instanceof ReferenceReadError) {
        const status = /NOT_FOUND|UNKNOWN_AGENT/.test(error.code) ? 404 : ["AGENT_DOCUMENT_DUPLICATE", "AGENT_HELD_DECIDED"].includes(error.code) ? 409 : error.code === "AGENT_DOCUMENT_TOO_LARGE" ? 413 : 400;
        return reply.code(status).send({ error: error.message, details: { code: error.code } });
      }
      if (error?.code === "AGENT_NOT_CONFIGURED" || error?.code === "AGENT_MODEL_UNAVAILABLE") {
        return reply.code(503).send({ error: error.message, details: { code: error.code } });
      }
      return sendDomainError(reply, "Agent settings failed.", error);
    };
    const agentSettingsOf = async (id) => {
      const [settings, documents, memory, tools] = await Promise.all([
        agentSettings.settings(id),
        agentSettings.documents(id),
        agentSettings.memory(id),
        typeof agent.agentTools === "function" ? agent.agentTools(id).catch(() => []) : []
      ]);
      const active = typeof agentSettings.isActive === "function" ? await agentSettings.isActive(id) : true;
      return { id, label: SPECIALISTS[id].label, mission: SPECIALISTS[id].mission, active, requires: AGENT_REQUIRES[id] ?? null, ...settings, tools, documents: documents.slice().reverse(), memory: memory.slice().reverse(), indicators: await agentIndicators(id, settings) };
    };
    // What an agent did over 30 days, read from the books: its missions in
    // the team feed, the anomalies it is given, the actions waiting for the
    // direction, and its response tests.
    const agentIndicators = async (id, settings) => {
      const since = new Date(clock().getTime() - 30 * 86_400_000).toISOString();
      const [activity, board, held] = await Promise.all([
        teamFeed.activity({ agent: id, since, limit: 1000 }).catch(() => []),
        improvement.state().catch(() => ({ anomalies: [] })),
        typeof agentSettings.heldActions === "function" ? agentSettings.heldActions({ agent: id, status: "en_attente" }) : []
      ]);
      const owned = (board.anomalies ?? []).filter((anomaly) => anomaly.owner === id);
      const ran = (settings.tests ?? []).filter((test) => test.lastRun);
      return {
        missions: activity.filter((entry) => entry.kind === "mission").length,
        actions: activity.filter((entry) => !["mission", "equipe"].includes(entry.kind)).length,
        anomaliesOpen: owned.filter((anomaly) => anomaly.status !== "levee").length,
        anomaliesLifted: owned.filter((anomaly) => anomaly.status === "levee" && (anomaly.liftedAt ?? "") >= since).length,
        heldPending: held.length,
        tests: { total: (settings.tests ?? []).length, run: ran.length, passed: ran.filter((test) => test.lastRun.passed).length }
      };
    };
    // The company's team: its template, what its plan opens, who is active.
    const teamOverview = async () => {
      const templateId = agentSettings.templateId ?? teamTemplate;
      const plan = agentSettings.plan !== undefined ? agentSettings.plan : subscription;
      return {
        template: templateId,
        templateLabel: TEAM_TEMPLATES[templateId]?.label ?? templateId,
        plan: plan ? { id: plan.id, label: plan.label } : null,
        active: typeof agentSettings.team === "function" ? await agentSettings.team() : [...SPECIALIST_IDS],
        allowed: allowedAgents(templateId, plan),
        max: maxAgents(plan)
      };
    };

    app.get("/api/agents/config", readRouteOptions(), async () => ({
      agents: await Promise.all(SPECIALIST_IDS.map(agentSettingsOf)),
      team: await teamOverview(),
      colors: AGENT_COLORS,
      avatars: AGENT_AVATARS,
      maxNameChars: MAX_AGENT_NAME_CHARS,
      canEdit: true
    }));

    // The names and colours the direction gave its agents: what every screen
    // shows in place of the job's, read by everyone signed in.
    app.get("/api/agents/personas", readRouteOptions(), async () => ({
      personas: typeof agentSettings.personas === "function" ? await agentSettings.personas() : {},
      // The agents' photos (agent-photos.js): the face each wears by default.
      photos: Object.fromEntries(Object.entries(await agentPhotos({ prefix: "/app/visages/" })).map(([id, photo]) => [id, photo.address]))
    }));
    app.get("/app/visages/:file", async (request, reply) => sendAgentMedia(request, reply, request.params.file));

    // Le Gérant's face, chosen by the direction at the start of its company
    // (the welcome conversation) or later.
    app.put("/api/agents/director/face", writeRouteOptions(), async (request, reply) => {
      if (await agentConfigRefused(request, reply)) {
        return reply;
      }
      if (typeof agentSettings.saveDirectorFace !== "function") {
        return reply.code(404).send({ error: "Réglage indisponible.", details: { code: "NOT_FOUND" } });
      }
      try {
        const face = await agentSettings.saveDirectorFace(request.body?.avatar, { by: request.principal.userId ?? "direction" });
        await teamFeed.log({ agent: "director", kind: "equipe", text: face.avatar ? "Visage du Gérant choisi par la direction." : "Le Gérant garde son visage d'origine.", by: request.principal.userId ?? "direction" });
        return { face };
      } catch (error) {
        return sendAgentConfigError(reply, error);
      }
    });

    // The general stop: everyone signed in reads it (the cockpit shows it to
    // all), the direction alone turns it on and off, and each change is kept
    // in the security log.
    app.get("/api/agents/stop", readRouteOptions(), async (request) => ({
      ...(typeof agentSettings.stopState === "function" ? await agentSettings.stopState() : { stopped: false, at: null, by: null }),
      canChange: seesConfidential(request)
    }));

    app.put("/api/agents/stop", writeRouteOptions(), async (request, reply) => {
      if (await agentConfigRefused(request, reply)) {
        return reply;
      }
      if (typeof request.body?.stopped !== "boolean") {
        return reply.code(400).send({ error: "Précisez stopped : true ou false.", details: { code: "AGENT_STOP_REQUIRED" } });
      }
      if (typeof agentSettings.setStopped !== "function") {
        return reply.code(404).send({ error: "Réglage indisponible.", details: { code: "NOT_FOUND" } });
      }
      const by = request.principal.userId ?? "direction";
      const stop = await agentSettings.setStopped(request.body.stopped, { by });
      await auditSecurityEvent(repository, { type: stop.stopped ? "automations_stopped" : "automations_resumed", actorUserId: request.principal.userId, resourceType: "company", resourceId: companyId, metadata: {} });
      await teamFeed.log({ agent: "director", kind: "equipe", text: stop.stopped ? "Arrêt général : plus rien ne part tout seul, et chaque action des agents attend la validation de la direction." : "Reprise : les règles, rappels, rapports et publications repartent.", by });
      return { ...stop, canChange: true };
    });

    // Turn an agent on or off, within the company's template and plan.
    app.post("/api/agents/:agent/active", writeRouteOptions(), async (request, reply) => {
      if (!knownAgent(request, reply) || await agentConfigRefused(request, reply)) {
        return reply;
      }
      if (typeof request.body?.active !== "boolean") {
        return reply.code(400).send({ error: "Précisez active : true ou false.", details: { code: "AGENT_ACTIVE_REQUIRED" } });
      }
      try {
        const by = request.principal.userId ?? "direction";
        const before = await agentSettings.isActive(request.params.agent);
        await agentSettings.setActive(request.params.agent, request.body.active, { by });
        if (before !== request.body.active) {
          await teamFeed.log({ agent: request.params.agent, kind: "equipe", text: `${SPECIALISTS[request.params.agent].label} ${request.body.active ? "activé dans" : "retiré de"} l'équipe par la direction.`, by });
        }
        return { agent: await agentSettingsOf(request.params.agent), team: await teamOverview() };
      } catch (error) {
        return sendAgentConfigError(reply, error);
      }
    });

    app.put("/api/agents/:agent/config", writeRouteOptions(), async (request, reply) => {
      if (!knownAgent(request, reply) || await agentConfigRefused(request, reply)) {
        return reply;
      }
      try {
        const tools = typeof agent.agentTools === "function" ? await agent.agentTools(request.params.agent) : [];
        const known = new Set(tools.map((tool) => tool.name));
        const holdable = new Set(tools.filter((tool) => tool.holdable).map((tool) => tool.name));
        const forbidden = Array.isArray(request.body?.forbiddenTools) ? request.body.forbiddenTools.filter((name) => known.size === 0 || known.has(name)) : undefined;
        const held = Array.isArray(request.body?.heldTools) ? request.body.heldTools.filter((name) => holdable.has(name)) : undefined;
        const thresholds = request.body?.heldThresholds && typeof request.body.heldThresholds === "object"
          ? Object.fromEntries(Object.entries(request.body.heldThresholds).filter(([name]) => holdable.has(name)))
          : undefined;
        await agentSettings.save(request.params.agent, {
          instructions: typeof request.body?.instructions === "string" ? request.body.instructions : undefined,
          forbiddenTools: forbidden,
          heldTools: held,
          heldThresholds: thresholds,
          tone: typeof request.body?.tone === "string" ? request.body.tone : undefined,
          name: typeof request.body?.name === "string" ? request.body.name : undefined,
          color: typeof request.body?.color === "string" ? request.body.color : undefined,
          avatar: typeof request.body?.avatar === "string" ? request.body.avatar : undefined,
          by: request.principal.userId ?? "direction"
        });
        await teamFeed.log({ agent: request.params.agent, kind: "equipe", text: "Réglages de l'agent modifiés par la direction (nom, avatar, consignes, ton ou outils).", by: request.principal.userId ?? "direction" });
        return { agent: await agentSettingsOf(request.params.agent) };
      } catch (error) {
        return sendAgentConfigError(reply, error);
      }
    });

    // The actions the agents left for the direction's validation. Validated,
    // an action runs now with the books as they are; refused, it never runs.
    app.get("/api/agents/held", readRouteOptions(), async (request, reply) => {
      if (await agentConfigRefused(request, reply)) {
        return reply;
      }
      const now = clock().getTime();
      const held = typeof agentSettings.heldActions === "function" ? (await agentSettings.heldActions()).slice(0, 60) : [];
      return { held: held.map((entry) => ({ ...entry, postponed: entry.status === "en_attente" && Boolean(entry.until) && Date.parse(entry.until) > now })) };
    });

    // « Modifier » the values of an action before it runs, or « Reporter » it.
    app.put("/api/agents/held/:number", writeRouteOptions(), async (request, reply) => {
      if (await agentConfigRefused(request, reply)) {
        return reply;
      }
      const by = request.principal.userId ?? "direction";
      try {
        if (request.body?.action === "modifier" && typeof agentSettings.editHeld === "function") {
          const action = await agentSettings.editHeld(request.params.number, request.body?.args ?? {}, { by });
          if (action.edited && action.editedBy === by) {
            await teamFeed.log({ agent: action.agent, kind: "validation", text: `Action n° ${action.number} (« ${action.tool} ») modifiée par la direction avant validation.`, by });
          }
          return { action };
        }
        if (request.body?.action === "reporter" && typeof agentSettings.postponeHeld === "function") {
          const date = postponeDate(request.body?.until, clock().getTime());
          if (date.error) {
            return reply.code(400).send({ error: date.error, details: { code: "AGENT_HELD_POSTPONE_DATE" } });
          }
          return { action: await agentSettings.postponeHeld(request.params.number, { until: date.at, by }) };
        }
        return reply.code(400).send({ error: "Action : modifier ou reporter.", details: { code: "AGENT_HELD_ACTION" } });
      } catch (error) {
        return sendAgentConfigError(reply, error);
      }
    });

    app.post("/api/agents/held/:number/decision", decisionRouteOptions(), async (request, reply) => {
      if (await agentConfigRefused(request, reply)) {
        return reply;
      }
      const decision = request.body?.decision;
      if (!["valider", "refuser"].includes(decision)) {
        return reply.code(400).send({ error: "Décision : valider ou refuser.", details: { code: "AGENT_HELD_DECISION" } });
      }
      try {
        const by = request.principal.userId ?? "direction";
        const action = await agentSettings.heldAction(request.params.number);
        if (action.status !== "en_attente") {
          return reply.code(409).send({ error: `L'action n° ${action.number} est déjà décidée.`, details: { code: "AGENT_HELD_DECIDED" } });
        }
        // Before it runs, the agent's rights are read again: still in the
        // team, and the tool not taken from it since.
        if (decision === "valider" && SPECIALIST_IDS.includes(action.agent)) {
          const inTeam = typeof agentSettings.isActive !== "function" || await agentSettings.isActive(action.agent);
          const forbidden = ((typeof agentSettings.settings === "function" ? await agentSettings.settings(action.agent) : null)?.forbiddenTools ?? []).includes(action.tool);
          if (!inTeam || forbidden) {
            return reply.code(409).send({ error: `L'action n° ${action.number} ne s'exécute pas : ${inTeam ? `l'outil « ${action.tool} » a été retiré à l'agent` : "l'agent n'est plus dans l'équipe"} depuis. Refusez-la.`, details: { code: "AGENT_HELD_NOT_ALLOWED" } });
          }
        }
        const reason = typeof request.body?.reason === "string" ? request.body.reason : "";
        let settled;
        if (decision === "refuser") {
          settled = await agentSettings.settleHeld(action.number, { status: "refusee", reason, by });
        } else {
          // Taken first: a second « valider » or a « refuser » at the same
          // moment finds it decided, and it runs once.
          if (typeof agentSettings.claimHeld === "function") {
            await agentSettings.claimHeld(action.number, { by });
          }
          let result;
          try {
            result = typeof agent.runHeldAction === "function" ? await agent.runHeldAction(action, { userId: by }) : { ok: false, erreur: "Exécution indisponible." };
          } catch (error) {
            result = { ok: false, erreur: error.message };
          }
          settled = await agentSettings.settleHeld(action.number, { status: result?.ok === false ? "echouee" : "executee", result, reason, by });
        }
        await teamFeed.log({ agent: action.agent, kind: "validation", text: `Action n° ${action.number} (« ${action.tool} ») ${settled.status === "refusee" ? "refusée" : settled.status === "executee" ? "validée et exécutée" : "validée, mais son exécution a échoué"} par la direction.`, ref: `validation:${action.number}`, by });
        return { action: settled };
      } catch (error) {
        return sendAgentConfigError(reply, error);
      }
    });

    // The direction's response tests for an agent, and their run.
    app.post("/api/agents/:agent/tests", writeRouteOptions(), async (request, reply) => {
      if (!knownAgent(request, reply) || await agentConfigRefused(request, reply)) {
        return reply;
      }
      try {
        const test = await agentSettings.addTest(request.params.agent, { question: request.body?.question, expected: request.body?.expected, forbidden: request.body?.forbidden, by: request.principal.userId ?? "direction" });
        return { test, agent: await agentSettingsOf(request.params.agent) };
      } catch (error) {
        return sendAgentConfigError(reply, error);
      }
    });

    app.delete("/api/agents/:agent/tests/:id", writeRouteOptions(), async (request, reply) => {
      if (!knownAgent(request, reply) || await agentConfigRefused(request, reply)) {
        return reply;
      }
      try {
        await agentSettings.removeTest(request.params.agent, request.params.id);
        return { agent: await agentSettingsOf(request.params.agent) };
      } catch (error) {
        return sendAgentConfigError(reply, error);
      }
    });

    app.post("/api/agents/:agent/tests/run", writeRouteOptions(), async (request, reply) => {
      if (!knownAgent(request, reply) || await agentConfigRefused(request, reply)) {
        return reply;
      }
      if (typeof agent.testAgent !== "function") {
        return reply.code(503).send({ error: "Les tests de réponses ne sont pas disponibles.", details: { code: "AGENT_NOT_CONFIGURED" } });
      }
      try {
        const { tests } = await agentSettings.settings(request.params.agent);
        const only = typeof request.body?.id === "string" ? request.body.id : null;
        const results = [];
        // One at a time: each is a real call to the model.
        for (const test of tests.filter((entry) => !only || entry.id === only)) {
          const { answer } = await agent.testAgent(request.params.agent, test.question);
          const check = checkAnswer(answer, test);
          results.push(await agentSettings.recordTestRun(request.params.agent, test.id, { ...check, answer: String(answer).slice(0, 2000) }));
        }
        const passed = results.filter((test) => test?.lastRun?.passed).length;
        await teamFeed.log({ agent: request.params.agent, kind: "equipe", text: `Tests de réponses : ${passed} sur ${results.length} réussi(s).`, by: request.principal.userId ?? "direction" });
        return { results, agent: await agentSettingsOf(request.params.agent) };
      } catch (error) {
        return sendAgentConfigError(reply, error);
      }
    });

    app.post("/api/agents/:agent/documents", { ...writeRouteOptions(), bodyLimit: Math.max(securityConfig.bodyLimitBytes, Math.ceil(MAX_REFERENCE_BYTES * 1.4) + 4096) }, async (request, reply) => {
      if (!knownAgent(request, reply) || await agentConfigRefused(request, reply)) {
        return reply;
      }
      try {
        const read = await readReferenceFile({ name: request.body?.name, data: request.body?.data }, { readPdf: typeof agent.readPdfText === "function" ? (file) => agent.readPdfText(file) : null });
        const title = typeof request.body?.title === "string" && request.body.title.trim() ? request.body.title : read.fileName.replace(/\.[^.]+$/, "");
        const validFrom = typeof request.body?.validFrom === "string" && request.body.validFrom.trim() ? request.body.validFrom.trim() : null;
        const document = await agentSettings.addDocument(request.params.agent, { title, fileName: read.fileName, kind: read.kind, text: read.text, validFrom, by: request.principal.userId ?? "direction" });
        await teamFeed.log({ agent: request.params.agent, kind: "equipe", text: `Document de référence « ${document.title} » v${document.version} ajouté${document.replaces ? " (l'ancienne version est périmée)" : ""}.`, by: request.principal.userId ?? "direction" });
        return reply.code(201).send({ document });
      } catch (error) {
        return sendAgentConfigError(reply, error);
      }
    });

    app.post("/api/agents/:agent/documents/:id/status", writeRouteOptions(), async (request, reply) => {
      if (!knownAgent(request, reply) || await agentConfigRefused(request, reply)) {
        return reply;
      }
      try {
        return { document: await agentSettings.setDocumentStatus(request.params.agent, request.params.id, String(request.body?.status ?? ""), { by: request.principal.userId ?? "direction" }) };
      } catch (error) {
        return sendAgentConfigError(reply, error);
      }
    });

    // What the agent reads of a document: the direction checks the reading.
    app.get("/api/agents/:agent/documents/:id/text", readRouteOptions(), async (request, reply) => {
      if (!knownAgent(request, reply)) {
        return reply;
      }
      const document = (await agentSettings.documents(request.params.agent)).find((entry) => entry.id === request.params.id);
      if (!document) {
        return reply.code(404).send({ error: "Document introuvable." });
      }
      return { document, text: await agentSettings.documentText(document.id) };
    });

    app.delete("/api/agents/:agent/memory/:id", writeRouteOptions(), async (request, reply) => {
      if (!knownAgent(request, reply) || await agentConfigRefused(request, reply)) {
        return reply;
      }
      try {
        await agentSettings.forget(request.params.agent, request.params.id);
        return { ok: true };
      } catch (error) {
        return sendAgentConfigError(reply, error);
      }
    });

    // --- The direction's automations (CDC section 10.A) --------------------
    // Read by the team; written by the direction only.
    const automationRefused = async (request, reply) => {
      if (seesConfidential(request)) {
        return false;
      }
      await auditSecurityEvent(repository, { type: "authorization_denied", actorUserId: request.principal.userId, resourceType: "automation", resourceId: String(request.params.id ?? ""), metadata: { method: request.method, code: "DIRECTION_ONLY" } });
      reply.code(403).send({ error: "Réservé à la direction : seule la direction écrit les automatisations." });
      return true;
    };
    const sendAutomationError = (reply, error) => {
      if (error instanceof AutomationError) {
        return reply.code(error.code === "AUTOMATION_RULE_NOT_FOUND" ? 404 : 400).send({ error: error.message, details: { code: error.code } });
      }
      return sendDomainError(reply, "Automation failed.", error);
    };
    const logAutomation = (request, text) => teamFeed.log({ agent: "director", kind: "automatisation", text, by: request.principal.userId ?? "direction" });

    app.get("/api/automations", readRouteOptions(), async (request) => ({
      rules: await automation.rules(),
      queue: (await automation.queue()).map((entry) => ({ id: entry.id, ruleId: entry.ruleId, kind: entry.action.kind, agent: entry.action.agent ?? null, dueAt: entry.dueAt })),
      runs: await automation.runs({ limit: 40 }),
      events: Object.entries(AUTOMATION_EVENTS).map(([id, event]) => ({ id, label: event.label, fields: event.fields })),
      actions: Object.entries(AUTOMATION_ACTIONS).map(([id, label]) => ({ id, label })),
      agents: SPECIALIST_IDS.map((id) => ({ id, label: SPECIALISTS[id].label })),
      steps: WORKSHOP_STEPS.map((step) => ({ id: step.id, label: step.label })),
      dailyLimit: MAX_RUNS_PER_RULE_PER_DAY,
      canEdit: seesConfidential(request)
    }));

    app.post("/api/automations", writeRouteOptions(), async (request, reply) => {
      if (await automationRefused(request, reply)) {
        return reply;
      }
      try {
        const rule = await automation.create(request.body ?? {}, { by: request.principal.userId ?? "direction" });
        await logAutomation(request, `Automatisation n° ${rule.number} créée : ${rule.name}.`);
        return reply.code(201).send({ rule });
      } catch (error) {
        return sendAutomationError(reply, error);
      }
    });

    app.put("/api/automations/:id", writeRouteOptions(), async (request, reply) => {
      if (await automationRefused(request, reply)) {
        return reply;
      }
      try {
        const rule = await automation.update(request.params.id, request.body ?? {}, { by: request.principal.userId ?? "direction" });
        await logAutomation(request, `Automatisation n° ${rule.number} modifiée : ${rule.name}.`);
        return { rule };
      } catch (error) {
        return sendAutomationError(reply, error);
      }
    });

    app.post("/api/automations/:id/active", writeRouteOptions(), async (request, reply) => {
      if (await automationRefused(request, reply)) {
        return reply;
      }
      try {
        const rule = await automation.setActive(request.params.id, request.body?.active === true, { by: request.principal.userId ?? "direction" });
        await logAutomation(request, `Automatisation n° ${rule.number} ${rule.active ? "activée" : "mise en pause"} : ${rule.name}.`);
        return { rule };
      } catch (error) {
        return sendAutomationError(reply, error);
      }
    });

    app.delete("/api/automations/:id", writeRouteOptions(), async (request, reply) => {
      if (await automationRefused(request, reply)) {
        return reply;
      }
      try {
        await automation.remove(request.params.id);
        await logAutomation(request, `Automatisation n° ${request.params.id} supprimée.`);
        return { ok: true };
      } catch (error) {
        return sendAutomationError(reply, error);
      }
    });

    // --- Équipe RH: employees, absences, leave (src/agent/hr-book.js) -------
    // Everyone signed in reads it (absence reasons for the direction only);
    // the direction alone decides on a leave.
    app.get("/api/hr", readRouteOptions(), async (request) => {
      const confidential = seesConfidential(request);
      const month = typeof request.query?.month === "string" && /^\d{4}-\d{2}$/.test(request.query.month) ? request.query.month : "";
      return { overview: await hr.overview({ confidential }), payroll: await hr.payroll(month).catch(() => null), canDecide: confidential };
    });

    app.post("/api/hr/leaves/:number/decision", writeRouteOptions(), async (request, reply) => {
      if (!seesConfidential(request)) {
        await auditSecurityEvent(repository, { type: "authorization_denied", actorUserId: request.principal.userId, resourceType: "leave", resourceId: String(request.params.number), metadata: { method: request.method, code: "DIRECTION_ONLY" } });
        return reply.code(403).send({ error: "Réservé à la direction : seule la direction décide d'un congé." });
      }
      try {
        const by = request.principal.userId ?? "direction";
        const leave = await hr.decideLeave(request.params.number, { decision: request.body?.decision, reason: typeof request.body?.reason === "string" ? request.body.reason : "", by });
        await teamFeed.log({ agent: "hr", kind: "rh", text: `Congé n° ${leave.number} de ${leave.employee} ${HR_LEAVE_STATUSES[leave.status]} par la direction (cockpit).`, ref: `conge:${leave.number}`, by });
        return { leave };
      } catch (error) {
        if (error instanceof HrBookError) {
          return reply.code(error.code === "HR_LEAVE_NOT_FOUND" ? 404 : 400).send({ error: error.message, code: error.code });
        }
        throw error;
      }
    });

    // --- Administratif: suppliers, contracts, deadlines, mail (admin-book.js) --
    // Everyone signed in reads it (contract amounts and letter drafts for the
    // direction only) and may say a deadline done or a letter dealt with; the
    // direction alone says a prepared letter sent.
    // --- Clients and prospects (CRM) -----------------------------------------
    // Each sheet with what the documents issued under its name say.
    const clientViews = async () => {
      const [issued, state, rules] = await Promise.all([hkidsDocuments.listIssued(), followUps.state(), followUps.rules()]);
      return (client) => clientView(client, issued, state, { today: clock(), validityDays: rules.validityDays ?? null });
    };
    const clientFields = (body = {}) => {
      const field = (name) => (typeof body[name] === "string" ? body[name] : "");
      return { name: field("name"), phone: field("phone"), email: field("email"), address: field("address"), city: field("city"), ice: field("ice"), source: field("source"), seller: field("seller"), status: field("status"), note: field("note"), language: field("language") };
    };
    const clientError = (reply, error) => {
      if (error instanceof ClientBookError) {
        return reply.code(error.code === "CLIENT_NOT_FOUND" ? 404 : error.code === "CLIENT_EXISTS" ? 409 : 400).send({ error: error.message, details: { code: error.code } });
      }
      throw error;
    };

    app.get("/api/clients", readRouteOptions(), async (request) => {
      const view = await clientViews();
      const own = await ownershipFor(request.principal);
      const found = searchClients(await clients.list(), typeof request.query?.q === "string" ? request.query.q : "").filter((client) => !own || own.ownClient(client));
      return {
        clients: found.map((client) => {
          const { history, quotes, orders, invoices, ...summary } = view(client);
          return { ...summary, documents: quotes.length + orders.length + invoices.length };
        }),
        statuses: CLIENT_STATUSES,
        sources: SALE_CHANNELS
      };
    });

    app.get("/api/clients/:reference", readRouteOptions(), async (request, reply) => {
      try {
        const client = await clients.get(request.params.reference);
        const own = await ownershipFor(request.principal);
        if (own && !own.ownClient(client)) {
          return notYours(reply, "Fiche introuvable.");
        }
        return { client: (await clientViews())(client) };
      } catch (error) {
        return clientError(reply, error);
      }
    });

    // The client's exchanges on every channel, newest first, and where they
    // last wrote; each channel only for whom reads it.
    app.get("/api/clients/:reference/exchanges", readRouteOptions(), async (request, reply) => {
      try {
        const client = await clients.get(request.params.reference);
        const own = await ownershipFor(request.principal);
        if (own && !own.ownClient(client)) {
          return notYours(reply, "Fiche introuvable.");
        }
        const allowed = await rightsOfPrincipal(request.principal);
        const module = { whatsapp: "whatsapp", email: "ventes", reseaux: "marketing" };
        const can = (channel) => moduleInPlan(module[channel]) && (allowed ? allowed.can(module[channel]) : true);
        const [whatsapp, received, sent, socialItems, socialReplies, drafts] = await Promise.all([
          can("whatsapp") ? whatsAppInbox.messages({ limit: 5000 }) : [],
          can("email") ? receivedEmails.list({ limit: 5000 }) : [],
          can("email") ? emails.messages({ limit: 5000 }) : [],
          can("reseaux") ? social.inbox({ limit: 5000 }) : [],
          can("reseaux") ? social.replies({ limit: 1000 }) : [],
          messageDrafts.all()
        ]);
        return { reference: clientReference(client.number), ...clientExchanges({ client: { ...client, reference: clientReference(client.number) }, whatsapp, received, sent, socialItems, socialReplies, drafts, can }) };
      } catch (error) {
        return clientError(reply, error);
      }
    });

    app.post("/api/clients", writeRouteOptions(), async (request, reply) => {
      try {
        const by = request.principal.userId ?? "direction";
        const fields = clientFields(request.body);
        // A sheet opened by a person held to their own clients is theirs.
        if (await ownershipFor(request.principal) && !fields.seller) {
          fields.seller = request.principal.name ?? "";
        }
        const client = await clients.add({ ...fields, by });
        await teamFeed.log({ agent: "commercial", kind: "client", text: `Fiche C-${String(client.number).padStart(3, "0")} ouverte : ${client.name}.`, ref: `client:${client.number}`, by });
        return reply.code(201).send({ client: (await clientViews())(client) });
      } catch (error) {
        return clientError(reply, error);
      }
    });

    app.patch("/api/clients/:reference", writeRouteOptions(), async (request, reply) => {
      try {
        const own = await ownershipFor(request.principal);
        if (own && !own.ownClient(await clients.get(request.params.reference))) {
          return notYours(reply, "Fiche introuvable.");
        }
        const client = await clients.update(request.params.reference, { ...clientFields(request.body), by: request.principal.userId ?? "direction" });
        return { client: (await clientViews())(client) };
      } catch (error) {
        return clientError(reply, error);
      }
    });

    app.post("/api/clients/:reference/notes", writeRouteOptions(), async (request, reply) => {
      try {
        const own = await ownershipFor(request.principal);
        if (own && !own.ownClient(await clients.get(request.params.reference))) {
          return notYours(reply, "Fiche introuvable.");
        }
        const client = await clients.note(request.params.reference, typeof request.body?.note === "string" ? request.body.note : "", { by: request.principal.userId ?? "direction" });
        return reply.code(201).send({ client: (await clientViews())(client) });
      } catch (error) {
        return clientError(reply, error);
      }
    });

    // What the person said of receiving the company's offers (loi 09-08).
    app.post("/api/clients/:reference/consent", writeRouteOptions(), async (request, reply) => {
      try {
        const own = await ownershipFor(request.principal);
        if (own && !own.ownClient(await clients.get(request.params.reference))) {
          return notYours(reply, "Fiche introuvable.");
        }
        const client = await clients.setConsent(request.params.reference, { consent: request.body?.consent, source: typeof request.body?.source === "string" ? request.body.source : "", by: request.principal.userId ?? "direction" });
        return { client: (await clientViews())(client) };
      } catch (error) {
        return clientError(reply, error);
      }
    });

    // The right of access (loi 09-08): everything the cockpit holds under
    // one client's sheet, in one file the direction hands to the person.
    app.get("/api/clients/:reference/personal-data", readRouteOptions(), async (request, reply) => {
      if (!seesConfidential(request)) {
        await auditSecurityEvent(repository, { type: "authorization_denied", actorUserId: request.principal.userId, resourceType: "client", resourceId: String(request.params.reference), metadata: { method: request.method, route: "personal-data" } });
        return reply.code(403).send({ error: "Réservé à la direction : l'extraction des données d'une personne." });
      }
      try {
        const client = await clients.get(request.params.reference);
        const view = (await clientViews())(client);
        const issued = (await hkidsDocuments.listIssued()).filter((entry) => nameKey(entry.client) === nameKey(client.name));
        await auditSecurityEvent(repository, { type: "personal_data_exported", actorUserId: request.principal.userId ?? null, resourceType: "client", resourceId: String(client.number) });
        return reply
          .header("Content-Disposition", `attachment; filename="donnees-personnelles-${view.reference}.json"`)
          .header("Cache-Control", "no-store")
          .send({
            extraitLe: clock().toISOString(),
            responsableDuTraitement: { nom: COMPANY.name, contact: COMPANY.email ?? "" },
            fiche: { reference: view.reference, nom: client.name, telephone: client.phone, email: client.email, adresse: client.address, ville: client.city, ice: client.ice, source: view.sourceLabel, suiviPar: client.seller, statut: view.statusLabel, note: client.note, ouverteLe: client.at },
            prospection: client.marketingConsent ? { reponse: view.consentLabel, le: client.marketingConsent.at, comment: client.marketingConsent.source } : { reponse: "non demandé" },
            historique: client.history.map((line) => ({ le: line.at, texte: line.text })),
            documents: issued.map((entry) => ({ type: entry.type, numero: entry.number, date: entry.date, totalTtc: entry.totalTtc ?? null })),
            demandes: (await privacy.requests()).filter((entry) => entry.client === view.reference).map((entry) => ({ numero: entry.number, demande: entry.kindLabel, recueLe: entry.receivedDay, etat: entry.statusLabel })),
            nonInclus: "Les messages WhatsApp, e-mails et messages des réseaux échangés avec cette personne ne sont pas dans ce fichier : ils se lisent dans leurs vues, et se suppriment avec la durée de conservation ou à la main."
          });
      } catch (error) {
        return clientError(reply, error);
      }
    });

    // Removing a sheet wipes what identifies the person (loi 09-08): the
    // direction's decision.
    app.delete("/api/clients/:reference", decisionRouteOptions(), async (request, reply) => {
      try {
        const client = await clients.remove(request.params.reference, { by: request.principal.userId ?? "direction", reason: typeof request.body?.reason === "string" ? request.body.reason : "" });
        await auditSecurityEvent(repository, { type: "client_removed", actorUserId: request.principal.userId ?? null, resourceType: "client", resourceId: String(client.number) });
        return { removed: `C-${String(client.number).padStart(3, "0")}` };
      } catch (error) {
        return clientError(reply, error);
      }
    });

    app.get("/api/admin", readRouteOptions(), async (request) => {
      const confidential = seesConfidential(request);
      return { overview: await admin.overview({ confidential }), letterhead: confidential ? letterhead() : [], canDecide: confidential };
    });

    const sendAdminError = (reply, error) => {
      if (error instanceof AdminBookError) {
        return reply.code(/NOT_FOUND$/.test(error.code) ? 404 : 400).send({ error: error.message, code: error.code });
      }
      throw error;
    };

    app.post("/api/admin/deadlines/:number/done", writeRouteOptions(), async (request, reply) => {
      try {
        const by = request.principal.userId ?? "direction";
        const deadline = await admin.completeDeadline(request.params.number, { note: typeof request.body?.note === "string" ? request.body.note : "", by });
        await teamFeed.log({ agent: "administration", kind: "administratif", text: `Échéance faite : ${deadline.title} (cockpit).`, ref: `echeance:${deadline.number}`, by });
        return { deadline };
      } catch (error) {
        return sendAdminError(reply, error);
      }
    });

    app.post("/api/admin/mail/:number/close", writeRouteOptions(), async (request, reply) => {
      try {
        const mail = (await admin.state()).mail.find((entry) => String(entry.number) === String(request.params.number));
        if (mail?.way === "sortant" && !seesConfidential(request)) {
          return reply.code(403).send({ error: "Réservé à la direction : elle seule envoie un courrier préparé." });
        }
        const by = request.principal.userId ?? "direction";
        const closed = await admin.closeMail(request.params.number, { by });
        await teamFeed.log({ agent: "administration", kind: "administratif", text: `Courrier ${closed.chrono} ${closed.way === "sortant" ? "envoyé" : "traité"} (cockpit).`, ref: `courrier:${closed.number}`, by });
        return { mail: closed };
      } catch (error) {
        return sendAdminError(reply, error);
      }
    });

    // --- The company's sheet (company-settings.js) -----------------------------
    // Everyone signed in reads it; the direction changes it, and the next
    // documents, the agents and the pages use it at once. Documents already
    // issued keep what they printed.
    const companyView = async (request) => {
      const state = await companySettings.load();
      const confidential = seesConfidential(request);
      const value = (field) => {
        if (field === "paymentPlans") {
          // The plans saved, else those in force.
          return state.fields?.paymentPlans ?? Object.values(ACTIVE_PAYMENT_SCHEDULE_RULES).map((rule) => rule.label.replace(/\.$/, "")).join("\n");
        }
        if (field === "rib" || field === "bankName" || field === "printBankOnInvoices") {
          return state.fields?.[field] ?? (field === "printBankOnInvoices" ? false : "");
        }
        return field in (COMPANY.identifiers ?? {}) ? COMPANY.identifiers[field] : COMPANY[field] ?? "";
      };
      return {
        // The bank details are the direction's.
        profile: Object.fromEntries(SETTING_FIELDS.filter((field) => confidential || !CONFIDENTIAL_FIELDS.includes(field)).map((field) => [field, value(field)])),
        paymentPlansPending: COMPANY.paymentPlansPending === true,
        canRestart: confidential && typeof restart === "function",
        legalLine: COMPANY.legalLine,
        saved: Object.keys(state.fields ?? {}),
        logo: state.logo ? { format: state.logo.format, width: state.logo.width, height: state.logo.height, uploadedAt: state.logo.uploadedAt } : null,
        // The stamp and the signature imported, and the choices of the look.
        cachet: state.cachet ? { format: state.cachet.format, width: state.cachet.width, height: state.cachet.height, uploadedAt: state.cachet.uploadedAt } : null,
        signature: state.signature ? { format: state.signature.format, width: state.signature.width, height: state.signature.height, uploadedAt: state.signature.uploadedAt } : null,
        fontFamilies: FONT_FAMILIES,
        stampModes: STAMP_MODES,
        missing: missingForIssue(),
        updatedAt: state.updatedAt,
        updatedBy: state.updatedBy,
        canDecide: seesConfidential(request)
      };
    };
    const sendCompanySettingsError = (reply, error, fallback) => (error instanceof CompanySettingsError
      ? reply.code(400).send({ error: error.message, details: { code: error.code, field: error.field } })
      : sendDomainError(reply, fallback, error));
    app.get("/api/company/profile", readRouteOptions(), async (request, reply) => {
      try {
        return await companyView(request);
      } catch (error) {
        return sendDomainError(reply, "Company profile unavailable.", error);
      }
    });
    // What the company is told of the processing of its data: the AI and the
    // providers this cockpit really uses, whose key, what is kept and how
    // long (data-processing.js). Read by everyone who signs in.
    const processingNotice = () => dataProcessingNotice({
      aiConfigured: agent.isConfigured(),
      model: agent.model,
      whatsAppConfigured: whatsApp.configured,
      emailConfigured: imapReader?.configured === true,
      socialConfigured: social.connected,
      retentionDays: COMPANY.conversationRetentionDays
    });
    app.get("/api/company/data-processing", readRouteOptions(), async () => processingNotice());

    // --- Personal data (loi 09-08, privacy-book.js) ---------------------------
    // The register of the processing is read by everyone who signs in; the
    // requests of the persons, which name them, by the direction alone.
    const privacySetting = (key) => (typeof process.env[key] === "string" ? process.env[key].trim().slice(0, 60) : "");
    const privacyRefused = async (request, reply, what) => {
      await auditSecurityEvent(repository, { type: "authorization_denied", actorUserId: request.principal.userId, resourceType: "privacy", resourceId: what, metadata: { method: request.method } });
      return reply.code(403).send({ error: "Réservé à la direction : les demandes des personnes sur leurs données." });
    };
    const privacyError = (reply, error) => {
      if (error instanceof PrivacyBookError) {
        return reply.code(error.code === "PRIVACY_REQUEST_NOT_FOUND" ? 404 : 400).send({ error: error.message, details: { code: error.code } });
      }
      throw error;
    };
    app.get("/api/privacy", readRouteOptions(), async (request) => {
      const canDecide = seesConfidential(request);
      return {
        register: processingRegister(processingNotice(), { company: COMPANY, cndpNumber: privacySetting("CNDP_NUMBER"), hostingCountry: privacySetting("DATA_HOSTING_COUNTRY") }),
        mention: privacyMention(COMPANY),
        kinds: PRIVACY_REQUEST_KINDS,
        requests: canDecide ? await privacy.requests() : null,
        canDecide
      };
    });
    app.post("/api/privacy/requests", writeRouteOptions(), async (request, reply) => {
      if (!seesConfidential(request)) {
        return privacyRefused(request, reply, "request");
      }
      const field = (name) => (typeof request.body?.[name] === "string" ? request.body[name] : "");
      try {
        const recorded = await privacy.record({ person: field("person"), contact: field("contact"), kind: field("kind"), channel: field("channel"), detail: field("detail"), client: field("client"), receivedDate: field("receivedDate"), by: request.principal.userId ?? "direction" });
        // The journal says a request came, never what it says.
        await auditSecurityEvent(repository, { type: "privacy_request_recorded", actorUserId: request.principal.userId ?? null, resourceType: "privacy_request", resourceId: String(recorded.number), metadata: { kind: recorded.kind } });
        return reply.code(201).send({ request: recorded });
      } catch (error) {
        return privacyError(reply, error);
      }
    });
    app.post("/api/privacy/requests/:number/close", writeRouteOptions(), async (request, reply) => {
      if (!seesConfidential(request)) {
        return privacyRefused(request, reply, String(request.params.number));
      }
      try {
        const closed = await privacy.close(request.params.number, { outcome: typeof request.body?.outcome === "string" ? request.body.outcome : "", refused: request.body?.refused === true, by: request.principal.userId ?? "direction" });
        await auditSecurityEvent(repository, { type: "privacy_request_closed", actorUserId: request.principal.userId ?? null, resourceType: "privacy_request", resourceId: String(closed.number), metadata: { kind: closed.kind, status: closed.status } });
        return { request: closed };
      } catch (error) {
        return privacyError(reply, error);
      }
    });

    // --- The audit journal, read by the direction ----------------------------
    // Newest first. By default what matters to a person (who came in, what
    // was refused, decided, exported); « all=1 » adds the steps of the agents.
    // The journal as the direction filters it: by type, author, days, and
    // « all=1 » for the steps of the agents. Null when the query is wrong.
    const auditQuery = async (request, reply) => {
      if (!seesConfidential(request)) {
        await auditSecurityEvent(repository, { type: "authorization_denied", actorUserId: request.principal.userId, resourceType: "audit", resourceId: "journal", metadata: { method: request.method } });
        reply.code(403).send({ error: "Réservé à la direction : le journal des actions." });
        return null;
      }
      const query = request.query ?? {};
      const said = (name) => (typeof query[name] === "string" ? query[name].trim() : "");
      const type = said("type");
      if (type && !AUDIT_EVENT_TYPES.includes(type)) {
        reply.code(400).send({ error: `Type d'événement inconnu : ${type}.` });
        return null;
      }
      const from = said("from");
      const to = said("to");
      if ([from, to].some((day) => day && !/^\d{4}-\d{2}-\d{2}$/.test(day))) {
        reply.code(400).send({ error: "from et to s'écrivent AAAA-MM-JJ." });
        return null;
      }
      const all = await Promise.resolve(repository.listAuditEvents(type ? { type } : {}));
      const at = (event) => new Date(event.createdAt).toISOString();
      const kept = all
        .filter((event) => type || said("all") === "1" || AUDIT_SENSITIVE_TYPES.includes(event.type))
        .filter((event) => !said("actor") || event.actorUserId === said("actor"))
        .filter((event) => (!from || at(event).slice(0, 10) >= from) && (!to || at(event).slice(0, 10) <= to))
        .sort((a, b) => at(b).localeCompare(at(a)));
      return { kept, at, said, type, from, to };
    };

    app.get("/api/audit", readRouteOptions(), async (request, reply) => {
      const read = await auditQuery(request, reply);
      if (!read) {
        return reply;
      }
      const { kept, at, said } = read;
      const limit = Math.min(500, Math.max(1, Number.parseInt(said("limit"), 10) || 100));
      return {
        total: kept.length,
        events: kept.slice(0, limit).map((event) => ({
          id: event.id,
          at: at(event),
          type: event.type,
          label: AUDIT_EVENT_LABELS[event.type] ?? event.type,
          actor: event.actorUserId ?? null,
          agent: event.agentId ?? null,
          resource: event.resourceType ? `${event.resourceType}${event.resourceId ? ` ${event.resourceId}` : ""}` : null,
          metadata: event.metadata ?? {}
        })),
        types: AUDIT_SENSITIVE_TYPES.map((id) => ({ id, label: AUDIT_EVENT_LABELS[id] ?? id }))
      };
    });

    // The journal taken out (CDC section 11, « export selon les droits »): the
    // direction only, with the filters shown, as a CSV that Excel opens. The
    // export itself enters the journal. Each line ends with a fingerprint
    // chained to the line before (SHA-256): a line changed, removed or added
    // in the file afterwards breaks every fingerprint after it.
    app.get("/api/audit/export", readRouteOptions(), async (request, reply) => {
      const read = await auditQuery(request, reply);
      if (!read) {
        return reply;
      }
      const { kept, at, from, to, type } = read;
      const events = kept.slice(0, AUDIT_EXPORT_MAX).reverse();
      const columns = ["Date et heure", "Événement", "Initiateur", "Agent", "Objet", "Instruction", "Message préparé", "Message envoyé", "Destinataire", "Autorisation utilisée", "Validateur", "Résultat", "Erreur", "Modifications", "Détail", "Empreinte"];
      const cell = (value) => {
        const text = value === null || value === undefined ? "" : String(value).replace(/\r?\n/g, " ");
        // A cell starting like a formula is written as text (CSV injection).
        const safe = /^[=+\-@\t]/.test(text) ? `'${text}` : text;
        return /[";]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
      };
      // The chain starts from the days asked, so anyone can check it again.
      let chain = createHash("sha256").update(`journal|${from}|${to}`).digest("hex");
      const rows = events.map((event) => {
        const meta = event.metadata ?? {};
        const shown = new Set(["agent", "instruction", "prepared", "sent", "recipient", "phone", "permission", "validator", "result", "error", "changes", "heard"]);
        const detail = Object.entries(meta).filter(([key, value]) => !shown.has(key) && value !== null && value !== "" && !(Array.isArray(value) && value.length === 0)).map(([key, value]) => `${key}=${typeof value === "object" ? JSON.stringify(value) : value}`).join(" ; ");
        const values = [
          at(event),
          AUDIT_EVENT_LABELS[event.type] ?? event.type,
          event.actorUserId ?? "",
          meta.agent ?? event.agentId ?? "",
          event.resourceType ? `${event.resourceType}${event.resourceId ? ` ${event.resourceId}` : ""}` : "",
          meta.instruction ?? meta.heard ?? "",
          meta.prepared ?? "",
          meta.sent ?? "",
          [meta.recipient, meta.phone ? `+${meta.phone}` : ""].filter(Boolean).join(" "),
          meta.permission ?? "",
          meta.validator ?? "",
          meta.result ?? "",
          meta.error ?? "",
          Array.isArray(meta.changes) ? meta.changes.join(" | ") : "",
          detail
        ].map(cell);
        chain = createHash("sha256").update(`${chain}|${values.join(";")}`).digest("hex");
        return [...values, chain].join(";");
      });
      await auditSecurityEvent(repository, { type: "audit_exported", actorUserId: request.principal.userId ?? null, resourceType: "audit", resourceId: "journal", metadata: { from: from || null, to: to || null, type: type || null, rows: rows.length, fingerprint: chain } });
      const name = `journal-${from || "debut"}${to && to !== from ? `-au-${to}` : ""}.csv`;
      return reply
        .header("content-type", "text/csv; charset=utf-8")
        .header("content-disposition", `attachment; filename="${name}"`)
        .header("cache-control", "private, no-store")
        .header("x-audit-fingerprint", chain)
        .send(`\uFEFF${[columns.map(cell).join(";"), ...rows].join("\r\n")}\r\n`);
    });
    app.put("/api/company/profile", decisionRouteOptions(), async (request, reply) => {
      const by = request.principal.userId ?? "direction";
      try {
        const body = request.body && typeof request.body === "object" ? request.body : {};
        await companySettings.update(body, { by, fileTag: FILE_TAG });
        await auditSecurityEvent(repository, { type: "company_profile_changed", actorUserId: request.principal.userId, resourceType: "company", resourceId: companyId, metadata: { fields: Object.keys(body).filter((field) => SETTING_FIELDS.includes(field)) } });
        await teamFeed.log({ agent: "administration", kind: "equipe", text: "Fiche de l'entreprise modifiée par la direction (cockpit) : les prochains documents la reprennent.", by });
        return await companyView(request);
      } catch (error) {
        return sendCompanySettingsError(reply, error, "Company profile update failed.");
      }
    });
    // The logo the documents print: the one imported, else the instance's.
    app.get("/api/company/logo", readRouteOptions(), async (_request, reply) => {
      try {
        const uploaded = await companySettings.logo();
        const bytes = uploaded?.bytes ?? await readFile(companyLogoPath());
        const png = bytes[0] === 0x89 && bytes[1] === 0x50;
        return reply.type(png ? "image/png" : "image/jpeg").header("Cache-Control", "private, no-store").header("X-Content-Type-Options", "nosniff").send(bytes);
      } catch (error) {
        return sendDomainError(reply, "Company logo unavailable.", error);
      }
    });
    app.post("/api/company/logo", { ...decisionRouteOptions(), bodyLimit: Math.max(securityConfig.bodyLimitBytes, Math.ceil(MAX_LOGO_BYTES * 1.4) + 4096) }, async (request, reply) => {
      const by = request.principal.userId ?? "direction";
      try {
        await companySettings.setLogo(request.body?.image, { by });
        await auditSecurityEvent(repository, { type: "company_profile_changed", actorUserId: request.principal.userId, resourceType: "company", resourceId: companyId, metadata: { fields: ["logo"] } });
        return reply.code(201).send(await companyView(request));
      } catch (error) {
        return sendCompanySettingsError(reply, error, "Company logo upload failed.");
      }
    });
    // The plans of the sheet apply when the cockpit starts again: Docker does
    // it within seconds once this process ends, the answer sent first.
    app.post("/api/company/restart", decisionRouteOptions(), async (request, reply) => {
      if (typeof restart !== "function") {
        return reply.code(409).send({ error: "Ce cockpit ne redémarre pas seul : les échéanciers s'appliqueront à son prochain démarrage.", details: { code: "RESTART_UNAVAILABLE" } });
      }
      await auditSecurityEvent(repository, { type: "company_profile_changed", actorUserId: request.principal.userId, resourceType: "company", resourceId: companyId, metadata: { fields: ["paymentPlans"], restart: true } });
      reply.code(202).send({ ok: true });
      setTimeout(() => restart(), 300);
      return reply;
    });

    // The stamp and the signature the documents print in the company's box:
    // read by everyone signed in, imported and removed by the direction.
    const sealKind = (kind) => (kind === "cachet" || kind === "signature" ? kind : null);
    app.get("/api/company/images/:kind", readRouteOptions(), async (request, reply) => {
      const kind = sealKind(request.params.kind);
      if (!kind) {
        return reply.code(404).send({ error: "Image inconnue." });
      }
      try {
        const uploaded = await companySettings.image(kind);
        if (!uploaded) {
          return reply.code(404).send({ error: `${COMPANY_IMAGES[kind].label} n'est pas importé${kind === "signature" ? "e" : ""}.` });
        }
        return reply.type(uploaded.format === "png" ? "image/png" : "image/jpeg").header("Cache-Control", "private, no-store").header("X-Content-Type-Options", "nosniff").send(uploaded.bytes);
      } catch (error) {
        return sendDomainError(reply, "Company image unavailable.", error);
      }
    });
    app.post("/api/company/images/:kind", { ...decisionRouteOptions(), bodyLimit: Math.max(securityConfig.bodyLimitBytes, Math.ceil(MAX_LOGO_BYTES * 1.4) + 4096) }, async (request, reply) => {
      const kind = sealKind(request.params.kind);
      if (!kind) {
        return reply.code(404).send({ error: "Image inconnue." });
      }
      const by = request.principal.userId ?? "direction";
      try {
        await companySettings.setImage(kind, request.body?.image, { by });
        await auditSecurityEvent(repository, { type: "company_profile_changed", actorUserId: request.principal.userId, resourceType: "company", resourceId: companyId, metadata: { fields: [kind] } });
        await teamFeed.log({ agent: "administration", kind: "equipe", text: `${COMPANY_IMAGES[kind].label} de l'entreprise importé${kind === "signature" ? "e" : ""} par la direction (cockpit).`, by });
        return reply.code(201).send(await companyView(request));
      } catch (error) {
        return sendCompanySettingsError(reply, error, "Company image upload failed.");
      }
    });
    app.delete("/api/company/images/:kind", decisionRouteOptions(), async (request, reply) => {
      const kind = sealKind(request.params.kind);
      if (!kind) {
        return reply.code(404).send({ error: "Image inconnue." });
      }
      const by = request.principal.userId ?? "direction";
      try {
        await companySettings.removeImage(kind);
        await auditSecurityEvent(repository, { type: "company_profile_changed", actorUserId: request.principal.userId, resourceType: "company", resourceId: companyId, metadata: { fields: [kind] } });
        await teamFeed.log({ agent: "administration", kind: "equipe", text: `${COMPANY_IMAGES[kind].label} de l'entreprise retiré${kind === "signature" ? "e" : ""} par la direction (cockpit).`, by });
        return await companyView(request);
      } catch (error) {
        return sendDomainError(reply, "Company image removal failed.", error);
      }
    });

    // The brand kit (src/company/brand-kit.js): everyone signed in reads it,
    // the direction sets it; the marketing agent and the CM follow it.
    const brandKitView = async (request) => ({
      kit: await brandKit.kit(),
      formats: BRAND_FORMATS,
      maxImages: MAX_BRAND_IMAGES,
      canDecide: seesConfidential(request)
    });
    app.get("/api/company/brand-kit", readRouteOptions(), async (request, reply) => {
      try {
        return await brandKitView(request);
      } catch (error) {
        return sendDomainError(reply, "Brand kit unavailable.", error);
      }
    });
    app.put("/api/company/brand-kit", decisionRouteOptions(), async (request, reply) => {
      const by = request.principal.userId ?? "direction";
      try {
        await brandKit.set(request.body, { by });
        await auditSecurityEvent(repository, { type: "company_profile_changed", actorUserId: request.principal.userId, resourceType: "company", resourceId: companyId, metadata: { fields: ["brandKit"] } });
        await teamFeed.log({ agent: "marketing", kind: "equipe", text: "Kit de marque modifié par la direction (cockpit) : le Marketing et le Community Manager le suivent dès maintenant.", by });
        return await brandKitView(request);
      } catch (error) {
        if (error instanceof BrandKitError) {
          return reply.code(400).send({ error: error.message, details: { code: error.code, field: error.field } });
        }
        return sendDomainError(reply, "Brand kit update failed.", error);
      }
    });

    app.delete("/api/company/logo", decisionRouteOptions(), async (request, reply) => {
      try {
        await companySettings.removeLogo();
        await auditSecurityEvent(repository, { type: "company_profile_changed", actorUserId: request.principal.userId, resourceType: "company", resourceId: companyId, metadata: { fields: ["logo"] } });
        return await companyView(request);
      } catch (error) {
        return sendDomainError(reply, "Company logo removal failed.", error);
      }
    });

    // --- Start of the company (company/onboarding.js) -------------------------
    // Everyone signed in reads where the start stands; the direction answers,
    // checks the steps done elsewhere and validates it. welcome: the same
    // questionnaire as Le Gérant asks it on the briefing, and the team he
    // recommends from the answers and from the company's own team.
    const onboardingView = async (request) => {
      const state = await onboarding.state();
      const settings = await companySettings.load();
      const team = await teamOverview();
      return {
        sections: sectionsFor(state.sector),
        answers: state.answers,
        progress: onboardingProgress(state, { missingForIssue: missingForIssue(), hasLogo: Boolean(settings.logo) || isPilotCompany(), hasPlans: Boolean(COMPANY.paymentPlans), pilot: isPilotCompany() }),
        welcome: welcomeConversation(state, { team, company: COMPANY.shortName || COMPANY.name }),
        updatedAt: state.updatedAt,
        canDecide: seesConfidential(request)
      };
    };
    const sendOnboardingError = (reply, error, fallback) => (error instanceof OnboardingError
      ? reply.code(400).send({ error: error.message, details: { code: error.code, field: error.field } })
      : sendDomainError(reply, fallback, error));
    app.get("/api/company/onboarding", readRouteOptions(), async (request, reply) => {
      try {
        return await onboardingView(request);
      } catch (error) {
        return sendDomainError(reply, "Onboarding unavailable.", error);
      }
    });
    app.put("/api/company/onboarding", decisionRouteOptions(), async (request, reply) => {
      const by = request.principal.userId ?? "direction";
      try {
        await onboarding.answer(request.body?.answers, { by });
        tellAgents(await onboarding.state());
        await auditSecurityEvent(repository, { type: "company_onboarding_answered", actorUserId: request.principal.userId, resourceType: "company", resourceId: companyId, metadata: { questions: Object.keys(request.body?.answers ?? {}) } });
        return await onboardingView(request);
      } catch (error) {
        return sendOnboardingError(reply, error, "Onboarding answers failed.");
      }
    });
    app.put("/api/company/onboarding/steps/:id", decisionRouteOptions(), async (request, reply) => {
      try {
        await onboarding.markStep(request.params.id, request.body?.done !== false, { by: request.principal.userId ?? "direction" });
        return await onboardingView(request);
      } catch (error) {
        return sendOnboardingError(reply, error, "Onboarding step failed.");
      }
    });
    app.post("/api/company/onboarding/complete", decisionRouteOptions(), async (request, reply) => {
      const by = request.principal.userId ?? "direction";
      try {
        const view = await onboardingView(request);
        await onboarding.complete(view.progress, { by });
        await auditSecurityEvent(repository, { type: "company_onboarding_completed", actorUserId: request.principal.userId, resourceType: "company", resourceId: companyId, metadata: {} });
        await teamFeed.log({ agent: "administration", kind: "equipe", text: "Démarrage de l'entreprise validé par la direction : le tableau de bord est ouvert.", by });
        return await onboardingView(request);
      } catch (error) {
        return sendOnboardingError(reply, error, "Onboarding completion failed.");
      }
    });

    // --- Capacity of the workshop (workshop-capacity.js) ----------------------
    // Everyone signed in reads the schedule; the direction sets the durations.
    const readCapacity = async (request) => {
      const orders = await workshop.book();
      await syncAnomalies(orders);
      const { settings, schedule } = await readSchedule(orders);
      // What an hour costs is the direction's: it tells the wages.
      const shown = seesConfidential(request) ? settings : { ...settings, hourlyCost: undefined };
      return { settings: shown, schedule, steps: capacityStepLabels(), route: workshopRoute(), canDecide: seesConfidential(request) };
    };
    app.get("/api/workshop-capacity", readRouteOptions(), async (request, reply) => {
      try {
        return await readCapacity(request);
      } catch (error) {
        return sendDomainError(reply, "Workshop capacity unavailable.", error);
      }
    });

    app.put("/api/workshop-capacity", decisionRouteOptions(), async (request, reply) => {
      const steps = request.body?.steps;
      try {
        await capacity.set(steps && typeof steps === "object" && !Array.isArray(steps) ? steps : {}, { by: request.principal.userId ?? "direction" });
        if (request.body && Object.hasOwn(request.body, "hourlyCost")) {
          await capacity.setHourlyCost(request.body.hourlyCost, { by: request.principal.userId ?? "direction" });
        }
        await teamFeed.log({ agent: "production", kind: "equipe", text: "Durées des étapes de l'atelier modifiées par la direction (cockpit).", by: request.principal.userId ?? "direction" });
        return await readCapacity(request);
      } catch (error) {
        if (error instanceof CapacityError) {
          return reply.code(400).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Workshop capacity unavailable.", error);
      }
    });

    // The route of the workshop as the company names it: the direction renames
    // a step or sets aside one its workshop does not go through.
    app.put("/api/workshop-route", decisionRouteOptions(), async (request, reply) => {
      const steps = request.body?.steps;
      try {
        const saved = await capacity.setRoute(steps && typeof steps === "object" && !Array.isArray(steps) ? steps : {}, { by: request.principal.userId ?? "direction" });
        applyWorkshopRoute(saved.route);
        await teamFeed.log({ agent: "production", kind: "equipe", text: "Étapes de l'atelier modifiées par la direction (cockpit) : noms ou étapes retirées.", by: request.principal.userId ?? "direction" });
        return await readCapacity(request);
      } catch (error) {
        if (error instanceof WorkshopError) {
          return reply.code(400).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Workshop route unavailable.", error);
      }
    });

    // --- Budgets: the direction's, read against the cash book (budget-book.js)
    // Everyone signed in reads them (a salary budget's amounts for the
    // direction only); the direction alone sets them.
    const readBudgets = async (request) => {
      const orders = await workshop.book();
      await syncAnomalies(orders);
      const [state, entries] = await Promise.all([budgets.state(), cashRecords.entries()]);
      return { status: budgetStatus(state, entries, orders, { today: clock(), confidential: seesConfidential(request) }), categories: BUDGET_CATEGORIES, canDecide: seesConfidential(request) };
    };
    app.get("/api/budgets", readRouteOptions(), async (request, reply) => {
      try {
        return await readBudgets(request);
      } catch (error) {
        return sendDomainError(reply, "Budgets unavailable.", error);
      }
    });

    app.put("/api/budgets", decisionRouteOptions(), async (request, reply) => {
      const body = request.body ?? {};
      const map = (value) => (value && typeof value === "object" && !Array.isArray(value) ? value : undefined);
      try {
        const by = request.principal.userId ?? "direction";
        await budgets.set({ monthly: map(body.monthly), orders: map(body.orders), cashFloor: body.cashFloor }, { by });
        await teamFeed.log({ agent: "finance", kind: "equipe", text: "Budgets modifiés par la direction (cockpit).", by });
        return await readBudgets(request);
      } catch (error) {
        if (error instanceof BudgetBookError) {
          return reply.code(400).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Budgets unavailable.", error);
      }
    });

    // --- Rapports: the direction's scheduled reports (periodic-reports.js) ---
    // The direction alone reads them, turns each kind on or off, and sees the
    // report of a period now without sending it.
    const readReports = async () => {
      const state = await reports.state();
      // The direction's numbers, shown by their last digits only.
      const owners = whatsAppSettings.ownerNumbers.map((number) => ({ number, label: `numéro finissant par ${number.slice(-4)}` }));
      return { settings: state.settings, options: state.options, sections: REPORT_SECTIONS, forms: REPORT_FORMS, hours: { first: REPORT_FIRST_HOUR, last: REPORT_LAST_HOUR }, owners, kinds: REPORT_KINDS, reports: (state.reports ?? []).slice(0, 60), whatsApp: whatsApp.configured };
    };
    app.get("/api/reports", decisionRouteOptions(), async (request, reply) => {
      try {
        return await readReports();
      } catch (error) {
        return sendDomainError(reply, "Reports unavailable.", error);
      }
    });

    app.put("/api/reports", decisionRouteOptions(), async (request, reply) => {
      try {
        const by = request.principal.userId ?? "direction";
        if (request.body?.settings) {
          await reports.setSettings(request.body.settings, { by });
        }
        if (request.body?.options) {
          await reports.setOptions(request.body.options, { by, ownerNumbers: whatsAppSettings.ownerNumbers });
        }
        await teamFeed.log({ agent: "director", kind: "equipe", text: "Rapports programmés modifiés par la direction (cockpit).", by });
        return await readReports();
      } catch (error) {
        if (error instanceof ReportError) {
          return reply.code(400).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Reports unavailable.", error);
      }
    });

    app.post("/api/reports/preview", decisionRouteOptions(), async (request, reply) => {
      const kind = String(request.body?.kind ?? "");
      if (!REPORT_KINDS[kind]) {
        return reply.code(400).send({ error: `Rapport inconnu : « ${kind} ».`, details: { code: "REPORT_KIND_UNKNOWN" } });
      }
      try {
        return { report: await periodicReport(kind) };
      } catch (error) {
        return sendDomainError(reply, "Reports unavailable.", error);
      }
    });

    // --- Stock: the register of the materials (src/agent/stock-book.js) -----
    // Everyone signed in reads it; it is kept by speaking to the Director, to
    // Achats or to Production. A material under its minimum is an alert in
    // Amélioration, read afresh here.
    app.get("/api/stock", readRouteOptions(), async (request, reply) => {
      try {
        await syncAnomalies(await workshop.book());
        return { overview: await stock.overview(), purchases: await stock.supplierOrders(), canDecide: seesConfidential(request) };
      } catch (error) {
        return sendDomainError(reply, "Stock register unavailable.", error);
      }
    });

    // A supplier order prepared by Achats engages the company: the direction
    // alone validates or refuses it (supplier-orders.js).
    app.post("/api/stock/supplier-orders/:number/decision", writeRouteOptions(), async (request, reply) => {
      if (!seesConfidential(request)) {
        await auditSecurityEvent(repository, { type: "authorization_denied", actorUserId: request.principal.userId, resourceType: "supplier_order", resourceId: String(request.params.number), metadata: { method: request.method } });
        return reply.code(403).send({ error: "Réservé à la direction : elle seule valide une commande fournisseur." });
      }
      if (!["valider", "refuser"].includes(request.body?.decision)) {
        return reply.code(400).send({ error: "decision must be valider or refuser." });
      }
      try {
        const by = request.principal.userId ?? "direction";
        const order = await stock.decideSupplierOrder(request.params.number, { approve: request.body.decision === "valider", reason: typeof request.body?.reason === "string" ? request.body.reason : "", by });
        await teamFeed.log({ agent: "purchasing", kind: "stock", text: `Commande fournisseur n° ${order.number} (${order.supplier}) ${order.status === "validee" ? "validée" : "refusée"} par la direction (cockpit).`, ref: `commande-fournisseur:${order.number}`, by });
        return { order };
      } catch (error) {
        if (error instanceof StockBookError) {
          return reply.code(error.code === "SUPPLIER_ORDER_NOT_FOUND" ? 404 : 400).send({ error: error.message, code: error.code });
        }
        throw error;
      }
    });

    // --- Abonnements: the client companies of the SaaS (subscription-book.js)
    // The direction of the selling company alone sees and changes them. An
    // invoice is issued through the same chain as any H-KIDS invoice: preview,
    // then generation under the number the direction saw.
    const subscriptionRefused = async (request, reply) => {
      if (!sellsSubscriptions) {
        reply.code(404).send({ error: "Ce cockpit ne vend pas d'abonnements." });
        return true;
      }
      if (!seesConfidential(request)) {
        await auditSecurityEvent(repository, { type: "authorization_denied", actorUserId: request.principal.userId, resourceType: "subscription", resourceId: String(request.params?.slug ?? ""), metadata: { method: request.method, code: "DIRECTION_ONLY" } });
        reply.code(403).send({ error: "Réservé à la direction : les abonnements sont confidentiels." });
        return true;
      }
      return false;
    };
    const sendSubscriptionError = (reply, error) => {
      if (error instanceof SubscriptionError) {
        return reply.code(/NOT_FOUND$/.test(error.code) ? 404 : error.code === "SUBSCRIPTION_CLIENT_EXISTS" || error.code === "SUBSCRIPTION_INVOICE_ISSUED" || error.code === "SUBSCRIPTION_ALREADY_PAID" ? 409 : 400).send({ error: error.message, details: { code: error.code } });
      }
      const normalized = normalizeDocumentError(error);
      if (normalized) {
        return reply.code(normalized.statusCode).send(normalized.body);
      }
      throw error;
    };
    const byOf = (request) => request.principal.userId ?? "direction";
    // The next number of the company's invoice series; never invented when the
    // series is unknown.
    const nextInvoiceNumber = async () => {
      const number = await hkidsDocuments.nextDocumentNumber("invoice");
      if (!number) {
        throw new SubscriptionError("Aucune facture connue dans ce cockpit : impossible de savoir quel numéro suit. Importez d'abord les factures déjà émises.", "SUBSCRIPTION_NO_INVOICE_NUMBER");
      }
      return number;
    };
    const bodyText = (request, name) => (typeof request.body?.[name] === "string" || typeof request.body?.[name] === "number" ? String(request.body[name]) : "");

    app.get("/api/saas", readRouteOptions(), async (request, reply) => {
      if (await subscriptionRefused(request, reply)) {
        return reply;
      }
      return { overview: await subscriptions.overview(), portalLinked: billingLink.configured, cardPayments: stripeSettings.complete ? { testMode: stripe.testMode } : null };
    });

    // The companies of the portal, now (also every six hours on its own).
    app.post("/api/saas/sync", writeRouteOptions(), async (request, reply) => {
      if (await subscriptionRefused(request, reply)) {
        return reply;
      }
      try {
        const result = await syncSubscriptions(byOf(request));
        await teamFeed.log({ agent: "finance", kind: "abonnement", text: `Abonnements suivis depuis le portail : ${result.companies} entreprise(s), ${result.changes.length} changement(s), ${result.prepared.length} facture(s) préparée(s).`, by: byOf(request) });
        return result;
      } catch (error) {
        if (error instanceof PortalBillingError) {
          return reply.code(502).send({ error: error.message, details: { code: error.code } });
        }
        return sendSubscriptionError(reply, error);
      }
    });

    // What an invoice prints of a client: its legal name, address, ICE, e-mail.
    app.post("/api/saas/clients/:slug/details", writeRouteOptions(), async (request, reply) => {
      if (await subscriptionRefused(request, reply)) {
        return reply;
      }
      try {
        const body = request.body && typeof request.body === "object" ? request.body : {};
        const client = await subscriptions.updateClient(request.params.slug, { name: body.name, address: body.address, ice: body.ice, email: body.email, priceHt: body.priceHt, by: byOf(request) });
        await subscriptions.prepareMonth(isoDay(clock()).slice(0, 7));
        return { client };
      } catch (error) {
        return sendSubscriptionError(reply, error);
      }
    });

    // An unpaid company past the time allowed: suspended on the portal (its
    // cockpit in reading only, its data kept) and here.
    app.post("/api/saas/clients/:slug/suspend", writeRouteOptions(), async (request, reply) => {
      if (await subscriptionRefused(request, reply)) {
        return reply;
      }
      try {
        const known = (await subscriptions.state()).clients.find((entry) => entry.slug === request.params.slug);
        if (known?.source === "portail") {
          await billingLink.setStatus(request.params.slug, "suspended", "impayé");
        }
        const client = await subscriptions.setStatus(request.params.slug, { status: "suspendu", reason: "impayé", by: byOf(request) });
        await teamFeed.log({ agent: "finance", kind: "abonnement", text: `Abonnement de ${client.name} suspendu pour impayé${known?.source === "portail" ? " (cockpit en lecture seule, par le portail)" : ""}.`, ref: `abonnement:${client.slug}`, by: byOf(request) });
        return { client };
      } catch (error) {
        if (error instanceof PortalBillingError) {
          return reply.code(502).send({ error: error.message, details: { code: error.code } });
        }
        return sendSubscriptionError(reply, error);
      }
    });

    app.post("/api/saas/clients", writeRouteOptions(), async (request, reply) => {
      if (await subscriptionRefused(request, reply)) {
        return reply;
      }
      try {
        const client = await subscriptions.addClient({
          slug: bodyText(request, "slug"), name: bodyText(request, "name"), address: bodyText(request, "address"), plan: bodyText(request, "plan"),
          priceHt: bodyText(request, "priceHt"), since: bodyText(request, "since"), ice: bodyText(request, "ice"), email: bodyText(request, "email"), by: byOf(request)
        });
        await teamFeed.log({ agent: "finance", kind: "abonnement", text: `Abonnement ${client.plan} ouvert pour ${client.name} (${client.priceHt} DH HT par mois).`, ref: `abonnement:${client.slug}`, by: byOf(request) });
        return reply.code(201).send({ client });
      } catch (error) {
        return sendSubscriptionError(reply, error);
      }
    });

    app.post("/api/saas/clients/:slug/plan", writeRouteOptions(), async (request, reply) => {
      if (await subscriptionRefused(request, reply)) {
        return reply;
      }
      try {
        const client = await subscriptions.changePlan(request.params.slug, { plan: bodyText(request, "plan"), priceHt: bodyText(request, "priceHt"), by: byOf(request) });
        await teamFeed.log({ agent: "finance", kind: "abonnement", text: `${client.name} passe à l'offre ${client.plan} (${client.priceHt} DH HT par mois).`, ref: `abonnement:${client.slug}`, by: byOf(request) });
        return { client };
      } catch (error) {
        return sendSubscriptionError(reply, error);
      }
    });

    // Monthly or annual, set by the selling company's direction.
    app.post("/api/saas/clients/:slug/cycle", writeRouteOptions(), async (request, reply) => {
      if (await subscriptionRefused(request, reply)) {
        return reply;
      }
      try {
        const client = await subscriptions.setCycle(request.params.slug, { cycle: bodyText(request, "cycle"), yearlyPriceHt: bodyText(request, "yearlyPriceHt"), by: byOf(request) });
        await teamFeed.log({ agent: "finance", kind: "abonnement", text: client.cycle === "annuel" ? `${client.name} passe en facturation annuelle (${client.yearlyPriceHt} DH HT par an).` : `${client.name} passe en facturation mensuelle.`, ref: `abonnement:${client.slug}`, by: byOf(request) });
        await subscriptions.prepareMonth(isoDay(clock()).slice(0, 7));
        return { client };
      } catch (error) {
        return sendSubscriptionError(reply, error);
      }
    });

    app.post("/api/saas/clients/:slug/status", writeRouteOptions(), async (request, reply) => {
      if (await subscriptionRefused(request, reply)) {
        return reply;
      }
      try {
        const client = await subscriptions.setStatus(request.params.slug, { status: bodyText(request, "status"), reason: bodyText(request, "reason"), by: byOf(request) });
        await teamFeed.log({ agent: "finance", kind: "abonnement", text: `Abonnement de ${client.name} : ${client.status}.`, ref: `abonnement:${client.slug}`, by: byOf(request) });
        return { client };
      } catch (error) {
        return sendSubscriptionError(reply, error);
      }
    });

    app.post("/api/saas/prepare", writeRouteOptions(), async (request, reply) => {
      if (await subscriptionRefused(request, reply)) {
        return reply;
      }
      try {
        return { prepared: await subscriptions.prepareMonth(isoDay(clock()).slice(0, 7)) };
      } catch (error) {
        return sendSubscriptionError(reply, error);
      }
    });

    // What the invoice will say, under the next number of H-KIDS' series.
    app.post("/api/saas/invoices/:slug/:period/preview", writeRouteOptions(), async (request, reply) => {
      if (await subscriptionRefused(request, reply)) {
        return reply;
      }
      try {
        const number = await nextInvoiceNumber();
        const input = await subscriptions.invoiceInput(request.params.slug, request.params.period, { number });
        const preview = await hkidsDocuments.preview(input);
        return { number, document: preview.document, notices: preview.notices };
      } catch (error) {
        return sendSubscriptionError(reply, error);
      }
    });

    // The direction confirmed the number it was shown; if another invoice took
    // it in between, nothing is issued and the preview is to be seen again.
    app.post("/api/saas/invoices/:slug/:period/issue", writeRouteOptions(), async (request, reply) => {
      if (await subscriptionRefused(request, reply)) {
        return reply;
      }
      try {
        const number = await nextInvoiceNumber();
        if (bodyText(request, "number") !== String(number)) {
          return reply.code(409).send({ error: `Le numéro a changé entre-temps : la facture prendrait le n° ${number}. Revoyez l'aperçu.`, details: { code: "SUBSCRIPTION_NUMBER_CHANGED", number } });
        }
        const input = await subscriptions.invoiceInput(request.params.slug, request.params.period, { number });
        const preview = await hkidsDocuments.preview(input);
        await hkidsDocuments.generate({ ...input, previewToken: preview.previewToken, userConfirmation: true }, { createdById: request.principal.userId });
        const invoice = await subscriptions.markIssued(request.params.slug, request.params.period, { number: String(number), date: isoDay(clock()), by: byOf(request) });
        await app.syncArchive();
        await teamFeed.log({ agent: "finance", kind: "abonnement", text: `Facture n° ${number} émise : abonnement de ${input.client.name}, ${input.items[0].designation}, ${invoice.totalTtc} DH TTC.`, ref: `facture:${number}`, by: byOf(request) });
        return reply.code(201).send({ invoice });
      } catch (error) {
        return sendSubscriptionError(reply, error);
      }
    });

    app.post("/api/saas/invoices/:slug/:period/paid", writeRouteOptions(), async (request, reply) => {
      if (await subscriptionRefused(request, reply)) {
        return reply;
      }
      try {
        const invoice = await subscriptions.markPaid(request.params.slug, request.params.period, { paidOn: bodyText(request, "paidOn"), note: bodyText(request, "note"), by: byOf(request) });
        await teamFeed.log({ agent: "finance", kind: "abonnement", text: `Facture n° ${invoice.number} payée (abonnement ${invoice.slug}, ${invoice.totalTtc} DH TTC).`, ref: `facture:${invoice.number}`, by: byOf(request) });
        return { invoice, portal: await afterInvoicePaid(invoice, byOf(request)) };
      } catch (error) {
        return sendSubscriptionError(reply, error);
      }
    });

    // The card payment page of an issued invoice (Stripe Checkout), its link
    // to send to the client; paid, Stripe tells /webhooks/stripe.
    app.post("/api/saas/invoices/:slug/:period/payment-link", writeRouteOptions(), async (request, reply) => {
      if (await subscriptionRefused(request, reply)) {
        return reply;
      }
      if (!stripe.configured || !stripeSettings.complete) {
        return reply.code(409).send({ error: `Le paiement par carte n'est pas configuré : ${stripeSettings.missing.join(" et ")} dans deploy/.env.`, details: { code: "STRIPE_NOT_CONFIGURED", missing: stripeSettings.missing } });
      }
      try {
        const state = await subscriptions.state();
        const invoice = state.invoices.find((entry) => entry.slug === request.params.slug && entry.period === request.params.period);
        const client = state.clients.find((entry) => entry.slug === request.params.slug);
        if (!invoice || !client) {
          return reply.code(404).send({ error: "Facture introuvable.", details: { code: "SUBSCRIPTION_INVOICE_NOT_FOUND" } });
        }
        if (invoice.status !== "emise") {
          return reply.code(409).send({ error: invoice.status === "payee" ? "Cette facture est déjà payée." : "Émettre la facture avant d'en faire payer le montant.", details: { code: "SUBSCRIPTION_NOT_UNPAID" } });
        }
        const back = (portalUrl ?? publicBaseUrl ?? "").replace(/\/+$/, "") || "https://example.invalid";
        const session = await stripe.checkoutForInvoice({
          amountTtc: invoice.totalTtc,
          description: `Facture H-KIDS n° ${invoice.number}, abonnement ${invoice.period}`,
          email: client.email,
          reference: `${invoice.slug}:${invoice.period}`,
          metadata: { slug: invoice.slug, period: invoice.period, invoice: invoice.number, ...(request.body?.saveCard === true ? { saveCard: "1" } : {}) },
          saveCard: request.body?.saveCard === true,
          successUrl: `${back}/#/accueil`,
          cancelUrl: `${back}/#/accueil`
        });
        const updated = await subscriptions.setPaymentLink(invoice.slug, invoice.period, { sessionId: session.id, url: session.url, by: byOf(request) });
        await teamFeed.log({ agent: "finance", kind: "abonnement", text: `Lien de paiement par carte fait pour la facture n° ${invoice.number} (${client.name}, ${invoice.totalTtc} DH TTC)${stripe.testMode ? ", en mode test" : ""}.`, ref: `facture:${invoice.number}`, by: byOf(request) });
        return { url: session.url, invoice: updated, testMode: stripe.testMode };
      } catch (error) {
        if (error instanceof StripeError) {
          return reply.code(502).send({ error: error.message, details: { code: error.code } });
        }
        return sendSubscriptionError(reply, error);
      }
    });

    // An issued invoice taken from the card its payer agreed to keep. The
    // direction asks for it, invoice by invoice: nothing is taken on its own.
    app.post("/api/saas/invoices/:slug/:period/charge-card", writeRouteOptions(), async (request, reply) => {
      if (await subscriptionRefused(request, reply)) {
        return reply;
      }
      if (!stripe.configured || !stripeSettings.complete || typeof stripe.chargeSavedCard !== "function") {
        return reply.code(409).send({ error: `Le paiement par carte n'est pas configuré : ${stripeSettings.missing.join(" et ")} dans deploy/.env.`, details: { code: "STRIPE_NOT_CONFIGURED", missing: stripeSettings.missing } });
      }
      try {
        const state = await subscriptions.state();
        const invoice = state.invoices.find((entry) => entry.slug === request.params.slug && entry.period === request.params.period);
        const client = state.clients.find((entry) => entry.slug === request.params.slug);
        if (!invoice || !client) {
          return reply.code(404).send({ error: "Facture introuvable.", details: { code: "SUBSCRIPTION_INVOICE_NOT_FOUND" } });
        }
        if (invoice.status !== "emise") {
          return reply.code(409).send({ error: invoice.status === "payee" ? "Cette facture est déjà payée." : "Émettre la facture avant d'en prélever le montant.", details: { code: invoice.status === "payee" ? "SUBSCRIPTION_ALREADY_PAID" : "SUBSCRIPTION_INVOICE_NOT_ISSUED" } });
        }
        if (!client.card?.customerId) {
          return reply.code(409).send({ error: "Cette entreprise n'a pas accepté que sa carte soit gardée : envoyez-lui un lien de paiement qui le propose.", details: { code: "SUBSCRIPTION_NO_SAVED_CARD" } });
        }
        const taken = await stripe.chargeSavedCard({
          customerId: client.card.customerId,
          amountTtc: invoice.totalTtc,
          description: `Facture H-KIDS n° ${invoice.number}, abonnement ${invoice.period}`,
          metadata: { slug: invoice.slug, period: invoice.period, invoice: invoice.number },
          idempotencyKey: `facture-${invoice.slug}-${invoice.period}-${invoice.number}`
        });
        if (taken.status !== "succeeded" || taken.amountReceived !== Math.round(Number(invoice.totalTtc) * 100)) {
          await teamFeed.log({ agent: "finance", kind: "abonnement", text: `La carte gardée de ${client.name} n'a pas payé la facture n° ${invoice.number} (Stripe : ${taken.status}). Elle reste à régler.`, ref: `facture:${invoice.number}`, by: byOf(request) });
          return reply.code(409).send({ error: `La carte n'a pas été débitée (Stripe : ${taken.status}). La facture reste à régler : envoyez un lien de paiement.`, details: { code: "STRIPE_CARD_NOT_CHARGED", status: taken.status } });
        }
        const paid = await subscriptions.markPaid(invoice.slug, invoice.period, { paidOn: isoDay(clock()).split("-").reverse().join("/"), note: `carte gardée, Stripe ${taken.id}`, by: byOf(request) });
        await teamFeed.log({ agent: "finance", kind: "abonnement", text: `Facture n° ${paid.number} payée par la carte gardée (${client.name}, ${paid.totalTtc} DH TTC).`, ref: `facture:${paid.number}`, by: byOf(request) });
        return { invoice: paid, portal: await afterInvoicePaid(paid, byOf(request)), testMode: stripe.testMode };
      } catch (error) {
        if (error instanceof StripeError) {
          return reply.code(502).send({ error: error.message, details: { code: error.code } });
        }
        return sendSubscriptionError(reply, error);
      }
    });

    // The card kept for a company, forgotten here (Stripe's copy is removed in Stripe).
    app.post("/api/saas/clients/:slug/forget-card", writeRouteOptions(), async (request, reply) => {
      if (await subscriptionRefused(request, reply)) {
        return reply;
      }
      try {
        return { client: await subscriptions.setCard(request.params.slug, { customerId: "", by: byOf(request) }) };
      } catch (error) {
        return sendSubscriptionError(reply, error);
      }
    });

    app.post("/api/saas/invoices/:slug/:period/reminder", writeRouteOptions(), async (request, reply) => {
      if (await subscriptionRefused(request, reply)) {
        return reply;
      }
      try {
        return { invoice: await subscriptions.noteReminder(request.params.slug, request.params.period, { step: bodyText(request, "step"), by: byOf(request) }) };
      } catch (error) {
        return sendSubscriptionError(reply, error);
      }
    });

    // --- WhatsApp Business: the company's number, in and out ---------------
    app.get("/api/whatsapp", readRouteOptions(), async () => ({
      configured: whatsApp.configured,
      missing: whatsAppSettings.missing,
      owners: whatsAppSettings.ownerNumbers.length,
      // Where Meta calls us ("Callback URL" in Meta's settings).
      callbackPath: "/webhooks/whatsapp",
      // Whether the account is linked to the application, as last asked; the
      // setting to fill when the cockpit cannot ask for it.
      accountLink: whatsAppAccountLink,
      accountMissing: whatsApp.configured && !whatsAppSettings.accountId ? "WHATSAPP_BUSINESS_ACCOUNT_ID" : null,
      // The company's numbers and their state; the template approved by Meta.
      lines: await whatsAppLines.list(),
      lineStatuses: LINE_STATUSES,
      template: whatsAppSettings.template?.name ?? null,
      ...(await (async () => {
        const messages = await whatsAppInbox.messages({ limit: 200 });
        const links = await whatsAppDossiers.of(messages.map((message) => message.id));
        const sheets = await clients.list().catch(() => []);
        const languages = {};
        for (const number of new Set(messages.map((message) => message.number))) {
          const sheet = sheets.find((entry) => entry.phone === number);
          const seen = sheet?.language || languageOfMessages(messages.filter((message) => message.number === number && message.direction === "in" && message.text).slice(0, 5).reverse().map((message) => message.text)) || sheet?.languageSeen || null;
          if (seen) {
            languages[number] = { language: seen, label: LANGUAGES[seen], chosen: Boolean(sheet?.language) };
          }
        }
        return { languages, languageLabels: LANGUAGES, messages: messages.map((message) => { const reading = readingOf(message, links[message.id]); return reading ? { ...message, reading } : message; }), links, contacts: await whatsAppContacts(messages.map((message) => message.number)) };
      })())
    }));

    // --- Which file each exchange belongs to (whatsapp-dossiers.js) ---------
    // Read by those who open the company's WhatsApp, as its conversations:
    // a client's sheet, an order, or what waits to be confirmed.
    app.get("/api/whatsapp/links", readRouteOptions(), async (request, reply) => {
      const query = request.query ?? {};
      let numbers = null;
      if (typeof query.client === "string" && query.client) {
        const sheet = await clients.get(query.client).catch(() => null);
        if (!sheet) {
          return reply.code(404).send({ error: "Fiche client introuvable." });
        }
        numbers = sheet.phone ? [sheet.phone] : [];
      }
      const dossiers = typeof query.dossiers === "string" && query.dossiers
        ? query.dossiers.split(",").slice(0, 20).map((pair) => pair.split(":")).filter(([type, number]) => DOSSIER_LABELS[type] && /^\d{1,6}$/.test(number ?? "")).map(([type, number]) => ({ type, number: String(Number(number)) }))
        : null;
      const links = await whatsAppDossiers.list({ numbers, dossiers, status: LINK_STATUSES[query.status] ? query.status : null, limit: Number(query.limit) || 100 });
      return { links: links.map((link) => { const reading = readingOf(link, link); return reading ? { ...link, reading } : link; }), contacts: await whatsAppContacts(links.map((link) => link.number)), statuses: LINK_STATUSES };
    });
    // A file a client sent, read as the conversations are. Only an image, a
    // PDF or a voice note opens in the browser; the others are downloaded.
    app.get("/api/whatsapp/pieces/:id", readRouteOptions(), async (request, reply) => {
      const found = await whatsAppDossiers.pieceOf(request.params.id);
      const bytes = found ? await whatsAppPieces.get(found.piece.id).catch(() => null) : null;
      if (!bytes) {
        return reply.code(404).send({ error: "Fichier introuvable : il a peut-être été supprimé au terme de la conservation." });
      }
      const inline = /^(image\/(jpeg|png|webp)|application\/pdf|audio\/|video\/)/.test(found.piece.mimeType);
      return reply
        .code(200)
        .header("content-type", found.piece.mimeType || "application/octet-stream")
        .header("content-disposition", `${inline ? "inline" : "attachment"}; filename="${found.piece.name.replace(/[^\w.\- ]/g, "_")}"`)
        .header("x-content-type-options", "nosniff")
        .header("cache-control", "private, no-store")
        .send(bytes);
    });
    app.post("/api/whatsapp/links/:id", writeRouteOptions(), async (request, reply) => {
      const action = String(request.body?.action ?? "");
      try {
        const result = await whatsAppDossiers.decide(request.params.id, { action, dossier: request.body?.dossier ?? null, by: request.principal.name ?? request.principal.userId ?? "direction" });
        await auditSecurityEvent(repository, {
          type: "whatsapp_link_changed",
          actorUserId: request.principal.userId ?? null,
          resourceType: "whatsapp_message",
          resourceId: request.params.id,
          metadata: { action, phone: result.link.number, before: result.before?.label ?? null, after: result.link.status === "detache" ? null : result.link.dossier?.label ?? null, messages: result.changed }
        });
        return { link: result.link, changed: result.changed };
      } catch (error) {
        if (error instanceof WhatsAppDossierError) {
          return reply.code(error.code === "WHATSAPP_LINK_NOT_FOUND" ? 404 : 400).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Rattachement : l'opération a échoué.", error);
      }
    });

    // --- The company's WhatsApp numbers (whatsapp-lines.js) -----------------
    // Added, suspended, taken back, disconnected, reconnected or made the main
    // one by the direction only, at once, each change written to the audit.
    const lineBy = (request) => request.principal.name ?? request.principal.userId ?? "direction";
    const lineError = (reply, error) => (error instanceof WhatsAppLineError
      ? reply.code(error.code === "WHATSAPP_LINE_NOT_FOUND" ? 404 : 400).send({ error: error.message, details: { code: error.code } })
      : sendDomainError(reply, "Numéro WhatsApp : l'opération a échoué.", error));
    const lineAudit = (request, action, line) => auditSecurityEvent(repository, { type: "whatsapp_line_changed", actorUserId: request.principal.userId, resourceType: "whatsapp_line", resourceId: line.id, metadata: { action, status: line.status, label: line.label } });
    app.post("/api/whatsapp/lines", decisionRouteOptions(), async (request, reply) => {
      try {
        const line = await whatsAppLines.add({ id: request.body?.id, label: request.body?.label }, { by: lineBy(request) });
        await lineAudit(request, "ajouter", line);
        return reply.code(201).send({ line, lines: await whatsAppLines.list() });
      } catch (error) {
        return lineError(reply, error);
      }
    });
    app.post("/api/whatsapp/lines/:id/move", decisionRouteOptions(), async (request, reply) => {
      try {
        const line = await whatsAppLines.move(request.params.id, String(request.body?.action ?? ""), { by: lineBy(request), reason: typeof request.body?.reason === "string" ? request.body.reason : "" });
        await lineAudit(request, request.body.action, line);
        await teamFeed.log({ agent: "director", kind: "whatsapp", text: `${line.label} : ${line.journal.at(-1).text}`, by: lineBy(request) }).catch(() => {});
        return reply.code(200).send({ line, lines: await whatsAppLines.list() });
      } catch (error) {
        return lineError(reply, error);
      }
    });
    app.post("/api/whatsapp/lines/:id/primary", decisionRouteOptions(), async (request, reply) => {
      try {
        const line = await whatsAppLines.makePrimary(request.params.id, { by: lineBy(request) });
        await lineAudit(request, "principal", line);
        return reply.code(200).send({ line, lines: await whatsAppLines.list() });
      } catch (error) {
        return lineError(reply, error);
      }
    });
    // What Meta says of the number: shown, never stored.
    app.get("/api/whatsapp/lines/:id/meta", decisionRouteOptions(), async (request, reply) => {
      if (!whatsAppClient) {
        return reply.code(503).send({ error: "L'API WhatsApp Business n'est pas configurée.", details: { code: "WHATSAPP_NOT_CONFIGURED" } });
      }
      try {
        const line = await whatsAppLines.lineOf(request.params.id);
        if (!line || line.id !== request.params.id) {
          return reply.code(404).send({ error: `Aucun numéro ${request.params.id} dans le cockpit.`, details: { code: "WHATSAPP_LINE_NOT_FOUND" } });
        }
        return reply.code(200).send({ meta: await whatsAppClient.describeLine(line.id) });
      } catch (error) {
        if (error instanceof WhatsAppCloudError) {
          return reply.code(WHATSAPP_STATUS[error.code] ?? 502).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Numéro WhatsApp : Meta n'a pas répondu.", error);
      }
    });

    // A message validated in the cockpit leaves from the company's number.
    // A message written and sent by a person in the cockpit: their click is
    // the validation; the journal keeps it as one of the validation centre.
    const writtenJournal = async (request, { type, result, metaId = null, line = null, error = null }) => {
      const field = (name) => (typeof request.body?.[name] === "string" ? request.body[name].trim() : "");
      await auditSecurityEvent(repository, { type, actorUserId: request.principal.userId ?? null, resourceType: "whatsapp", resourceId: field("to"), metadata: { recipient: field("recipient") || null, phone: field("to"), kind: field("kind") || "autre", origin: "cockpit (écrit par une personne)", instruction: null, prepared: null, sent: field("message"), validator: request.principal.name ?? request.principal.userId ?? null, permission: await permissionOf(request.principal, "whatsapp"), result, metaId, line, error } });
    };
    app.post("/api/whatsapp/send", writeRouteOptions(), async (request, reply) => {
      const field = (name) => (typeof request.body?.[name] === "string" ? request.body[name] : "");
      try {
        // line: the company's number the conversation is on, when it says.
        const sent = await whatsApp.send({ to: field("to"), text: field("message"), name: field("recipient"), kind: field("kind") || "autre", by: request.principal.name ?? request.principal.userId ?? "direction", line: field("line") || null });
        await writtenJournal(request, { type: "message_sent", result: sent?.status === "waiting" ? "en attente (fenêtre de 24 h)" : "envoye", metaId: sent?.metaId ?? null, line: sent?.line ?? null });
        return reply.code(201).send({ message: sent });
      } catch (error) {
        if (error instanceof WhatsAppCloudError) {
          await writtenJournal(request, { type: "message_send_failed", result: error.code === "WHATSAPP_SEND_UNSURE" ? "incertain" : "echec", error: error.message });
          return reply.code(WHATSAPP_STATUS[error.code] ?? 502).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "WhatsApp send failed.", error);
      }
    });

    // --- The validation centre: the messages the agents prepared ----------
    // Whoever reads the clients sees them. A person with the right to send
    // validates one, or several with the whole list before their eyes; the
    // right to modify lets them change, refuse or put one off.
    const sendDraftError = (reply, error) => (error instanceof MessageDraftError
      ? reply.code(error.statusCode).send({ error: error.message, details: { code: error.code } })
      : sendDomainError(reply, "Message à valider : l'opération a échoué.", error));
    const draftBy = (request) => request.principal.name ?? request.principal.userId ?? "direction";

    // « Valider »: the rights read again, taken once, then sent from the
    // company's number, or opened in WhatsApp when the number is not linked.
    const validateDraft = async (number, { message, phone, by, actor = null, permission = "" }) => {
      let draft = await messageDrafts.get(number);
      if (message !== undefined || phone !== undefined) {
        draft = await messageDrafts.edit(number, { message, phone }, { by });
      }
      const refused = await draftRefused(draft);
      if (refused) {
        return { ok: false, error: refused, code: "DRAFT_NOT_ALLOWED", statusCode: 409 };
      }
      if (draft.channel === "email") {
        return validateEmailDraft(draft, { by, actor, permission });
      }
      const claimed = await messageDrafts.claim(number, { by });
      if (!whatsApp.configured) {
        const opened = await messageDrafts.settle(number, { status: "ouvert", by, via: "WhatsApp du téléphone", actor, permission });
        await teamFeed.log({ agent: claimed.agent, kind: "validation", text: `Message n° ${claimed.number} pour ${claimed.recipient} validé et ouvert dans WhatsApp.`, by });
        return { ok: true, draft: opened, link: whatsAppLink(claimed.phone, claimed.message) };
      }
      try {
        const sent = await whatsApp.send({ to: claimed.phone, text: claimed.message, name: claimed.recipient, kind: claimed.kind, by });
        const waiting = sent?.status === "waiting";
        const settled = await messageDrafts.settle(number, { status: "envoye", by, via: waiting ? "part à sa réponse (fenêtre de 24 h)" : "numéro de l'entreprise", line: sent, actor, permission });
        await teamFeed.log({ agent: claimed.agent, kind: "validation", text: `Message n° ${claimed.number} pour ${claimed.recipient} validé et ${waiting ? "gardé jusqu'à sa réponse" : "envoyé"}.`, by });
        return { ok: true, draft: settled, waiting };
      } catch (error) {
        await messageDrafts.settle(number, { status: "echec", by, error: error.message, unsure: error?.code === "WHATSAPP_SEND_UNSURE", actor, permission });
        if (error instanceof WhatsAppCloudError) {
          return { ok: false, error: error.message, code: error.code, statusCode: WHATSAPP_STATUS[error.code] ?? 502 };
        }
        throw error;
      }
    };

    // An e-mail an agent prepared: its documents read from the register before
    // it is taken, sent from the company's address, recorded with the others.
    const validateEmailDraft = async (draft, { by, actor = null, permission = "" }) => {
      if (!mailer.configured) {
        return { ok: false, error: `L'e-mail n'est pas configuré : renseignez ${emailSettings.missing.join(", ") || "SMTP_HOST"} dans .env.`, code: "EMAIL_NOT_CONFIGURED", statusCode: 503 };
      }
      const entries = (draft.documents ?? []).length > 0 ? await archive.entries() : [];
      const attachments = [];
      for (const wanted of draft.documents ?? []) {
        const entry = entries.find((candidate) => candidate.type === wanted.type && String(candidate.number) === String(wanted.number));
        const found = entry ? await archive.pdf(entry.stem) : null;
        if (!found) {
          return { ok: false, error: `Le document ${wanted.number} à joindre n'est pas dans le registre, ou son PDF manque : modifiez l'e-mail ou refusez-le.`, code: "EMAIL_DOCUMENT_NOT_FOUND", statusCode: 409 };
        }
        attachments.push({ name: `${found.entry.typeLabel} ${found.entry.number}.pdf`, content: found.bytes, contentType: "application/pdf", label: `${found.entry.typeLabel} n° ${found.entry.number}`, quote: found.entry.type === "quote" ? found.entry.number : null });
      }
      const claimed = await messageDrafts.claim(draft.number, { by });
      const record = { to: claimed.email, recipient: claimed.recipient, subject: claimed.subject, text: claimed.message, documents: attachments.map((file) => file.label), kind: claimed.kind, by };
      try {
        const { messageId } = await mailer.send({ to: claimed.email, subject: claimed.subject, text: claimed.message, attachments });
        const sent = await emails.record({ ...record, status: "envoye", messageId });
        for (const quote of attachments.map((file) => file.quote).filter(Boolean)) {
          await followUps.markSent(quote, { channel: "email", by }).catch((error) => app.log.error(error));
          // A follow-up of the quote counts with it, as one sent on WhatsApp.
          if (claimed.kind === "relance_devis") {
            await followUps.record(quote, { channel: "email", note: `Relance envoyée par e-mail (n° ${claimed.number})`, by }).catch((error) => app.log.error(error));
          }
        }
        const settled = await messageDrafts.settle(draft.number, { status: "envoye", by, via: "adresse e-mail de l'entreprise", actor, permission });
        await teamFeed.log({ agent: claimed.agent, kind: "validation", text: `E-mail n° ${claimed.number} « ${claimed.subject} » pour ${claimed.recipient} validé et envoyé${sent.documents.length ? ` avec ${sent.documents.join(", ")}` : ""}.`, by });
        return { ok: true, draft: settled };
      } catch (error) {
        await emails.record({ ...record, status: "echec", error: error.message }).catch(() => {});
        await messageDrafts.settle(draft.number, { status: "echec", by, error: error.message, actor, permission });
        if (error instanceof EmailError) {
          return { ok: false, error: error.message, code: error.code, statusCode: error.code === "EMAIL_NOT_CONFIGURED" ? 503 : 502 };
        }
        throw error;
      }
    };

    app.get("/api/whatsapp/drafts", readRouteOptions(), async () => {
      const { waiting, settled, ...rest } = await messageDrafts.list();
      const sheets = await clients.list().catch(() => []);
      const withLanguage = (draft) => {
        const language = detectLanguage(draft.message);
        const sheet = draft.phone ? sheets.find((entry) => entry.phone === draft.phone) : null;
        const expected = sheet ? sheet.language || sheet.languageSeen || null : null;
        return {
          ...draft,
          language: language ? { code: language, label: LANGUAGES[language] } : null,
          clientLanguage: expected ? { code: expected, label: LANGUAGES[expected], chosen: Boolean(sheet.language) } : null,
          // « autre » cannot be checked against a client's language.
          languageMismatch: Boolean(language && expected && language !== expected && language !== "autre")
        };
      };
      return { ...rest, waiting: waiting.map(withLanguage), settled, configured: whatsApp.configured, emailConfigured: mailer.configured };
    });

    app.put("/api/whatsapp/drafts/:number", writeRouteOptions(), async (request, reply) => {
      const by = draftBy(request);
      const action = request.body?.action;
      try {
        if (action === "modifier") {
          return { draft: await messageDrafts.edit(request.params.number, { message: request.body?.message, phone: request.body?.phone, email: request.body?.email, subject: request.body?.subject }, { by }) };
        }
        if (action === "refuser") {
          const draft = await messageDrafts.refuse(request.params.number, { reason: request.body?.reason, by, actor: request.principal.userId ?? null });
          await teamFeed.log({ agent: draft.agent, kind: "validation", text: `Message n° ${draft.number} pour ${draft.recipient} refusé : il ne part pas.`, by });
          return { draft };
        }
        if (action === "reporter") {
          return { draft: await messageDrafts.postpone(request.params.number, { until: request.body?.until, by }) };
        }
        return reply.code(400).send({ error: "Action : modifier, refuser ou reporter.", details: { code: "DRAFT_ACTION" } });
      } catch (error) {
        return sendDraftError(reply, error);
      }
    });

    app.post("/api/whatsapp/drafts/:number/send", writeRouteOptions(), async (request, reply) => {
      try {
        const result = await validateDraft(request.params.number, { message: request.body?.message, phone: request.body?.phone, by: draftBy(request), actor: request.principal.userId ?? null, permission: await permissionOf(request.principal) });
        return result.ok
          ? reply.code(201).send({ draft: result.draft, link: result.link ?? null, waiting: result.waiting === true })
          : reply.code(result.statusCode).send({ error: result.error, details: { code: result.code } });
      } catch (error) {
        return sendDraftError(reply, error);
      }
    });

    // Level 3 (autonomy.js): a message an authorisation of the direction
    // covers leaves alone, in working hours, never under the general stop,
    // journaled with the authorisation it used. One that failed once, or
    // whose sending was unsure, waits for a person.
    app.decorate("sweepAutonomy", async () => {
      if ((!whatsApp.configured && !mailer.configured) || !workingHours(clock()) || await stoppedNow()) {
        return [];
      }
      const level = await autonomyLevel();
      if (level < 3) {
        return [];
      }
      const reachable = (entry) => (entry.channel === "email" ? mailer.configured && Boolean(entry.email) : whatsApp.configured && Boolean(entry.phone));
      const team = await teamNumbers();
      const hour = localHour(clock());
      const left = [];
      for (const draft of (await messageDrafts.list({ settled: 0 })).waiting.filter((entry) => entry.status === "a_valider" && !entry.unsure && !entry.lastError && reachable(entry))) {
        const { cover } = await autonomy.coverOf(draft, { level, hour, isTeam: (number) => team.has(number) });
        if (!cover) {
          continue;
        }
        const result = await validateDraft(draft.number, { by: "autonomie (niveau 3)", permission: `Autorisation n° ${cover.number} de la direction (niveau 3)` }).catch((error) => ({ ok: false, error: error.message }));
        if (result.ok) {
          await autonomy.used(cover.number);
          left.push(draft.number);
        }
      }
      return left;
    });

    // The levels of autonomy: read by whoever reads the cockpit, set by the
    // direction only.
    const autonomyView = async () => {
      const state = await autonomyState();
      return { ...state, levels: AUTONOMY_LEVELS, kinds: AUTHORISABLE_KINDS, channels: AUTONOMY_CHANNELS, recipients: RECIPIENT_SCOPES, agents: Object.fromEntries(SPECIALIST_IDS.map((id) => [id, SPECIALISTS[id].label])) };
    };
    const sendAutonomyError = (reply, error) => (error instanceof AutonomyError ? reply.code(error.code === "AUTONOMY_UNKNOWN" ? 404 : 400).send({ error: error.message, details: { code: error.code } }) : sendDomainError(reply, "Autonomie : l'enregistrement a échoué.", error));
    const directionDecides = async (request, reply) => {
      if (seesConfidential(request)) {
        return true;
      }
      reply.code(403).send({ error: "Réservé à la direction : l'autonomie dit ce qui part sans validation." });
      return false;
    };
    app.get("/api/autonomy", readRouteOptions(), async () => autonomyView());
    app.put("/api/autonomy", decisionRouteOptions(), async (request, reply) => {
      if (!(await directionDecides(request, reply))) {
        return reply;
      }
      try {
        await autonomy.setLevel(request.body?.level, { by: request.principal.name ?? request.principal.userId ?? "direction", team: request.body?.team ?? null });
        await auditSecurityEvent(repository, { type: "autonomy_level_set", actorUserId: request.principal.userId, resourceType: "autonomy", resourceId: "level", metadata: { level: Number(request.body?.level) } });
        return autonomyView();
      } catch (error) {
        return sendAutonomyError(reply, error);
      }
    });
    app.post("/api/autonomy/authorisations", decisionRouteOptions(), async (request, reply) => {
      if (!(await directionDecides(request, reply))) {
        return reply;
      }
      try {
        const entry = await autonomy.authorise(request.body ?? {}, { by: request.principal.name ?? request.principal.userId ?? "direction", agents: SPECIALIST_IDS });
        await auditSecurityEvent(repository, { type: "autonomy_authorised", actorUserId: request.principal.userId, resourceType: "autonomy", resourceId: String(entry.number), metadata: { agent: entry.agent, channels: entry.channels, kinds: entry.kinds, recipients: entry.recipients, perDay: entry.perDay, until: entry.until, maxAmount: entry.maxAmount } });
        return reply.code(201).send(await autonomyView());
      } catch (error) {
        return sendAutonomyError(reply, error);
      }
    });
    app.delete("/api/autonomy/authorisations/:number", decisionRouteOptions(), async (request, reply) => {
      if (!(await directionDecides(request, reply))) {
        return reply;
      }
      try {
        await autonomy.revoke(request.params.number, { by: request.principal.name ?? request.principal.userId ?? "direction" });
        await auditSecurityEvent(repository, { type: "autonomy_revoked", actorUserId: request.principal.userId, resourceType: "autonomy", resourceId: String(request.params.number), metadata: {} });
        return autonomyView();
      } catch (error) {
        return sendAutonomyError(reply, error);
      }
    });

    // Several at once: each is validated as if alone, and the answer says
    // what became of each. Only from the company's number.
    app.post("/api/whatsapp/drafts/send", writeRouteOptions(), async (request, reply) => {
      const numbers = Array.isArray(request.body?.numbers) ? [...new Set(request.body.numbers.map(Number).filter(Number.isInteger))].slice(0, 30) : [];
      if (numbers.length === 0) {
        return reply.code(400).send({ error: "Choisissez les messages à valider.", details: { code: "DRAFT_NONE" } });
      }
      if (!whatsApp.configured) {
        return reply.code(503).send({ error: "La validation groupée envoie depuis le numéro WhatsApp de l'entreprise, qui n'est pas branché : validez-les un par un.", details: { code: "WHATSAPP_NOT_CONFIGURED" } });
      }
      const by = draftBy(request);
      const permission = `${await permissionOf(request.principal)} (validation groupée)`;
      const results = [];
      for (const number of numbers) {
        try {
          const result = await validateDraft(number, { by, actor: request.principal.userId ?? null, permission });
          results.push(result.ok ? { number, ok: true, waiting: result.waiting === true } : { number, ok: false, error: result.error });
        } catch (error) {
          results.push({ number, ok: false, error: error.message });
        }
      }
      return { results };
    });

    // --- E-mail: the company's address, out -------------------------------
    app.get("/api/email", readRouteOptions(), async () => ({
      configured: mailer.configured,
      missing: emailMailer ? [] : emailSettings.missing,
      from: mailer.configured ? mailer.from : null,
      company: COMPANY.name,
      messages: await emails.messages({ limit: 100 })
    }));

    // A message read and sent from the cockpit: the click is the validation.
    // The documents are joined as the PDFs of the register (documents: stems).
    app.post("/api/email/send", writeRouteOptions(), async (request, reply) => {
      const field = (name, max) => (typeof request.body?.[name] === "string" ? request.body[name].trim().slice(0, max) : "");
      const to = field("to", 254);
      const subject = field("subject", 200);
      const text = field("message", 20_000);
      const stems = Array.isArray(request.body?.documents) ? [...new Set(request.body.documents.filter((stem) => typeof stem === "string"))] : [];
      const by = request.principal.name ?? request.principal.userId ?? "direction";
      if (!mailer.configured) {
        return reply.code(503).send({ error: `L'e-mail n'est pas configuré : renseignez ${emailSettings.missing.join(", ") || "SMTP_HOST"} dans .env.`, details: { code: "EMAIL_NOT_CONFIGURED" } });
      }
      if (!isEmailAddress(to)) {
        return reply.code(400).send({ error: "Adresse e-mail du destinataire illisible.", details: { code: "EMAIL_ADDRESS_INVALID" } });
      }
      if (!subject || !text) {
        return reply.code(400).send({ error: "Un objet et un message sont nécessaires.", details: { code: "EMAIL_EMPTY" } });
      }
      if (stems.length > MAX_ATTACHMENTS) {
        return reply.code(400).send({ error: `${MAX_ATTACHMENTS} documents au plus par e-mail.`, details: { code: "EMAIL_TOO_MANY_ATTACHMENTS" } });
      }
      const attachments = [];
      for (const stem of stems) {
        const found = await archive.pdf(stem);
        if (!found) {
          return reply.code(404).send({ error: "Un des documents n'est pas dans le registre, ou son PDF manque.", details: { code: "EMAIL_DOCUMENT_NOT_FOUND" } });
        }
        attachments.push({ name: `${found.entry.typeLabel} ${found.entry.number}.pdf`, content: found.bytes, contentType: "application/pdf", label: `${found.entry.typeLabel} n° ${found.entry.number}`, quote: found.entry.type === "quote" ? found.entry.number : null });
      }
      const recipient = field("recipient", 120);
      const record = { to, recipient, subject, text, documents: attachments.map((file) => file.label), kind: field("kind", 40) || "autre", by };
      try {
        const { messageId } = await mailer.send({ to, subject, text, attachments });
        const sent = await emails.record({ ...record, status: "envoye", messageId });
        // A quote that left by e-mail is in the client's hands.
        for (const number of attachments.map((file) => file.quote).filter(Boolean)) {
          await followUps.markSent(number, { channel: "email", by }).catch((error) => app.log.error(error));
        }
        await auditSecurityEvent(repository, { type: "email_sent", actorUserId: request.principal.userId ?? null, resourceType: "email", resourceId: String(sent.number), metadata: { documents: sent.documents.length } });
        await teamFeed.log({ agent: "commercial", kind: "document", text: `E-mail « ${subject} » envoyé à ${recipient || to}${sent.documents.length ? ` avec ${sent.documents.join(", ")}` : ""}.`, by });
        return reply.code(201).send({ message: sent });
      } catch (error) {
        if (error instanceof EmailError) {
          await emails.record({ ...record, status: "echec", error: error.message });
          return reply.code(["EMAIL_ADDRESS_INVALID", "EMAIL_TOO_MANY_ATTACHMENTS"].includes(error.code) ? 400 : error.code === "EMAIL_NOT_CONFIGURED" ? 503 : 502).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "E-mail send failed.", error);
      }
    });

    // --- E-mail: the company's address, in -------------------------------
    // The e-mails received, newest first; « nouveau » until dealt with.
    app.get("/api/email/inbox", readRouteOptions(), async (request) => {
      const status = ["nouveau", "traite"].includes(request.query?.status) ? request.query.status : null;
      return {
        configured: Boolean(emailPoller && imapReader.configured),
        missing: imapReader?.configured ? [] : imapSettings.missing,
        mailbox: imapReader?.configured ? imapSettings.mailbox : null,
        pollMinutes: imapSettings.pollMinutes,
        counts: await receivedEmails.counts(),
        messages: await receivedEmails.list({ limit: 100, status })
      };
    });
    // An attachment, always as a file to save: never shown in the cockpit's
    // page, whatever its type says.
    app.get("/api/email/inbox/:number/attachments/:index", readRouteOptions(), async (request, reply) => {
      const found = await receivedEmails.attachment(request.params.number, request.params.index);
      if (!found) {
        return reply.code(404).send({ error: "Pièce jointe introuvable.", details: { code: "EMAIL_ATTACHMENT_NOT_FOUND" } });
      }
      const name = found.name.replace(/[^\w .()-]+/g, "_").slice(0, 120) || "piece-jointe";
      return reply
        .header("Content-Type", "application/octet-stream")
        .header("Content-Disposition", `attachment; filename="${name.replace(/"/g, "")}"; filename*=UTF-8''${encodeURIComponent(found.name)}`)
        .header("X-Content-Type-Options", "nosniff")
        .send(found.bytes);
    });
    app.post("/api/email/inbox/:number/status", writeRouteOptions(), async (request, reply) => {
      const by = request.principal.name ?? request.principal.userId ?? "direction";
      try {
        const entry = await receivedEmails.setStatus(request.params.number, request.body?.status, { by });
        if (!entry) {
          return reply.code(404).send({ error: "E-mail introuvable.", details: { code: "EMAIL_NOT_FOUND" } });
        }
        return { message: entry };
      } catch (error) {
        if (error.code === "EMAIL_STATUS_INVALID") {
          return reply.code(400).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "E-mail status failed.", error);
      }
    });
    // Read the mailbox now, without waiting for the next round.
    app.post("/api/email/inbox/check", writeRouteOptions(), async (_request, reply) => {
      if (!emailPoller || !imapReader.configured) {
        return reply.code(503).send({ error: `La boîte de réception n'est pas configurée : renseignez ${imapSettings.missing.join(", ") || "IMAP_HOST"} dans .env.`, details: { code: "IMAP_NOT_CONFIGURED" } });
      }
      try {
        const { read, added } = await emailPoller.check();
        return { read, added, counts: await receivedEmails.counts() };
      } catch (error) {
        if (error instanceof EmailError) {
          return reply.code(502).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Mailbox check failed.", error);
      }
    });

    // Meta's webhook. Outside /api: Meta presents no bearer token. The
    // subscription is checked with the verify token, each call with the
    // signature made from the app secret over the raw body.
    app.get("/webhooks/whatsapp", async (request, reply) => {
      const query = request.query ?? {};
      if (!whatsApp.configured || query["hub.mode"] !== "subscribe" || !sameSecret(query["hub.verify_token"], whatsAppSettings.verifyToken)) {
        return reply.code(403).send({ error: "Forbidden." });
      }
      return reply.code(200).type("text/plain").send(String(query["hub.challenge"] ?? ""));
    });

    app.register(async (scope) => {
      scope.addContentTypeParser("application/json", { parseAs: "buffer" }, (_request, body, done) => done(null, body));
      scope.post("/webhooks/whatsapp", async (request, reply) => {
        if (!whatsApp.configured) {
          return reply.code(404).send({ error: "Not found." });
        }
        const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.from("");
        if (!verifyWebhookSignature(raw, request.headers["x-hub-signature-256"], whatsAppSettings.appSecret)) {
          await auditSecurityEvent(repository, { type: "authentication_failed", resourceType: "endpoint", resourceId: "/webhooks/whatsapp", metadata: { method: "POST", code: "WHATSAPP_SIGNATURE_INVALID" } });
          return reply.code(401).send({ error: "Invalid signature." });
        }
        let body;
        try {
          body = JSON.parse(raw.toString("utf8"));
        } catch {
          return reply.code(400).send({ error: "Invalid JSON." });
        }
        // Meta is answered at once; the Director may take a while to reply.
        whatsApp.receive(body).catch((error) => app.log.error(error));
        return reply.code(200).send({ ok: true });
      });
    });

    // --- Stripe: the card payments of the subscription invoices -------------
    // A Checkout page paid: Stripe signs the event; the invoice it names is
    // marked paid, once, and the company of the portal is active again.
    app.register(async (scope) => {
      scope.addContentTypeParser("application/json", { parseAs: "buffer" }, (_request, body, done) => done(null, body));
      scope.post("/webhooks/stripe", async (request, reply) => {
        if (!stripeSettings.complete) {
          return reply.code(404).send({ error: "Not found." });
        }
        const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.from("");
        if (!verifyStripeSignature(raw, request.headers["stripe-signature"], stripeSettings.webhookSecret, { now: clock() })) {
          await auditSecurityEvent(repository, { type: "authentication_failed", resourceType: "endpoint", resourceId: "/webhooks/stripe", metadata: { method: "POST", code: "STRIPE_SIGNATURE_INVALID" } });
          return reply.code(400).send({ error: "Invalid signature." });
        }
        let event;
        try {
          event = JSON.parse(raw.toString("utf8"));
        } catch {
          return reply.code(400).send({ error: "Invalid JSON." });
        }
        const session = event?.data?.object ?? {};
        if (event?.type !== "checkout.session.completed" || session.payment_status !== "paid") {
          return reply.code(200).send({ ok: true, ignored: event?.type ?? "unknown" });
        }
        const slug = String(session.metadata?.slug ?? "");
        const period = String(session.metadata?.period ?? "");
        const state = await subscriptions.state();
        const invoice = state.invoices.find((entry) => entry.slug === slug && entry.period === period);
        if (!invoice || invoice.status === "payee") {
          return reply.code(200).send({ ok: true, already: Boolean(invoice) });
        }
        if (invoice.paymentLink?.sessionId && invoice.paymentLink.sessionId !== session.id) {
          return reply.code(200).send({ ok: true, ignored: "another session" });
        }
        if (Math.round(Number(invoice.totalTtc) * 100) !== Number(session.amount_total)) {
          await teamFeed.log({ agent: "finance", kind: "abonnement", text: `Paiement par carte reçu pour la facture n° ${invoice.number}, mais d'un autre montant (${Number(session.amount_total) / 100} au lieu de ${invoice.totalTtc}) : à vérifier dans Stripe, la facture reste impayée.`, ref: `facture:${invoice.number}`, by: "stripe" });
          return reply.code(200).send({ ok: true, mismatch: true });
        }
        const paid = await subscriptions.markPaid(slug, period, { paidOn: isoDay(clock()).split("-").reverse().join("/"), note: `carte, Stripe ${session.payment_intent ?? session.id}`, by: "stripe" });
        // Its payer agreed, on that page, that the card be kept.
        if (session.metadata?.saveCard === "1" && typeof session.customer === "string") {
          await subscriptions.setCard(slug, { customerId: session.customer, by: "stripe" }).catch(() => {});
        }
        await teamFeed.log({ agent: "finance", kind: "abonnement", text: `Facture n° ${paid.number} payée par carte (abonnement ${paid.slug}, ${paid.totalTtc} DH TTC).`, ref: `facture:${paid.number}`, by: "stripe" });
        await afterInvoicePaid(paid, "stripe");
        return reply.code(200).send({ ok: true, paid: paid.number });
      });
    });

    // --- Instagram and Facebook: the Page and the account, in and out -------
    app.get("/api/social", readRouteOptions(), async () => ({
      ...social.status(),
      // Where Meta calls us ("Callback URL" in the app's Webhooks settings).
      callbackPath: "/webhooks/meta",
      items: await social.inbox({ limit: 100 }),
      replies: await social.replies({ limit: 100 }),
      prospects: await social.prospects({ limit: 200 })
    }));

    // « Modifier » a reply before deciding it: the new text waits as its own
    // validation, the old one closed as replaced and journaled.
    app.post("/api/social/replies/:approvalId/revise", decisionRouteOptions(), async (request, reply) => {
      const by = request.principal.name ?? request.principal.userId ?? "direction";
      try {
        const before = await repository.getApproval(request.params.approvalId);
        const revised = await social.reviseReply(request.params.approvalId, { text: request.body?.text, by });
        if (!revised.unchanged) {
          const closed = await repository.getApproval(request.params.approvalId);
          await socialReplyJournal(closed ?? before, { reply: await social.replies({ limit: 1000 }).then((list) => list.find((entry) => entry.id === before.metadata.socialReplyId)) }, { actor: request.principal.userId ?? null });
          await teamFeed.log({ agent: "community_manager", kind: "reseaux", text: `Réponse modifiée par ${by} avant validation : elle attend sa validation.`, by }).catch(() => {});
        }
        return reply.code(revised.unchanged ? 200 : 201).send({ approval: revised.approval, reply: revised.reply, unchanged: revised.unchanged === true });
      } catch (error) {
        if (error instanceof SocialServiceError) {
          const status = error.code === "SOCIAL_REPLY_NOT_FOUND" ? 404 : error.code === "SOCIAL_REPLY_DECIDED" ? 409 : 400;
          return reply.code(status).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "La réponse n'a pas pu être modifiée.", error);
      }
    });

    // The Page subscribed again on demand, by the direction (after a new token).
    app.post("/api/social/subscribe", decisionRouteOptions(), async (request, reply) => {
      const result = await app.subscribeSocialPage();
      if (!result) {
        return reply.code(409).send({ error: "Les réseaux ne sont pas branchés : il manque des réglages Meta.", details: { missing: social.status().manquant } });
      }
      return reply.code(result.ok ? 200 : 502).send({ abonnementPage: result });
    });

    // Meta's webhook for the Page (messages, feed) and the Instagram account
    // (messages, comments), checked as the WhatsApp one is.
    app.get("/webhooks/meta", async (request, reply) => {
      const query = request.query ?? {};
      if (!socialSettings.configured || query["hub.mode"] !== "subscribe" || !sameSecret(query["hub.verify_token"], socialSettings.verifyToken)) {
        return reply.code(403).send({ error: "Forbidden." });
      }
      return reply.code(200).type("text/plain").send(String(query["hub.challenge"] ?? ""));
    });

    app.register(async (scope) => {
      scope.addContentTypeParser("application/json", { parseAs: "buffer" }, (_request, body, done) => done(null, body));
      scope.post("/webhooks/meta", async (request, reply) => {
        if (!socialSettings.configured) {
          return reply.code(404).send({ error: "Not found." });
        }
        const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.from("");
        if (!verifyWebhookSignature(raw, request.headers["x-hub-signature-256"], socialSettings.appSecret)) {
          await auditSecurityEvent(repository, { type: "authentication_failed", resourceType: "endpoint", resourceId: "/webhooks/meta", metadata: { method: "POST", code: "META_SIGNATURE_INVALID" } });
          return reply.code(401).send({ error: "Invalid signature." });
        }
        let body;
        try {
          body = JSON.parse(raw.toString("utf8"));
        } catch {
          return reply.code(400).send({ error: "Invalid JSON." });
        }
        // Not kept: Meta is told so, and sends it again.
        try {
          await social.receive(body);
        } catch (error) {
          app.log.error(error);
          return reply.code(503).send({ error: "Not stored." });
        }
        return reply.code(200).send({ ok: true });
      });
    });

    // What the client's page reads. Public: the token is the only key, and an
    // unknown link and a link switched off answer alike.
    app.get("/api/public/suivi/:token", async (request, reply) => {
      const view = await workshop.clientView(request.params.token);
      clientPageHeaders(reply);
      return view ? reply.send(view) : reply.code(404).send({ error: "Ce lien de suivi n'existe pas ou n'est plus actif." });
    });

    app.get("/api/public/suivi/:token/photos/:id", async (request, reply) => {
      const photo = await workshop.clientPhoto(request.params.token, request.params.id);
      clientPageHeaders(reply);
      return photo
        ? reply.type(photo.format === "png" ? "image/png" : "image/jpeg").send(photo.bytes)
        : reply.code(404).send({ error: "Photo introuvable." });
    });

    app.get("/api/public/suivi/:token/documents/:type/:number", async (request, reply) => {
      const file = await workshop.clientDocument(request.params.token, request.params.type, request.params.number);
      clientPageHeaders(reply);
      return file
        ? reply.type("application/pdf").header("Content-Disposition", `inline; filename="${basenameForHeader(file.name)}"`).send(file.bytes)
        : reply.code(404).send({ error: "Document introuvable." });
    });

    // The client signs a delivery note of their sale on their link: their
    // name and the signature they drew. Limited like a sign-in, since whoever
    // holds the link may try; the direction is told at once.
    app.post("/api/public/suivi/:token/documents/delivery_note/:number/signature", { config: { login: true }, bodyLimit: Math.max(securityConfig.bodyLimitBytes, SIGNATURE_BODY_LIMIT_BYTES) }, async (request, reply) => {
      clientPageHeaders(reply);
      try {
        const signed = await workshop.signDeliveryNote(request.params.token, request.params.number, {
          name: request.body?.name,
          signature: request.body?.signature,
          reserves: typeof request.body?.reserves === "string" ? request.body.reserves : "",
          ip: request.ip,
          userAgent: request.headers["user-agent"]
        });
        const reserves = signed.signature.reserves ?? "";
        const line = `BC ${signed.order.number} (${signed.order.client}) — bon de livraison n° ${signed.signature.number} signé en ligne par ${signed.signature.name}${reserves ? `, AVEC RÉSERVES : « ${reserves.replace(/\n/g, " ; ").slice(0, 300)}${reserves.length > 300 ? "…" : ""} »` : "."}`;
        await teamFeed.log({ agent: reserves ? "after_sales" : "commercial", kind: "document", text: line, ref: `bc:${signed.order.number}`, by: "client" });
        whatsApp.tellDirection(line).catch((error) => app.log.error(error));
        if (reserves) {
          // The réserve is the SAV's anomaly from now on, not at the next sweep.
          await syncAnomalies(await workshop.book()).catch((error) => app.log.error(error));
        }
        automate("bl_signe", { numero: String(signed.signature.number), commande: String(signed.order.number), client: signed.order.client ?? "", signataire: signed.signature.name ?? "" });
        return reply.code(201).send({ signature: { number: signed.signature.number, name: signed.signature.name, signedAt: signed.signature.signedAt, reserves } });
      } catch (error) {
        if (error instanceof WorkshopError) {
          const statusCode = error.code === "WORKSHOP_DOCUMENT_NOT_FOUND" ? 404 : error.code === "WORKSHOP_ALREADY_SIGNED" ? 409 : 400;
          return reply.code(statusCode).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Signature failed.", error);
      }
    });

    app.get("/api/public/suivi/:token/documents/delivery_note/:number/signed", async (request, reply) => {
      const file = await workshop.clientSignedDocument(request.params.token, request.params.number);
      clientPageHeaders(reply);
      return file
        ? reply.type("application/pdf").header("Content-Disposition", `inline; filename="${basenameForHeader(file.name)}"`).send(file.bytes)
        : reply.code(404).send({ error: "Document introuvable." });
    });

    // Photos and documents travel with the message: up to four of each, a
    // photo shrunk by the cockpit, a document up to 5 MB, base64 included.
    // Who is signed in, so the cockpit can show the name and check that a token
    // kept from an earlier visit still works.
    app.get("/api/auth/me", readRouteOptions(), async (request) => ({
      user: { name: request.principal.name, role: request.principal.role },
      demo: securityConfig.demoModeEnabled,
      mustChangePassword: request.principal.mustChangePassword === true,
      mustEnableTwoFactor: await mustEnableTwoFactor(request.principal),
      // What the person's company role opens: the page shows only that.
      rights: rightsSummary(await rightsOfPrincipal(request.principal)),
      language: teamLanguage,
      priceMode: priceMode(),
      portalUrl
    }));

    // --- The rights matrix (rights.js) -----------------------------------------
    // The owner and the administrators read and adjust what each other role
    // may do; their own roles keep everything.
    const rightsView = async () => ({
      matrix: await rights.matrix(),
      roles: COMPANY_ROLE_LABELS,
      adjustable: ADJUSTABLE_ROLES,
      modules: RIGHT_MODULES,
      actions: RIGHT_ACTIONS,
      agents: RIGHT_AGENTS,
      scopes: RIGHT_SCOPES,
      services: (await rights.state()).services ?? [],
      people: (await rights.state()).people ?? [],
      updatedAt: (await rights.state()).updatedAt ?? null
    });
    app.get("/api/rights", decisionRouteOptions(), async (_request, reply) => {
      try {
        return await rightsView();
      } catch (error) {
        return sendDomainError(reply, "Rights unavailable.", error);
      }
    });
    // The company's services, for the scope « son équipe ou service ».
    app.put("/api/rights/services", decisionRouteOptions(), async (request, reply) => {
      try {
        await rights.setServices(request.body?.services, { by: request.principal.userId ?? "direction" });
        await auditSecurityEvent(repository, { type: "rights_changed", actorUserId: request.principal.userId, resourceType: "company", resourceId: companyId, metadata: { services: true } });
        return await rightsView();
      } catch (error) {
        if (error instanceof RightsError) {
          return reply.code(400).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Services update failed.", error);
      }
    });
    // The exceptions by person, above their role (cahier des charges WhatsApp,
    // section 5): set by the owner and the administrators here only.
    app.put("/api/rights/people", decisionRouteOptions(), async (request, reply) => {
      try {
        await rights.setExceptions(request.body?.people, { by: request.principal.userId ?? "direction" });
        const people = (await rights.state()).people ?? [];
        await auditSecurityEvent(repository, { type: "rights_changed", actorUserId: request.principal.userId, resourceType: "company", resourceId: companyId, metadata: { exceptions: people.map((entry) => entry.person) } });
        return await rightsView();
      } catch (error) {
        if (error instanceof RightsError) {
          return reply.code(400).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Exceptions update failed.", error);
      }
    });
    app.put("/api/rights", decisionRouteOptions(), async (request, reply) => {
      try {
        const roles = request.body?.roles && typeof request.body.roles === "object" ? request.body.roles : {};
        await rights.set(roles, { by: request.principal.userId ?? "direction" });
        await auditSecurityEvent(repository, { type: "rights_changed", actorUserId: request.principal.userId, resourceType: "company", resourceId: companyId, metadata: { roles: Object.keys(roles) } });
        return await rightsView();
      } catch (error) {
        if (error instanceof RightsError) {
          return reply.code(400).send({ error: error.message, details: { code: error.code } });
        }
        return sendDomainError(reply, "Rights update failed.", error);
      }
    });

    // Two-step sign-in, turned on and off by each person for their own account.
    // Setting it up shows a QR code to scan; it is on only once a code from the
    // app has been typed back, and the ten recovery codes are shown that once.
    app.get("/api/auth/two-factor", readRouteOptions(), async (request, reply) => {
      const state = await repository.getTwoFactor?.(request.principal.userId);
      if (!state) {
        return reply.code(404).send({ error: "Ce compte n'a pas de mot de passe : la double authentification ne s'applique pas." });
      }
      return { enabled: Boolean(state.secret), enabledAt: state.enabledAt, recoveryCodesLeft: state.recoveryCodeHashes.length };
    });

    app.post("/api/auth/two-factor/setup", twoFactorRouteOptions(), async (request, reply) => {
      const userId = request.principal.userId;
      const state = await repository.getTwoFactor?.(userId);
      if (!state) {
        return reply.code(404).send({ error: "Ce compte n'a pas de mot de passe : la double authentification ne s'applique pas." });
      }
      if (state.secret) {
        return reply.code(409).send({ error: "La double authentification est déjà active sur ce compte." });
      }
      const secret = createTotpSecret();
      await repository.updateTwoFactor(userId, { pendingSecret: secret });
      const account = request.principal.email ?? request.principal.name ?? userId;
      const uri = otpauthUri(secret, account);
      const qrSvg = await QRCode.toString(uri, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
      return { secret: secret.match(/.{1,4}/g).join(" "), uri, qrSvg };
    });

    app.post("/api/auth/two-factor/enable", twoFactorRouteOptions(), async (request, reply) => {
      const userId = request.principal.userId;
      const state = await repository.getTwoFactor?.(userId);
      if (!state?.pendingSecret) {
        return reply.code(409).send({ error: "Commencez par afficher le QR code." });
      }
      const step = verifyTotp(state.pendingSecret, request.body?.code, { now: clock() });
      if (step === null) {
        return reply.code(400).send({ error: "Code incorrect. Entrez le code affiché maintenant dans l'application." });
      }
      const recoveryCodes = createRecoveryCodes();
      await repository.updateTwoFactor(userId, {
        secret: state.pendingSecret,
        pendingSecret: null,
        lastStep: step,
        enabledAt: clock().toISOString(),
        recoveryCodeHashes: recoveryCodes.map(hashRecoveryCode)
      });
      await auditSecurityEvent(repository, { type: "two_factor_enabled", actorUserId: userId, resourceType: "user", resourceId: userId });
      return { enabled: true, recoveryCodes };
    });

    app.post("/api/auth/two-factor/disable", twoFactorRouteOptions(), async (request, reply) => {
      const userId = request.principal.userId;
      const user = await repository.getUser(userId);
      const found = user?.email ? await repository.findUserCredentialByEmail?.(user.email) : null;
      if (!found?.twoFactor?.secret) {
        return reply.code(409).send({ error: "La double authentification n'est pas active sur ce compte." });
      }
      if (twoFactorRequiredFor(request.principal.role)) {
        return reply.code(403).send({ error: "La double authentification est obligatoire pour la direction : elle ne se désactive pas.", details: { code: "TWO_FACTOR_REQUIRED_FOR_DIRECTION" } });
      }
      const password = typeof request.body?.password === "string" ? request.body.password : "";
      const code = typeof request.body?.code === "string" ? request.body.code.trim() : "";
      const passwordOk = await verifyPassword(password, found.passwordHash);
      const codeOk = passwordOk && await acceptSecondFactor(repository, userId, found.twoFactor, code, clock());
      if (!codeOk) {
        await auditSecurityEvent(repository, { type: "authentication_failed", actorUserId: userId, resourceType: "endpoint", resourceId: "/api/auth/two-factor/disable", metadata: { method: "POST", code: passwordOk ? "INVALID_TWO_FACTOR" : "INVALID_PASSWORD" } });
        return reply.code(400).send({ error: passwordOk ? "Code incorrect ou déjà utilisé." : "Mot de passe incorrect." });
      }
      await repository.updateTwoFactor(userId, { secret: null, pendingSecret: null, lastStep: null, enabledAt: null, recoveryCodeHashes: [] });
      twoFactorOn.delete(userId);
      await auditSecurityEvent(repository, { type: "two_factor_disabled", actorUserId: userId, resourceType: "user", resourceId: userId });
      return { enabled: false };
    });

    // Each person changes their own password, with the one they have now. A
    // temporary password given at creation must be changed at the first
    // sign-in. Every other session of the account is closed: a device that
    // knew the old password is signed out.
    app.post("/api/auth/password", twoFactorRouteOptions(), async (request, reply) => {
      const userId = request.principal.userId;
      const user = await repository.getUser(userId);
      const found = user?.email ? await repository.findUserCredentialByEmail?.(user.email) : null;
      if (!found || found.user.id !== userId) {
        return reply.code(404).send({ error: "Ce compte n'a pas de mot de passe." });
      }
      const current = typeof request.body?.current === "string" ? request.body.current : "";
      const next = typeof request.body?.next === "string" ? request.body.next : "";
      if (!(await verifyPassword(current, found.passwordHash))) {
        await auditSecurityEvent(repository, { type: "authentication_failed", actorUserId: userId, resourceType: "endpoint", resourceId: "/api/auth/password", metadata: { method: "POST", code: "INVALID_PASSWORD" } });
        return reply.code(400).send({ error: "Mot de passe actuel incorrect.", details: { code: "INVALID_PASSWORD" } });
      }
      if (next === current) {
        return reply.code(400).send({ error: "Le nouveau mot de passe doit être différent de l'actuel.", details: { code: "PASSWORD_UNCHANGED" } });
      }
      let passwordHash;
      try {
        passwordHash = await hashPassword(next);
      } catch (error) {
        return reply.code(400).send({ error: error.message, details: { code: error.code ?? "PASSWORD_INVALID" } });
      }
      await repository.setUserPassword(userId, passwordHash);
      if (user.metadata?.mustChangePassword) {
        const { mustChangePassword: _done, ...metadata } = user.metadata;
        await repository.upsertUser({ ...user, metadata });
      }
      const others = (await repository.listApiTokens({ userId }))
        .filter((token) => token.name === "session" && token.id !== request.principal.tokenId && !token.revokedAt);
      for (const token of others) {
        await repository.revokeApiToken(token.id);
      }
      await auditSecurityEvent(repository, { type: "password_changed", actorUserId: userId, resourceType: "user", resourceId: userId, metadata: { otherSessionsClosed: others.length } });
      return { ok: true, otherSessionsClosed: others.length };
    });

    app.post("/api/auth/logout", readRouteOptions(), async (request, reply) => {
      if (request.principal.tokenId) {
        await repository.revokeApiToken(request.principal.tokenId);
      }
      await auditSecurityEvent(repository, { type: "logout", actorUserId: request.principal.userId, resourceType: "endpoint", resourceId: "/api/auth/logout" });
      return reply.code(200).send({ ok: true });
    });

    app.post("/api/agent/chat", { ...writeRouteOptions(), bodyLimit: publicDemo ? DEMO_CHAT_BODY_LIMIT_BYTES : Math.max(securityConfig.bodyLimitBytes, CHAT_BODY_LIMIT_BYTES) }, async (request, reply) => {
      // In the public demonstration no model is asked and nothing is kept:
      // the message chooses a subject, the answer is read from the books
      // (demo-answers.js). Photos and files are not looked at.
      if (publicDemo) {
        try {
          const message = typeof request.body?.message === "string" ? request.body.message.slice(0, 2000) : "";
          return reply.code(200).send({ reply: composeDemoAnswer({ message, brief: await readDayBrief(request), company: COMPANY.shortName || COMPANY.name }), conversationId: null, agent: { id: "director" }, demo: true });
        } catch (error) {
          return sendDomainError(reply, "Le Gérant n'a pas pu répondre.", error);
        }
      }
      try {
        const answer = await agent.chat({
          message: request.body?.message,
          photos: request.body?.photos,
          files: request.body?.files,
          conversationId: typeof request.body?.conversationId === "string" ? request.body.conversationId : null,
          userId: request.principal.userId,
          confidential: seesConfidential(request),
          // The agents use only the tools of the modules this person opens.
          rights: await rightsOfPrincipal(request.principal),
          // An account of the cockpit itself has no company role: the same limit
          // as the route that removes a sheet.
          mayRemove: roleSatisfiesCapability(request.principal.role, "decide_approvals"),
          // « Ses propres dossiers »: the agents read the person's own records only.
          ownership: await ownershipFor(request.principal),
          // To one agent directly (CDC section 2), rather than the Director.
          agent: typeof request.body?.agent === "string" && request.body.agent !== "" ? request.body.agent : null,
          author: request.principal.name ?? ""
        });
        // The messages the agents prepared wait in the validation centre; the
        // answer gives each its number there.
        const drafted = Array.isArray(answer?.messages) ? answer.messages : [];
        if (drafted.length === 0) {
          return reply.code(200).send(answer);
        }
        const kept = await messageDrafts.record(drafted, { origin: "cockpit", objective: typeof request.body?.message === "string" ? request.body.message : "", by: request.principal.name ?? request.principal.userId ?? "direction", conversationId: answer.conversationId ?? null }).catch((error) => {
          app.log.error(error);
          return [];
        });
        // What an authorisation covers leaves now (level 3), not in half an hour.
        app.sweepAutonomy().catch((error) => app.log.error(error));
        const numberOf = (draft) => kept.find((entry) => entry.recipient.toLowerCase() === String(draft.recipient).toLowerCase() && entry.kind === draft.kind)?.number ?? null;
        return reply.code(200).send({ ...answer, messages: drafted.map((draft) => ({ ...draft, number: numberOf(draft) })) });
      } catch (error) {
        if (error instanceof DirectorAgentError) {
          const statusCode = error.code === "AGENT_FORBIDDEN" ? 403 : ["AGENT_MESSAGE_EMPTY", "AGENT_PHOTO_INVALID", "AGENT_FILE_INVALID", "AGENT_UNKNOWN"].includes(error.code) ? 400 : 503;
          return reply.code(statusCode).send({ error: error.message, details: { code: error.code, ...error.details } });
        }
        return sendDomainError(reply, "Le Gérant n'a pas pu répondre.", error);
      }
    });

    // Raising a delay alert is not a planning decision, so it does not go through
    // a planner: this endpoint writes the request, the plan and the one step
    // itself, then lets ToolExecutionService open the approval. Nothing is sent
    // here. The alert leaves only when a human approves it, through the existing
    // POST /api/approvals/:id/approve, which is untouched by this commit.
    // The quote a person asks for from a datasheet. It takes a business input,
    // which is why it is a route of its own: the Director builds a fixed input
    // for every step it plans, so a reference, a customer and a quantity have no
    // way through it. Same shape as the delay alert route below, and the same
    // service, permissions and approval underneath.
    //
    // No idempotency key, unlike the delay alert. Two identical quote requests
    // are two real commercial requests; two identical delay alerts are a repeat.
    app.post("/api/quotes/datasheet", writeRouteOptions(), async (request, reply) => {
      const validation = normalizeDatasheetQuoteBody(request.body);
      if (!validation.ok) {
        return reply.code(400).send({ error: validation.error, details: { code: "INVALID_INPUT" } });
      }

      try {
        if (seedAgents) {
          await runSeedOnce({
            repository,
            getSeedPromise: () => seedPromise,
            setSeedPromise: (promise) => {
              seedPromise = promise;
            }
          });
        }

        const prepared = await prepareDatasheetQuoteApproval({
          repository,
          toolRegistry,
          createdById: request.principal.userId,
          input: validation.value
        });

        // 202 when a person now has something to decide, 200 when the data could
        // not answer and nothing was opened for anyone.
        return reply
          .code(prepared.status === "approval_required" ? 202 : 200)
          .send(prepared);
      } catch (error) {
        return sendDomainError(reply, "Quote preparation failed.", error);
      }
    });

    app.post("/api/production/delay-alerts", writeRouteOptions(), async (request, reply) => {
      const validation = normalizeDelayAlertBody(request.body);
      if (!validation.ok) {
        return reply.code(400).send({ error: validation.error, details: { code: "INVALID_INPUT" } });
      }

      // The bridge is judged by what is actually reachable, not by a flag. The
      // tool exists only when a client was injected at startup, so its absence is
      // the honest answer to "can this application send anything at all".
      if (!toolRegistry?.get(DELAY_ALERT_TOOL_ID)) {
        return reply.code(409).send({
          error: "The workflow bridge is not enabled.",
          details: {
            code: "WORKFLOW_NOT_ENABLED",
            provider: foundationConfig.workflow?.provider ?? null,
            enabled: foundationConfig.workflow?.enabled ?? false
          }
        });
      }

      try {
        if (seedAgents) {
          await runSeedOnce({
            repository,
            getSeedPromise: () => seedPromise,
            setSeedPromise: (promise) => {
              seedPromise = promise;
            }
          });
        }

        const idempotencyKey = derivedDelayAlertKey({
          orderId: validation.value.orderId,
          delayRisk: validation.value.delayRisk,
          now: clock()
        });

        const prepared = await prepareDelayAlertApproval({
          repository,
          toolRegistry,
          createdById: request.principal.userId,
          orderId: validation.value.orderId,
          delayRisk: validation.value.delayRisk,
          idempotencyKey
        });

        return reply.code(202).send(prepared);
      } catch (error) {
        // The business event already exists. Answering 200 is what makes a retry
        // safe; what the body must never do is claim that anything new happened.
        if (error instanceof IdempotencyConflictError) {
          return reply.code(200).send(await reportDuplicateDelayAlert({
            repository,
            error,
            actorUserId: request.principal.userId,
            orderId: validation.value.orderId,
            delayRisk: validation.value.delayRisk
          }));
        }
        return sendDomainError(reply, "Delay alert preparation failed.", error);
      }
    });

    // The company's plans, for the forms: the documents' and the orders'.
    // None for a company that has not set them yet.
    app.get("/api/documents/payment-plans", readRouteOptions(), async () => ({
      rules: Object.values(ACTIVE_PAYMENT_SCHEDULE_RULES).map((rule) => ({ id: rule.id, label: rule.label, standard: rule.id === STANDARD_PAYMENT_SCHEDULE_RULE_ID })),
      orderPlans: PURCHASE_ORDER_PAYMENT_PLANS.map((plan) => ({ id: plan.id, label: plan.label }))
    }));

    app.get("/api/documents/purchase-orders/next-number", readRouteOptions(), async (request, reply) => {
      try {
        return reply.code(200).send({ documentNumber: await hkidsDocuments.nextPurchaseOrderNumber() });
      } catch (error) {
        return sendDomainError(reply, "Purchase order numbering failed.", error);
      }
    });

    app.post("/api/documents/preview", documentRouteOptions(securityConfig), async (request, reply) => {
      try {
        const preview = await hkidsDocuments.preview(request.body, { replaceExisting: request.body?.replaceExisting === true });
        const limit = (await rightsOfPrincipal(request.principal))?.discountLimit ?? null;
        const over = needsDiscountApproval(request.body, limit);
        return reply.code(200).send(over ? { ...preview, discountApproval: { percent: over.percent, limit } } : preview);
      } catch (error) {
        const normalized = normalizeDocumentError(error);
        if (normalized) {
          return reply.code(normalized.statusCode).send(normalized.body);
        }
        return sendDomainError(reply, "Document preview failed.", error);
      }
    });

    // The document that follows an issued quote, built from the quote itself:
    // its purchase order, a deposit invoice or the balance invoice (CDC
    // section 7, « sans ressaisie »). Answers the input and its preview; the
    // person validates it with /api/documents/generate as any other.
    app.post("/api/documents/from-quote", documentRouteOptions(securityConfig), async (request, reply) => {
      const body = request.body ?? {};
      try {
        const today = clock();
        const input = await hkidsDocuments.fromQuote(body.quoteReference, body.target, {
          documentNumber: body.documentNumber,
          date: typeof body.date === "string" && body.date.trim() ? body.date.trim() : `${String(today.getDate()).padStart(2, "0")}/${String(today.getMonth() + 1).padStart(2, "0")}/${today.getFullYear()}`,
          ...(body.percent === undefined ? {} : { percent: body.percent }),
          ...(body.amountTtc === undefined ? {} : { amountTtc: body.amountTtc }),
          ...(typeof body.termsRule === "string" ? { termsRule: body.termsRule } : {}),
          ...(typeof body.method === "string" && body.method.trim() ? { method: body.method } : {}),
          ...(Array.isArray(body.specifications) ? { specifications: body.specifications } : {}),
          ...(typeof body.referenceImage === "string" && body.referenceImage ? { referenceImage: body.referenceImage } : {}),
          ...(typeof body.deliveryNoteReference === "string" ? { deliveryNoteReference: body.deliveryNoteReference } : {})
        });
        return reply.code(200).send({ input, preview: await hkidsDocuments.preview(input) });
      } catch (error) {
        const normalized = normalizeDocumentError(error);
        if (normalized) {
          return reply.code(normalized.statusCode).send(normalized.body);
        }
        return sendDomainError(reply, "Document from quote failed.", error);
      }
    });

    app.post("/api/documents/generate", documentRouteOptions(securityConfig), async (request, reply) => {
      try {
        const limit = (await rightsOfPrincipal(request.principal))?.discountLimit ?? null;
        const over = needsDiscountApproval(request.body, limit);
        if (over) {
          const { approval, already } = await requestDiscountApproval({ repository, input: request.body, discount: over, limit, principal: request.principal });
          if (!already) {
            await teamFeed.log({ agent: "commercial", kind: "document", text: `Remise de ${over.percent} % au-delà du seuil de ${limit} % : ${approval.affectedResource.split(":")[1] === "quote" ? "devis" : "document"} n° ${request.body?.documentNumber} soumis à l'accord de la direction.`, by: request.principal.name ?? request.principal.userId ?? "équipe" });
          }
          return reply.code(202).send({ status: "pending_approval", approval: { id: approval.id, reason: approval.reason }, discount: { percent: over.percent, limit }, message: `Remise de ${over.percent} % au-delà de votre seuil de ${limit} % : le document attend l'accord de la direction (Validations). Rien n'est émis avant.` });
        }
        const generated = await hkidsDocuments.generate(request.body, {
          createdById: request.principal.userId,
          replaceExisting: request.body?.replaceExisting === true
        });
        await app.syncArchive();
        return reply.code(201).send(generated);
      } catch (error) {
        const normalized = normalizeDocumentError(error);
        if (normalized) {
          return reply.code(normalized.statusCode).send(normalized.body);
        }
        return sendDomainError(reply, "Document generation failed.", error);
      }
    });

    // A commercial file is composed from the request, like the document routes
    // above: there is no store of files to select from, and giving one an
    // identifier would settle a lifecycle nobody has specified.
    app.post("/api/commercial-files/preview", writeRouteOptions(), async (request, reply) => {
      try {
        return reply.code(200).send(await commercialFiles.describe(request.body));
      } catch (error) {
        const normalized = normalizeCommercialFileError(error) ?? normalizeDocumentError(error);
        if (normalized) {
          return reply.code(normalized.statusCode).send(normalized.body);
        }
        return sendDomainError(reply, "Commercial file preview failed.", error);
      }
    });

    app.post("/api/commercial-files/render", writeRouteOptions(), async (request, reply) => {
      try {
        const { deliverable, ...file } = request.body ?? {};
        // The same limit as a document issued on its own.
        const limit = (await rightsOfPrincipal(request.principal))?.discountLimit ?? null;
        const { totals } = limit === null ? { totals: null } : (await commercialFiles.describe(file)).file;
        const gross = Number(totals?.totalBrutHt ?? totals?.totalHt ?? 0);
        const percent = gross > 0 ? (Number(totals.totalDiscount ?? 0) / gross) * 100 : 0;
        if (limit !== null && percent > Number(limit) + 1e-9) {
          return reply.code(403).send({ error: `Remise de ${Math.round(percent * 100) / 100} % au-delà de votre seuil de ${limit} % : préparez le document dans « Documents », il partira à l'accord de la direction.`, details: { code: "DISCOUNT_OVER_LIMIT", limit } });
        }
        const rendered = await commercialFiles.render(file, {
          deliverable,
          createdById: request.principal.userId
        });
        await documentJournal({ document: rendered.document, createdById: request.principal.userId });
        return reply.code(201).send(rendered);
      } catch (error) {
        const normalized = normalizeCommercialFileError(error) ?? normalizeDocumentError(error);
        if (normalized) {
          return reply.code(normalized.statusCode).send(normalized.body);
        }
        return sendDomainError(reply, "Commercial file rendering failed.", error);
      }
    });

    // The register of the documents issued, searched by client, number, type
    // or dates; each with the file of its client's folder.
    app.get("/api/documents/register", readRouteOptions(), async (request, reply) => {
      const query = request.query ?? {};
      const own = await ownershipFor(request.principal);
      const documents = (await withQuoteStages(await archive.search({ client: query.client ?? "", number: query.number ?? "", type: query.type ?? "", from: query.from ?? "", to: query.to ?? "" }))).filter((entry) => !own || own.ownDocument(entry));
      return reply.send({ dir: archive.dir, documents: documents.map((entry) => ({ ...entry, frenchDate: frenchDate(entry.date) })) });
    });

    // The register as searched, in Excel: the figures are those of the documents.
    app.get("/api/documents/register.xlsx", readRouteOptions(), async (request, reply) => {
      const query = request.query ?? {};
      const own = await ownershipFor(request.principal);
      const documents = (await withQuoteStages(await archive.search({ client: query.client ?? "", number: query.number ?? "", type: query.type ?? "", from: query.from ?? "", to: query.to ?? "" }))).filter((entry) => !own || own.ownDocument(entry));
      const bytes = await renderXlsx({
        title: `Registre des documents ${COMPANY.shortName}`,
        sheetName: "Registre",
        columns: ["Date", "Type", "N°", "Client", "Objet", "Montant TTC", "Statut", "Fichier"],
        rows: documents.map((entry) => [frenchDate(entry.date), entry.typeLabel, entry.number, entry.client, entry.object, entry.totalTtc === null ? "" : `${entry.totalTtc.toFixed(2).replace(".", ",")} DH`, entry.status, entry.file ?? ""]),
        total: true
      });
      return reply
        .type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        .header("Content-Disposition", `attachment; filename="${xlsxFileName("registre des documents", clock())}"`)
        .send(bytes);
    });

    // Files now: the import of what exists, and again without duplicates.
    app.post("/api/documents/register/sync", writeRouteOptions(), async (_request, reply) => {
      const report = await archive.sync();
      return reply.send(report);
    });

    app.get("/api/documents/register/:stem/pdf", readRouteOptions(), async (request, reply) => {
      const found = await archive.pdf(String(request.params.stem));
      const own = found ? await ownershipFor(request.principal) : null;
      if (!found || (own && !own.ownDocument(found.entry))) {
        return reply.code(404).send({ error: "Ce document n'est pas dans le registre, ou son PDF manque." });
      }
      return reply
        .type("application/pdf")
        .header("Content-Disposition", `inline; filename="${basenameForHeader(`${found.entry.date}_${found.entry.typeLabel}_${found.entry.number}.pdf`)}"`)
        .send(found.bytes);
    });

    app.get("/api/documents/:id/download", readRouteOptions(), async (request, reply) => {
      try {
        const download = await hkidsDocuments.download(request.params.id);
        const own = await ownershipFor(request.principal);
        if (own && download.metadata.uploadedById !== request.principal.userId) {
          const meta = download.metadata.metadata ?? {};
          const issued = (await hkidsDocuments.listIssued()).find((entry) => entry.type === meta.documentType && String(entry.number) === String(meta.documentNumber));
          if (!issued || !own.ownDocument(issued)) {
            return notYours(reply, "Document introuvable.");
          }
        }
        const name = download.metadata.name ?? "document";
        return reply
          .type(download.metadata.mimeType ?? "application/octet-stream")
          .header("Content-Disposition", `attachment; filename="${basenameForHeader(name)}"`)
          .send(download.bytes);
      } catch (error) {
        const normalized = normalizeDocumentError(error);
        if (normalized) {
          return reply.code(normalized.statusCode).send(normalized.body);
        }
        return sendDomainError(reply, "Document download failed.", error);
      }
    });

    app.get("/api/requests/:id", readRouteOptions(), async (request, reply) => {
      try {
        const savedRequest = await repository.getRequest(request.params.id);
        if (!savedRequest) {
          return reply.code(404).send({ error: "Request not found." });
        }

        return { request: savedRequest };
      } catch (error) {
        return reply.code(500).send(createErrorResponse("Request retrieval failed.", error));
      }
    });

  });

  return app;
}

const PUBLIC_API_ROUTES = Object.freeze([
  "/api/auth/demo-session",
  "/api/auth/login",
  // Entry from the platform's portal: the signed ticket is the credential.
  "/api/auth/portal",
  // The portal closing a member's access: its signed notice is the credential.
  "/api/auth/portal/revoke",
  // The portal asking which AI packs the direction added: its signed notice too.
  "/api/auth/portal/ai-packs",
  // The client's follow-up: reached by an unguessable link, read-only.
  "/api/public/suivi/:token",
  "/api/public/suivi/:token/photos/:id",
  "/api/public/suivi/:token/documents/:type/:number",
  // The client signs their delivery note there, and reads it back signed.
  "/api/public/suivi/:token/documents/delivery_note/:number/signature",
  "/api/public/suivi/:token/documents/delivery_note/:number/signed"
]);

// The public demonstration (buildApi's publicDemo): the one request that is
// not a reading and is answered all the same, and the readings it refuses —
// the company's whole data in a ZIP and the accounting pack, heavy to build
// for anyone who asks, and the audit log, which is nobody's to read there.
const DEMO_OPEN_ROUTES = new Set(["POST /api/agent/chat"]);
const DEMO_CLOSED_ROUTES = new Set(["GET /api/company/export", "GET /api/accounting/pack", "GET /api/audit", "GET /api/audit/export", "GET /api/pilot/measure/export"]);
export const DEMO_READ_ONLY_MESSAGE = "Démonstration : cette action n'est pas enregistrée. Créez votre entreprise pour l'essayer avec vos propres données.";
// A question, not a file: the demonstration's conversation takes text only.
const DEMO_CHAT_BODY_LIMIT_BYTES = 16 * 1024;

// A client page and what it loads: never cached, never indexed, and its address
// (which carries the token) never sent on to another site.
function clientPageHeaders(reply) {
  return reply
    .header("Cache-Control", "no-store")
    .header("X-Robots-Tag", "noindex, nofollow")
    .header("Referrer-Policy", "no-referrer");
}

// The books' own errors are the person's to fix: what they typed, or a line
// that does not exist. A line already in the book is a conflict to confirm.
// A receipt of 5 MB, base64 included.
const RECEIPT_BODY_LIMIT_BYTES = 8 * 1024 * 1024;
const TASK_PROOF_TYPES = Object.freeze({ "image/jpeg": "jpg", "image/png": "png", "application/pdf": "pdf" });
const TASK_PROOF_MAX_BYTES = 5 * 1024 * 1024;
const BOOK_NOT_FOUND = new Set(["CASH_ENTRY_NOT_FOUND", "CASH_RECEIPT_NOT_FOUND", "IMPROVEMENT_ANOMALY_NOT_FOUND", "IMPROVEMENT_RULE_NOT_FOUND", "TEAM_AGENT_UNKNOWN"]);
// The most lines one export of the journal holds (a few months of a company).
const AUDIT_EXPORT_MAX = 20000;

const WHATSAPP_STATUS = Object.freeze({
  WHATSAPP_NOT_CONFIGURED: 503,
  WHATSAPP_UNREACHABLE: 503,
  WHATSAPP_NUMBER_INVALID: 400,
  WHATSAPP_MESSAGE_EMPTY: 400,
  WHATSAPP_WINDOW_CLOSED: 409,
  WHATSAPP_RECIPIENT_REFUSED: 409,
  WHATSAPP_TEMPLATE_REFUSED: 409,
  WHATSAPP_SEND_UNSURE: 502,
  WHATSAPP_LINE_SUSPENDED: 409,
  WHATSAPP_LINE_DISCONNECTED: 409,
  WHATSAPP_LINE_UNKNOWN: 404,
  WHATSAPP_TOKEN_REJECTED: 502
});

function sameSecret(given, expected) {
  const a = Buffer.from(String(given ?? ""), "utf8");
  const b = Buffer.from(String(expected ?? ""), "utf8");
  return a.length > 0 && a.length === b.length && timingSafeEqual(a, b);
}

function sendBookError(reply, error, fallback) {
  if (error instanceof CashBookError || error instanceof ImprovementError || error instanceof TeamBookError) {
    const statusCode = BOOK_NOT_FOUND.has(error.code) ? 404 : error.code === "CASH_DUPLICATE" ? 409 : 400;
    return reply.code(statusCode).send({ error: error.message, details: { code: error.code } });
  }
  return sendDomainError(reply, fallback, error);
}

// From 8:00 to 20:00 in Casablanca: nobody is woken by a reminder.
function localHour(now) {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Casablanca", hour: "2-digit", hourCycle: "h23" }).format(now));
}

function workingHours(now) {
  const hour = localHour(now);
  return hour >= 8 && hour < 20;
}

function sendWorkshopError(reply, error, fallback) {
  if (error instanceof WorkshopError) {
    return reply.code(["WORKSHOP_ORDER_NOT_FOUND", "WORKSHOP_CNC_NOT_FOUND", "WORKSHOP_RESERVE_NOT_FOUND", "WORKSHOP_TIME_NOT_FOUND"].includes(error.code) ? 404 : ["WORKSHOP_CNC_ALREADY_DECIDED", "WORKSHOP_RESERVE_LIFTED", "WORKSHOP_TIME_REMOVED"].includes(error.code) ? 409 : 400).send({ error: error.message, details: { code: error.code } });
  }
  return sendDomainError(reply, fallback, error);
}
export const DEMO_USER_ID = "demo-leader";
export const PORTAL_SESSION_HOURS = 12;

// Rate limiting runs before authentication, so it keys on the credential that
// was presented rather than on a resolved principal. The token HASH is used,
// never the secret itself, so the limiter store holds nothing sensitive.
function rateLimitKey(request) {
  const authorization = request.headers?.authorization;
  if (typeof authorization === "string" && authorization.trim().length > 0) {
    try {
      return `credential:${hashApiTokenSecret(extractBearerToken(authorization))}:${rateLimitBucket(request)}`;
    } catch {
      // A malformed credential is not an identity: fall back to the peer.
    }
  }
  return `peer:${request.ip}:${rateLimitBucket(request)}`;
}

// Buckets are per route, so a read burst cannot consume the approval budget.
// Unrouted paths share a single bucket: a flood of random URLs must not be
// able to allocate unbounded limiter state.
function rateLimitBucket(request) {
  return request.routeOptions?.url ?? "unrouted";
}

function rateLimitForRoute(securityConfig, request) {
  if (request.routeOptions?.config?.login) {
    return securityConfig.rateLimits.login ?? DEFAULT_RATE_LIMITS.login;
  }
  const capability = request.routeOptions?.config?.capability ?? null;
  if (capability === "decide_approvals") {
    return securityConfig.rateLimits.decision;
  }
  if (capability === "create_requests") {
    return securityConfig.rateLimits.write;
  }
  return securityConfig.rateLimits.read;
}

function shouldAuditRateLimit(auditedKeys, key, timeWindow) {
  const now = Date.now();
  const lastAudited = auditedKeys.get(key);
  if (lastAudited !== undefined && now - lastAudited < timeWindow) {
    return false;
  }

  for (const [auditedKey, auditedAt] of auditedKeys) {
    if (now - auditedAt >= timeWindow) {
      auditedKeys.delete(auditedKey);
    }
  }
  auditedKeys.set(key, now);
  return true;
}

// What a person signed in with a temporary password may reach: changing it,
// signing out, who they are, and the company's name for the page.
const PASSWORD_CHANGE_ROUTES = new Set(["POST /api/auth/password", "POST /api/auth/logout", "GET /api/auth/me", "GET /api/company"]);
// What a direction account without two-step sign-in may still reach: setting
// it up, its own password, and signing out.
const TWO_FACTOR_SETUP_ROUTES = new Set([...PASSWORD_CHANGE_ROUTES, "GET /api/auth/two-factor", "POST /api/auth/two-factor/setup", "POST /api/auth/two-factor/enable"]);

// « 170 », « 170  » and « 0170 » are one number.
function sameNumber(left, right) {
  const bare = (value) => String(value ?? "").trim().replace(/^0+(?=\d)/, "");
  return bare(left) === bare(right);
}

function routeIdentifier(request) {
  return request.routeOptions?.url ?? request.url;
}

function isApiRoute(request) {
  return routeIdentifier(request).startsWith("/api/");
}

function isPublicApiRoute(request) {
  return PUBLIC_API_ROUTES.includes(routeIdentifier(request));
}

// What a client may send on WhatsApp that the cockpit keeps (whatsapp-dossiers.js),
// and how big: Meta allows more, the cockpit keeps what a file is read as.
const WHATSAPP_PIECE_MAX_BYTES = 10 * 1024 * 1024;
const WHATSAPP_PIECE_TYPES = Object.freeze({
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/amr": "amr",
  "video/mp4": "mp4",
  "video/3gpp": "3gp"
});

function readRouteOptions() {
  return {
    config: {
      capability: "read_requests"
    }
  };
}

// Signed in, and held to the sign-in rate limit: a six-digit code is not
// guessed by trying.
function twoFactorRouteOptions() {
  return {
    config: {
      capability: "read_requests",
      login: true
    }
  };
}

// A code of the app (used once: its step is kept) or one of the recovery codes
// (struck off). "totp", "recovery", or false.
// The password mark of a person who enters through the portal only. Not a
// scrypt hash, so no password ever matches it.
const PORTAL_ONLY_PASSWORD = "portail$sans-mot-de-passe";

async function acceptSecondFactor(repository, userId, twoFactor, code, now) {
  if (looksLikeRecoveryCode(code)) {
    const left = useRecoveryCode(twoFactor.recoveryCodeHashes, code);
    if (left === null) {
      return false;
    }
    await repository.updateTwoFactor(userId, { recoveryCodeHashes: left });
    return "recovery";
  }
  const step = verifyTotp(twoFactor.secret, code, { now, lastStep: twoFactor.lastStep });
  if (step === null) {
    return false;
  }
  await repository.updateTwoFactor(userId, { lastStep: step });
  return "totp";
}

function writeRouteOptions() {
  return {
    config: {
      capability: "create_requests"
    }
  };
}

// A purchase order may carry its reference visual, which does not fit in the
// general body limit. Only the two document routes get the larger allowance.
const DOCUMENT_BODY_LIMIT_BYTES = 5 * 1024 * 1024;
// Why a document validated on WhatsApp was not generated, in the direction's words.
const WHATSAPP_DOCUMENT_REFUSALS = Object.freeze({
  DOCUMENT_NUMBER_USED: "ce numéro a été pris entre-temps ; redemandez le document, il prendra le numéro suivant.",
  PURCHASE_ORDER_NUMBER_USED: "ce numéro de bon de commande a été pris entre-temps ; redemandez-le.",
  DOCUMENT_TO_REPLACE_NOT_FOUND: "le document à corriger n'existe plus sous ce numéro.",
  INVOICE_EXCEEDS_SALE: "il ferait facturer plus que le montant de la vente.",
  QUOTE_ALREADY_ORDERED: "ce devis a déjà son bon de commande : un devis accepté ne fait qu'une commande.",
  CREDITED_INVOICE_NOT_FOUND: "la facture que cet avoir corrige n'a pas été générée par le cockpit.",
  CREDIT_NOTE_EXCEEDS_INVOICE: "il rendrait plus que la facture qu'il corrige.",
  RECEIPT_EXCEEDS_SALE: "il ferait encaisser plus que la vente."
});

// A drawn signature of 400 KB at most, sent as base64 with a name.
const SIGNATURE_BODY_LIMIT_BYTES = 700 * 1024;

// A CNC file of 8 MB, sent as base64.
const CNC_BODY_LIMIT_BYTES = 12 * 1024 * 1024;
const CHAT_BODY_LIMIT_BYTES = 40 * 1024 * 1024;
// About three minutes of speech in the browsers' compressed formats.
const VOICE_MAX_BYTES = 6 * 1024 * 1024;
const VOICE_BODY_LIMIT_BYTES = Math.ceil(VOICE_MAX_BYTES * 1.4) + 4096;
// What the browsers record (Chrome and Firefox webm or ogg, Safari mp4).
const VOICE_MIME_TYPES = Object.freeze(["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/wav", "audio/aac"]);

function documentRouteOptions(securityConfig) {
  return {
    ...writeRouteOptions(),
    bodyLimit: Math.max(securityConfig.bodyLimitBytes, DOCUMENT_BODY_LIMIT_BYTES)
  };
}

function decisionRouteOptions() {
  return {
    config: {
      capability: "decide_approvals"
    }
  };
}

// Security auditing must never break the response it describes.
async function auditSecurityEvent(repository, event) {
  try {
    return await repository.createAuditEvent(createAuditEvent(event));
  } catch {
    return null;
  }
}

// Mirrors the seed memoization: shared while pending, discarded on failure so a
// transient error does not permanently disable the demo cockpit.
async function runDemoSessionOnce({ repository, getDemoSessionPromise, setDemoSessionPromise }) {
  const existing = getDemoSessionPromise();
  if (existing) {
    return existing;
  }

  const promise = provisionDemoSession(repository).catch((error) => {
    if (getDemoSessionPromise() === promise) {
      setDemoSessionPromise(null);
    }
    throw error;
  });

  setDemoSessionPromise(promise);
  return promise;
}

async function provisionDemoSession(repository) {
  const user = await repository.upsertUser({
    id: DEMO_USER_ID,
    name: "Demo Leader",
    role: "leader",
    status: "active",
    metadata: { demo: true }
  });
  const material = createApiTokenMaterial({ userId: user.id, name: "demo-cockpit" });
  await repository.createApiToken(material.record);

  return Object.freeze({
    token: material.secret,
    user: Object.freeze({ id: user.id, name: user.name, role: user.role })
  });
}

async function serveFrontendAsset(request, reply, route) {
  const asset = FRONTEND_ASSETS[route];
  if (!asset) {
    return reply.code(404).send({ error: "Frontend asset not found." });
  }

  try {
    // Another company's instance shows its own name, not the pilot's.
    const content = brandPage(await readFile(join(FRONTEND_DIR, asset.file), "utf8"));
    // Asked again each time: after an update (git pull), the browser must not
    // keep running the old cockpit with the new server. It is sent only if it
    // changed. Weak: the proxy compresses it on the way.
    const etag = `W/"${createHash("sha1").update(content).digest("base64url")}"`;
    reply.header("Cache-Control", "no-cache").header("ETag", etag);
    if (String(request.headers["if-none-match"] ?? "").split(",").some((value) => value.trim() === etag)) {
      return reply.code(304).send();
    }
    return reply.type(asset.type).send(content);
  } catch (error) {
    return reply.code(500).send(createErrorResponse("Frontend asset loading failed.", error));
  }
}

async function createAndOrchestrateRequest({
  request,
  repository,
  planner,
  toolRegistry,
  seedAgents,
  getSeedPromise,
  setSeedPromise
}) {
  if (seedAgents) {
    await runSeedOnce({ repository, getSeedPromise, setSeedPromise });
  }

  const savedRequest = await repository.createRequest(request);
  await repository.createAuditEvent(
    createAuditEvent({
      type: "request_created",
      actorUserId: savedRequest.createdById,
      requestId: savedRequest.id,
      resourceType: "request",
      resourceId: savedRequest.id,
      metadata: {
        source: savedRequest.source,
        title: savedRequest.title
      }
    })
  );

  return orchestrateRequest({
    requestId: savedRequest.id,
    repository,
    planner,
    toolRegistry
  });
}

// The seed promise is shared while it is pending so concurrent requests seed
// only once, and it is discarded when it fails so the next request can retry.
// The business identity of a delay alert, as decided with the client: the same
// order, at the same risk level, on the same day is the same event. A risk that
// moves is a new event, because a leader who was told "at risk" has not been
// told "critical".
//
// The day is the UTC day, which is the business day this application already
// uses everywhere: demoDate anchors on setUTCHours(0, 0, 0, 0) and the whole
// lateness model is measured against it. Using a local day here would silently
// introduce a second calendar.
export function derivedDelayAlertKey({ orderId, delayRisk, now = new Date() }) {
  const day = new Date(now.getTime());
  day.setUTCHours(0, 0, 0, 0);
  return `delay_alert:${orderId}:${delayRisk}:${day.toISOString().slice(0, 10)}`;
}

// What a duplicate is told. Every field describes the ORIGINAL request: the
// approval it is still waiting on, or the execution it already produced. No
// approval and no execution are created here, and nothing is sent.
async function reportDuplicateDelayAlert({ repository, error, actorUserId, orderId, delayRisk }) {
  const original = error.details?.request ?? null;
  const approval = original?.approvals?.[0] ?? null;
  const execution = original?.executions?.find((entry) => entry.status === "completed")
    ?? original?.executions?.[0]
    ?? null;

  // Audited against the original request, because that is the only request
  // there is. A duplicate leaves no row, so a row must not be invented to
  // carry its audit.
  if (original) {
    await repository.createAuditEvent(createAuditEvent({
      type: "request_duplicate_skipped",
      actorUserId,
      agentId: "production",
      requestId: original.id,
      resourceType: "request",
      resourceId: original.id,
      metadata: {
        idempotencyKey: error.details?.idempotencyKey ?? null,
        eventType: "delay_alert",
        orderId,
        delayRisk,
        originalRequestId: original.id,
        originalRequestStatus: original.status,
        approvalId: approval?.id ?? null,
        approvalStatus: approval?.status ?? null,
        executionId: execution?.id ?? null,
        executionStatus: execution?.status ?? null
      }
    }));
  }

  return {
    status: "duplicate_skipped",
    idempotencyKey: error.details?.idempotencyKey ?? null,
    duplicateOf: original?.id ?? null,
    request: original ? { id: original.id, status: original.status } : null,
    approval: approval
      ? { id: approval.id, status: approval.status, decisionReason: approval.decisionReason ?? null }
      : null,
    execution: execution ? { id: execution.id, status: execution.status } : null
  };
}

// Builds the minimum an approval needs to be executable later: a request, a
// plan, and one step carrying the workflow inputs. executeApprovedApproval reads
// its input from the plan step, so orderId and delayRisk have to live there or
// they never reach n8n.
async function prepareDelayAlertApproval({
  repository,
  toolRegistry,
  createdById,
  orderId,
  delayRisk,
  idempotencyKey = null
}) {
  // This insert is the reservation, and it is the first thing that happens. A
  // duplicate therefore throws here, before a plan, a step, an approval or an
  // execution exists, and leaves none of them behind.
  const savedRequest = await repository.createRequest({
    title: `Delay alert for order ${orderId}`,
    source: "delay_alert",
    status: "received",
    payload: { orderId, delayRisk },
    createdById,
    idempotencyKey
  });

  await repository.createAuditEvent(
    createAuditEvent({
      type: "request_created",
      actorUserId: createdById,
      requestId: savedRequest.id,
      resourceType: "request",
      resourceId: savedRequest.id,
      metadata: { source: savedRequest.source, orderId, delayRisk }
    })
  );

  const plan = await repository.createPlan({
    requestId: savedRequest.id,
    createdByAgentId: "production",
    status: "created",
    summary: "Raise a production delay alert for human approval.",
    metadata: { planner: "none", trigger: "delay_alert_endpoint" }
  });

  const planStep = await repository.createPlanStep({
    planId: plan.id,
    agentId: "production",
    sequence: 1,
    status: "created",
    actionType: DELAY_ALERT_TOOL_ID,
    toolName: DELAY_ALERT_TOOL_ID,
    input: { requestId: savedRequest.id, orderId, delayRisk },
    requiresApproval: true
  });

  const agent = await repository.getAgent("production");
  const service = new ToolExecutionService({ repository, toolRegistry });

  try {
    await service.execute({
      agentId: "production",
      agentPermissions: agent?.permissions ?? [],
      toolId: DELAY_ALERT_TOOL_ID,
      input: planStep.input,
      requestId: savedRequest.id,
      planId: plan.id,
      planStepId: planStep.id,
      metadata: { trigger: "delay_alert_endpoint", toolName: DELAY_ALERT_TOOL_ID }
    });
  } catch (cause) {
    if (cause instanceof ToolExecutionServiceError && cause.code === "APPROVAL_REQUIRED") {
      return {
        status: "approval_required",
        request: { id: savedRequest.id },
        planStep: { id: planStep.id },
        approval: cause.details.approval
      };
    }
    throw cause;
  }

  // Unreachable by design: the tool requires execute_action, and requiresApproval
  // in ToolExecutionService opens an approval for every non read_analyze tool. If
  // that ever stops holding, an alert has already been sent without a human, and
  // saying so loudly is better than reporting success.
  throw new ToolExecutionServiceError(
    "The delay alert ran without a human approval.",
    "APPROVAL_NOT_ENFORCED",
    { toolId: DELAY_ALERT_TOOL_ID, requestId: savedRequest.id }
  );
}

function normalizeDatasheetQuoteBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Request body must be an object." };
  }

  // Identity is never taken from the request body.
  if (body.createdById !== undefined) {
    return { ok: false, error: "createdById is not accepted: the authenticated principal is the author." };
  }

  const productReference = normalizeText(body.productReference);
  const customerId = normalizeText(body.customerId);
  // Number(null) and Number("") are both 0, so the value is judged after the
  // conversion, not before it: a quantity of zero is not a quantity.
  const quantity = Number(body.quantity);

  if (!productReference) {
    return { ok: false, error: "productReference is required." };
  }
  if (!customerId) {
    return { ok: false, error: "customerId is required." };
  }
  if (!Number.isFinite(quantity) || quantity <= 0) {
    return { ok: false, error: "quantity must be a positive number." };
  }

  return { ok: true, value: { productReference, customerId, quantity } };
}

// Same sequence as prepareDelayAlertApproval below, for the same reason: the
// request, the audit event, the plan and the step exist before anything runs, so
// what a person is asked to approve is traceable to what was asked for.
//
// The datasheet is read first, with read_analyze. That is what lets the answer
// carry the product, the picture reference and the price even when the quote
// refuses: a reader sees why it refused, not only that it did.
async function prepareDatasheetQuoteApproval({ repository, toolRegistry, createdById, input }) {
  const savedRequest = await repository.createRequest({
    title: `Quote for ${input.productReference}`,
    source: "datasheet_quote",
    status: "received",
    payload: { ...input },
    createdById
  });

  await repository.createAuditEvent(
    createAuditEvent({
      type: "request_created",
      actorUserId: createdById,
      requestId: savedRequest.id,
      resourceType: "request",
      resourceId: savedRequest.id,
      metadata: { source: savedRequest.source, productReference: input.productReference }
    })
  );

  const plan = await repository.createPlan({
    requestId: savedRequest.id,
    createdByAgentId: "commercial",
    status: "created",
    summary: "Prepare a quote from a product datasheet for human approval.",
    metadata: { planner: "none", trigger: "datasheet_quote_endpoint" }
  });

  const toolInput = { requestId: savedRequest.id, ...input };

  const planStep = await repository.createPlanStep({
    planId: plan.id,
    agentId: "commercial",
    sequence: 1,
    status: "created",
    actionType: DATASHEET_QUOTE_TOOL_ID,
    toolName: DATASHEET_QUOTE_TOOL_ID,
    input: toolInput,
    requiresApproval: true
  });

  const agent = await repository.getAgent("commercial");
  const agentPermissions = agent?.permissions ?? [];
  const service = new ToolExecutionService({ repository, toolRegistry });

  const read = await service.execute({
    agentId: "commercial",
    agentPermissions,
    toolId: PRODUCT_DATASHEET_TOOL_ID,
    input: toolInput,
    requestId: savedRequest.id,
    planId: plan.id,
    metadata: { trigger: "datasheet_quote_endpoint", toolName: PRODUCT_DATASHEET_TOOL_ID }
  });
  const datasheet = read.output.result.summary;

  // A datasheet that cannot answer stops here. Opening an approval for a quote
  // that could never be built would ask a person to decide on nothing.
  if (datasheet.issues.length > 0) {
    return {
      status: "refused",
      request: { id: savedRequest.id },
      planStep: { id: planStep.id },
      datasheet
    };
  }

  try {
    await service.execute({
      agentId: "commercial",
      agentPermissions,
      toolId: DATASHEET_QUOTE_TOOL_ID,
      input: toolInput,
      requestId: savedRequest.id,
      planId: plan.id,
      planStepId: planStep.id,
      metadata: { trigger: "datasheet_quote_endpoint", toolName: DATASHEET_QUOTE_TOOL_ID }
    });
  } catch (cause) {
    if (cause instanceof ToolExecutionServiceError && cause.code === "APPROVAL_REQUIRED") {
      return {
        status: "approval_required",
        request: { id: savedRequest.id },
        planStep: { id: planStep.id },
        datasheet,
        approval: cause.details.approval
      };
    }
    throw cause;
  }

  // Unreachable by design: the tool requires prepare_action, and requiresApproval
  // in ToolExecutionService opens an approval for every non read_analyze tool. If
  // that ever stops holding, a quote has been prepared without a human, and
  // saying so loudly is better than reporting success.
  throw new ToolExecutionServiceError(
    "The quote was prepared without a human approval.",
    "APPROVAL_NOT_ENFORCED",
    { toolId: DATASHEET_QUOTE_TOOL_ID, requestId: savedRequest.id }
  );
}

function normalizeDelayAlertBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Request body must be an object." };
  }

  if (body.createdById !== undefined) {
    return { ok: false, error: "createdById is not accepted: the authenticated principal is the author." };
  }

  const orderId = normalizeText(body.orderId);
  const delayRisk = normalizeText(body.delayRisk);
  if (!orderId) {
    return { ok: false, error: "orderId is required." };
  }
  if (!delayRisk) {
    return { ok: false, error: "delayRisk is required." };
  }

  return { ok: true, value: { orderId, delayRisk } };
}

async function runSeedOnce({ repository, getSeedPromise, setSeedPromise }) {
  const existingSeed = getSeedPromise();
  if (existingSeed) {
    return existingSeed;
  }

  const seedPromise = seedMvpAgents(repository).catch((error) => {
    if (getSeedPromise() === seedPromise) {
      setSeedPromise(null);
    }
    throw error;
  });

  setSeedPromise(seedPromise);
  return seedPromise;
}

// The planner answers from the invented records only: a company's cockpit does
// not run it, and says where its real figures are.
const EXAMPLES_OFF_MESSAGE = "Le Gérant ne peut pas répondre : la clé de l'intelligence artificielle n'est pas réglée sur ce serveur. Les vrais chiffres sont dans le point du jour et dans chaque rubrique.";

// The registry without the tools that read invented records.
function withoutExampleTools(registry) {
  const real = (tool) => tool.adapter?.getMetadata?.().dataSource !== BUSINESS_DATA_SOURCES.DEMO_MOCK;
  return new Proxy(registry, {
    get(target, key) {
      if (key === "list") {
        return () => target.list().filter(real);
      }
      const value = target[key];
      return typeof value === "function" ? value.bind(target) : value;
    }
  });
}

function createDirectorDemoResponse(request, directory = EMPTY_BUSINESS_DIRECTORY) {
  const agentResults = createAgentResults(request);
  const completedCount = agentResults.filter((result) => result.status === "completed").length;
  const expectedCount = request.plans?.[0]?.steps?.length ?? agentResults.length;
  const decisionsRequired = createDecisionsRequired(request, agentResults, directory);
  const status = decisionsRequired.length > 0
    ? decisionsRequired.some((decision) => decision.type === "approval") ? "requires_approval" : null
    : null;
  const finalStatus = status ??
    (completedCount === expectedCount
      ? "completed"
      : "partial");

  const summary = createDemoSummary({
    status: finalStatus,
    completedCount,
    expectedCount,
    agentResults,
    decisionsRequired,
    directory
  });

  return Object.freeze({
    requestId: request.id,
    status: finalStatus,
    message: request.payload?.message ?? request.title,
    summary,
    hierarchy: createDirectorHierarchy(agentResults),
    agents: createDemoAgentList(agentResults),
    findings: createDemoFindings(agentResults),
    results: agentResults,
    decisionsRequired,
    audit: summarizeAuditEvents(request.auditEvents ?? [])
  });
}

// One entry per agent, not per step. An agent contributing several steps is
// listed once and carries the tools it ran, in plan order: this list names the
// organisation that answered, so a repeated agent would overstate it.
function createDemoAgentList(agentResults) {
  const byAgent = new Map();

  for (const result of agentResults) {
    const existing = byAgent.get(result.agent);
    if (existing) {
      existing.tools.push(result.tool);
      // An agent is only complete when every one of its steps completed.
      if (result.status !== "completed") {
        existing.status = result.status;
      }
      continue;
    }
    byAgent.set(result.agent, {
      id: result.agent,
      tools: [result.tool],
      status: result.status,
      supervisorAgentId: result.supervisorAgentId,
      supervisedAgentIds: result.supervisedAgentIds
    });
  }

  return [
    Object.freeze({
      id: "director",
      tools: Object.freeze([]),
      status: agentResults.some((result) => result.status !== "completed") ? "partial" : "completed"
    }),
    ...[...byAgent.values()].map((entry) => Object.freeze({
      ...entry,
      tools: Object.freeze(entry.tools)
    }))
  ];
}

// Presentation domain of each tool, used to group results into the Director
// sections. Exported so a structural test can verify that no registered tool is
// left without one.
export const BUSINESS_DOMAIN_BY_TOOL = Object.freeze({
  get_pending_payments: "payments",
  get_pending_quotes: "quotes",
  get_delayed_production_orders: "production",
  get_purchase_needs: "purchase_needs",
  get_after_sales_overview: "after_sales_tickets",
  get_hr_overview: "hr_demo_overview",
  prepare_hr_sensitive_decision: "hr_demo_overview",
  get_marketing_overview: "marketing_demo_overview",
  get_community_overview: "community_demo_overview",
  get_legal_overview: "legal_demo_overview",
  prepare_legal_sensitive_decision: "legal_demo_overview",
  // Lot 2B.1 read tools.
  get_company_overview: "company_overview",
  get_customer_overview: "customers",
  get_customer_orders: "orders",
  // Neither is routed by the Director, so neither ever reaches a heading.
  // The presentation domain is declared all the same: a tool without one is
  // reported as a drift by the registry.
  get_product_datasheet: "products",
  prepare_quote_from_datasheet: "products",
  // Same presentation domain as the list tool it stands beside. Only one of
  // the two is routed, so the aggregate can only come from this one.
  get_order_book_summary: "orders",
  get_overdue_invoices: "invoices",
  get_supplier_catalog: "suppliers",
  // Lot 2B.2 computing tools. A tool reading several business domains reports
  // the presentation domain of the section it feeds, so receivables land in
  // A ENCAISSER and material requirements in A COMMANDER.
  get_receivables_summary: "payments",
  // CDC section 29 counts revenue, collections and receivables separately, so
  // this reports the invoices domain rather than payments: the figure belongs
  // beside what was invoiced, not beside what is expected in cash.
  get_revenue_summary: "invoices",
  get_quote_follow_ups: "quotes",
  get_production_schedule: "production",
  get_material_requirements: "purchase_needs",
  // Already routed for sensitive payment requests, but reported no domain.
  execute_invoice_payment: "payments"
});

function createAgentResults(request) {
  const executionsByStep = new Map((request.executions ?? []).map((execution) => [execution.planStepId, execution]));
  return (request.plans?.[0]?.steps ?? []).map((step) => {
    const execution = executionsByStep.get(step.id);
    const result = execution?.output?.result ?? null;
    return Object.freeze({
      agent: step.agentId,
      tool: step.toolName,
      domain: BUSINESS_DOMAIN_BY_TOOL[step.toolName] ?? null,
      dataSource: result?.dataSource ?? null,
      sourceProvider: result?.sourceProvider ?? null,
      sourceId: result?.sourceId ?? null,
      supervisorAgentId: step.agent?.metadata?.supervisorAgentId ?? null,
      supervisedAgentIds: step.agent?.metadata?.supervisedAgentIds ?? [],
      delegatedByAgentId: step.input?.delegatedByAgentId ?? null,
      reportsToAgentId: step.input?.reportsToAgentId ?? step.agent?.metadata?.supervisorAgentId ?? null,
      status: execution?.status ?? "not_executed",
      result,
      error: execution?.error
        ? {
            name: execution.error.name,
            code: execution.error.code,
            message: execution.error.message
          }
        : null
    });
  });
}

function createDirectorHierarchy(agentResults) {
  const activeAgentIds = new Set(["director", ...agentResults.map((result) => result.agent)]);
  return createMvpAgentHierarchy()
    .filter((entry) => activeAgentIds.has(entry.agentId))
    .map((entry) => Object.freeze({
      ...entry,
      supervisedAgentIds: entry.supervisedAgentIds.filter((agentId) => activeAgentIds.has(agentId))
    }));
}

function createDemoSummary({ status, completedCount, expectedCount, agentResults, decisionsRequired, directory }) {
  // The same collection the decisions are built from, keyed the way the Director
  // already decides two entries are the same signal. An item carrying no
  // identity yields null and is never added, so it is kept under both headings
  // rather than dropped on a resemblance nothing can prove.
  const awaitingDecision = new Set(
    collectItems(agentResults, requiresBusinessDecision, directory)
      .map((entry) => collectedItemIdentity(entry.domain, entry.item))
      .filter((identity) => identity !== null)
  );

  const sections = Object.freeze({
    whatIsGoingWell: collectItems(agentResults, ({ item }) =>
      ["ok", "completed"].includes(item.status) ||
      item.performance === "ok" ||
      PRODUCTION_GOING_WELL.includes(item.classification)
    , directory),
    urgent: collectItems(agentResults, ({ item }) =>
      item.urgency === "high" ||
      item.priority === "high" ||
      item.status === "blocked" ||
      item.status === "attention_required" ||
      item.delayRisk === "high"
    , directory),
    monitoring: collectItems(agentResults, ({ item }) =>
      item.urgency === "medium" ||
      item.priority === "medium" ||
      item.status === "watch" ||
      item.performance === "watch" ||
      item.delayRisk === "medium"
    , directory),
    delayed: collectItems(agentResults, ({ agent, item }) =>
      (agent === "production" && PRODUCTION_LATE.includes(item.classification)) ||
      item.delayRisk === "high" ||
      item.topic?.toLowerCase().includes("quality")
    , directory),
    receivables: collectItems(agentResults, ({ agent }) => agent === "finance", directory),
    commercial: collectItems(agentResults, ({ agent }) => agent === "commercial", directory),
    purchaseNeeds: collectItems(agentResults, ({ agent }) => agent === "purchasing", directory),
    marketingSynthesis: createMarketingSynthesis(agentResults),
    // Marketing and Community Manager answer the same question for the
    // Director: what needs to be said, and on which channel.
    marketingCommunication: collectItems(
      agentResults,
      ({ agent }) => agent === "marketing" || agent === "community_manager",
      directory
    ),
    legal: collectItems(agentResults, ({ agent }) => agent === "legal", directory),
    hr: collectItems(agentResults, ({ agent }) => agent === "hr", directory),
    afterSales: collectItems(agentResults, ({ agent }) => agent === "after_sales", directory),
    // A signal can be both a risk and a decision, and reported under both it was
    // the same line twice: nine of the eleven decisions repeated a risk, in a
    // different shape, with nothing saying they were the same reality. The two
    // headings now answer different questions. What awaits an arbitration is
    // reported where the arbitration is asked for; this heading keeps what
    // deserves watching while nothing is being asked yet.
    //
    // Filtered after collection rather than inside the predicate, because the
    // identity of a signal includes its domain and a predicate is not given one.
    // A tool is not part of that identity: the same order reaches the Director
    // through more than one tool, and it is one order either way.
    blockers: collectItems(agentResults, ({ item }) => isBlockingSignal(item), directory)
      .filter((entry) => !awaitingDecision.has(collectedItemIdentity(entry.domain, entry.item))),
    decisionsRequired
  });
  const minimumSections = createMinimumDirectorSections(sections);

  return Object.freeze({
    headline: createSummaryHeadline({ status, completedCount, expectedCount, agentResults, decisionsRequired, directory }),
    whatIsGoingWell: sections.whatIsGoingWell,
    urgent: sections.urgent,
    monitoring: sections.monitoring,
    delayed: sections.delayed,
    receivables: sections.receivables,
    commercial: sections.commercial,
    marketingCommunication: sections.marketingCommunication,
    purchaseNeeds: sections.purchaseNeeds,
    marketingSynthesis: sections.marketingSynthesis,
    legal: sections.legal,
    hr: sections.hr,
    afterSales: sections.afterSales,
    blockers: sections.blockers,
    decisionsRequired: sections.decisionsRequired,
    minimumSections,
    aggregates: createSummaryAggregates(agentResults),
    domainSources: createDomainSourceSummary(agentResults),
    sections
  });
}

// The ten headings CDC section 31 asks the Director to answer with. The six
// original keys keep their exact wording: renaming them would break callers
// for no functional gain, and is a decision of its own.
function createMinimumDirectorSections(sections) {
  return Object.freeze({
    "CE QUI VA BIEN": sections.whatIsGoingWell,
    "RETARDS / PROBLEMES": sections.delayed,
    "A ENCAISSER": sections.receivables,
    "A COMMANDER": sections.purchaseNeeds,
    "RISQUES / BLOCAGES": sections.blockers,
    "DECISIONS NECESSAIRES": sections.decisionsRequired,
    "CE QUI NECESSITE UNE ACTION COMMERCIALE": sections.commercial,
    "CE QUI NECESSITE UNE ACTION MARKETING OU COMMUNICATION": sections.marketingCommunication,
    "CE QUI NECESSITE UNE INTERVENTION SAV": sections.afterSales,
    "CE QUI PRESENTE UN RISQUE JURIDIQUE": sections.legal
  });
}

// Aggregates a tool computed for itself, surfaced next to the sections rather
// than inside them: a section entry is always one business item, so an
// aggregate placed there would read as one more item to act on.
//
// The projection is explicit, never a copy of the whole summary. The two
// overdue figures were held back while they were derived from the wall clock
// and production lateness was anchored on the demo operating date: reporting
// both would have shown two conventions in one answer. Lot 7 made the two
// references the same one, so that reason is gone and the figures are reported.
const SUMMARY_AGGREGATE_BY_TOOL = Object.freeze({
  get_receivables_summary: (summary) => ({
    // CDC section 29 lists collections and receivables among the fifteen things
    // its question must answer, as two of them. totalsByCurrency is what is
    // expected in; overdueTotalsByCurrency is the share of it already past due.
    // Reported side by side and never added: the second is a subset of the
    // first, so one figure would hide how much of the money owed is late.
    //
    // Currencies are never merged into a single figure: two amounts in two
    // currencies are two amounts, and adding them would invent money.
    totalsByCurrency: Object.freeze({ ...summary.totalsByCurrency }),
    overdueTotalsByCurrency: Object.freeze({ ...summary.overdueTotalsByCurrency }),
    counts: Object.freeze({
      receivables: summary.counts?.receivables ?? 0,
      overdue: summary.counts?.overdue ?? 0,
      deduplicatedInvoices: summary.counts?.deduplicatedInvoices ?? 0
    })
  }),
  get_revenue_summary: (summary) => ({
    // Currencies are never merged, exactly as for receivables. periodStart and
    // periodEnd are derived from the issue dates present, so the reader knows
    // what window the total covers without a threshold anyone had to choose.
    totalsByCurrency: Object.freeze({ ...summary.totalsByCurrency }),
    counts: Object.freeze({
      invoices: summary.counts?.invoices ?? 0,
      itemsWithoutAmount: summary.counts?.itemsWithoutAmount ?? 0,
      cancelledCount: summary.counts?.cancelledCount ?? 0
    }),
    periodStart: summary.periodStart ?? null,
    periodEnd: summary.periodEnd ?? null
  }),
  // CDC section 29 lists orders as a rubric of its own. The figure is the order
  // book: how many are registered and in which state. No amount, no currency and
  // no total, because an order carries none anywhere in this system.
  get_order_book_summary: (summary) => ({
    countsByStatus: Object.freeze({ ...summary.countsByStatus }),
    counts: Object.freeze({
      orders: summary.counts?.orders ?? 0,
      fromQuote: summary.counts?.fromQuote ?? 0
    })
  }),
  // The workshop holds one file more than the book. Naming which one keeps the
  // order count honest: the gap is reported rather than folded into the figure.
  get_production_schedule: (summary) => ({
    counts: Object.freeze({
      records: summary.counts?.records ?? 0,
      withoutOrder: summary.counts?.withoutOrder ?? 0
    }),
    productionWithoutOrder: Object.freeze([...(summary.productionWithoutOrder ?? [])])
  }),
  get_material_requirements: (summary) => ({
    counts: Object.freeze({
      orders: summary.counts?.orders ?? 0,
      lines: summary.counts?.lines ?? 0,
      shortages: summary.counts?.shortages ?? 0,
      covered: summary.counts?.covered ?? 0,
      anomalies: summary.counts?.anomalies ?? 0
    }),
    anomalies: Object.freeze([...(summary.anomalies ?? [])])
  })
});

// Keyed by presentation domain, so an aggregate lands beside the section it
// informs. A step that did not complete never contributes: its output is
// absent or partial, and a half-computed total is worse than none.
// Exported so a structural test can reach the guards directly: the demo data
// completes every step and identifies every item, so neither guard is
// observable through the API today.
export function createSummaryAggregates(agentResults) {
  const aggregates = {};

  for (const result of agentResults) {
    if (result.status !== "completed" || !result.domain) {
      continue;
    }
    const project = SUMMARY_AGGREGATE_BY_TOOL[result.tool];
    const summary = result.result?.summary;
    if (!project || !isJsonObject(summary) || aggregates[result.domain]) {
      continue;
    }
    aggregates[result.domain] = Object.freeze({
      agent: result.agent,
      tool: result.tool,
      ...project(summary)
    });
  }

  return Object.freeze(aggregates);
}

function createDomainSourceSummary(agentResults) {
  return Object.freeze(agentResults.map((result) => Object.freeze({
    agent: result.agent,
    tool: result.tool,
    domain: result.domain,
    dataSource: result.dataSource,
    sourceProvider: result.sourceProvider,
    sourceId: result.sourceId,
    status: result.status,
    itemCount: Array.isArray(result.result?.items) ? result.result.items.length : 0
  })));
}

function createMarketingSynthesis(agentResults) {
  const marketing = agentResults.find((result) => result.agent === "marketing");
  const community = agentResults.find((result) => result.agent === "community_manager");
  if (!marketing && !community) {
    return null;
  }

  return Object.freeze({
    agent: "marketing",
    supervisorAgentId: marketing?.supervisorAgentId ?? "director",
    delegatedAgentId: community?.agent ?? "community_manager",
    flow: ["community_manager", "marketing", "director"],
    status: marketing?.status === "completed" && community?.status === "completed" ? "completed" : "partial",
    marketingItems: Array.isArray(marketing?.result?.items) ? marketing.result.items : [],
    communityItems: Array.isArray(community?.result?.items) ? community.result.items : [],
    summary: "Marketing consolidates demo campaign signals with Community Manager editorial work before reporting to Director."
  });
}

// CDC section 6 defines four production states, and section 31 sorts them
// into different headings: an order running on time belongs under what is
// going well, one to keep an eye on under what may block, and only a
// dangerous or late one under what is late.
const PRODUCTION_GOING_WELL = Object.freeze(["ON_TIME"]);
const PRODUCTION_LATE = Object.freeze(["IN_DANGER", "LATE"]);

// An agent can contribute several steps, so the headline counts distinct
// agents. Counting steps would claim more agents answered than there are.
function createSummaryHeadline({ status, completedCount, expectedCount, agentResults, decisionsRequired, directory }) {
  const unavailableAgents = [...new Set(agentResults
    .filter((result) => result.status !== "completed")
    .map((result) => result.agent))];
  const respondingAgents = new Set(agentResults
    .filter((result) => result.status === "completed")
    .map((result) => result.agent)).size;
  const solicitedAgents = new Set(agentResults.map((result) => result.agent)).size;
  const highPriorityCount = countHighPrioritySignals(agentResults, directory);

  if (status === "requires_approval") {
    return `Action prepared. ${decisionsRequired.length} human approval decision(s) required before execution.`;
  }
  if (status === "partial") {
    return `Point available with ${respondingAgents} agent(s) out of ${solicitedAgents}. Missing: ${unavailableAgents.join(", ")}.`;
  }
  // "demo" is said only when every answer came from the demo set: once real
  // data is imported, calling its signals demo would misreport where they came from.
  const demoOnly = agentResults.every((result) => !result.dataSource || result.dataSource === "demo_mock");
  return `Point complete: ${respondingAgents}/${solicitedAgents} agents responded with ${highPriorityCount} high-priority ${demoOnly ? "demo " : ""}signal(s).`;
}

function countHighPrioritySignals(agentResults, directory) {
  return collectItems(agentResults, ({ item }) =>
    item.urgency === "high" ||
    item.priority === "high" ||
    item.status === "blocked" ||
    item.status === "attention_required" ||
    item.delayRisk === "high"
  , directory).length;
}

function createDemoFindings(agentResults) {
  return agentResults.map((result) => Object.freeze({
    agent: result.agent,
    type: result.tool,
    tool: result.tool,
    source: result.tool,
    domain: result.domain,
    dataSource: result.dataSource,
    sourceProvider: result.sourceProvider,
    sourceId: result.sourceId,
    status: result.status,
    itemCount: Array.isArray(result.result?.items) ? result.result.items.length : 0,
    demo: result.result?.demo === true,
    notice: result.result?.notice ?? null,
    priority: summarizeResultPriority(result),
    title: createFindingTitle(result),
    description: createFindingDescription(result),
    error: result.error
  }));
}

function createFindingTitle(result) {
  if (result.status !== "completed") {
    return `${result.agent} unavailable`;
  }
  return `${result.agent} returned ${Array.isArray(result.result?.items) ? result.result.items.length : 0} demo item(s)`;
}

function createFindingDescription(result) {
  if (result.error) {
    return result.error.message;
  }
  return result.result?.notice ?? "Demonstration tool result.";
}

function summarizeResultPriority(result) {
  const items = Array.isArray(result.result?.items) ? result.result.items : [];
  if (items.some((item) =>
    item.urgency === "high" ||
    item.priority === "high" ||
    item.status === "blocked" ||
    item.status === "attention_required" ||
    item.delayRisk === "high"
  )) {
    return "urgent";
  }
  if (items.some((item) =>
    item.urgency === "medium" ||
    item.priority === "medium" ||
    item.status === "watch" ||
    item.delayRisk === "medium"
  )) {
    return "attention";
  }
  return result.status === "completed" ? "normal" : "unavailable";
}

// Identity of a business signal inside its presentation domain. Two tools of
// the same agent read the same reality, so the same invoice or the same
// production order reaches a section twice. Returns null when the item carries
// nothing identifying: an item we cannot recognise is never assumed to be a
// duplicate, it is kept.
// A section entry used to carry the raw record, so the Director reported
// "order-atlas-001" where a manager needs "Demo Client Atlas - 12000 MAD - en
// retard de 2 jours". Everything below only says out loud what the tools
// already computed: no fragment is produced unless the field is present, and
// none of it decides anything about the business.

// The directory used to be built from the demo data set and cached for the
// life of the process. Reading PostgreSQL then changed nothing: the Director
// kept naming demo customers next to real amounts, which is worse than naming
// none. It is now a value the caller reads from the business memory and hands
// in, and the default is empty on purpose: a caller that supplies no directory
// gets identifiers, never a name from somewhere else.
export const EMPTY_BUSINESS_DIRECTORY = Object.freeze({
  customerNames: new Map(),
  customerIdByOrder: new Map()
});

// Reads only what naming a customer needs, as the Director, which already
// holds both domains. No agent scope is widened to build it.
export async function createBusinessDirectory(businessMemory) {
  if (!businessMemory || typeof businessMemory.listBusinessRecords !== "function") {
    return EMPTY_BUSINESS_DIRECTORY;
  }

  const customerNames = new Map();
  const customerIdByOrder = new Map();
  // Read from the source the tools read. Left to its default, the PostgreSQL
  // memory lists demo records only, so with real data every customer stayed an
  // identifier.
  const source = businessMemory.getBusinessDataSource?.()?.recordSource;
  const scope = source ? { agentId: "director", source } : { agentId: "director" };

  for (const record of await businessMemory.listBusinessRecords({ domain: "customers", ...scope })) {
    const name = record?.data?.name;
    if (record?.id && typeof name === "string" && name.trim() !== "") {
      customerNames.set(record.id, name);
    }
  }

  // A production record names its order, and an order names its customer.
  // Following that existing key is what lets a production entry say whose
  // order is at risk instead of only quoting an order identifier.
  for (const record of await businessMemory.listBusinessRecords({ domain: "orders", ...scope })) {
    const customerId = record?.data?.customerId ?? record?.relations?.customerId;
    if (record?.id && typeof customerId === "string") {
      customerIdByOrder.set(record.id, customerId);
    }
  }

  return Object.freeze({ customerNames, customerIdByOrder });
}

// A name is reported only when it is actually known. An unresolved customer
// keeps its identifier rather than being given an invented name. Both routes
// below share this one rule, so there is a single place where an unknown
// customer is handled and a single place to get it wrong.
function customerNameFor(customerId, directory) {
  if (typeof customerId !== "string") {
    return null;
  }
  return directory.customerNames.get(customerId) ?? customerId;
}

function directCustomerName(item, directory) {
  if (typeof item?.customerName === "string" && item.customerName.trim() !== "") {
    return item.customerName;
  }
  return customerNameFor(item?.customerId, directory);
}

// Reached only through the order the record names. A material shortage names
// an order too, but its subject is the material, not whoever ordered it: this
// is why the indirect route is the last one tried, never the first.
function customerNameThroughOrder(item, directory) {
  if (typeof item?.orderId !== "string") {
    return null;
  }
  return customerNameFor(directory.customerIdByOrder.get(item.orderId) ?? null, directory);
}

// The human-readable text a tool already produced, most specific first.
function ownName(item) {
  for (const field of ["productName", "item", "label", "subject", "topic", "campaign", "supplierName", "channel"]) {
    const value = item?.[field];
    if (typeof value === "string" && value.trim() !== "") {
      return value;
    }
  }
  return null;
}

function businessSubject(item, directory) {
  return directCustomerName(item, directory) ?? ownName(item) ?? customerNameThroughOrder(item, directory);
}

// An amount is always reported with its currency. Amounts are never added up
// here: one entry is one amount, and summing across currencies would invent
// money that does not exist.
function describeAmount(item) {
  if (typeof item?.amount !== "number" || typeof item?.currency !== "string") {
    return null;
  }
  return `${item.amount} ${item.currency}`;
}

function describeQuantity(item) {
  const missing = item?.shortage ?? item?.missingQuantity;
  if (typeof missing !== "number") {
    return null;
  }
  const unit = typeof item?.unit === "string" && item.unit.trim() !== "" ? ` ${item.unit}` : "";
  return `manque ${missing}${unit}`;
}

// Each of these renders one named numeric field as the phrase that field
// already means. timing and reason are passed through: the tools produce them
// as readable text already.
function describeState(item) {
  const fragments = [];
  if (typeof item?.timing === "string" && item.timing.trim() !== "") {
    fragments.push(item.timing);
  }
  if (typeof item?.daysLate === "number" && item.daysLate > 0) {
    fragments.push(`en retard de ${item.daysLate} jour(s)`);
  } else if (item?.dueStatus === "due_today") {
    fragments.push("echeance aujourd'hui");
  }
  if (typeof item?.noResponseDays === "number" && item.noResponseDays > 0) {
    fragments.push(`sans reponse depuis ${item.noResponseDays} jour(s)`);
  }
  if (typeof item?.daysOpen === "number" && item.daysOpen > 0) {
    fragments.push(`ouvert depuis ${item.daysOpen} jour(s)`);
  }
  return fragments.length > 0 ? fragments.join(", ") : null;
}

// Last resort only: an item carrying no business information at all is still
// reported, by its identifier, rather than silently dropped.
function itemFallbackLabel(item) {
  for (const field of ["id", "orderId", "lineId"]) {
    const value = item?.[field];
    if (typeof value === "string" && value.trim() !== "") {
      return value;
    }
  }
  return "Signal sans libelle";
}

// Exported so a structural test can assert the rendering rules directly
// instead of only through one demo data set.
export function describeBusinessItem(item, directory = EMPTY_BUSINESS_DIRECTORY) {
  const subject = businessSubject(item, directory);
  // When the subject is the customer, the record still has a title of its own:
  // a legal file says "Demo Client Atlas" and "Demo Contract Renewal", and a
  // manager needs both. It is skipped when it is already the subject.
  const title = ownName(item);
  const fragments = [
    subject,
    title === subject ? null : title,
    describeAmount(item),
    describeQuantity(item),
    describeState(item)
  ].filter((fragment) => fragment !== null);

  if (fragments.length === 0) {
    return itemFallbackLabel(item);
  }
  const reason = typeof item?.reason === "string" && item.reason.trim() !== "" ? item.reason : null;
  if (reason) {
    fragments.push(reason);
  }
  return fragments.join(" - ");
}

export function collectedItemIdentity(domain, item) {
  const identity = item?.id ?? item?.lineId ?? item?.orderId ?? item?.subject ?? item?.label;
  if (identity === null || identity === undefined) {
    return null;
  }
  // The separator cannot appear in an identifier, so two different pairs
  // never collide into the same key.
  return `${domain ?? ""}\u0000${identity}`;
}

// The first occurrence wins, and steps run in plan order with the historical
// tool first: what the Director already reported stays what it reports.
function collectItems(agentResults, predicate, directory = EMPTY_BUSINESS_DIRECTORY) {
  const collected = [];
  const seen = new Set();
  for (const result of agentResults) {
    const items = Array.isArray(result.result?.items) ? result.result.items : [];
    for (const item of items) {
      if (!predicate({ agent: result.agent, tool: result.tool, item })) {
        continue;
      }
      const identity = collectedItemIdentity(result.domain, item);
      if (identity !== null) {
        if (seen.has(identity)) {
          continue;
        }
        seen.add(identity);
      }
      collected.push(Object.freeze({
        agent: result.agent,
        tool: result.tool,
        domain: result.domain,
        dataSource: result.dataSource,
        sourceProvider: result.sourceProvider,
        sourceId: result.sourceId,
        // What a manager reads. The raw record stays available under item,
        // and its identifier under reference, so nothing is lost.
        label: describeBusinessItem(item, directory),
        reference: itemFallbackLabel(item),
        item
      }));
    }
  }
  return collected;
}

function createDecisionsRequired(request, agentResults = [], directory = EMPTY_BUSINESS_DIRECTORY) {
  return [
    ...createApprovalDecisions(request),
    ...createBusinessDecisions(agentResults, directory)
  ];
}

function createApprovalDecisions(request) {
  return (request.approvals ?? []).map((approval) => Object.freeze({
    type: "approval",
    approvalId: approval.id,
    status: approval.status,
    agent: approval.requestingAgent,
    action: approval.requestedAction,
    risk: approval.risk,
    reason: approval.reason
  }));
}

// What makes a signal a risk. Severity is read without its case because the
// records do not agree on one: urgency and status are lower case, priority is
// upper case on some records and lower on others. Compared as written,
// "critical" matched nothing, and the single most severe signal of the set
// never reached the risks heading at all.
const BLOCKING_STATES = Object.freeze(["critical", "high", "watch", "blocked", "attention_required"]);
const BLOCKING_SEVERITIES = Object.freeze(["critical", "high"]);

function lowerCased(value) {
  return typeof value === "string" ? value.toLowerCase() : null;
}

export function isBlockingSignal(item) {
  return (
    BLOCKING_STATES.includes(lowerCased(item?.urgency)) ||
    BLOCKING_STATES.includes(lowerCased(item?.status)) ||
    BLOCKING_SEVERITIES.includes(lowerCased(item?.priority)) ||
    BLOCKING_SEVERITIES.includes(lowerCased(item?.delayRisk))
  );
}

// One predicate, used to build the decisions and to know which signals are
// already awaiting one. Two copies would drift.
function requiresBusinessDecision({ item }) {
  return item.requiresDecision === true;
}

function createBusinessDecisions(agentResults, directory) {
  return collectItems(agentResults, requiresBusinessDecision, directory)
    .map((entry) => Object.freeze({
      type: "business_decision",
      agent: entry.agent,
      tool: entry.tool,
      // The decision names the signal it is about, not only its identifier.
      label: entry.label,
      itemId: entry.item.id ?? entry.item.orderId ?? entry.item.subject ?? entry.item.label,
      priority: entry.item.urgency ?? entry.item.priority ?? entry.item.delayRisk ?? entry.item.status ?? "attention",
      reason: entry.item.decision ?? "Review this demo signal before acting."
    }));
}

function summarizeAuditEvents(events) {
  return events.map((event) => Object.freeze({
    type: event.type,
    agentId: event.agentId,
    resourceType: event.resourceType,
    resourceId: event.resourceId,
    executionId: event.executionId,
    createdAt: event.createdAt
  }));
}

function normalizeRequestBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, error: "Request body must be an object." };
  }

  if (body.payload !== undefined && !isJsonObject(body.payload)) {
    return { ok: false, error: "payload must be an object when provided." };
  }

  // Identity is never taken from the request body.
  if (body.createdById !== undefined) {
    return { ok: false, error: "createdById is not accepted: the authenticated principal is the author." };
  }

  const message = normalizeText(body.message);
  const title = normalizeText(body.title) ?? message;
  const payload = { ...(body.payload ?? {}) };
  if (message) {
    payload.message = message;
  }

  if (!title && Object.keys(payload).length === 0) {
    return { ok: false, error: "message, title, or payload is required." };
  }

  return {
    ok: true,
    value: {
      title,
      source: typeof body.source === "string" ? body.source : "api",
      status: "received",
      payload,
      metadata: isJsonObject(body.metadata) ? body.metadata : {},
      // createdById is assigned from the authenticated principal by the route.
      createdById: null
    }
  };
}

function isJsonObject(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

function normalizeText(value) {
  if (typeof value !== "string") {
    return null;
  }

  const normalized = value.trim();
  return normalized.length > 0 ? normalized : null;
}

function normalizeApprovalDecisionBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: true, value: { decisionReason: null } };
  }

  // The approver is the authenticated principal. Accepting it from the body is
  // exactly how an approval could be forged, so it is refused outright.
  if (body.approverId !== undefined) {
    return { ok: false, error: "approverId is not accepted: the authenticated principal is the approver." };
  }

  return {
    ok: true,
    value: { decisionReason: normalizeText(body.decisionReason) }
  };
}

function createErrorResponse(message, error) {
  return {
    error: message,
    details: {
      name: error?.name ?? "Error",
      code: error?.code
    }
  };
}

function sendDomainError(reply, message, error) {
  return reply.code(statusCodeForError(error)).send(createErrorResponse(message, error));
}

function basenameForHeader(name) {
  return String(name).replace(/["\r\n\\/]/g, "_");
}

function statusCodeForError(error) {
  if (error instanceof PlannerConfigurationError) {
    return 500;
  }

  if (error instanceof PlannerContractError) {
    return 400;
  }

  if (error instanceof PlanningError) {
    return 500;
  }

  if (error instanceof ApprovalStateError || error instanceof ToolExecutionServiceError) {
    if (error.code === "APPROVAL_NOT_FOUND") {
      return 404;
    }
    if (["AGENT_NOT_ALLOWED", "PERMISSION_DENIED", "APPROVAL_REJECTED"].includes(error.code)) {
      return 403;
    }
    if (["APPROVAL_REQUIRED", "APPROVAL_ALREADY_APPROVED", "APPROVAL_ALREADY_REJECTED", "APPROVAL_ALREADY_EXECUTED", "APPROVAL_ALREADY_PROCESSED"].includes(error.code)) {
      return 409;
    }
    if (["APPROVAL_INVALID", "INVALID_INPUT", "TOOL_NOT_FOUND"].includes(error.code)) {
      return 400;
    }
  }
  return 500;
}
