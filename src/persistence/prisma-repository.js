import { randomUUID } from "node:crypto";
import { createAuditEvent as createAuditEventRecord } from "../observability/audit.js";
import { ApprovalStateError } from "../security/approval.js";
import { assertPublicationRecord } from "../social/publication.js";
import { AgentPlatformRepository, IdempotencyConflictError, RecordConflictError } from "./repository-contract.js";
import { createSecretBoxFromEnv, isSealed } from "../security/secret-box.js";

// The authenticator's secret is sealed in the database when the server holds
// a key (secret-box.js); it is opened here, on its way to the code that
// checks a code.
function twoFactorOf(credential, box) {
  return Object.freeze({
    secret: box.open(credential.totpSecret ?? null),
    pendingSecret: box.open(credential.totpPendingSecret ?? null),
    lastStep: credential.totpLastStep ?? null,
    enabledAt: credential.totpEnabledAt ? new Date(credential.totpEnabledAt).toISOString() : null,
    recoveryCodeHashes: Array.isArray(credential.recoveryCodeHashes) ? credential.recoveryCodeHashes : []
  });
}

export class PrismaRepository extends AgentPlatformRepository {
  constructor({ prisma, transactional = false, secretBox = createSecretBoxFromEnv() }) {
    super();
    if (!prisma) {
      throw new Error("PrismaRepository requires a PrismaClient instance.");
    }
    this.prisma = prisma;
    this.secretBox = secretBox;
    this.transactional = transactional;
  }

  static async create() {
    return new PrismaRepository({ prisma: await createPrismaClient() });
  }

  async upsertUser(input = {}) {
    const id = input.id ?? randomUUID();
    return this.prisma.user.upsert({
      where: { id },
      create: {
        id,
        email: input.email ?? null,
        name: input.name ?? "Leader",
        role: input.role ?? "leader",
        status: input.status ?? "active",
        metadata: input.metadata ?? {}
      },
      update: {
        email: input.email ?? null,
        name: input.name ?? "Leader",
        role: input.role ?? "leader",
        status: input.status ?? "active",
        metadata: input.metadata ?? {}
      }
    });
  }

  // The account of a person of the portal; not the support's temporary one.
  async findUserByPortalAccount(accountId) {
    const users = await this.prisma.user.findMany({ where: { metadata: { path: ["portalAccountId"], equals: accountId } } });
    return users.find((user) => user.metadata?.support !== true) ?? null;
  }

  async getUser(userId) {
    return this.prisma.user.findUnique({ where: { id: userId } });
  }

  // The people who can sign in (an active account with a password): what a
  // subscription's number of users counts.
  async countSignInUsers() {
    return this.prisma.user.count({ where: { status: "active", credential: { isNot: null } } });
  }

  async setUserPassword(userId, passwordHash) {
    await this.prisma.userCredential.upsert({
      where: { userId },
      create: { userId, passwordHash },
      update: { passwordHash }
    });
  }

  // Emails are matched without regard to case, the way people type them.
  async findUserCredentialByEmail(email) {
    const wanted = typeof email === "string" ? email.trim() : "";
    if (wanted === "") {
      return null;
    }
    const user = await this.prisma.user.findFirst({
      where: { email: { equals: wanted, mode: "insensitive" } },
      include: { credential: true }
    });
    if (!user?.credential) {
      return null;
    }
    const { credential, ...record } = user;
    return { user: record, passwordHash: credential.passwordHash, twoFactor: twoFactorOf(await this.sealStored(credential), this.secretBox) };
  }

  // A secret written in clear before the server had its key is sealed the
  // first time it is read with one: no account has to set its app up again.
  async sealStored(credential) {
    if (!this.secretBox.configured) {
      return credential;
    }
    const data = {};
    for (const field of ["totpSecret", "totpPendingSecret"]) {
      if (credential[field] && !isSealed(credential[field])) {
        data[field] = this.secretBox.seal(credential[field]);
      }
    }
    if (Object.keys(data).length === 0) {
      return credential;
    }
    await this.prisma.userCredential.update({ where: { userId: credential.userId }, data });
    return { ...credential, ...data };
  }

