import { AccountError } from "./accounts.js";
import { COMPANY_STATUSES } from "./companies.js";
import { AGENT_SCOPES, OFFER_MODULES } from "./offers.js";

// The creation queue and the subscription states (étape 3).
//
// The portal never makes a cockpit itself: it writes a job in its database. The
// creation service, on the machine and outside the portal (scripts/provision.sh,
// every minute from cron), takes the oldest job, runs scripts/tenant.sh with the
// arguments this module gives, and says how it went. Only that service touches
// Docker; the portal, open to the internet, cannot.
//
// The states: provisioning (waiting for its cockpit) → trial (the offer's days
// of trial) → payment_pending (the trial is over; still open) → suspended after
// the grace days (the cockpit turns read-only, its data kept) → active once
// paid. terminated is set by hand.

// What a company must adjust when it moves to an offer with less (cahier des
// charges plateforme, section 11 : « lors d'une baisse d'offre, conserver les
// données et demander les ajustements nécessaires »). Nothing is deleted: each
// line says what goes past the new limit and what to do about it. Empty when
// the new offer holds everything the company uses.
const SCOPE_RANK = Object.freeze({ essentials: 1, team: 2, library: 3 });
const bounded = (value) => value !== null && value !== undefined;
export function offerAdjustments({ from = null, to, members = 0, invited = 0 }) {
  const lines = [];
  if (bounded(to.maxUsers) && members > to.maxUsers) {
    lines.push(`${members} membres actifs pour ${to.maxUsers} places : suspendre ou retirer ${members - to.maxUsers} accès. Les données sont gardées.`);
  } else if (bounded(to.maxUsers) && members + invited > to.maxUsers) {
    lines.push(`${invited} invitation${invited > 1 ? "s" : ""} en attente et ${members} membres pour ${to.maxUsers} places : annuler ${members + invited - to.maxUsers} invitation${members + invited - to.maxUsers > 1 ? "s" : ""}.`);
  }
  // Modules the company had and the new offer does not open.
  const had = from?.modules ?? Object.keys(OFFER_MODULES);
  const closed = to.modules ? had.filter((module) => !to.modules.includes(module)) : [];
  if (from && closed.length > 0) {
    lines.push(`Modules qui se ferment : ${closed.map((module) => OFFER_MODULES[module] ?? module).join(" ; ")}. Leurs données sont gardées et reviennent avec une offre qui les ouvre.`);
  }
  if (from && (SCOPE_RANK[to.agentScope] ?? 0) < (SCOPE_RANK[from.agentScope] ?? 0)) {
    lines.push(`Agents : ${AGENT_SCOPES[to.agentScope]?.label ?? to.agentScope} au lieu de ${AGENT_SCOPES[from.agentScope]?.label ?? from.agentScope}. Les agents hors de l'offre ne répondent plus ; ce qu'ils ont fait est gardé.`);
  }
  if (from && bounded(to.maxAgents) && (!bounded(from.maxAgents) || to.maxAgents < from.maxAgents)) {
    lines.push(`${to.maxAgents} agents au plus : choisir dans le cockpit ceux qui restent actifs.`);
  }
  if (from && bounded(to.aiBudgetUsd) && (!bounded(from.aiBudgetUsd) || to.aiBudgetUsd < from.aiBudgetUsd)) {
    lines.push(`Budget IA mensuel ramené à ${to.aiBudgetUsd} USD : au-delà, les agents s'arrêtent jusqu'au mois suivant ou jusqu'à un pack accepté.`);
  }
  if (from && bounded(to.storageMb) && (!bounded(from.storageMb) || to.storageMb < from.storageMb)) {
    lines.push(`Stockage ramené à ${to.storageMb} Mo : vérifier dans le cockpit la place utilisée ; rien n'est effacé, mais plus rien ne s'ajoute au-delà.`);
  }
  return lines;
}

