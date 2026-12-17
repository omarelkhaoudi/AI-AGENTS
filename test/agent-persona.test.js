import assert from "node:assert/strict";
import test from "node:test";
import { InMemoryRepository } from "../src/index.js";
import { SPECIALIST_IDS } from "../src/agent/agent-team.js";
import { AGENT_AVATARS, AGENT_COLORS, AGENT_INITIALS, MAX_AGENT_NAME_CHARS, createMemoryAgentConfig } from "../src/agent/agent-config.js";
import { AVATAR_IDS, INITIALS, avatarLabel, avatarSvg, faceOf, isAvatar } from "../src/frontend/avatars.js";
import { buildAuthenticatedApi } from "../test-support/api-auth.js";

// The name and the colour the direction gives an agent (cahier des charges de
// refonte, section 6): shown in place of its job's, told to the agent and to
// Le Gérant, and never making it anything else than an AI agent. Invented
// names only.

const clock = () => new Date("2026-12-16T09:00:00Z");

test("the direction names and colours an agent; empty gives it back its own", async () => {
  const config = createMemoryAgentConfig({ clock, agents: SPECIALIST_IDS });
  assert.deepEqual(await config.personas(), {}, "no agent is named for the company");
  assert.equal((await config.settings("commercial")).name, "");

  const saved = await config.save("commercial", { name: "  Yasmine   El Idrissi ", color: AGENT_COLORS[3], instructions: "Vouvoyer le client." });
  assert.equal(saved.name, "Yasmine El Idrissi");
  assert.equal(saved.color, AGENT_COLORS[3]);
  await config.save("commercial", { tone: "concis" });
  assert.equal((await config.settings("commercial")).name, "Yasmine El Idrissi", "another setting saved leaves the name");
  assert.equal((await config.settings("commercial")).instructions, "Vouvoyer le client.");
  await config.save("finance", { color: AGENT_COLORS[0] });
  assert.deepEqual(await config.personas(), { commercial: { name: "Yasmine El Idrissi", color: AGENT_COLORS[3], avatar: "" }, finance: { name: "", color: AGENT_COLORS[0], avatar: "" } });

  await assert.rejects(config.save("commercial", { name: "x".repeat(MAX_AGENT_NAME_CHARS + 1) }), { code: "AGENT_CONFIG_NAME_INVALID" });
  await assert.rejects(config.save("commercial", { name: "<b>Yasmine</b>" }), { code: "AGENT_CONFIG_NAME_INVALID" });
  await assert.rejects(config.save("commercial", { color: "#ff0000" }), { code: "AGENT_CONFIG_COLOR_UNKNOWN" });
  await assert.rejects(config.save("commercial", { color: "red; background:url(x)" }), { code: "AGENT_CONFIG_COLOR_UNKNOWN" });
  assert.equal((await config.settings("commercial")).name, "Yasmine El Idrissi", "a refused name changes nothing");

  await config.save("commercial", { name: "", color: "" });
  await config.save("finance", { color: "" });
  assert.deepEqual(await config.personas(), {});
});

