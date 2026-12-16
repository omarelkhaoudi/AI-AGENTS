import { randomUUID } from "node:crypto";
import { createAuditEvent as createAuditEventRecord } from "../observability/audit.js";
import { ApprovalStateError } from "../security/approval.js";
import { assertPublicationRecord } from "../social/publication.js";
import {
  AgentPlatformRepository,
  IdempotencyConflictError,
  RecordConflictError,
  RepositoryContractError
} from "./repository-contract.js";

const EMPTY_TWO_FACTOR = Object.freeze({ secret: null, pendingSecret: null, lastStep: null, enabledAt: null, recoveryCodeHashes: [] });

export class InMemoryRepository extends AgentPlatformRepository {
  #users = new Map();
  #apiTokens = new Map();
  #passwords = new Map();
  #twoFactor = new Map();
  #agents = new Map();
  #requests = new Map();
  // The index PostgreSQL gets from a unique constraint. Checking it and writing
  // it happen in the same tick, with no await in between, which is what makes
  // this atomic here for the same reason the constraint is atomic there.
  #requestIdempotencyKeys = new Map();
  #plans = new Map();
  #planSteps = new Map();
  #executions = new Map();
  #approvals = new Map();
  #auditEvents = new Map();
  #documents = new Map();
  #publications = new Map();
  // Same index as the one on requests, for the same reason: a duplicate must be
  // refused in the tick that would have stored it.
  #publicationIdempotencyKeys = new Map();

  upsertUser({
    id = randomUUID(),
    email = null,
    name = "Leader",
    role = "leader",
    status = "active",
    metadata = {},
    createdAt = new Date().toISOString(),
    updatedAt = createdAt
  } = {}) {
    const existing = this.#users.get(id);
    const record = freezeRecord({
      id,
      email,
      name,
      role,
      status,
      metadata: cloneValue(metadata),
      createdAt: existing?.createdAt ?? createdAt,
      updatedAt
    });
    this.#users.set(record.id, record);
    return record;
  }