// The team a new cockpit starts with, from the sector answered at creation.
export const SECTOR_TEMPLATE = Object.freeze({
  fabrication: "fabricant",
  services: "services",
  negoce: "commerce",
  autre: "services"
});

export const JOB_KINDS = Object.freeze({ create: "Création du cockpit", suspend: "Suspension", resume: "Réactivation", plan: "Changement d'offre" });
export const DEFAULT_GRACE_DAYS = 7;
const STALE_MINUTES = 30;
const DAY = 24 * 60 * 60 * 1000;

// A value of an option given to tenant.sh: one line, no NUL; the service passes
// each argument as it is (xargs -0), never through a shell.
const flat = (value) => String(value ?? "").replace(/[\0\r\n]+/g, " ").trim();
const limitArgument = (value) => (value === null || value === undefined ? "none" : String(value));

export function graceDaysFromEnv(env = process.env) {
  const days = Number.parseInt(String(env.PLATFORM_GRACE_DAYS ?? ""), 10);
  return Number.isInteger(days) && days >= 0 ? days : DEFAULT_GRACE_DAYS;
}

export function createProvisioningService({ store, clock = () => new Date(), graceDays = DEFAULT_GRACE_DAYS }) {
  const companyOf = async (slug) => {
    const company = await store.findCompanyBySlug(slug);
    if (!company) {
      throw new AccountError(`Aucune entreprise ${slug}.`, "COMPANY_UNKNOWN", 404);
    }
    return company;
  };

  // The arguments of scripts/tenant.sh for a job.
  async function tenantArguments(job, company) {
    if (job.kind !== "create" && job.kind !== "plan") {
      return [job.kind, company.slug];
    }
    const offer = company.offerId ? await store.findOffer(company.offerId) : null;
    if (!offer) {
      throw new AccountError(`L'entreprise ${company.slug} n'a pas d'offre.`, "OFFER_MISSING");
    }
    // A new offer for a cockpit that exists: its limits, its data kept.
    if (job.kind === "plan") {
      return [
        "plan",
        company.slug,
        `--plan=${AGENT_SCOPES[offer.agentScope].cockpitPlan}`,
        `--plan-label=${flat(offer.label)}`,
        `--max-users=${limitArgument(offer.maxUsers)}`,
        `--max-agents=${limitArgument(offer.maxAgents)}`,
        `--ai-budget=${limitArgument(offer.aiBudgetUsd)}`,
        `--modules=${offer.modules?.length ? offer.modules.join(",") : "all"}`,
        `--storage-mb=${limitArgument(offer.storageMb ?? null)}`
      ];
    }
    return [
      "create",
      company.slug,
      `--name=${flat(company.legalName)}`,
      `--short-name=${flat(company.tradeName)}`,
      `--email=${flat(company.contactEmail)}`,
      `--plan=${AGENT_SCOPES[offer.agentScope].cockpitPlan}`,
      `--modele=${SECTOR_TEMPLATE[company.sector] ?? "services"}`,
      `--plan-label=${flat(offer.label)}`,
      `--max-users=${limitArgument(offer.maxUsers)}`,
      `--max-agents=${limitArgument(offer.maxAgents)}`,
      `--ai-budget=${limitArgument(offer.aiBudgetUsd)}`,
      `--modules=${offer.modules?.length ? offer.modules.join(",") : "all"}`,
      `--storage-mb=${limitArgument(offer.storageMb ?? null)}`
    ];
  }

  return Object.freeze({
    // The oldest job waiting and what to run for it, or null when none waits.
    async claim() {
      const staleBefore = new Date(clock().getTime() - STALE_MINUTES * 60 * 1000).toISOString();
      const job = await store.claimJob({ staleBefore });
      if (!job) {
        return null;
      }
      const company = await store.findCompanyById(job.companyId);
      try {
        return { job, slug: company.slug, args: await tenantArguments(job, company) };
      } catch (error) {
        await store.finishJob(job.id, { status: "failed", error: error.message });
        throw error;
      }
    },

    // Done: a created cockpit opens its trial (or waits for payment when the
    // offer has no trial). cockpitUrl is the address the service gave it.
    async finish(jobId, { cockpitUrl = null } = {}) {
      const job = await store.findJob(jobId);
      if (!job || job.status !== "running") {
        throw new AccountError(`Aucun travail en cours n° ${jobId}.`, "JOB_UNKNOWN", 404);
      }
      const company = await store.findCompanyById(job.companyId);
      if (job.kind === "create") {
        let url;
        try {
          url = new URL(cockpitUrl);
        } catch {
          throw new AccountError("Adresse du cockpit créé invalide.", "URL_INVALID");
        }
        if (url.protocol !== "https:") {
          throw new AccountError("L'adresse du cockpit créé doit être en https.", "URL_INVALID");
        }
        const offer = company.offerId ? await store.findOffer(company.offerId) : null;
        // A code gives its days of trial where they are more than the offer's.
        const trialDays = Math.max(offer?.trialDays ?? 0, company.promoTrialDays ?? 0);
        await store.updateCompany(company.id, {
          cockpitUrl: url.origin,
          status: trialDays > 0 ? "trial" : "payment_pending",
          trialEndsAt: trialDays > 0 ? new Date(clock().getTime() + trialDays * DAY).toISOString() : null
        });
      }
      await store.finishJob(job.id, { status: "done" });
      await store.record({ type: "job_done", metadata: { slug: company.slug, kind: job.kind } });
      // A company has one job waiting or running at most: a change made while
      // this one ran (paid during its suspension, suspended again during its
      // reactivation) was not queued, so it is caught up now.
      const now = await store.findCompanyById(company.id);
      const closed = now.status === "suspended" || now.status === "terminated";
      // A change of offer does not say what the cockpit's state is: it is put
      // as the company's is.
      if (closed && job.kind !== "suspend") {
        await store.enqueueJob({ companyId: now.id, kind: "suspend" });
      } else if (!closed && (job.kind === "suspend" || (job.kind === "plan" && job.createdAt && now.statusChangedAt > job.createdAt))) {
        await store.enqueueJob({ companyId: now.id, kind: "resume" });
      }
      return now;
    },

    // Failed: the company keeps its state (provisioning for a creation) and the
    // reason is kept for the platform's administration.
    async fail(jobId, reason) {
      const job = await store.finishJob(jobId, { status: "failed", error: flat(reason).slice(0, 500) || "échec sans message" });
      if (!job) {
        throw new AccountError(`Aucun travail en cours n° ${jobId}.`, "JOB_UNKNOWN", 404);
      }
      const company = await store.findCompanyById(job.companyId);
      await store.record({ type: "job_failed", metadata: { slug: company?.slug, kind: job.kind } });
      return job;
    },

    // Once a day: the trials that end wait for payment, and what waits for
    // payment past the grace days is suspended (its cockpit too, by the queue).
    async sweep() {
      const now = clock();
      const changes = [];
      for (const company of await store.listCompanies()) {
        if (company.status === "trial" && company.trialEndsAt && company.trialEndsAt <= now.toISOString()) {
          await store.updateCompany(company.id, { status: "payment_pending" });
          changes.push({ slug: company.slug, status: "payment_pending" });
        } else if (company.status === "payment_pending" && company.statusChangedAt && new Date(company.statusChangedAt).getTime() + graceDays * DAY <= now.getTime()) {
          await store.updateCompany(company.id, { status: "suspended" });
          await store.enqueueJob({ companyId: company.id, kind: "suspend" });
          changes.push({ slug: company.slug, status: "suspended" });
        }
      }
      for (const change of changes) {
        await store.record({ type: "subscription_changed", metadata: change });
      }
      return changes;
    },

    // By the platform's administration: paid (active), suspended, terminated,
    // or back to waiting for payment. The cockpit follows through the queue.
    async setStatus(slug, status) {
      if (!Object.hasOwn(COMPANY_STATUSES, status) || status === "provisioning") {
        throw new AccountError(`État : ${Object.keys(COMPANY_STATUSES).filter((key) => key !== "provisioning").join(", ")}.`, "STATUS_INVALID");
      }
      const company = await companyOf(slug);
      if (company.status === "provisioning") {
        throw new AccountError("Le cockpit de cette entreprise n'est pas encore créé.", "COMPANY_PROVISIONING", 409);
      }
      const closed = (value) => value === "suspended" || value === "terminated";
      const updated = await store.updateCompany(company.id, { status, ...(status === "active" ? { trialEndsAt: null } : {}) });
      if (closed(status) && !closed(company.status)) {
        await store.enqueueJob({ companyId: company.id, kind: "suspend" });
      } else if (!closed(status) && closed(company.status)) {
        await store.enqueueJob({ companyId: company.id, kind: "resume" });
      }
      await store.record({ type: "subscription_changed", metadata: { slug, status, by: "administration" } });
      return updated;
    },

    // Another offer for a company whose cockpit exists (cahier des charges,
    // section 11): its data is kept, its cockpit gets the new limits through
    // the queue. A lower offer is not refused: what goes past its limits is
    // said, for the company to adjust (its members above the seats).
    async changeOffer(slug, offerId, { by = "administration" } = {}) {
      const company = await companyOf(slug);
      if (company.status === "provisioning" || company.status === "terminated") {
        throw new AccountError(company.status === "provisioning" ? "Le cockpit de cette entreprise n'est pas encore créé." : "Cette entreprise est résiliée.", "COMPANY_NOT_CHANGEABLE", 409);
      }
      const offer = typeof offerId === "string" ? await store.findOffer(offerId) : null;
      if (!offer) {
        throw new AccountError("Offre inconnue.", "OFFER_UNKNOWN", 404);
      }
      if (offer.id === company.offerId) {
        throw new AccountError(`L'entreprise a déjà l'offre ${offer.label}.`, "OFFER_SAME", 409);
      }
      const job = await store.enqueueJob({ companyId: company.id, kind: "plan" });
      if (!job) {
        throw new AccountError("Un travail est déjà en cours pour ce cockpit : réessayez une fois qu'il est fini.", "JOB_PENDING", 409);
      }
      const from = company.offerId;
      const previous = from ? await store.findOffer(from) : null;
      const updated = await store.updateCompany(company.id, { offerId: offer.id });
      const members = (await store.listMembers(company.id)).filter((member) => member.status === "active").length;
      const now = clock().toISOString();
      const invited = (await store.listInvitations(company.id)).filter((entry) => entry.status === "pending" && entry.expiresAt > now).length;
      const adjustments = offerAdjustments({ from: previous, to: offer, members, invited });
      await store.record({ type: "offer_changed", metadata: { slug, from, to: offer.id, by, adjustments: adjustments.length } });
      return { company: updated, offer, adjustments };
    },

    // A creation that failed, put back in the queue once its cause is fixed.
    async requeue(slug) {
      const company = await companyOf(slug);
      if (company.status !== "provisioning") {
        throw new AccountError("Seule une entreprise en création se relance.", "COMPANY_NOT_PROVISIONING", 409);
      }
      const job = await store.enqueueJob({ companyId: company.id, kind: "create" });
      if (!job) {
        throw new AccountError("Sa création est déjà dans la file.", "JOB_PENDING", 409);
      }
      return job;
    },

    async jobs({ status = null } = {}) {
      const jobs = await store.listJobs({ status });
      const slugs = new Map((await store.listCompanies()).map((company) => [company.id, company.slug]));
      return jobs.map((job) => ({ ...job, slug: slugs.get(job.companyId) ?? null, kindLabel: JOB_KINDS[job.kind] ?? job.kind }));
    }
  });
}
