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
  "password_changed",
  "authorization_denied",
  "rate_limit_exceeded",
  // The direction took all the company's data away (GET /api/company/export).
  "data_exported",
  "accounting_pack_exported",
  // The support of the platform entered, let in by the direction for a few
  // hours from the portal (platform/support.js).
  "support_access_entered",
  // The direction added an AI pack, invoiced with the next subscription.
  "ai_pack_added",
  // A message left the company's e-mail address (POST /api/email/send).
  "email_sent"
]);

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
