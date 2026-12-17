import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The faces of the agents (Hiba's voice messages of 17/12/2026: « humaniser
// les agents »), dropped in src/frontend/visages/ and named after the agent:
//
//   director.jpg               its photo (jpg, webp or png)
//   director.webm / .mp4       its silent loop: a smile, a blink, a breath
//   commercial-presentation.mp4  the agent introducing itself, with sound
//   director-accueil.mp4       Le Gérant welcoming the visitor, with sound
//
// A photo or a loop is the face an agent wears by default, on the public page
// and in the cockpit; without one, the drawn face stays. Read on the server
// only; any other name is refused.

export const PHOTOS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "frontend", "visages");
export const PHOTO_AGENTS = Object.freeze(["director", "commercial", "finance", "production", "dessinateur_2d3d", "dessinateur_methodes", "purchasing", "hr", "marketing", "community_manager", "legal", "administration", "after_sales"]);
const TYPES = Object.freeze({ jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", png: "image/png", webm: "video/webm", mp4: "video/mp4" });
const IMAGES = new Set(["jpg", "jpeg", "webp", "png"]);
const NAME = /^([a-z0-9_]+)(?:-(presentation|accueil))?\.(jpg|jpeg|webp|png|webm|mp4)$/;

function parse(name) {
  const match = NAME.exec(String(name ?? ""));
  if (!match || !PHOTO_AGENTS.includes(match[1])) return null;
  const [, agent, clip, extension] = match;
  if (clip && IMAGES.has(extension)) return null;
  if (clip === "accueil" && agent !== "director") return null;
  return { agent, extension, kind: clip === "presentation" ? "talk" : clip === "accueil" ? "welcome" : IMAGES.has(extension) ? "photo" : "loop" };
}

// { agentId: { photo, loop, talk, welcome } }: the address of each file
// present, carrying a fingerprint so that a replaced file is fetched again.
// For a loop, webm is preferred to mp4 (lighter for the same picture).
export async function agentMedia({ dir = PHOTOS_DIR, prefix = "/visages/" } = {}) {
  const names = (await readdir(dir).catch(() => [])).sort((a, b) => (a.endsWith(".webm") ? -1 : 0) - (b.endsWith(".webm") ? -1 : 0) || a.localeCompare(b));
  const media = {};
  for (const name of names) {
    const found = parse(name);
    if (!found) continue;
    media[found.agent] ??= {};
    if (media[found.agent][found.kind]) continue;
    const bytes = await readFile(join(dir, name));
    const version = createHash("sha1").update(bytes).digest("base64url").slice(0, 10);
    media[found.agent][found.kind] = `${prefix}${name}?v=${version}`;
  }
  return media;
}

// { agentId: { file, type, address } } for the photos present (the face the
// cockpit's lists show: a still picture, lighter than a loop).
export async function agentPhotos({ dir = PHOTOS_DIR, prefix = "/visages/" } = {}) {
  const media = await agentMedia({ dir, prefix });
  return Object.fromEntries(Object.entries(media).filter(([, item]) => item.photo).map(([agent, item]) => {
    const file = item.photo.slice(prefix.length).split("?")[0];
    return [agent, { file, type: TYPES[file.split(".").pop()], address: item.photo }];
  }));
}

// The bytes of one file, by its name; null for any other name.
export async function readAgentPhoto(name, { dir = PHOTOS_DIR } = {}) {
  const found = parse(name);
  if (!found) return null;
  const bytes = await readFile(join(dir, String(name))).catch(() => null);
  return bytes ? { bytes, type: TYPES[found.extension] } : null;
}

// Sends a photo or a clip, a clip by byte ranges (Safari asks for them).
export async function sendAgentMedia(request, reply, name, options) {
  const media = await readAgentPhoto(name, options);
  if (!media) {
    return reply.code(404).send({ error: "Introuvable.", details: { code: "NOT_FOUND" } });
  }
  const size = media.bytes.length;
  reply.header("Cache-Control", "public, max-age=31536000, immutable").header("Accept-Ranges", "bytes").type(media.type);
  const asked = /^bytes=(\d*)-(\d*)$/.exec(String(request.headers.range ?? ""));
  if (!asked || (asked[1] === "" && asked[2] === "")) {
    return reply.send(media.bytes);
  }
  const start = asked[1] === "" ? Math.max(0, size - Number(asked[2])) : Number(asked[1]);
  const end = asked[1] === "" || asked[2] === "" ? size - 1 : Math.min(Number(asked[2]), size - 1);
  if (start >= size || start > end) {
    return reply.code(416).header("Content-Range", `bytes */${size}`).send();
  }
  return reply.code(206).header("Content-Range", `bytes ${start}-${end}/${size}`).send(media.bytes.subarray(start, end + 1));
}