test("a named agent is told its name and stays an AI agent; Le Gérant knows who is who", async () => {
  const config = createMemoryAgentConfig({ clock, agents: SPECIALIST_IDS });
  assert.equal(await config.namesNote(), "");
  assert.ok((await config.briefing("commercial")).every((line) => !/t'appelle/.test(line)));

  await config.save("commercial", { name: "Yasmine" });
  const briefing = (await config.briefing("commercial")).join("\n");
  assert.match(briefing, /la direction t'appelle « Yasmine »/);
  assert.match(briefing, /Tu restes un agent IA, jamais une personne ni un salarié/);
  assert.ok((await config.briefing("finance")).every((line) => !/Yasmine/.test(line)), "the name is its own");
  const note = await config.namesNote({ commercial: "Commercial" });
  assert.match(note, /« Yasmine » est commercial \(Commercial\)/);
});

test("the cockpit saves the name with the agent's settings and gives the names to every screen; the direction alone decides", async (t) => {
  const repository = new InMemoryRepository();
  const agentConfigStore = createMemoryAgentConfig({ clock, agents: SPECIALIST_IDS });
  const { app, inject } = await buildAuthenticatedApi({ repository, agentConfigStore, clock });
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ repository, agentConfigStore, clock, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());

  const config = JSON.parse((await inject({ method: "GET", url: "/api/agents/config" })).body);
  assert.deepEqual(config.colors, [...AGENT_COLORS]);
  assert.equal(config.maxNameChars, MAX_AGENT_NAME_CHARS);

  const saved = await inject({ method: "PUT", url: "/api/agents/commercial/config", payload: { name: "Yasmine", color: AGENT_COLORS[2] } });
  assert.equal(saved.statusCode, 200);
  assert.equal(JSON.parse(saved.body).agent.name, "Yasmine");
  assert.equal(JSON.parse(saved.body).agent.label, "Commercial", "its job keeps its name");
  assert.deepEqual(JSON.parse((await operator.inject({ method: "GET", url: "/api/agents/personas" })).body).personas, { commercial: { name: "Yasmine", color: AGENT_COLORS[2], avatar: "" } }, "everyone signed in sees the names");

  assert.equal((await operator.inject({ method: "PUT", url: "/api/agents/commercial/config", payload: { name: "Autre" } })).statusCode, 403);
  const refused = await inject({ method: "PUT", url: "/api/agents/commercial/config", payload: { name: "Yas<script>" } });
  assert.equal(refused.statusCode, 400);
  assert.equal(JSON.parse(refused.body).details.code, "AGENT_CONFIG_NAME_INVALID");

  const script = (await inject({ method: "GET", url: "/app/app.js" })).body;
  assert.match(script, /\/api\/agents\/personas/);
  assert.match(script, /Il reste présenté comme un agent IA/);
  assert.match(script, /data-personalise=/, "each card says where to personalise its agent");
  assert.match(script, /Personnaliser : nom, avatar, couleur/);
});

test("the direction gives an agent one of the drawn avatars; the cockpit draws every one the server accepts", async (t) => {
  assert.deepEqual([...AVATAR_IDS], [...AGENT_AVATARS], "the drawings and the accepted ids are the same series");
  for (const id of AVATAR_IDS) {
    assert.ok(isAvatar(id));
    assert.ok(avatarLabel(id).length > 0);
    assert.match(avatarSvg(id), /^<svg viewBox="0 0 40 40" aria-hidden="true"/);
    assert.doesNotMatch(avatarSvg(id), /<image|href|<script|undefined|NaN/, "a drawing, nothing fetched");
  }
  assert.equal(new Set(AVATAR_IDS.map(avatarSvg)).size, AVATAR_IDS.length, "no two alike");
  assert.equal(avatarSvg("inconnu"), "");
  assert.equal(avatarSvg("constructor"), "");

  const config = createMemoryAgentConfig({ clock, agents: SPECIALIST_IDS });
  assert.equal((await config.settings("finance")).avatar, "");
  await config.save("finance", { avatar: "p03" });
  await config.save("finance", { name: "Salma" });
  assert.deepEqual(await config.personas(), { finance: { name: "Salma", color: "", avatar: "p03" } });
  await assert.rejects(config.save("finance", { avatar: "https://exemple.ma/photo.png" }), { code: "AGENT_CONFIG_AVATAR_UNKNOWN" });
  await config.save("finance", { avatar: "", name: "" });
  assert.deepEqual(await config.personas(), {});

  const { app, inject } = await buildAuthenticatedApi({ repository: new InMemoryRepository(), agentConfigStore: config, clock });
  t.after(() => app.close());
  assert.deepEqual(JSON.parse((await inject({ method: "GET", url: "/api/agents/config" })).body).avatars, [...AGENT_AVATARS]);
  const saved = await inject({ method: "PUT", url: "/api/agents/production/config", payload: { avatar: "r01" } });
  assert.equal(JSON.parse(saved.body).agent.avatar, "r01");
  assert.equal((await inject({ method: "PUT", url: "/api/agents/production/config", payload: { avatar: "p99" } })).statusCode, 400);
  const module = await app.inject({ method: "GET", url: "/app/avatars.js" });
  assert.equal(module.statusCode, 200);
  assert.match(module.headers["content-type"], /javascript/);
  assert.match((await app.inject({ method: "GET", url: "/app/app.js" })).body, /from "\.\/avatars\.js"/);
});

test("each agent wears a face of its own until the direction chooses another, or its letters", async () => {
  const faces = SPECIALIST_IDS.map((id) => faceOf(id));
  assert.ok(faces.every(isAvatar), "no agent of the team is without a face");
  assert.equal(new Set(faces).size, SPECIALIST_IDS.length, "no two wear the same");
  assert.equal(faceOf("finance", "p03"), "p03");
  assert.equal(faceOf("finance", INITIALS), "");
  assert.equal(INITIALS, AGENT_INITIALS);
  assert.equal(faceOf("director"), "", "Le Gérant waits for its official face");
  assert.equal(faceOf("constructor"), "");
  const config = createMemoryAgentConfig({ clock: () => new Date("2026-12-16T10:00:00Z"), agents: SPECIALIST_IDS });
  await config.save("finance", { avatar: INITIALS });
  assert.equal((await config.settings("finance")).avatar, INITIALS);
});

test("the direction gives Le Gérant a face when its company starts, apart from the team's agents", async (t) => {
  const repository = new InMemoryRepository();
  const agentConfigStore = createMemoryAgentConfig({ clock, agents: SPECIALIST_IDS });
  const { app, inject } = await buildAuthenticatedApi({ repository, agentConfigStore, clock });
  t.after(() => app.close());
  const operator = await buildAuthenticatedApi({ repository, agentConfigStore, clock, role: "operator", userId: "operateur" });
  t.after(() => operator.app.close());

  const chosen = await inject({ method: "PUT", url: "/api/agents/director/face", payload: { avatar: "p05" } });
  assert.equal(chosen.statusCode, 200);
  assert.deepEqual(JSON.parse(chosen.body).face, { avatar: "p05" });
  assert.deepEqual(JSON.parse((await operator.inject({ method: "GET", url: "/api/agents/personas" })).body).personas, { director: { name: "", color: "", avatar: "p05" } }, "everyone sees his face");
  assert.equal((await config(agentConfigStore)).length, 0, "no agent of the team was touched");

  assert.equal((await operator.inject({ method: "PUT", url: "/api/agents/director/face", payload: { avatar: "p06" } })).statusCode, 403, "only the direction chooses it");
  const unknown = await inject({ method: "PUT", url: "/api/agents/director/face", payload: { avatar: "photo-de-quelqu-un" } });
  assert.equal(unknown.statusCode, 400);
  assert.equal(JSON.parse(unknown.body).details.code, "AGENT_CONFIG_AVATAR_UNKNOWN");
  assert.equal((await inject({ method: "PUT", url: "/api/agents/director/config", payload: { avatar: "p06" } })).statusCode, 404, "he is not one of the team's agents");

  assert.equal((await inject({ method: "PUT", url: "/api/agents/director/face", payload: { avatar: "" } })).statusCode, 200);
  assert.deepEqual(JSON.parse((await inject({ method: "GET", url: "/api/agents/personas" })).body).personas, {}, "empty gives him his own face back");

  const script = (await inject({ method: "GET", url: "/app/app.js" })).body;
  assert.match(script, /quel visage voulez-vous me donner/);
  assert.match(script, /Mon double numérique/);
  assert.match(script, /data-director-face/, "the direction changes it later in « Équipe IA »");
});

async function config(store) {
  return Object.keys(await store.personas()).filter((id) => id !== "director");
}
