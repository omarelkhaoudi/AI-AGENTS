import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { agentPhotos, readAgentPhoto } from "../src/agent/agent-photos.js";

test("an agent's photo dropped in the folder becomes its face, any other file is ignored", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "visages-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, "director.webp"), "photo du gérant");
  await writeFile(join(dir, "commercial.jpg"), "photo du commercial");
  await writeFile(join(dir, "inconnu.jpg"), "pas un agent");
  await writeFile(join(dir, "finance.gif"), "format refusé");
  await writeFile(join(dir, "LISEZMOI.md"), "notes");

  const photos = await agentPhotos({ dir });
  assert.deepEqual(Object.keys(photos).sort(), ["commercial", "director"]);
  assert.equal(photos.director.type, "image/webp");
  assert.match(photos.director.address, /^\/visages\/director\.webp\?v=[\w-]{10}$/);
  assert.match((await agentPhotos({ dir, prefix: "/app/visages/" })).commercial.address, /^\/app\/visages\/commercial\.jpg\?v=/);

  // A replaced photo gets a new address, so that browsers fetch it again.
  await writeFile(join(dir, "director.webp"), "nouvelle photo");
  assert.notEqual((await agentPhotos({ dir })).director.address, photos.director.address);

  assert.equal(String((await readAgentPhoto("director.webp", { dir })).bytes), "nouvelle photo");
  for (const name of ["inconnu.jpg", "finance.gif", "../director.webp", "..%2Fdirector.webp", "LISEZMOI.md", "", undefined]) {
    assert.equal(await readAgentPhoto(name, { dir }), null, String(name));
  }
  assert.equal(await readAgentPhoto("finance.jpg", { dir }), null);
  assert.deepEqual(await agentPhotos({ dir: join(dir, "absent") }), {});
});