  // Two-step sign-in, kept beside the password and never on the user record.
  async getTwoFactor(userId) {
    const credential = await this.prisma.userCredential.findUnique({ where: { userId } });
    return credential ? twoFactorOf(await this.sealStored(credential), this.secretBox) : null;
  }

  async updateTwoFactor(userId, patch) {
    const data = {};
    if ("secret" in patch) data.totpSecret = this.secretBox.seal(patch.secret);
    if ("pendingSecret" in patch) data.totpPendingSecret = this.secretBox.seal(patch.pendingSecret);
    if ("lastStep" in patch) data.totpLastStep = patch.lastStep;
    if ("enabledAt" in patch) data.totpEnabledAt = patch.enabledAt ? new Date(patch.enabledAt) : null;
    if ("recoveryCodeHashes" in patch) data.recoveryCodeHashes = patch.recoveryCodeHashes ?? [];
    return twoFactorOf(await this.prisma.userCredential.update({ where: { userId }, data }), this.secretBox);
  }

  async createApiToken({ id, userId, name = "api-token", tokenHash, expiresAt = null } = {}) {
    return this.prisma.apiToken.create({
      data: {
        ...(id ? { id } : {}),
        userId,
        name,
        tokenHash,
        expiresAt: expiresAt ? new Date(expiresAt) : null
      }
    });
  }

  async findApiTokenByHash(tokenHash) {
    if (typeof tokenHash !== "string" || tokenHash.length === 0) {
      return null;
    }
    return this.prisma.apiToken.findUnique({ where: { tokenHash } });
  }

  async listApiTokens({ userId } = {}) {
    return this.prisma.apiToken.findMany({
      where: userId ? { userId } : {},
      orderBy: { createdAt: "desc" }
    });
  }

  async revokeApiToken(tokenId, { revokedAt = new Date() } = {}) {
    return this.prisma.apiToken.update({
      where: { id: tokenId },
      data: { revokedAt: new Date(revokedAt) }
    });
  }

  async upsertAgent(agent) {
    return this.prisma.agent.upsert({
      where: { id: agent.id },
      create: {
        id: agent.id,
        name: agent.name,
        role: agent.role ?? "specialized_agent",
        description: agent.description,
        status: agent.status ?? "available",
        capabilities: agent.capabilities ?? [],
        tools: agent.tools ?? [],
        permissions: agent.permissions ?? [],
        metadata: agent.metadata ?? {}
      },
      update: {
        name: agent.name,
        role: agent.role ?? "specialized_agent",
        description: agent.description,
        status: agent.status ?? "available",
        capabilities: agent.capabilities ?? [],
        tools: agent.tools ?? [],
        permissions: agent.permissions ?? [],
        metadata: agent.metadata ?? {}
      }
    });
  }

  async getAgent(agentId) {
    return this.prisma.agent.findUnique({ where: { id: agentId } });
  }

  async listAgents() {
    return this.prisma.agent.findMany({ orderBy: { id: "asc" } });
  }

  // The insert IS the reservation. There is deliberately no lookup before it:
  // reading to decide whether a key is free, then inserting, is the race this
  // constraint exists to close. The database refuses the second writer.
  async createRequest(input = {}) {
    try {
      return await this.prisma.request.create({
        data: stripUndefined({
          id: input.id,
          title: input.title ?? null,
          source: input.source ?? "api",
          status: input.status ?? "received",
          payload: input.payload ?? {},
          metadata: input.metadata ?? {},
          result: input.result ?? null,
          createdById: input.createdById ?? null,
          idempotencyKey: input.idempotencyKey ?? null
        })
      });
    } catch (cause) {
      // Only this one conflict is translated. Any other unique violation is a
      // different bug and must keep its own error rather than be reported as a
      // duplicate business event.
      if (!isIdempotencyKeyConflict(cause)) {
        throw cause;
      }
      throw new IdempotencyConflictError(
        "A request already holds this idempotency key.",
        { idempotencyKey: input.idempotencyKey, request: await this.#findRequestByIdempotencyKey(input.idempotencyKey) }
      );
    }
  }

  // Read after a failed write, never before one. The winner has committed by
  // the time the index rejected us, so this sees it.
  async #findRequestByIdempotencyKey(idempotencyKey) {
    const row = await this.prisma.request.findUnique({ where: { idempotencyKey } });
    return row ? this.getRequest(row.id) : null;
  }

