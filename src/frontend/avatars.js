// The drawn avatars the direction may give an agent (cahier des charges de
// refonte, section 6): a small series of flat drawings — twelve figures and two
// robots — drawn here, in the page, on the agent's own colour. Drawings, never
// photographs: an agent stays an AI agent whatever it looks like. The ids are
// the ones the server accepts (AGENT_AVATARS, agent-config.js).

const SKIN = Object.freeze({ clair: "#f3cfae", dore: "#e2ab7c", hale: "#c4875a", brun: "#8c5a3c" });
const HAIR = Object.freeze({ noir: "#1d1a22", brun: "#4b2e1e", chatain: "#7b4a24", gris: "#a3a7ad", roux: "#a3471f" });

// Each figure: its skin, its hair's colour and cut, and what it wears.
const FIGURES = Object.freeze({
  p01: { label: "Cheveux courts", skin: "dore", hair: "noir", cut: "court" },
  p02: { label: "Cheveux longs", skin: "clair", hair: "brun", cut: "long" },
  p03: { label: "Foulard", skin: "dore", cut: "foulard", scarf: "#c8765a" },
  p04: { label: "Barbe", skin: "hale", hair: "noir", cut: "court", beard: true },
  p05: { label: "Chignon et lunettes", skin: "hale", hair: "noir", cut: "chignon", glasses: true },
  p06: { label: "Cheveux bouclés", skin: "brun", hair: "noir", cut: "boucles" },
  p07: { label: "Cheveux gris et lunettes", skin: "clair", hair: "gris", cut: "raie", glasses: true },
  p08: { label: "Carré roux", skin: "clair", hair: "roux", cut: "carre" },
  p09: { label: "Crâne rasé et barbe", skin: "brun", hair: "noir", cut: "rase", beard: true },
  p10: { label: "Foulard sombre", skin: "hale", cut: "foulard", scarf: "#22304f" },
  p11: { label: "Cheveux longs noirs et lunettes", skin: "hale", hair: "noir", cut: "long", glasses: true },
  p12: { label: "Cheveux châtains", skin: "clair", hair: "chatain", cut: "court" },
  r01: { label: "Robot", robot: "rond" },
  r02: { label: "Robot à antenne", robot: "carre" }
});

// The face each agent wears until the direction chooses another: one each, so
// that every head of department is recognised at a glance.
const DEFAULT_FACES = Object.freeze({
  commercial: "p02", finance: "p07", production: "p09", dessinateur_2d3d: "p11", dessinateur_methodes: "p12", purchasing: "p01",
  hr: "p03", marketing: "p08", community_manager: "p06", legal: "p10", administration: "p05", after_sales: "p04"
});
// What the direction chooses to keep the letters instead of a face.
export const INITIALS = "initiales";

// The drawing an agent wears, its own choice first; "" when it wears letters.
export function faceOf(agentId, chosen = "") {
  if (chosen === INITIALS) {
    return "";
  }
  return isAvatar(chosen) ? chosen : Object.hasOwn(DEFAULT_FACES, String(agentId ?? "")) ? DEFAULT_FACES[agentId] : "";
}

export const AVATAR_IDS = Object.freeze(Object.keys(FIGURES));

export function isAvatar(id) {
  return Object.hasOwn(FIGURES, String(id ?? ""));
}

export function avatarLabel(id) {
  return isAvatar(id) ? FIGURES[id].label : "";
}

// What sits behind the head, and what comes over it.
const BACK = Object.freeze({
  long: (c) => `<path fill="${c}" d="M10.5 17c0-7.2 4.2-10.8 9.5-10.8s9.5 3.6 9.5 10.8v13h-19z"/>`,
  carre: (c) => `<path fill="${c}" d="M10.8 16.5c0-6.8 4-10.2 9.2-10.2s9.2 3.4 9.2 10.2v7.2H10.8z"/>`,
  chignon: (c) => `<circle fill="${c}" cx="20" cy="6" r="3.6"/>`,
  boucles: (c) => `<g fill="${c}"><circle cx="13" cy="12.5" r="4.6"/><circle cx="20" cy="9" r="5.6"/><circle cx="27" cy="12.5" r="4.6"/><circle cx="11.6" cy="18" r="3.4"/><circle cx="28.4" cy="18" r="3.4"/></g>`,
  foulard: (c) => `<path fill="${c}" d="M20 4.8c6.4 0 10.6 4.6 10.6 11.6 0 4.6 1.6 8.6 4.4 11.6H5c2.8-3 4.4-7 4.4-11.6C9.4 9.4 13.6 4.8 20 4.8z"/>`
});

