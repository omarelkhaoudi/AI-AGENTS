import { randomUUID } from "node:crypto";
import { redact } from "./logger.js";

export const AUDIT_EVENT_TYPES = Object.freeze([
  "request_created",
  // A request that was refused because its business event already exists. It
  // names the original request, never a second one: no row is created to be
  // able to audit the absence of a row.
  "request_duplicate_skipped",
  "plan_created",
  "plan_step_created",
  "agent_selected",
  "execution_created",
  "permission_checked",
  "permission_denied",
  "agent_called",
  "tool_called",
  "tool_completed",
  "tool_failed",
  "action_prepared",
  "approval_requested",
  "approval_granted",
  "approval_rejected",
  "execution_completed",
  "execution_failed",
  "authentication_failed",
  "login_succeeded",
  "logout",
  "two_factor_enabled",
  "two_factor_disabled",
  "recovery_code_used",
  // A document validated on WhatsApp: the code of the authenticator app.
  "whatsapp_code_accepted",
  "whatsapp_code_refused",
  // A client's sheet removed, what identifies the person wiped (loi 09-08).
  "client_removed",
  // The portal suspended or removed a member: their access closed here, then
  // opened again by a ticket once the portal lets them back in.
  "portal_access_revoked",
  "portal_access_reopened",
  // The direction changed the company's sheet (names, identifiers, logo).
  "company_profile_changed",
  // Conversations past the company's retention were removed (retention.js):
  // how many and up to when, never what they said.
  "conversations_purged",
  // The direction answered the start questionnaire, or validated the start.
  "company_onboarding_answered",
  "company_onboarding_completed",
  // The owner changed what a role of the company may do (rights.js).
  "rights_changed",
  // The direction stopped everything that leaves on its own, or lifted it
  // (agent-config.js, the general stop).
  "automations_stopped",
  "automations_resumed",
  "password_changed",
  "authorization_denied",
  "rate_limit_exceeded",
  // Personal data (loi 09-08): what the cockpit holds on one person was
  // taken out for them; a request of a person was written or closed.
  "personal_data_exported",
  "privacy_request_recorded",
  "privacy_request_closed",
  // The direction took all the company's data away (GET /api/company/export).
  "data_exported",
  "accounting_pack_exported",
  // The support of the platform entered, let in by the direction for a few
  // hours from the portal (platform/support.js).
  "support_access_entered",
  // The direction added an AI pack, invoiced with the next subscription.
  "ai_pack_added",
  // A message left the company's e-mail address (POST /api/email/send).
  "email_sent",
  // WhatsApp (CDC section 11): a message of the validation centre or written
  // in the cockpit sent, failed or refused — the instruction and its
  // validated transcription, the message prepared and the one sent, the
  // person it goes to, the permission used, who validated, the result.
  "message_sent",
  "message_send_failed",
  "message_refused",
  // A voice note of the direction, said back and confirmed by « oui ».
  "voice_instruction_confirmed",
  // The same, but the direction wrote other words in its place.
  "voice_instruction_corrected",
  // A quote, an invoice, an order… issued under its number, or issued again
  // in place of the one before: which, for whom, from where.
  "document_issued",
  // One of the company's numbers added, suspended, taken back, disconnected
  // or made the main one (whatsapp-lines.js).
  "whatsapp_line_changed",
  "whatsapp_link_changed",
  // The journal itself taken out (GET /api/audit/export).
  "audit_exported",
  // The direction set or confirmed the hypotheses of the pilot's measure.
  "pilot_settings_changed",
  "follow_up_rule_changed",
  // The direction chose a level of autonomy, gave or revoked an authorisation.
  "autonomy_level_set",
  "autonomy_authorised",
  "autonomy_revoked",
  // A post of the networks decided by the direction, then published or failed.
  "publication_approved",
  "publication_refused",
  "publication_published",
  "publication_failed"
]);