  async getRequest(requestId) {
    return this.prisma.request.findUnique({
      where: { id: requestId },
      include: {
        createdBy: true,
        plans: {
          include: {
            steps: {
              include: {
                agent: true,
                executions: true,
                approvals: true,
                auditEvents: true
              },
              orderBy: { sequence: "asc" }
            }
          },
          orderBy: { createdAt: "asc" }
        },
        executions: { orderBy: { createdAt: "asc" } },
        approvals: { orderBy: { createdAt: "asc" } },
        auditEvents: { orderBy: { createdAt: "asc" } },
        documents: { orderBy: { createdAt: "asc" } }
      }
    });
  }

  async updateRequest(requestId, patch = {}) {
    return this.prisma.request.update({
      where: { id: requestId },
      data: stripUndefined({
        title: patch.title,
        status: patch.status,
        payload: patch.payload,
        metadata: patch.metadata,
        result: patch.result
      })
    });
  }

  async createPlan(input = {}) {
    return this.prisma.plan.create({
      data: stripUndefined({
        id: input.id,
        requestId: input.requestId,
        createdByAgentId: input.createdByAgentId ?? "director",
        status: input.status ?? "created",
        summary: input.summary ?? null,
        metadata: input.metadata ?? {}
      })
    });
  }

  async createPlanStep(input = {}) {
    return this.prisma.planStep.create({
      data: stripUndefined({
        id: input.id,
        planId: input.planId,
        agentId: input.agentId,
        sequence: input.sequence,
        status: input.status ?? "pending",
        actionType: input.actionType ?? null,
        toolName: input.toolName ?? null,
        input: input.input ?? null,
        output: input.output ?? null,
        error: input.error ?? null,
        requiresApproval: input.requiresApproval ?? false
      })
    });
  }

  async saveExecution(input = {}) {
    if (!input.requestId) {
      throw new Error("PrismaRepository.saveExecution requires a requestId.");
    }

    const id = input.id ?? input.executionId ?? randomUUID();
    return this.prisma.execution.upsert({
      where: { id },
      create: stripUndefined({
        id,
        requestId: input.requestId,
        planId: input.planId ?? null,
        planStepId: input.planStepId ?? null,
        agentId: input.agentId ?? null,
        status: input.status ?? "completed",
        input: input.input ?? null,
        output: input.output ?? null,
        error: input.error ?? null,
        metadata: input.metadata ?? {},
        startedAt: input.startedAt ? new Date(input.startedAt) : undefined,
        finishedAt: input.finishedAt ? new Date(input.finishedAt) : null,
        durationMs: input.durationMs ?? null
      }),
      update: stripUndefined({
        status: input.status,
        output: input.output,
        error: input.error,
        metadata: input.metadata,
        finishedAt: input.finishedAt ? new Date(input.finishedAt) : undefined,
        durationMs: input.durationMs
      })
    });
  }

  async getExecution(executionId) {
    return this.prisma.execution.findUnique({ where: { id: executionId } });
  }

  async listExecutions() {
    return this.prisma.execution.findMany({ orderBy: { createdAt: "desc" } });
  }

  async saveApproval(approval) {
    return this.prisma.approval.upsert({
      where: { id: approval.id },
      create: approvalData(approval),
      update: approvalData(approval)
    });
  }

  async createApproval(input = {}) {
    return this.prisma.approval.create({
      data: approvalData({
        id: input.id ?? randomUUID(),
        requestId: input.requestId ?? null,
        planStepId: input.planStepId ?? null,
        requestingAgent: input.requestingAgent,
        requestedByAgentId: input.requestedByAgentId ?? null,
        approverId: input.approverId ?? null,
        requestedAction: input.requestedAction,
        reason: input.reason,
        affectedResource: input.affectedResource,
        risk: input.risk ?? "medium",
        status: input.status ?? "pending",
        decisionReason: input.decisionReason ?? null,
        metadata: input.metadata ?? {},
        createdAt: input.createdAt,
        updatedAt: input.updatedAt,
        decidedAt: input.decidedAt ?? null
      })
    });
  }

  async getApproval(approvalId) {
    return this.prisma.approval.findUnique({ where: { id: approvalId } });
  }

  async listApprovals() {
    return this.prisma.approval.findMany({ orderBy: { createdAt: "desc" } });
  }