  // The account of a person of the portal; not the support's temporary one.
  findUserByPortalAccount(accountId) {
    return [...this.#users.values()].find((user) => user.metadata?.portalAccountId === accountId && user.metadata?.support !== true) ?? null;
  }

  getUser(userId) {
    return this.#users.get(userId) ?? null;
  }

  createApiToken({
    id = randomUUID(),
    userId,
    name = "api-token",
    tokenHash,
    expiresAt = null,
    createdAt = new Date().toISOString()
  } = {}) {
    if (!this.#users.has(userId)) {
      throw new RepositoryContractError(`An API token requires an existing user: ${userId}`);
    }

    const record = freezeRecord({
      id,
      userId,
      name,
      tokenHash,
      expiresAt,
      revokedAt: null,
      lastUsedAt: null,
      createdAt,
      updatedAt: createdAt
    });
    this.#apiTokens.set(record.id, record);
    return record;
  }

  findApiTokenByHash(tokenHash) {
    if (typeof tokenHash !== "string" || tokenHash.length === 0) {
      return null;
    }
    return [...this.#apiTokens.values()].find((token) => token.tokenHash === tokenHash) ?? null;
  }

  listApiTokens({ userId } = {}) {
    return [...this.#apiTokens.values()].filter((token) => !userId || token.userId === userId);
  }

  revokeApiToken(tokenId, { revokedAt = new Date().toISOString() } = {}) {
    const existing = this.#apiTokens.get(tokenId);
    if (!existing) {
      return null;
    }
    const record = freezeRecord({ ...existing, revokedAt, updatedAt: revokedAt });
    this.#apiTokens.set(record.id, record);
    return record;
  }

  // Sign-in passwords, kept apart from the user record so a user read for any
  // other purpose never carries the hash.
  setUserPassword(userId, passwordHash) {
    if (!this.#users.has(userId)) {
      throw new RepositoryContractError(`A password requires an existing user: ${userId}`);
    }
    this.#passwords.set(userId, passwordHash);
  }

  // The people who can sign in (an active account with a password): what a
  // subscription's number of users counts.
  countSignInUsers() {
    return [...this.#passwords.keys()].filter((userId) => this.#users.get(userId)?.status === "active").length;
  }

  findUserCredentialByEmail(email) {
    const wanted = normalizeEmail(email);
    const user = wanted ? [...this.#users.values()].find((entry) => normalizeEmail(entry.email) === wanted) : null;
    const passwordHash = user ? this.#passwords.get(user.id) : null;
    return user && passwordHash ? { user, passwordHash, twoFactor: this.getTwoFactor(user.id) } : null;
  }

  // Two-step sign-in, kept beside the password and never on the user record.
  getTwoFactor(userId) {
    if (!this.#passwords.has(userId)) {
      return null;
    }
    return freezeRecord({ ...EMPTY_TWO_FACTOR, ...cloneValue(this.#twoFactor.get(userId) ?? {}) });
  }

  updateTwoFactor(userId, patch) {
    if (!this.#passwords.has(userId)) {
      throw new RepositoryContractError(`Two-step sign-in requires a password: ${userId}`);
    }
    const next = { ...EMPTY_TWO_FACTOR, ...(this.#twoFactor.get(userId) ?? {}), ...cloneValue(patch) };
    this.#twoFactor.set(userId, next);
    return freezeRecord({ ...next });
  }

  upsertAgent(agent) {
    const now = new Date().toISOString();
    const existing = this.#agents.get(agent.id);
    const record = freezeRecord({
      id: agent.id,
      name: agent.name,
      role: agent.role ?? existing?.role ?? "specialized_agent",
      description: agent.description,
      status: agent.status ?? existing?.status ?? "available",
      capabilities: cloneValue(agent.capabilities ?? existing?.capabilities ?? []),
      tools: cloneValue(agent.tools ?? existing?.tools ?? []),
      permissions: cloneValue(agent.permissions ?? existing?.permissions ?? []),
      metadata: cloneValue(agent.metadata ?? existing?.metadata ?? {}),
      createdAt: existing?.createdAt ?? now,
      updatedAt: now
    });
    this.#agents.set(record.id, record);
    return record;
  }

  getAgent(agentId) {
    return this.#agents.get(agentId) ?? null;
  }

  listAgents() {
    return [...this.#agents.values()];
  }

  createRequest({
    id = randomUUID(),
    title = null,
    source = "api",
    status = "received",
    payload = {},
    metadata = {},
    result = null,
    createdById = null,
    idempotencyKey = null,
    createdAt = new Date().toISOString(),
    updatedAt = createdAt
  } = {}) {
    // Refused before anything is stored: a duplicate must leave no request
    // behind, not even one created so the refusal can be reported.
    if (idempotencyKey !== null && this.#requestIdempotencyKeys.has(idempotencyKey)) {
      throw new IdempotencyConflictError("A request already holds this idempotency key.", {
        idempotencyKey,
        request: this.getRequest(this.#requestIdempotencyKeys.get(idempotencyKey))
      });
    }

    const record = freezeRecord({
      id,
      title,
      source,
      status,
      payload: cloneValue(payload),
      metadata: cloneValue(metadata),
      result: cloneValue(result),
      createdById,
      idempotencyKey,
      createdAt,
      updatedAt
    });
    this.#requests.set(record.id, record);
    if (idempotencyKey !== null) {
      this.#requestIdempotencyKeys.set(idempotencyKey, record.id);
    }
    return record;
  }

  getRequest(requestId) {
    const request = this.#requests.get(requestId);
    if (!request) {
      return null;
    }

    const plans = [...this.#plans.values()]
      .filter((plan) => plan.requestId === requestId)
      .map((plan) => ({
        ...plan,
        steps: [...this.#planSteps.values()]
          .filter((step) => step.planId === plan.id)
          .sort((first, second) => first.sequence - second.sequence)
          .map((step) => ({
            ...step,
            agent: this.getAgent(step.agentId),
            executions: [...this.#executions.values()].filter((execution) => execution.planStepId === step.id),
            approvals: [...this.#approvals.values()].filter((approval) => approval.planStepId === step.id),
            auditEvents: [...this.#auditEvents.values()].filter((event) => event.planStepId === step.id)
          }))
      }));

    return freezeRecord({
      ...request,
      createdBy: request.createdById ? this.getUser(request.createdById) : null,
      plans,
      executions: [...this.#executions.values()].filter((execution) => execution.requestId === requestId),
      approvals: [...this.#approvals.values()].filter((approval) => approval.requestId === requestId),
      auditEvents: [...this.#auditEvents.values()].filter((event) => event.requestId === requestId),
      documents: [...this.#documents.values()].filter((document) => document.requestId === requestId)
    });
  }

  updateRequest(requestId, patch = {}) {
    const existing = this.#requests.get(requestId);
    if (!existing) {
      return null;
    }

    const record = freezeRecord({
      ...existing,
      ...cloneValue(patch),
      id: existing.id,
      updatedAt: new Date().toISOString()
    });
    this.#requests.set(record.id, record);
    return record;
  }

  createPlan({
    id = randomUUID(),
    requestId,
    createdByAgentId = "director",
    status = "created",
    summary = null,
    metadata = {},
    createdAt = new Date().toISOString(),
    updatedAt = createdAt
  } = {}) {
    const record = freezeRecord({
      id,
      requestId,
      createdByAgentId,
      status,
      summary,
      metadata: cloneValue(metadata),
      createdAt,
      updatedAt
    });
    this.#plans.set(record.id, record);
    return record;
  }

  createPlanStep({
    id = randomUUID(),
    planId,
    agentId,
    sequence,
    status = "pending",
    actionType = null,
    toolName = null,
    input = null,
    output = null,
    error = null,
    requiresApproval = false,
    createdAt = new Date().toISOString(),
    updatedAt = createdAt
  } = {}) {
    const record = freezeRecord({
      id,
      planId,
      agentId,
      sequence,
      status,
      actionType,
      toolName,
      input: cloneValue(input),
      output: cloneValue(output),
      error: cloneValue(error),
      requiresApproval,
      createdAt,
      updatedAt
    });
    this.#planSteps.set(record.id, record);
    return record;
  }

  saveExecution(record) {
    const now = new Date().toISOString();
    const id = record.id ?? record.executionId ?? randomUUID();
    const saved = freezeRecord({
      id,
      executionId: record.executionId ?? id,
      requestId: record.requestId ?? null,
      planId: record.planId ?? null,
      planStepId: record.planStepId ?? null,
      agentId: record.agentId ?? null,
      status: record.status ?? "completed",
      input: cloneValue(record.input ?? null),
      output: cloneValue(record.output ?? null),
      error: cloneValue(record.error ?? null),
      metadata: cloneValue(record.metadata ?? {}),
      startedAt: record.startedAt ?? now,
      finishedAt: record.finishedAt ?? null,
      durationMs: record.durationMs ?? null,
      createdAt: record.createdAt ?? now,
      updatedAt: record.updatedAt ?? now
    });
    this.#executions.set(saved.id, saved);
    return saved;
  }

  getExecution(executionId) {
    return (
      this.#executions.get(executionId) ??
      [...this.#executions.values()].find((record) => record.executionId === executionId) ??
      null
    );
  }

  listExecutions() {
    return [...this.#executions.values()];
  }

  saveApproval(approval) {
    const record = freezeRecord({
      ...approval,
      id: approval.id ?? randomUUID(),
      metadata: cloneValue(approval.metadata ?? {}),
      updatedAt: approval.updatedAt ?? new Date().toISOString()
    });
    this.#approvals.set(record.id, record);
    return record;
  }

  createApproval({
    id = randomUUID(),
    requestId = null,
    planStepId = null,
    requestingAgent,
    requestedByAgentId = null,
    approverId = null,
    requestedAction,
    reason,
    affectedResource,
    risk = "medium",
    status = "pending",
    decisionReason = null,
    metadata = {},
    createdAt = new Date().toISOString(),
    updatedAt = createdAt,
    decidedAt = null
  } = {}) {
    return this.saveApproval({
      id,
      requestId,
      planStepId,
      requestingAgent,
      requestedByAgentId,
      approverId,
      requestedAction,
      reason,
      affectedResource,
      risk,
      status,
      decisionReason,
      metadata,
      createdAt,
      updatedAt,
      decidedAt
    });
  }

  getApproval(approvalId) {
    return this.#approvals.get(approvalId) ?? null;
  }

  listApprovals() {
    return [...this.#approvals.values()];
  }

  listPendingApprovals(filters = {}) {
    return [...this.#approvals.values()].filter((approval) => {
      if (!["pending", "requested"].includes(approval.status)) {
        return false;
      }
      if (filters.requestId && approval.requestId !== filters.requestId) {
        return false;
      }
      if (filters.planStepId && approval.planStepId !== filters.planStepId) {
        return false;
      }
      return true;
    });
  }

  approveApproval(approvalId, { approverId = null, decisionReason = null, metadata = {} } = {}) {
    const approval = requireApproval(this.getApproval(approvalId), approvalId);
    assertApprovalCanTransition(approval);
    return this.saveApproval({
      ...approval,
      status: "approved",
      approverId,
      decisionReason,
      metadata: {
        ...cloneValue(approval.metadata ?? {}),
        ...cloneValue(metadata)
      },
      decidedAt: new Date().toISOString()
    });
  }

  rejectApproval(approvalId, { approverId = null, decisionReason = null, metadata = {} } = {}) {
    const approval = requireApproval(this.getApproval(approvalId), approvalId);
    assertApprovalCanTransition(approval);
    return this.saveApproval({
      ...approval,
      status: "rejected",
      approverId,
      decisionReason,
      metadata: {
        ...cloneValue(approval.metadata ?? {}),
        ...cloneValue(metadata)
      },
      decidedAt: new Date().toISOString()
    });
  }

  markApprovalExecuted(approvalId, { executionId, executedAt = new Date().toISOString() } = {}) {
    const approval = requireApproval(this.getApproval(approvalId), approvalId);
    if (approval.status !== "approved") {
      throw new ApprovalStateError("Approval must be approved before execution.", statusToExecutionCode(approval.status), {
        approvalId,
        status: approval.status
      });
    }
    if (approval.metadata?.executedAt || approval.metadata?.executionId) {
      throw new ApprovalStateError("Approval has already been executed.", "APPROVAL_ALREADY_EXECUTED", {
        approvalId,
        executionId: approval.metadata.executionId
      });
    }

    return this.saveApproval({
      ...approval,
      metadata: {
        ...cloneValue(approval.metadata ?? {}),
        executionId,
        executedAt
      }
    });
  }

  createAuditEvent(event) {
    const record = createAuditEventRecord(event);
    this.#auditEvents.set(record.id, record);
    return record;
  }

  listAuditEvents(filters = {}) {
    return [...this.#auditEvents.values()].filter((event) => {
      if (filters.requestId && event.requestId !== filters.requestId) {
        return false;
      }
      if (filters.type && event.type !== filters.type) {
        return false;
      }
      return true;
    });
  }

  createDocument({
    id = randomUUID(),
    requestId = null,
    uploadedById = null,
    name,
    mimeType = null,
    storageKey,
    checksum = null,
    sizeBytes = null,
    metadata = {},
    createdAt = new Date().toISOString(),
    updatedAt = createdAt
  } = {}) {
    const record = freezeRecord({
      id,
      requestId,
      uploadedById,
      name,
      mimeType,
      storageKey,
      checksum,
      sizeBytes,
      metadata: cloneValue(metadata),
      createdAt,
      updatedAt
    });
    this.#documents.set(record.id, record);
    return record;
  }

  getDocument(documentId) {
    return this.#documents.get(documentId) ?? null;
  }

  createPublication(publication = {}) {
    const idempotencyKey = publication.idempotencyKey ?? null;
    // PostgreSQL refuses a second row under a taken identifier through the
    // primary key. Memory refuses it here, so neither repository silently
    // replaces a publication that already exists.
    if (publication.id && this.#publications.has(publication.id)) {
      throw new RecordConflictError("A publication already holds this identifier.", { id: publication.id });
    }

    if (idempotencyKey !== null && this.#publicationIdempotencyKeys.has(idempotencyKey)) {
      throw new IdempotencyConflictError("A publication already holds this idempotency key.", {
        idempotencyKey,
        publication: this.getPublication(this.#publicationIdempotencyKeys.get(idempotencyKey))
      });
    }

    const record = this.savePublication(publication);
    if (idempotencyKey !== null) {
      this.#publicationIdempotencyKeys.set(idempotencyKey, record.id);
    }
    return record;
  }

  // Low level on purpose, and documented as such on the contract: it stores the
  // record it is given rather than moving a publication from one state to
  // another. What it refuses is a record that is not a valid publication.
  savePublication(publication) {
    const validated = assertPublicationRecord({
      ...publication,
      id: publication.id ?? randomUUID(),
      updatedAt: publication.updatedAt ?? new Date().toISOString()
    });
    const record = freezeRecord({
      ...validated,
      hashtags: cloneValue(validated.hashtags ?? []),
      metadata: cloneValue(validated.metadata ?? {}),
      error: cloneValue(validated.error ?? null)
    });
    this.#publications.set(record.id, record);
    return record;
  }

  getPublication(publicationId) {
    return this.#publications.get(publicationId) ?? null;
  }

  listPublications(filters = {}) {
    return [...this.#publications.values()].filter((publication) => {
      if (filters.status && publication.status !== filters.status) {
        return false;
      }
      if (filters.channel && publication.channel !== filters.channel) {
        return false;
      }
      if (filters.requestId && publication.requestId !== filters.requestId) {
        return false;
      }
      // A calendar window reads planned publications: one with no date is not
      // in any window, rather than in all of them. An absent bound is absent
      // whether it arrives as undefined or as null, and the Prisma repository
      // reads it with the same rule.
      const from = filters.from ?? null;
      const to = filters.to ?? null;
      if (from !== null || to !== null) {
        if (!publication.scheduledAt) {
          return false;
        }
        const at = new Date(publication.scheduledAt).getTime();
        if (from !== null && at < new Date(from).getTime()) {
          return false;
        }
        if (to !== null && at > new Date(to).getTime()) {
          return false;
        }
      }
      return true;
    });
  }

  async transaction(callback) {
    return callback(this);
  }

  // The company's books, as the database keeps them (prisma-repository.js).
  async readBook(name) {
    this.books ??= new Map();
    const found = this.books.get(name);
    return found ? { state: structuredClone(found.state), importedFrom: found.importedFrom } : null;
  }

  async listBooks() {
    this.books ??= new Map();
    return [...this.books.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, row]) => ({ name, state: structuredClone(row.state) }));
  }

  async writeBook(name, state, { importedFrom = null } = {}) {
    this.books ??= new Map();
    const known = this.books.get(name);
    this.books.set(name, { state: structuredClone(state), importedFrom: known?.importedFrom ?? importedFrom });
  }

  async deleteBook(name) {
    this.books ??= new Map();
    return this.books.delete(name);
  }

  async disconnect() {
    return undefined;
  }
}

// Emails are compared the way people type them: case and surrounding spaces do
// not make a different account.
export function normalizeEmail(email) {
  return typeof email === "string" ? email.trim().toLowerCase() : "";
}

function cloneValue(value) {
  return value === undefined ? undefined : structuredClone(value);
}

function freezeRecord(record) {
  return Object.freeze(record);
}

function requireApproval(approval, approvalId) {
  if (!approval) {
    throw new ApprovalStateError(`Approval not found: ${approvalId}`, "APPROVAL_NOT_FOUND", {
      approvalId
    });
  }
  return approval;
}

function assertApprovalCanTransition(approval) {
  if (approval.status === "approved") {
    throw new ApprovalStateError("Approval is already approved.", "APPROVAL_ALREADY_APPROVED", {
      approvalId: approval.id,
      status: approval.status
    });
  }
  if (approval.status === "rejected") {
    throw new ApprovalStateError("Approval is already rejected.", "APPROVAL_ALREADY_REJECTED", {
      approvalId: approval.id,
      status: approval.status
    });
  }
  if (!["pending", "requested"].includes(approval.status)) {
    throw new ApprovalStateError("Approval cannot be processed from its current status.", "APPROVAL_ALREADY_PROCESSED", {
      approvalId: approval.id,
      status: approval.status
    });
  }
}

function statusToExecutionCode(status) {
  if (status === "rejected") {
    return "APPROVAL_REJECTED";
  }
  if (status === "pending" || status === "requested") {
    return "APPROVAL_REQUIRED";
  }
  return "APPROVAL_NOT_APPROVED";
}