// The same, as the direction reads them in the cockpit's journal.
export const AUDIT_EVENT_LABELS = Object.freeze({
  authentication_failed: "Connexion refusée",
  login_succeeded: "Connexion",
  logout: "Déconnexion",
  two_factor_enabled: "Double authentification activée",
  two_factor_disabled: "Double authentification désactivée",
  recovery_code_used: "Code de secours utilisé",
  whatsapp_code_accepted: "Code accepté sur WhatsApp",
  whatsapp_code_refused: "Code refusé sur WhatsApp",
  password_changed: "Mot de passe changé",
  authorization_denied: "Accès refusé",
  permission_denied: "Permission refusée à un agent",
  rate_limit_exceeded: "Trop de requêtes",
  approval_requested: "Validation demandée",
  approval_granted: "Validation accordée",
  approval_rejected: "Validation refusée",
  action_prepared: "Action préparée",
  client_removed: "Fiche client retirée",
  personal_data_exported: "Données d'une personne extraites",
  privacy_request_recorded: "Demande d'une personne inscrite",
  privacy_request_closed: "Demande d'une personne close",
  company_profile_changed: "Fiche de l'entreprise modifiée",
  company_onboarding_answered: "Questionnaire de démarrage renseigné",
  company_onboarding_completed: "Démarrage validé",
  rights_changed: "Droits d'un rôle modifiés",
  automations_stopped: "Arrêt général des automatismes",
  automations_resumed: "Reprise des automatismes",
  conversations_purged: "Conversations supprimées (durée de conservation)",
  data_exported: "Données de l'entreprise exportées",
  accounting_pack_exported: "Dossier comptable exporté",
  support_access_entered: "Entrée du support de la plateforme",
  portal_access_revoked: "Accès fermé depuis le portail",
  portal_access_reopened: "Accès rouvert depuis le portail",
  ai_pack_added: "Pack IA ajouté",
  email_sent: "E-mail envoyé",
  message_sent: "Message envoyé",
  message_send_failed: "Message non parti",
  message_refused: "Message refusé",
  voice_instruction_confirmed: "Vocal de la direction confirmé",
  voice_instruction_corrected: "Vocal de la direction remplacé par écrit",
  document_issued: "Document émis",
  whatsapp_line_changed: "Numéro WhatsApp modifié",
  whatsapp_link_changed: "Échange WhatsApp rattaché",
  audit_exported: "Journal exporté",
  pilot_settings_changed: "Hypothèses de la mesure du pilote modifiées",
  follow_up_rule_changed: "Règle de relance des clients modifiée",
  autonomy_level_set: "Niveau d'autonomie des agents choisi",
  autonomy_authorised: "Autorisation d'autonomie donnée",
  autonomy_revoked: "Autorisation d'autonomie révoquée",
  publication_approved: "Publication validée",
  publication_refused: "Publication refusée",
  publication_published: "Publication mise en ligne",
  publication_failed: "Publication non partie",
  request_created: "Demande reçue",
  request_duplicate_skipped: "Demande en double écartée",
  plan_created: "Plan créé",
  plan_step_created: "Étape de plan créée",
  agent_selected: "Agent choisi",
  agent_called: "Agent appelé",
  execution_created: "Exécution lancée",
  execution_completed: "Exécution terminée",
  execution_failed: "Exécution échouée",
  permission_checked: "Permission vérifiée",
  tool_called: "Outil appelé",
  tool_completed: "Outil terminé",
  tool_failed: "Outil en échec"
});
// What the journal shows first: who came in, what was refused, what was
// decided, what left. The steps of an agent's work are shown on request.
export const AUDIT_SENSITIVE_TYPES = Object.freeze(AUDIT_EVENT_TYPES.filter((type) => !["request_created", "request_duplicate_skipped", "plan_created", "plan_step_created", "agent_selected", "agent_called", "execution_created", "execution_completed", "permission_checked", "tool_called", "tool_completed"].includes(type)));

export class AuditEventError extends Error {
  constructor(message) {
    super(message);
    this.name = "AuditEventError";
  }
}

export function createAuditEvent({
  id = randomUUID(),
  type,
  actorUserId = null,
  agentId = null,
  requestId = null,
  planId = null,
  planStepId = null,
  executionId = null,
  documentId = null,
  resourceType = null,
  resourceId = null,
  metadata = {},
  createdAt = new Date().toISOString()
} = {}) {
  if (!AUDIT_EVENT_TYPES.includes(type)) {
    throw new AuditEventError(`Unknown audit event type: ${type}`);
  }

  return Object.freeze({
    id,
    type,
    actorUserId,
    agentId,
    requestId,
    planId,
    planStepId,
    executionId,
    documentId,
    resourceType,
    resourceId,
    metadata: redact(metadata),
    createdAt
  });
}