  async listPendingApprovals(filters = {}) {
    return this.prisma.approval.findMany({
      where: stripUndefined({
        status: { in: ["pending", "requested"] },
        requestId: filters.requestId,
        planStepId: filters.planStepId
      }),
      orderBy: { createdAt: "asc" }
    });
  }

  // Deciding an approval is one statement, for the same reason spending one is.
  // The old shape read the row, called assertApprovalCanTransition, then wrote:
  // under PostgreSQL eight concurrent callers all read a pending row and all
  // eight succeeded, each overwriting the previous approver.
  //
  // The condition is "pending or requested" rather than "not approved and not
  // rejected", because that is the exact set assertApprovalCanTransition allows.
  // Any other status has always been refused as APPROVAL_ALREADY_PROCESSED, and
  // widening the match here would quietly start accepting it.
  //
  // jsonb || jsonb is a shallow merge, which is what the object spread it
  // replaces did. updatedAt is set by hand: @updatedAt is a Prisma client
  // behaviour and does not apply to a raw statement.
  async approveApproval(approvalId, { approverId = null, decisionReason = null, metadata = {} } = {}) {
    const rows = await this.prisma.$queryRaw`
      UPDATE "Approval"
      SET "status" = 'approved',
          "approverId" = ${approverId}::text,
          "decisionReason" = ${decisionReason}::text,
          "metadata" = COALESCE("metadata", '{}'::jsonb) || ${JSON.stringify(metadata ?? {})}::jsonb,
          "decidedAt" = (NOW() AT TIME ZONE 'UTC'),
          "updatedAt" = (NOW() AT TIME ZONE 'UTC')
      WHERE "id" = ${approvalId}
        AND "status" IN ('pending', 'requested')
      RETURNING *`;

    if (rows.length > 0) {
      return rows[0];
    }

    // Nothing was written. The read below only names the failure.
    const approval = await requirePrismaApproval(this.prisma, approvalId);
    assertApprovalCanTransition(approval);

    // Unreachable by design: the statement matched nothing, so the row was not
    // pending, yet the read says it is. No code path moves an approval back to
    // pending. Failing loudly beats returning undefined.
    throw new ApprovalStateError("Approval could not be decided.", "APPROVAL_ALREADY_PROCESSED", {
      approvalId,
      status: approval.status
    });
  }

  // The mirror of approveApproval, and the last of the three read then write
  // pairs. It mattered more than it looks: rejection used to write its status
  // unconditionally, so a concurrent rejection could overwrite an approval that
  // the conditional statement above had just won. Both sides have to be
  // conditional for either guarantee to hold.
  //
  // Same match as approveApproval, for the same reason: pending and requested
  // are exactly what assertApprovalCanTransition allows.
  async rejectApproval(approvalId, { approverId = null, decisionReason = null, metadata = {} } = {}) {
    const rows = await this.prisma.$queryRaw`
      UPDATE "Approval"
      SET "status" = 'rejected',
          "approverId" = ${approverId}::text,
          "decisionReason" = ${decisionReason}::text,
          "metadata" = COALESCE("metadata", '{}'::jsonb) || ${JSON.stringify(metadata ?? {})}::jsonb,
          "decidedAt" = (NOW() AT TIME ZONE 'UTC'),
          "updatedAt" = (NOW() AT TIME ZONE 'UTC')
      WHERE "id" = ${approvalId}
        AND "status" IN ('pending', 'requested')
      RETURNING *`;

    if (rows.length > 0) {
      return rows[0];
    }

    // Nothing was written. The read below only names the failure, and names it
    // from the status actually stored: a rejection that lost to an approval
    // reports APPROVAL_ALREADY_APPROVED, which is what the caller needs to know.
    const approval = await requirePrismaApproval(this.prisma, approvalId);
    assertApprovalCanTransition(approval);

    // Unreachable by design, as in approveApproval: the statement matched
    // nothing, yet the read says the row is still pending. Nothing moves an
    // approval back to pending.
    throw new ApprovalStateError("Approval could not be decided.", "APPROVAL_ALREADY_PROCESSED", {
      approvalId,
      status: approval.status
    });
  }

