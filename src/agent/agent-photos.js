import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The photos of the agents (Hiba's voice messages of 17/12/2026: « humaniser
// les agents »): one picture per agent, dropped in src/frontend/visages/ and
// named after the agent (director.jpg for Le Gérant, commercial.webp…). A photo
// is the face an agent wears by default, on the public page and in the
// cockpit; without one, the drawn face stays. Read on the server only.

export const PHOTOS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "frontend", "visages");
export const PHOTO_AGENTS = Object.freeze(["director", "commercial", "finance", "production", "dessinateur_2d3d", "dessinateur_methodes", "purchasing", "hr", "marketing", "community_manager", "legal", "administration", "after_sales"]);
const TYPES = Object.freeze({ jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", png: "image/png" });
const NAME = /^([a-z0-9_]+)\.(jpg|jpeg|webp|png)$/;

// { agentId: { file, type, address } } for the photos present, the address
// carrying a fingerprint so that a replaced photo is fetched again.
export async function agentPhotos({ dir = PHOTOS_DIR, prefix = "/visages/" } = {}) {
  const names = await readdir(dir).catch(() => []);
  const photos = {};
  for (const name of names.sort()) {
    const match = NAME.exec(name);
    if (!match || !PHOTO_AGENTS.includes(match[1]) || photos[match[1]]) continue;
    const bytes = await readFile(join(dir, name));
    const version = createHash("sha1").update(bytes).digest("base64url").slice(0, 10);
    photos[match[1]] = { file: name, type: TYPES[match[2]], address: `${prefix}${name}?v=${version}` };
  }
  return photos;
}

// The bytes of one photo, by its file name; null for any other name.
export async function readAgentPhoto(name, { dir = PHOTOS_DIR } = {}) {
  const match = NAME.exec(String(name ?? ""));
  if (!match || !PHOTO_AGENTS.includes(match[1])) return null;
  const bytes = await readFile(join(dir, match[0])).catch(() => null);
  return bytes ? { bytes, type: TYPES[match[2]] } : null;
}
