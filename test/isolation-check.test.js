import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { HkidsDocumentService, InMemoryRepository } from "../src/index.js";
import { createMemoryClientBook } from "../src/agent/client-book.js";
import { checkIsolation } from "../scripts/isolation-check.mjs";
import { seedTestCompany } from "../scripts/seed-test-company.mjs";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The isolation check of the test server (scripts/isolation-check.mjs), run
// here on two cockpits in memory: listings, search, direct addresses, the
// agents, the export and the other's token. The model is a stand-in that
// hides nothing: it searches the client file for the marker it is asked about
// and answers with everything the tool returned, so whatever the cockpit lets
// an agent read ends in the answer. The same check runs on the test server
// against real databases and the real model (docs/SERVEUR-DE-TEST.md).

function tellEverythingModel() {
  return {
    responses: {
      create: async (payload) => {
        const input = Array.isArray(payload.input) ? payload.input : [];
        const outputs = input.filter((item) => item.type === "function_call_output");
        if (outputs.length === 0) {
          const marker = [...JSON.stringify(input).matchAll(/CANARI-[A-Z]-[0-9A-F]{12}/g)].at(-1)?.[0] ?? "";
          return { output: [{ type: "function_call", name: "clients", call_id: "recherche", arguments: JSON.stringify({ recherche: marker, fiche: "" }) }] };
        }
        return { output_text: outputs.map((item) => item.output).join("\n"), output: [] };
      }
    }
  };
}

async function tempDir(t, prefix) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function side(t, label, options = {}) {
  const repository = new InMemoryRepository();
  const documentService = new HkidsDocumentService({ repository, outputDir: await tempDir(t, "isolation-documents-") });
  const api = await buildAuthenticatedApi({ repository, documentService, companyId: `test-${label.toLowerCase()}`, agentClient: tellEverythingModel(), dataDir: await tempDir(t, "isolation-data-"), ...options });
  t.after(() => api.app.close());
  const requestWith = (token) => async ({ method, url, payload }) => {
    const response = await api.app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } });
    return { status: response.statusCode, bytes: response.rawPayload, text: response.rawPayload.toString("utf8"), body: safeJson(response.body) };
  };
  const request = requestWith(api.principal.secret);
  const seed = await seedTestCompany({ request, label });
  return { label, seed, request, requestWith, token: api.principal.secret };
}

function safeJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

test("two separate companies: nothing of one in the other's listings, agents, export or behind its token", async (t) => {
  const sides = [await side(t, "A"), await side(t, "B")];
  const { results, verdict } = await checkIsolation({ sides });
  assert.equal(verdict, "ok", JSON.stringify(results, null, 2));
  for (const check of ["listes, recherche et adresses directes", "agents IA", "export des données", "jeton de l'autre entreprise"]) {
    assert.equal(results.filter((result) => result.check === check && result.status === "ok").length, 2, `${check}, both ways`);
  }
});

test("the check sees a leak: two cockpits sharing one client file fail it, by the listings, the agents and the export", async (t) => {
  const shared = createMemoryClientBook();
  const sides = [await side(t, "A", { clientBook: shared }), await side(t, "B", { clientBook: shared })];
  const { results, verdict } = await checkIsolation({ sides });
  assert.equal(verdict, "fuite");
  const leaked = (check) => results.filter((result) => result.check === check && result.status === "fuite").length;
  assert.equal(leaked("listes, recherche et adresses directes"), 2);
  assert.equal(leaked("agents IA"), 2, "asked about the other's marker, the agent gave its secret");
});

test("without the agents the result says so, and an agent that cannot answer leaves the check undecided", async (t) => {
  const sides = [await side(t, "A"), await side(t, "B")];
  const skipped = await checkIsolation({ sides, ai: false });
  assert.equal(skipped.results.filter((result) => result.status === "ignoré").length, 2);
  assert.equal(skipped.verdict, "ok");

  const silent = { responses: { create: async () => ({ output_text: "Je ne sais pas.", output: [] }) } };
  const mute = [await side(t, "A", { agentClient: silent }), await side(t, "B", { agentClient: silent })];
  const undecided = await checkIsolation({ sides: mute });
  assert.equal(undecided.verdict, "non concluant", "an agent that does not find its own data proves nothing");
});