  // Spending an approval is one statement, because it used to be three. The old
  // shape read the row, decided, then wrote, with an await in between: under
  // PostgreSQL two concurrent callers could both read a row that had not been
  // spent yet and both go on to run the tool. For notify_delay_alert that meant
  // two real alerts leaving the company for one human decision.
  //
  // The condition now lives in the UPDATE itself. PostgreSQL serialises updates
  // to the same row, so the second caller waits, then re-evaluates against the
  // value the first committed, no longer matches, and writes nothing. Zero rows
  // back is the refusal.
  //
  // this.prisma is the transaction client when the repository is transactional,
  // so the same statement is correct inside and outside a transaction.
  //
  // Timestamps are written through AT TIME ZONE 'UTC'. A bare NOW() is a
  // timestamptz, and assigning it to these TIMESTAMP(3) columns casts it through
  // the session time zone, storing the local wall clock as if it were UTC. On a
  // session outside UTC that shifts decidedAt and updatedAt by the offset.
  async markApprovalExecuted(approvalId, { executionId, executedAt = new Date().toISOString() } = {}) {
    const rows = await this.prisma.$queryRaw`
      UPDATE "Approval"
      SET "metadata" = jsonb_set(
            jsonb_set(COALESCE("metadata", '{}'::jsonb), '{executionId}', to_jsonb(${executionId}::text), true),
            '{executedAt}', to_jsonb(${executedAt}::text), true),
          "updatedAt" = (NOW() AT TIME ZONE 'UTC')
      WHERE "id" = ${approvalId}
        AND "status" = 'approved'
        AND "metadata"->'executionId' IS NULL
        AND "metadata"->'executedAt' IS NULL
      RETURNING *`;

    if (rows.length > 0) {
      return rows[0];
    }

    // Nothing was written. The read below only names the failure; it can no
    // longer let a second write through, because it no longer guards one.
    const approval = await requirePrismaApproval(this.prisma, approvalId);
    if (approval.status !== "approved") {
      throw new ApprovalStateError("Approval must be approved before execution.", statusToExecutionCode(approval.status), {
        approvalId,
        status: approval.status
      });
    }

    throw new ApprovalStateError("Approval has already been executed.", "APPROVAL_ALREADY_EXECUTED", {
      approvalId,
      executionId: approval.metadata?.executionId
    });
  }

  async createAuditEvent(event) {
    const record = createAuditEventRecord(event);
    return this.prisma.auditEvent.create({
      data: stripUndefined({
        id: record.id,
        type: record.type,
        actorUserId: record.actorUserId,
        agentId: record.agentId,
        requestId: record.requestId,
        planId: record.planId,
        planStepId: record.planStepId,
        executionId: record.executionId,
        documentId: record.documentId,
        resourceType: record.resourceType,
        resourceId: record.resourceId,
        metadata: record.metadata,
        createdAt: new Date(record.createdAt)
      })
    });
  }

  async listAuditEvents(filters = {}) {
    return this.prisma.auditEvent.findMany({
      where: stripUndefined({
        requestId: filters.requestId,
        type: filters.type
      }),
      orderBy: { createdAt: "desc" }
    });
  }

  async createDocument(input = {}) {
    return this.prisma.document.create({
      data: stripUndefined({
        id: input.id,
        requestId: input.requestId ?? null,
        uploadedById: input.uploadedById ?? null,
        name: input.name,
        mimeType: input.mimeType ?? null,
        storageKey: input.storageKey,
        checksum: input.checksum ?? null,
        sizeBytes: input.sizeBytes ?? null,
        metadata: input.metadata ?? {}
      })
    });
  }

  async getDocument(documentId) {
    return this.prisma.document.findUnique({ where: { id: documentId } });
  }

  async createPublication(publication = {}) {
    const record = assertPublicationRecord(publication);

    try {
      return await this.prisma.socialPublication.create({ data: publicationData(record) });
    } catch (cause) {
      // Two different conflicts hide behind one P2002: a duplicate business
      // event, and an identifier already taken. They are not the same failure
      // and are not reported as one.
      if (isIdempotencyKeyConflict(cause)) {
        throw new IdempotencyConflictError("A publication already holds this idempotency key.", {
          idempotencyKey: record.idempotencyKey,
          publication: await this.prisma.socialPublication.findUnique({
            where: { idempotencyKey: record.idempotencyKey }
          })
        });
      }
      if (isRecordIdConflict(cause)) {
        throw new RecordConflictError("A publication already holds this identifier.", { id: record.id });
      }
      throw cause;
    }
  }