const FRONT = Object.freeze({
  court: (c) => `<path fill="${c}" d="M12.3 16.4C12 10.6 15.4 7.4 20 7.4s8 3.2 7.7 9c-1.6-3.2-4-4.8-7.7-4.8s-6.1 1.6-7.7 4.800z"/>`,
  raie: (c) => `<path fill="${c}" d="M12.2 17c-.6-6.8 3-9.8 7.8-9.8 4.6 0 8.2 3 7.8 9.8-1-3.4-2.8-5-4.8-5.6-3 2.2-7.2 2.6-10.8 5.600z"/>`,
  long: (c) => `<path fill="${c}" d="M12.3 16.800c-.3-5.8 3.1-9.2 7.7-9.200s8 3.4 7.7 9.200c-1.2-3.2-3-4.8-5.2-5.3-2.8 2-6.6 2.5-10.2 5.300z"/>`,
  carre: (c) => `<path fill="${c}" d="M12.3 16.800c0-5.6 3.3-9 7.7-9s7.7 3.4 7.7 9c-2.2-2.8-4.6-4-7.7-4s-5.5 1.2-7.7 4z"/>`,
  chignon: (c) => `<path fill="${c}" d="M12.3 16.200c0-5.4 3.3-8.6 7.7-8.600s7.7 3.2 7.7 8.600c-1.8-3-4.2-4.4-7.7-4.400s-5.9 1.4-7.7 4.400z"/>`,
  boucles: (c) => `<g fill="${c}"><circle cx="15.2" cy="10.8" r="3"/><circle cx="20" cy="9.6" r="3.2"/><circle cx="24.8" cy="10.8" r="3"/></g>`,
  rase: (c) => `<path fill="${c}" opacity=".55" d="M12.5 15.200c.4-4.8 3.5-7.6 7.5-7.600s7.1 2.8 7.5 7.600c-1.8-2.6-4.2-3.8-7.5-3.800s-5.7 1.2-7.5 3.800z"/>`,
  foulard: (c) => `<path fill="${c}" d="M12.6 15.600c.6-5 3.6-7.8 7.4-7.800s6.8 2.8 7.4 7.800c-2-2.4-4.4-3.4-7.4-3.400s-5.4 1-7.4 3.400z"/>`
});

function figure({ skin, hair, cut, beard, glasses, scarf }) {
  const tone = SKIN[skin];
  const colour = scarf ?? HAIR[hair];
  const shade = "#1b2238";
  return [
    BACK[cut]?.(colour) ?? "",
    // The shoulders wear the agent's colour, deepened.
    '<path class="avatar-cloth" d="M5 40c0-7.6 6.2-11.4 15-11.400S35 32.4 35 40z"/>',
    `<path fill="${tone}" d="M16.8 24h6.400v5.200c0 1.8-1.4 3-3.2 3s-3.2-1.2-3.2-3z"/>`,
    `<path fill="${shade}" opacity=".14" d="M16.8 26.400c2 1.2 4.4 1.2 6.4 0v1.800c-2 1.4-4.4 1.4-6.4 0z"/>`,
    `<ellipse fill="${tone}" cx="20" cy="17.2" rx="7.7" ry="8.8"/>`,
    cut === "foulard" ? `<path fill="${colour}" d="M11.4 16.400c0 6.6 3.4 11.2 8.6 11.200s8.6-4.6 8.6-11.200c.9 0 1.6.4 1.6 1.4 0 8-3.8 13.6-10.2 13.600S9.8 25.8 9.8 17.800c0-1 .7-1.4 1.6-1.400z"/>` : "",
    beard ? `<path fill="${HAIR[hair]}" d="M12.5 18.400c0 5.8 3 8.6 7.5 8.600s7.5-2.8 7.5-8.600c-1.2 2.4-2.4 3.2-4 3.4-1.2-.9-5.8-.9-7 0-1.6-.2-2.8-1-4-3.400z"/>` : "",
    FRONT[cut]?.(colour) ?? "",
    `<g fill="${shade}"><circle cx="17" cy="17.6" r="1"/><circle cx="23" cy="17.6" r="1"/></g>`,
    `<path fill="none" stroke="${beard ? "#f6e9dc" : shade}" stroke-width="1" stroke-linecap="round" opacity="${beard ? ".9" : ".7"}" d="M17.8 21.800c1.4 1.1 3 1.1 4.4 0"/>`,
    glasses ? `<g fill="none" stroke="${shade}" stroke-width=".9"><circle cx="17" cy="17.6" r="2.5"/><circle cx="23" cy="17.6" r="2.5"/><path d="M19.5 17.400h1M14.5 17.200l-2-.8M25.5 17.200l2-.8"/></g>` : ""
  ].join("");
}

function robot(kind) {
  const body = "#eef2fb";
  const shade = "#1b2238";
  const head = kind === "rond"
    ? `<rect fill="${body}" x="9.5" y="9" width="21" height="17" rx="8.5"/>`
    : `<rect fill="${body}" x="10" y="10" width="20" height="16" rx="4"/>`;
  return [
    kind === "rond"
      ? `<g fill="${body}"><rect x="7" y="15" width="3" height="6" rx="1.5"/><rect x="30" y="15" width="3" height="6" rx="1.5"/></g>`
      : `<path stroke="${body}" stroke-width="1.4" stroke-linecap="round" d="M20 10V5.5"/><circle fill="${body}" cx="20" cy="4.6" r="1.8"/>`,
    '<path class="avatar-cloth" d="M7 40c0-6.4 5.4-9.6 13-9.600S33 33.6 33 40z"/>',
    `<rect fill="${body}" x="17.2" y="25" width="5.6" height="6.5" rx="1"/>`,
    `<path fill="${shade}" opacity=".14" d="M17.2 26.500h5.600v1.600h-5.600z"/>`,
    head,
    `<rect fill="${shade}" x="12.5" y="13.5" width="15" height="7" rx="3.5"/>`,
    '<g class="avatar-eye"><circle cx="16.8" cy="17" r="1.5"/><circle cx="23.2" cy="17" r="1.5"/></g>',
    `<path fill="none" stroke="${shade}" stroke-width="1" stroke-linecap="round" opacity=".55" d="M17.8 23h4.4"/>`
  ].join("");
}

// The drawing of an avatar, as an SVG: empty for an id that is not one.
export function avatarSvg(id) {
  if (!isAvatar(id)) {
    return "";
  }
  const entry = FIGURES[id];
  return `<svg viewBox="0 0 40 40" aria-hidden="true" focusable="false">${entry.robot ? robot(entry.robot) : figure(entry)}</svg>`;
}