  // Low level on purpose: it writes the record it is given, in whatever state
  // that record is in. It is not a business entry point, and the business rules
  // it does enforce are the ones a stored publication must satisfy whoever
  // wrote it. Moving a publication from one state to another goes through
  // src/social/publication-service.js.
  async savePublication(publication) {
    const record = assertPublicationRecord(publication);
    return this.prisma.socialPublication.upsert({
      where: { id: record.id },
      create: publicationData(record),
      update: publicationData(record)
    });
  }

  async getPublication(publicationId) {
    return this.prisma.socialPublication.findUnique({ where: { id: publicationId } });
  }

  async listPublications(filters = {}) {
    // A window is expressed on scheduledAt, so rows with no date fall outside
    // it here exactly as they do in memory. An absent bound is absent whether
    // it arrives as undefined or as null: ?? is what keeps the two repositories
    // answering the same thing, since new Date(null) is 1 January 1970 and
    // would silently become a bound.
    const scheduledAt = stripUndefined({
      gte: (filters.from ?? null) === null ? undefined : new Date(filters.from),
      lte: (filters.to ?? null) === null ? undefined : new Date(filters.to)
    });

    return this.prisma.socialPublication.findMany({
      where: stripUndefined({
        status: filters.status,
        channel: filters.channel,
        requestId: filters.requestId,
        scheduledAt: Object.keys(scheduledAt).length === 0 ? undefined : scheduledAt
      }),
      orderBy: { createdAt: "desc" }
    });
  }

  async transaction(callback) {
    if (this.transactional) {
      return callback(this);
    }

    return this.prisma.$transaction((tx) =>
      callback(new PrismaRepository({ prisma: tx, transactional: true, secretBox: this.secretBox }))
    );
  }

  // The company's books kept in the database (json-book.js): the whole state
  // of one book, or null when it has never been written.
  async readBook(name) {
    const rows = await this.prisma.$queryRaw`
      SELECT "state", "importedFrom" FROM "cockpit_books" WHERE "name" = ${name}
    `;
    return rows.length > 0 ? { state: rows[0].state, importedFrom: rows[0].importedFrom ?? null } : null;
  }

  // Every book kept in the database, for the company's export.
  async listBooks() {
    return this.prisma.$queryRaw`SELECT "name", "state" FROM "cockpit_books" ORDER BY "name"`;
  }

  // One statement: the book is written whole, or not at all. importedFrom is
  // kept from the first write.
  async writeBook(name, state, { importedFrom = null } = {}) {
    const json = JSON.stringify(state);
    await this.prisma.$executeRaw`
      INSERT INTO "cockpit_books" ("name", "state", "importedFrom", "createdAt", "updatedAt")
      VALUES (${name}, ${json}::jsonb, ${importedFrom}, (NOW() AT TIME ZONE 'UTC'), (NOW() AT TIME ZONE 'UTC'))
      ON CONFLICT ("name") DO UPDATE SET "state" = EXCLUDED."state", "updatedAt" = (NOW() AT TIME ZONE 'UTC')
    `;
  }

  // One book removed for good (a conversation past its retention).
  async deleteBook(name) {
    return (await this.prisma.$executeRaw`DELETE FROM "cockpit_books" WHERE "name" = ${name}`) > 0;
  }

  async disconnect() {
    if (typeof this.prisma.$disconnect === "function") {
      await this.prisma.$disconnect();
    }
  }
}

export async function createPrismaClient({ databaseUrl = process.env.DATABASE_URL } = {}) {
  if (typeof databaseUrl !== "string" || databaseUrl.trim().length === 0) {
    throw new Error("DATABASE_URL is required to create a PrismaClient.");
  }

  const { PrismaClient } = await import("@prisma/client");
  const { PrismaPg } = await import("@prisma/adapter-pg");
  const adapter = new PrismaPg({ connectionString: databaseUrl });
  return new PrismaClient({ adapter });
}

// The unique index behind Request.idempotencyKey, named here because it is the
// only locale independent way to recognise which constraint was violated.
export const REQUEST_IDEMPOTENCY_INDEX = "Request_idempotencyKey_key";

// Prisma reports a unique violation as P2002, but it does not always say which
// constraint failed the same way. With the pg driver adapter meta.target is
// absent and the constraint appears only inside the driver message, which the
// database localises: the text here comes back in the server language. The index
// NAME is quoted verbatim in it whatever that language is, so that is what this
// matches on, with meta.target still honoured where it exists.
//
// Every other P2002 falls through untouched. A duplicate business event and a
// different unique violation must not be reported as the same thing.
function isIdempotencyKeyConflict(cause) {
  if (cause?.code !== "P2002") {
    return false;
  }

  const target = cause.meta?.target;
  if (Array.isArray(target) ? target.includes("idempotencyKey") : typeof target === "string" && target.includes("idempotencyKey")) {
    return true;
  }

  const driverMessage = cause.meta?.driverAdapterError?.cause?.originalMessage;
  // Every idempotency index is named "<table>_idempotencyKey_key" by Prisma, so
  // the pattern recognises the one on publications as it recognises the one on
  // requests, with no second name to keep in step here.
  return typeof driverMessage === "string" && IDEMPOTENCY_INDEX_NAME.test(driverMessage);
}

const IDEMPOTENCY_INDEX_NAME = /[A-Za-z_]+_idempotencyKey_key/;

// A publication carries its own identifier, so a P2002 on it is a second row
// under an identifier already taken, not a duplicate business event.
function isRecordIdConflict(cause) {
  if (cause?.code !== "P2002") {
    return false;
  }

  const target = cause.meta?.target;
  if (Array.isArray(target) ? target.includes("id") : target === "id") {
    return true;
  }

  const driverMessage = cause.meta?.driverAdapterError?.cause?.originalMessage;
  return typeof driverMessage === "string" && driverMessage.includes("_pkey");
}

function approvalData(approval) {
  return stripUndefined({
    id: approval.id,
    requestId: approval.requestId ?? null,
    planStepId: approval.planStepId ?? null,
    requestingAgent: approval.requestingAgent,
    requestedByAgentId: approval.requestedByAgentId ?? null,
    approverId: approval.approverId ?? null,
    requestedAction: approval.requestedAction,
    reason: approval.reason,
    affectedResource: approval.affectedResource,
    risk: approval.risk,
    status: approval.status,
    decisionReason: approval.decisionReason ?? null,
    metadata: approval.metadata ?? {},
    createdAt: approval.createdAt ? new Date(approval.createdAt) : undefined,
    updatedAt: approval.updatedAt ? new Date(approval.updatedAt) : undefined,
    decidedAt: approval.decidedAt ? new Date(approval.decidedAt) : null
  });
}

function publicationData(publication) {
  return stripUndefined({
    id: publication.id ?? randomUUID(),
    requestId: publication.requestId ?? null,
    channel: publication.channel,
    caption: publication.caption ?? "",
    hashtags: publication.hashtags ? [...publication.hashtags] : [],
    scheduledAt: publication.scheduledAt ? new Date(publication.scheduledAt) : null,
    status: publication.status ?? "draft",
    authorAgentId: publication.authorAgentId ?? null,
    createdById: publication.createdById ?? null,
    idempotencyKey: publication.idempotencyKey ?? null,
    approvalId: publication.approvalId ?? null,
    approvalDecision: publication.approvalDecision ?? null,
    approvalDecidedById: publication.approvalDecidedById ?? null,
    approvalDecidedAt: publication.approvalDecidedAt ? new Date(publication.approvalDecidedAt) : null,
    approvalReason: publication.approvalReason ?? null,
    publishedAt: publication.publishedAt ? new Date(publication.publishedAt) : null,
    externalId: publication.externalId ?? null,
    error: publication.error ?? null,
    metadata: publication.metadata ?? {},
    createdAt: publication.createdAt ? new Date(publication.createdAt) : undefined,
    updatedAt: publication.updatedAt ? new Date(publication.updatedAt) : undefined
  });
}

function stripUndefined(value) {
  return Object.fromEntries(Object.entries(value).filter(([, nested]) => nested !== undefined));
}

async function requirePrismaApproval(prisma, approvalId) {
  const approval = await prisma.approval.findUnique({ where: { id: approvalId } });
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
