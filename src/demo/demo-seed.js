import { crc32, deflateSync } from "node:zlib";
import { needsDiscountApproval, requestDiscountApproval } from "../documents/discount-approval.js";
import { DEMO_PEOPLE } from "./demo-company.js";

// The books of the public demonstration: two months of an invented joinery
// workshop, written through the cockpit's own routes, as its people would
// have (app.inject, no port), so that every view shows what it would show a
// real company and every figure adds up. Where a person has no route to write
// through (a G-code the drafting agent files, a line of the team's feed), the
// book is written directly.
//
// It is a chronology: each gesture has its day and its hour, the clock of the
// demonstration is set to it, then the gesture is made. Document numbers,
// dates of issue, delays and the team's feed therefore follow each other as
// they do in a company, and every date is counted back from today: the
// demonstration never grows old. A gesture that fails is logged and the next
// one goes on; nothing here stops the demonstration from opening.
//
// Everything is invented (demo-company.js): people, companies, telephone
// numbers (0600000012), addresses (exemple.ma), amounts.

const MINUTE = 60_000;
// The day the company « opens » its cockpit: its sheet, its rules, its cash book.
const SETUP_DAY = 75;
const round2 = (value) => Math.round(value * 100) / 100;
const pad = (value) => String(value).padStart(2, "0");
const isoOf = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const frOf = (date) => `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`;
const PEOPLE = DEMO_PEOPLE;

// The clients and prospects, each met `day` days ago.
const CLIENTS = Object.freeze([
  { key: "riad", day: 59, name: "Riad des Sept Horloges", phone: "0600000011", email: "direction.riad@exemple.ma", address: "14, derb Lalla Azzouna, Médina", city: "Marrakech", ice: "000000000000211", source: "recommandation", status: "client", note: "Maison d'hôtes de 9 chambres. Interlocutrice : Mme Ghita Mansouri, gérante. Tient beaucoup au noyer huilé.", consent: ["accepte", "bon de commande signé"] },
  { key: "berrada", day: 51, name: "Mme Nadia Berrada", phone: "0600000012", email: "nadia.berrada@exemple.ma", address: "8, rue des Orangers, Val Fleuri", city: "Casablanca", source: "instagram", status: "client", note: "Cuisine complète pour sa villa. Préfère être appelée après 18 h.", consent: ["accepte", "formulaire Instagram"] },
  { key: "cafe", day: 45, name: "Café des Deux Marées", phone: "0600000013", email: "contact.cafe@exemple.ma", address: "3, avenue de la Corniche", city: "Tanger", ice: "000000000000213", source: "facebook", status: "client", note: "Ouverture prévue en fin de mois prochain : la date de pose est un engagement." },
  { key: "kettani", day: 41, name: "Mme Samira Kettani", phone: "0600000014", email: "s.kettani@exemple.ma", address: "22, avenue des Mérinides", city: "Fès", source: "site", status: "prospect", note: "Chambre des enfants. Compare avec deux autres ateliers.", consent: ["refuse", "appel du service commercial"] },
  { key: "elfassi", day: 38, name: "M. Rachid El Fassi", phone: "0600000015", email: "rachid.elfassi@exemple.ma", address: "17, rue Oued Sebou, Agdal", city: "Rabat", source: "showroom", status: "client", note: "A vu le dressing d'exposition au showroom." },
  { key: "architectes", day: 31, name: "Ligne Claire Architectes", phone: "0520000016", email: "projets.ligneclaire@exemple.ma", address: "45, boulevard d'Anfa, 4e étage", city: "Casablanca", ice: "000000000000216", source: "recommandation", status: "client", note: "Prescripteur : trois chantiers par an. Paie par virement à 30 jours.", consent: ["accepte", "échange d'e-mails"] },
  { key: "chraibi", day: 25, name: "Mme Leila Chraibi", phone: "0600000017", email: "leila.chraibi@exemple.ma", address: "5, allée des Mimosas, Californie", city: "Casablanca", source: "instagram", status: "client", consent: ["accepte", "formulaire Instagram"] },
  { key: "clinique", day: 21, name: "Clinique dentaire Les Alizés", phone: "0520000018", email: "accueil.clinique@exemple.ma", address: "112, boulevard Ghandi", city: "Casablanca", ice: "000000000000218", source: "telephone", status: "prospect", note: "Banque d'accueil et placards des cabinets. La décision revient au praticien qui dirige la clinique." },
  { key: "hotel", day: 19, name: "Hôtel Les Terrasses de l'Estuaire", phone: "0530000019", email: "achats.hotel@exemple.ma", address: "9, rue de la Kasbah", city: "Rabat", ice: "000000000000219", source: "recommandation", status: "client", note: "Rénovation de 24 chambres en deux tranches. Contact : M. Anas Filali, directeur technique.", consent: ["accepte", "contrat signé"] },
  { key: "lahlou", day: 15, name: "M. Amine Lahlou", phone: "0600000020", email: "amine.lahlou@exemple.ma", address: "31, rue Ibn Aïcha, Guéliz", city: "Marrakech", source: "whatsapp", status: "client" },
  { key: "bennis", day: 13, name: "M. Mehdi Bennis", phone: "0600000021", email: "mehdi.bennis@exemple.ma", address: "6, avenue Hassan II", city: "Agadir", source: "facebook", status: "prospect", note: "Boutique de prêt-à-porter : ouverture dans deux mois. Sensible au prix.", consent: ["accepte", "message WhatsApp"] },
  { key: "patisserie", day: 10, name: "Pâtisserie Les Trois Dattes", phone: "0520000022", email: "commandes.patisserie@exemple.ma", address: "27, rue Taha Houcine, Gauthier", city: "Casablanca", ice: "000000000000222", source: "showroom", status: "client" },
  { key: "ouazzani", day: 3, name: "Mme Zineb Ouazzani", phone: "0600000023", email: "zineb.ouazzani@exemple.ma", address: "12, avenue Mohammed V", city: "Tétouan", source: "instagram", status: "prospect" },
  { key: "sqalli", day: 57, name: "M. Tarik Sqalli", phone: "0600000024", email: "", address: "", city: "Meknès", source: "telephone", status: "inactif", note: "Projet de bibliothèque reporté à l'an prochain : ne pas relancer avant mars." },
  { key: "coworking", day: 2, name: "Coworking Le Quai 12", phone: "0520000025", email: "bonjour.quai12@exemple.ma", address: "70, rue Abou Abdellah Nafii, Maârif", city: "Casablanca", ice: "000000000000225", source: "site", status: "prospect", note: "Douze postes de travail et des cloisons acoustiques. Visite du plateau faite." }
]);

// --- Tools --------------------------------------------------------------------

// A one-page PDF written by hand: the receipt of an expense of the demonstration.
function tinyPdf(lines) {
  const ascii = (value) => String(value).normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\x20-\x7e]/g, "?").replace(/([\\()])/g, "\\$1");
  const stream = ["BT", "/F1 12 Tf", "56 780 Td", "16 TL", ...lines.map((line) => `(${ascii(line)}) Tj T*`), "ET"].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`
  ];
  let body = "%PDF-1.4\n";
  const offsets = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`).join("")}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, "latin1");
}

// A PNG made of computed pixels (no file is read): `paint(x, y)` gives the
// colour [r, g, b] of the dot.
function png(width, height, paint) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * (width * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = paint(x, y);
      raw[row + 1 + x * 3] = r;
      raw[row + 2 + x * 3] = g;
      raw[row + 3 + x * 3] = b;
    }
  }
  const chunk = (type, data) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, "latin1");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0);
    return Buffer.concat([head, data, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

// The invented company's logo: two cedars and its name in letters of 5 × 7
// dots. Drawn here, it copies no existing logo.
const GLYPHS = Object.freeze({
  C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"]
});
function companyLogo(unit = 4) {
  // unit: the size of a dot of the letters, in pixels; the drawing follows from it.
  const width = 80 * unit;
  const height = 35 * unit;
  const brown = [31, 78, 95];
  const sand = [201, 163, 107];
  const white = [255, 255, 255];
  const word = "CEDRE BLEU";
  const textWidth = (word.length * 6 - 1) * unit;
  const textLeft = Math.round((width - textWidth) / 2);
  const textTop = Math.round(24.5 * unit);
  const peak = (x, y, cx, top, base, half) => y >= top * unit && y <= base * unit && Math.abs(x - cx * unit) <= ((y - top * unit) / ((base - top) * unit)) * half * unit;
  return png(width, height, (x, y) => {
    if (y >= textTop && y < textTop + 7 * unit && x >= textLeft && x < textLeft + textWidth) {
      const column = Math.floor((x - textLeft) / unit);
      const letter = GLYPHS[word[Math.floor(column / 6)]];
      const dot = column % 6;
      return letter && dot < 5 && letter[Math.floor((y - textTop) / unit)][dot] === "1" ? brown : white;
    }
    if (peak(x, y, 37.5, 3.5, 21, 15)) {
      if (y < 7.75 * unit) {
        return sand;
      }
      return (y - 3.5 * unit) % (2.75 * unit) < 0.5 * unit ? sand : brown;
    }
    if (peak(x, y, 51, 10.5, 21, 9.25)) {
      return sand;
    }
    return white;
  });
}


// `tokens` are the sessions the gestures are made with: { direction, atelier }.
// `clock` is the demonstration's own: { now(), set(date), reset() }.
export async function seedDemo({ app, repository, tokens = {}, stores = {}, company = {}, clock, now = new Date(), log = () => {} } = {}) {
  const startedAt = Date.now();
  if (!app || !clock || typeof clock.set !== "function") {
    throw new Error("seedDemo needs the application and the demonstration's clock.");
  }
  if (!tokens.direction) {
    throw new Error("seedDemo needs the direction's session: nothing is written without it.");
  }
  const realNow = new Date(now);
  const midnight = new Date(realNow);
  midnight.setHours(0, 0, 0, 0);

  // The moment of a gesture: `daysAgo` days ago, at the hour said. Never in the
  // future: a gesture of today set for later is brought back to a minute ago.
  const moment = (daysAgo, time = "10:00") => {
    const [hours, minutes] = time.split(":").map(Number);
    const when = new Date(midnight);
    when.setDate(when.getDate() - daysAgo);
    when.setHours(hours, minutes, 0, 0);
    return when.getTime() > realNow.getTime() - MINUTE ? new Date(realNow.getTime() - MINUTE) : when;
  };
  const dayIso = (daysAgo) => {
    const when = new Date(midnight);
    when.setDate(when.getDate() - daysAgo);
    return isoOf(when);
  };
  const dayFr = (daysAgo) => dayIso(daysAgo).split("-").reverse().join("/");
  const nowIso = () => isoOf(clock.now());
  const nowFr = () => frOf(clock.now());
  const tick = (seconds = 60) => clock.set(Math.min(clock.now().getTime() + seconds * 1000, realNow.getTime()));

  const outcome = new Map();
  const tally = (domain) => {
    if (!outcome.has(domain)) {
      outcome.set(domain, { done: 0, failed: 0, ms: 0 });
    }
    return outcome.get(domain);
  };
  const failed = (domain, label, error) => {
    tally(domain).failed += 1;
    log(`[seed] ${domain}: ${label} — ${String(error?.message ?? error).slice(0, 400)}`);
  };

  const api = async (method, url, payload, { as = "direction" } = {}) => {
    const token = tokens[as] ?? tokens.direction;
    const response = await app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload === undefined ? {} : { payload }) });
    let body = null;
    try {
      body = response.body ? JSON.parse(response.body) : null;
    } catch {
      body = response.body;
    }
    if (response.statusCode >= 400) {
      const message = typeof body === "object" && body ? body.error ?? body.message ?? JSON.stringify(body) : String(body);
      const code = typeof body === "object" && body ? body.details?.code ?? body.code ?? "" : "";
      const issues = typeof body === "object" && Array.isArray(body?.details?.errors ?? body?.details?.issues ?? body?.errors)
        ? ` (${(body.details?.errors ?? body.details?.issues ?? body.errors).map((issue) => (typeof issue === "string" ? issue : [issue.field ?? issue.path, issue.code, issue.message].filter(Boolean).join(" "))).join(" ; ").slice(0, 400)})`
        : "";
      throw Object.assign(new Error(`${method} ${url} → ${response.statusCode} ${String(message).slice(0, 300)}${code ? ` [${code}]` : ""}${issues}`), { status: response.statusCode, body, code });
    }
    return body;
  };
  // A gesture of the workshop, made by its foreman when his role allows it and
  // by the direction otherwise (the refusal is tried once).
  let workshopAccount = tokens.atelier ? "atelier" : "direction";
  const floor = async (method, url, payload) => {
    try {
      return await api(method, url, payload, { as: workshopAccount });
    } catch (error) {
      if (workshopAccount !== "direction" && (error.status === 401 || error.status === 403)) {
        workshopAccount = "direction";
        return api(method, url, payload);
      }
      throw error;
    }
  };

  // The chronology: the gestures, then their execution in the order of their dates.
  const timeline = [];
  const at = (daysAgo, time, domain, label, run) => {
    timeline.push({ when: moment(daysAgo, time).getTime(), order: timeline.length, domain, label, run });
  };
  // A gesture of today, `minutesAgo` minutes ago (not before midnight when it can be helped).
  const today = (minutesAgo, domain, label, run) => {
    const when = Math.max(realNow.getTime() - minutesAgo * MINUTE, Math.min(midnight.getTime() + 5 * MINUTE, realNow.getTime() - MINUTE));
    timeline.push({ when, order: timeline.length, domain, label, run });
  };

  // What the gestures hand each other: document numbers, references, identifiers.
  const ctx = { sales: {}, clients: {}, numbers: { quote: 241, purchase_order: 118, invoice: 163, delivery_note: 92, credit_note: 12, payment_receipt: 57 }, plans: { rules: [], orderPlans: [] } };
  const take = (type) => {
    const number = ctx.numbers[type];
    ctx.numbers[type] += 1;
    return String(number);
  };
  const s = { app, repository, stores, company, clock, api, floor, at, today, ctx, take, dayIso, dayFr, nowIso, nowFr, tick, tally, failed, realNow, log };

  planCompany(s);
  planClients(s);
  planSales(s);
  planDiscounts(s);
  planCash(s);
  planWorkshop(s);
  planBackOffice(s);

  timeline.sort((a, b) => a.when - b.when || a.order - b.order);
  for (const action of timeline) {
    clock.set(action.when);
    const began = Date.now();
    try {
      await action.run();
      tally(action.domain).done += 1;
      tally(action.domain).ms += Date.now() - began;
    } catch (error) {
      failed(action.domain, action.label, error);
    }
  }
  clock.reset();
  // The automations leave without being waited for: let them write their lines.
  await new Promise((resolve) => setTimeout(resolve, 300));

  return summary(s, outcome, startedAt);
}

// --- The company: its sheet, its logo, its start questionnaire ---------------------

function planCompany(s) {
  const { at, api, company } = s;
  const sheets = [
    ["identité", {
      name: company.name, shortName: company.shortName, addressLines: [...(company.addressLines ?? [])], city: company.city,
      email: company.email, phone: company.phone, website: company.website,
      activity: company.activity, tagline: company.tagline, leaders: [...(company.leaders ?? [])]
    }],
    ["mentions légales", { ice: company.ice, if: company.if, rc: company.rc, patente: company.patente, cnss: company.cnss, footerMention: "Atelier du Cèdre Bleu SARL au capital de 500 000 DH — fabrication à Casablanca, pose dans tout le Royaume." }],
    ["présentation des documents", { primaryColor: "#1f4e5f", secondaryColor: "#c9a36b", fontFamily: "sans", stampMode: "genere", documentModel: "bandeau", documentLanguage: "fr" }],
    ["devise et TVA", { currency: company.currency ?? "MAD", vatRates: (company.vatRates ?? [20]).join(", ") }],
    ["échéanciers", { paymentPlans: [...(company.paymentPlans ?? [])], depositBeforeProduction: true }],
    ["numérotation", { numbering: [
      "devis : DV-{annee}-{numero:3}, à partir de 241",
      "bon de commande : BC-{annee}-{numero:3}, à partir de 118",
      "facture : FA-{annee}-{numero:4}, à partir de 163",
      "bon de livraison : BL-{annee}-{numero:3}, à partir de 92",
      "avoir : AV-{annee}-{numero:3}, à partir de 12",
      "reçu : RC-{annee}-{numero:3}, à partir de 57"
    ].join("\n") }],
    ["banque", { bankName: "Banque de démonstration", rib: "000780000000000001234500", printBankOnInvoices: true }],
    ["conservation des conversations", { conversationRetentionDays: "365" }]
  ];
  for (const [label, fields] of sheets) {
    at(SETUP_DAY, "09:00", "entreprise", `fiche (${label})`, () => api("PUT", "/api/company/profile", fields));
  }
  at(SETUP_DAY, "09:10", "entreprise", "logo", () => api("POST", "/api/company/logo", { image: `data:image/png;base64,${companyLogo().toString("base64")}` }));

  const answers = {
    "activite.description": "Atelier du Cèdre Bleu conçoit, fabrique et pose du mobilier et des agencements sur mesure : cuisines, dressings, bibliothèques, mobilier d'hôtel et de commerce. Tout est fabriqué dans notre atelier d'Aïn Sebaâ, à Casablanca.",
    "activite.offre": "Cuisines sur mesure — 40 000 à 120 000 DH\nDressings et placards — 15 000 à 60 000 DH\nBibliothèques et meubles TV — 12 000 à 45 000 DH\nAgencement de commerces, cafés et hôtels — sur devis\nMobilier de bureau et d'accueil — sur devis",
    "activite.clientele": "Particuliers, architectes d'intérieur, hôtels et riads, commerces et professions libérales.",
    "activite.zones": "Casablanca, Rabat, Marrakech, Tanger, Fès, Agadir ; pose dans tout le Royaume.",
    "organisation.effectif": "6-20",
    "organisation.services": "Direction, commercial, bureau d'études, atelier (débit, CNC, montage, finition), pose.",
    "organisation.responsables": "Salma Bennani — direction, prix et validations\nYoussef Alami — atelier, planning et qualité\nFatima Zahra Naciri — devis, relances et administratif\nImane Chaoui — plans et fichiers CNC",
    "organisation.sites": "Atelier et showroom à Aïn Sebaâ (Casablanca).",
    "langues.interface": "fr",
    "langues.echanges": ["fr", "ar"],
    "langues.ton": "cordial",
    "vente.prix": "ht",
    "vente.validite_devis": "30 jours",
    "vente.delais": "4 à 7 semaines entre l'acompte et la pose, selon la finition.",
    "vente.garanties": "2 ans sur la fabrication et la quincaillerie, pose comprise.",
    "vente.remises": "Jusqu'à 10 % par l'équipe commerciale ; au-delà, accord de la direction.",
    "production.etapes": "Étude technique\nDessin CNC\nApprovisionnement\nDécoupe CNC\nAssemblage\nFinition\nContrôle qualité\nLivraison et installation",
    "production.capacite": "8 à 10 commandes en cours, 9 personnes à l'atelier et à la pose.",
    "production.machines": "oui",
    "production.sous_traitance": "Marbrerie et vitrerie confiées à des partenaires ; laquage brillant sous-traité au besoin.",
    "agents.souhaites": ["commercial", "production", "finance", "administration", "rh", "marketing"],
    "agents.accord": ["documents", "depenses", "publications"],
    "objectifs.priorites": "Tenir les dates de pose promises\nRelancer chaque devis sous cinq jours\nRéduire les retouches de finition",
    "objectifs.indicateurs": "Ventes signées du mois, encaissements, commandes en retard, délai moyen de réponse aux devis.",
    "objectifs.alertes": "Commande en retard ou bloquée, matière sous le minimum, dépense au-dessus de 2 000 DH, devis sans réponse."
  };
  for (const [question, answer] of Object.entries(answers)) {
    at(SETUP_DAY, "09:20", "entreprise", `questionnaire (${question})`, () => api("PUT", "/api/company/onboarding", { answers: { [question]: answer } }));
  }
  for (const step of ["collaborateurs", "apercu"]) {
    at(SETUP_DAY - 1, "09:30", "entreprise", `étape de démarrage « ${step} »`, () => api("PUT", `/api/company/onboarding/steps/${step}`, { done: true }));
  }
  at(SETUP_DAY - 1, "09:40", "entreprise", "démarrage validé", () => api("POST", "/api/company/onboarding/complete", {}));
  // Each agent answers to a person of the team, who receives its tasks.
  const MEMBERS = [
    ["commercial", "commerciale", "Commerciale showroom"], ["finance", "direction", "Gérante"], ["production", "atelier", "Chef d'atelier"],
    ["dessinateur_2d3d", "dessin", "Dessinatrice"], ["dessinateur_methodes", "cnc", "Opérateur CNC"], ["purchasing", "atelier", "Chef d'atelier"],
    ["hr", "direction", "Gérante"], ["marketing", "commerciale", "Commerciale showroom"], ["after_sales", "poseur", "Poseur"], ["administration", "direction", "Gérante"]
  ];
  at(SETUP_DAY - 1, "09:55", "entreprise", "responsables des agents", async () => {
    for (const [agent, person, role] of MEMBERS) {
      await api("PUT", `/api/team/${agent}/member`, { name: PEOPLE[person], role });
    }
  });
}

// --- The clients ---------------------------------------------------------------------

function planClients(s) {
  const { at, api, ctx } = s;
  for (const client of CLIENTS) {
    at(client.day, "09:05", "clients", client.name, async () => {
      const { client: created } = await api("POST", "/api/clients", {
        name: client.name, phone: client.phone, email: client.email, address: client.address, city: client.city,
        ...(client.ice ? { ice: client.ice } : {}), source: client.source, seller: PEOPLE.commerciale, status: client.status
      });
      ctx.clients[client.key] = created.reference;
      if (client.note) {
        await api("POST", `/api/clients/${encodeURIComponent(created.reference)}/notes`, { note: client.note });
      }
      if (client.consent) {
        await api("POST", `/api/clients/${encodeURIComponent(created.reference)}/consent`, { consent: client.consent[0], source: client.consent[1] });
      }
    });
  }
  const later = [
    ["riad", 12, "Pose terminée : la gérante est ravie des têtes de lit. Elle parle d'une seconde tranche pour les suites."],
    ["berrada", 6, "A appelé pour connaître la date de pose : lui confirmer dès que la finition est terminée."],
    ["cafe", 4, "Prévenu du contrôle qualité non conforme (teinte des banquettes) : il accepte quelques jours de reprise, pas plus."],
    ["bennis", 6, "Trouve le devis au-dessus de son budget. Demande un geste commercial pour signer cette semaine."],
    ["architectes", 9, "Le virement de l'acompte est « à la signature de leur client ». Relancer la comptabilité du cabinet."],
    ["hotel", 3, "M. Filali demande un point d'avancement chaque lundi par e-mail."]
  ];
  for (const [key, day, note] of later) {
    at(day, "16:40", "clients", `note (${key})`, () => api("POST", `/api/clients/${encodeURIComponent(ctx.clients[key])}/notes`, { note }));
  }
}

// --- The sales: quotes, purchase orders, invoices, delivery ---------------------------

const clientOf = (key) => {
  const client = CLIENTS.find((entry) => entry.key === key);
  return { name: client.name, address: [client.address, client.city].filter(Boolean).join(", ") };
};
const itemsOf = (rows) => rows.map(([designation, quantity, unitPriceHt, unit = "U"]) => ({ designation, unit, quantity, unitPriceHt, amountHt: round2(quantity * unitPriceHt) }));

// What a quote holds: its lines, its discount when it has one (on every line) and its totals.
function quoteContent({ number, date, object, client, rows, termsRule, discount = 0, note = "" }) {
  const items = itemsOf(rows);
  const gross = round2(items.reduce((sum, item) => sum + item.amountHt, 0));
  const net = round2(gross * (1 - discount / 100));
  const tva = round2(net * 0.2);
  return {
    documentType: "quote", documentNumber: String(number), date, object,
    client: clientOf(client), items,
    ...(discount > 0 ? { discount: { percent: discount, appliesToIndexes: items.map((_, index) => index), label: "Remise commerciale" } } : {}),
    totals: { totalHt: net, tva, totalTtc: round2(net + tva) },
    payment: { method: "virement bancaire", termsRule },
    ...(note ? { note } : {})
  };
}

function planSales(s) {
  const { at, today, api, ctx, take, nowFr } = s;

  const issue = async (input) => {
    const preview = await api("POST", "/api/documents/preview", input);
    return api("POST", "/api/documents/generate", { ...input, previewToken: preview.previewToken, userConfirmation: true });
  };
  // The document that follows a quote (purchase order, deposit or balance
  // invoice), issued without typing it again.
  const follow = async (quoteReference, target, options = {}) => {
    const type = target === "purchase_order" ? "purchase_order" : "invoice";
    const documentNumber = take(type);
    const { preview, input } = await api("POST", "/api/documents/from-quote", { quoteReference, target, documentNumber, date: nowFr(), ...options });
    await api("POST", "/api/documents/generate", { ...input, previewToken: preview.previewToken, userConfirmation: true });
    return documentNumber;
  };
  const ruleId = (index) => ctx.plans.rules[index]?.id ?? ctx.plans.rules[0]?.id ?? "";
  const orderPlanId = (index) => ctx.plans.orderPlans[index]?.id ?? ctx.plans.orderPlans[0]?.id ?? "";

  at(SETUP_DAY, "09:50", "ventes", "échéanciers de la société", async () => {
    const plans = await api("GET", "/api/documents/payment-plans");
    ctx.plans.rules = plans.rules ?? [];
    ctx.plans.orderPlans = plans.orderPlans ?? [];
  });
  at(SETUP_DAY, "09:55", "ventes", "règles commerciales", () => api("PUT", "/api/commercial/rules", { validityDays: 30, maxDiscountPercent: 10, marginFloorPercent: 25, confirmationDays: 5 }));

  // The signed sales. plan: 0 = 50/50, 1 = 60/20/20, 2 = everything at the order.
  const SALES = [
    { key: "riad", client: "riad", quoteDay: 58, orderDay: 55, plan: 1, channel: "email", object: "Réception et têtes de lit en noyer — Riad des Sept Horloges",
      rows: [["Banque de réception en noyer massif, plateau huilé", 1, 18500], ["Tête de lit en noyer avec chevets intégrés", 6, 6500], ["Habillage mural de la réception, panneaux rainurés", 1, 7500], ["Livraison et pose à Marrakech", 1, 3000, "Forfait"]] },
    { key: "berrada", client: "berrada", quoteDay: 50, orderDay: 47, plan: 0, channel: "whatsapp", object: "Cuisine sur mesure en chêne — villa Val Fleuri",
      rows: [["Meubles bas de cuisine, façades chêne naturel", 1, 22000, "Ensemble"], ["Meubles hauts et colonnes four", 1, 16500, "Ensemble"], ["Îlot central avec rangements", 1, 12500], ["Pose et réglages", 1, 3500, "Forfait"]] },
    { key: "cafe", client: "cafe", quoteDay: 44, orderDay: 41, plan: 1, channel: "email", object: "Comptoir, banquettes et habillage mural — Café des Deux Marées",
      rows: [["Comptoir de service de 6 m, façade lattée", 1, 34000], ["Banquette en chêne teinté, assise tapissée", 8, 4300], ["Habillage mural en tasseaux", 1, 12000, "Ensemble"], ["Livraison et pose à Tanger", 1, 6000, "Forfait"]] },
    { key: "elfassi", client: "elfassi", quoteDay: 37, orderDay: 34, plan: 0, channel: "visite", object: "Dressing sur mesure avec portes coulissantes",
      rows: [["Caissons de dressing en mélaminé chêne, 4,20 m", 1, 17800, "Ensemble"], ["Portes coulissantes miroir, rails amortis", 3, 3500], ["Éclairage LED intégré et pose", 1, 3500, "Forfait"]] },
    { key: "architectes", client: "architectes", quoteDay: 30, orderDay: 27, plan: 1, channel: "email", object: "Mobilier d'accueil et bibliothèque murale — siège d'un client du cabinet",
      rows: [["Banque d'accueil cintrée, placage noyer", 1, 38000], ["Bibliothèque murale toute hauteur, 7 m", 1, 46000], ["Table de réunion 10 places", 1, 19500], ["Livraison et pose", 1, 8500, "Forfait"]] },
    { key: "chraibi", client: "chraibi", quoteDay: 24, orderDay: 22, plan: 2, channel: "whatsapp", object: "Bibliothèque et meuble TV en noyer",
      rows: [["Bibliothèque en noyer, 3 travées", 1, 15600], ["Meuble TV suspendu avec passe-câbles", 1, 9200], ["Pose", 1, 2800, "Forfait"]] },
    { key: "hotel", client: "hotel", quoteDay: 18, orderDay: 16, plan: 1, channel: "email", object: "Têtes de lit et chevets — 24 chambres rénovées",
      rows: [["Tête de lit capitonnée, cadre en noyer", 24, 3900], ["Chevet suspendu à tiroir", 48, 950], ["Livraison et pose à Rabat, en deux tranches", 1, 8800, "Forfait"]] },
    { key: "lahlou", client: "lahlou", quoteDay: 14, orderDay: 10, plan: 0, channel: "whatsapp", object: "Bureau de direction et rangements",
      rows: [["Bureau de direction en chêne, plateau 2 m", 1, 11800], ["Meuble de rangement bas, 4 portes", 1, 7400], ["Livraison et pose à Marrakech", 1, 3200, "Forfait"]] },
    { key: "patisserie", client: "patisserie", quoteDay: 9, orderDay: 4, plan: 0, channel: "visite", object: "Vitrine habillée et présentoirs — Pâtisserie Les Trois Dattes",
      rows: [["Habillage de la vitrine réfrigérée, chêne et laiton", 1, 16500], ["Présentoir mural à étagères", 4, 3500], ["Comptoir caisse", 1, 6500], ["Pose", 1, 2500, "Forfait"]] }
  ];
  for (const sale of SALES) {
    const record = { key: sale.key, client: sale.client, name: clientOf(sale.client).name, object: sale.object, totalHt: round2(itemsOf(sale.rows).reduce((sum, item) => sum + item.amountHt, 0)) };
    record.totalTtc = round2(record.totalHt * 1.2);
    ctx.sales[sale.key] = record;
    at(sale.quoteDay, "10:30", "documents", `devis ${record.name}`, async () => {
      record.quote = take("quote");
      await issue(quoteContent({ number: record.quote, date: nowFr(), object: sale.object, client: sale.client, rows: sale.rows, termsRule: ruleId(sale.plan) }));
    });
    at(sale.quoteDay, "11:15", "ventes", `devis remis (${record.name})`, () => api("POST", `/api/commercial/quotes/${record.quote}/sent`, { channel: sale.channel }));
    at(sale.orderDay, "11:00", "documents", `bon de commande ${record.name}`, async () => {
      record.order = await follow(record.quote, "purchase_order", { termsRule: orderPlanId(sale.plan) });
    });
  }

  // The invoices: deposits, intermediate calls, balances. Each follows its quote.
  const bill = (key, day, time, label, target, options = {}) => {
    at(day, time, "documents", `facture ${label} (${ctx.sales[key].name})`, async () => {
      const sale = ctx.sales[key];
      const number = await follow(sale.quote, target, typeof options === "function" ? options(sale) : options);
      (sale.invoices ??= []).push(number);
    });
  };
  bill("riad", 55, "11:30", "d'acompte 60 %", "deposit_invoice", { percent: 60 });
  bill("berrada", 47, "11:30", "d'acompte 50 %", "deposit_invoice", { percent: 50 });
  bill("cafe", 41, "11:30", "d'acompte 60 %", "deposit_invoice", { percent: 60 });
  bill("elfassi", 34, "11:30", "d'acompte 50 %", "deposit_invoice", { percent: 50 });
  bill("architectes", 27, "11:30", "d'acompte 60 %", "deposit_invoice", { percent: 60 });
  bill("riad", 22, "10:10", "avant livraison 20 %", "deposit_invoice", { percent: 20 });
  bill("chraibi", 22, "11:30", "de la commande entière", "balance_invoice");
  bill("hotel", 16, "11:30", "d'acompte 60 %", "deposit_invoice", { percent: 60 });
  bill("lahlou", 10, "11:30", "d'acompte 50 %", "deposit_invoice", { percent: 50 });
  bill("patisserie", 4, "11:30", "d'acompte 50 %", "deposit_invoice", { percent: 50 });

  at(12, "15:30", "documents", "bon de livraison (Riad des Sept Horloges)", async () => {
    const sale = ctx.sales.riad;
    const number = take("delivery_note");
    await issue({
      documentType: "delivery_note", documentNumber: number, date: nowFr(), object: sale.object, client: clientOf("riad"),
      quoteReference: sale.quote, deliveryNoteProfile: "goods_only",
      items: [
        { designation: "Banque de réception en noyer massif, plateau huilé", quantity: 1, unit: "U" },
        { designation: "Tête de lit en noyer avec chevets intégrés", quantity: 6, unit: "U" },
        { designation: "Habillage mural de la réception, panneaux rainurés", quantity: 1, unit: "U" }
      ]
    });
    sale.deliveryNote = number;
  });
  // Without the delivery note's number: the route refuses an invoice that names
  // both its quote and its delivery note.
  bill("riad", 12, "16:10", "de solde", "balance_invoice");

  const receipt = (key, day, time, amount, method, label) => {
    at(day, time, "documents", `reçu de paiement (${ctx.sales[key].name})`, async () => {
      const sale = ctx.sales[key];
      const number = take("payment_receipt");
      await issue({
        documentType: "payment_receipt", documentNumber: number, date: nowFr(), object: label, client: clientOf(sale.client),
        quoteReference: sale.quote,
        items: [{ designation: `${label} — devis n° ${sale.quote}`, quantity: 1, unitPriceHt: amount, amountHt: amount }],
        totals: { totalHt: amount, tva: 0, totalTtc: amount }, payment: { method }
      });
      (sale.receipts ??= []).push(number);
    });
  };
  receipt("elfassi", 32, "15:20", 10000, "espèces", "Acompte versé en espèces sur le dressing");
  receipt("riad", 6, "11:20", 16320, "virement bancaire", "Solde de la commande, après la pose");

  at(15, "10:40", "documents", "avoir (Mme Leila Chraibi)", async () => {
    const sale = ctx.sales.chraibi;
    const number = take("credit_note");
    await issue({
      documentType: "credit_note", documentNumber: number, date: nowFr(), object: "Éclairage LED du meuble TV retiré de la commande", client: clientOf("chraibi"),
      invoiceReference: sale.invoices?.[0] ?? "",
      items: itemsOf([["Éclairage LED du meuble TV, retiré à la demande de la cliente", 1, 1000]]),
      totals: { totalHt: 1000, tva: 200, totalTtc: 1200 },
      payment: { method: "remboursement par virement bancaire" }
    });
    sale.creditNote = number;
  });

  // The quotes still open, lost or expired.
  const OPEN = [
    { key: "kettani", client: "kettani", day: 40, plan: 0, sent: "email", object: "Chambre d'enfants : lits superposés et bureau double",
      rows: [["Lits superposés en hêtre avec tiroirs", 1, 11400], ["Bureau double avec étagères", 1, 5700], ["Pose à Fès", 1, 1800, "Forfait"]],
      followUps: [[33, "telephone", "N'a pas encore décidé : elle attend l'avis de son mari et un autre devis."]] },
    { key: "clinique", client: "clinique", day: 20, plan: 1, sent: "email", object: "Banque d'accueil et placards des cabinets",
      rows: [["Banque d'accueil en stratifié et chêne", 1, 21500], ["Placards de cabinet, portes battantes", 4, 5300], ["Pose", 1, 3500, "Forfait"]],
      followUps: [[13, "telephone", "La clinique compare avec un autre atelier ; réponse promise sous huit jours."]],
      lost: [8, "telephone", "A retenu un concurrent moins cher, avec une pose plus rapide."] },
    { key: "bennis", client: "bennis", day: 12, plan: 0, sent: "whatsapp", object: "Agencement de boutique : rayonnages, cabines et comptoir",
      rows: [["Rayonnages muraux en chêne et métal", 1, 28500, "Ensemble"], ["Cabines d'essayage", 2, 9500], ["Comptoir caisse avec vitrine", 1, 11500], ["Livraison et pose à Agadir", 1, 5000, "Forfait"]],
      followUps: [[6, "whatsapp", "Trouve l'offre au-dessus de son budget ; demande un geste pour signer cette semaine."]] },
    { key: "riad2", client: "riad", day: 7, plan: 1, sent: "email", discount: 8, object: "Placards des suites — seconde tranche du Riad des Sept Horloges",
      rows: [["Placard de suite en noyer, portes persiennées", 4, 9000], ["Livraison et pose à Marrakech", 1, 6000, "Forfait"]] },
    { key: "ouazzani", client: "ouazzani", day: 2, plan: 0, object: "Meuble vasque double en chêne",
      rows: [["Meuble vasque double suspendu, chêne verni", 1, 9800], ["Colonne de rangement assortie", 1, 3000]] },
    { key: "coworking", client: "coworking", minutesAgo: 200, plan: 1, sent: "email", object: "Douze postes de travail et cloisons acoustiques",
      rows: [["Poste de travail en chêne clair avec goulotte", 12, 4800], ["Cloison acoustique sur pied", 8, 3300], ["Livraison et pose", 1, 12000, "Forfait"]] }
  ];
  for (const quote of OPEN) {
    const record = { key: quote.key, client: quote.client, name: clientOf(quote.client).name, object: quote.object };
    ctx.sales[quote.key] = record;
    const issueIt = async () => {
      record.quote = take("quote");
      await issue(quoteContent({ number: record.quote, date: nowFr(), object: quote.object, client: quote.client, rows: quote.rows, termsRule: ruleId(quote.plan), discount: quote.discount ?? 0 }));
    };
    const sendIt = () => api("POST", `/api/commercial/quotes/${record.quote}/sent`, { channel: quote.sent });
    if (quote.minutesAgo) {
      today(quote.minutesAgo, "documents", `devis ${record.name}`, issueIt);
      today(quote.minutesAgo - 20, "ventes", `devis remis (${record.name})`, sendIt);
    } else {
      at(quote.day, "10:30", "documents", `devis ${record.name}`, issueIt);
      if (quote.sent) {
        at(quote.day, "11:15", "ventes", `devis remis (${record.name})`, sendIt);
      }
    }
    for (const [day, channel, note] of quote.followUps ?? []) {
      at(day, "15:00", "ventes", `relance (${record.name})`, () => api("POST", `/api/commercial/quotes/${record.quote}/follow-ups`, { channel, note }));
    }
    if (quote.lost) {
      const [day, channel, reason] = quote.lost;
      at(day, "15:30", "ventes", `devis perdu (${record.name})`, () => api("POST", `/api/commercial/quotes/${record.quote}/follow-ups`, { channel, lost: true, reason, note: reason }));
    }
  }

  // The sales targets of the last three months.
  const monthOf = (back) => {
    const first = new Date(s.realNow.getFullYear(), s.realNow.getMonth() - back, 1);
    return `${first.getFullYear()}-${pad(first.getMonth() + 1)}`;
  };
  [[2, 200000], [1, 280000], [0, 250000]].forEach(([back, amount]) => {
    at(SETUP_DAY, "10:05", "ventes", `objectif ${monthOf(back)}`, () => api("PUT", "/api/commercial/targets", { month: monthOf(back), amount }));
  });
}

// --- The discounts above the threshold: asked by sales, decided by the direction -------

function planDiscounts(s) {
  const { at, today, api, ctx, take, nowFr, repository, stores } = s;
  const LIMIT = 10;
  const asker = { userId: "commerciale", name: PEOPLE.commerciale };
  const ruleId = (index) => ctx.plans.rules[index]?.id ?? ctx.plans.rules[0]?.id ?? "";
  // The request, as the issuing route makes it for a person whose role has a threshold.
  const ask = async (record, content) => {
    const over = needsDiscountApproval(content, LIMIT);
    if (!over) {
      throw new Error("la remise ne dépasse pas le seuil : aucune demande à faire");
    }
    const { approval } = await requestDiscountApproval({ repository, input: content, discount: over, limit: LIMIT, principal: asker });
    await stores.teamBook.log({ agent: "commercial", kind: "document", text: `Remise de ${over.percent} % au-delà du seuil de ${LIMIT} % : devis n° ${content.documentNumber} (${content.client.name}) en attente de la direction, demandé par ${asker.name}.`, ref: `devis:${content.documentNumber}`, by: asker.userId });
    record.approval = approval.id;
  };

  // Granted: the architects, who bring three sites a year.
  const granted = { name: clientOf("architectes").name };
  ctx.sales.architectes2 = granted;
  at(16, "16:20", "validations", "remise demandée (Ligne Claire Architectes)", async () => {
    granted.quote = take("quote");
    await ask(granted, quoteContent({ number: granted.quote, date: nowFr(), object: "Salle de réunion : table 14 places et crédence", client: "architectes", termsRule: ruleId(1), discount: 12,
      rows: [["Table de réunion 14 places, plateau noyer", 1, 38000], ["Crédence basse assortie, 3 m", 1, 16000], ["Livraison et pose", 1, 4000, "Forfait"]] }));
  });
  at(15, "09:20", "validations", "remise accordée (Ligne Claire Architectes)", async () => {
    await api("POST", `/api/approvals/${granted.approval}/approve`, { decisionReason: "Accord : client prescripteur, trois chantiers par an." });
    await api("POST", `/api/commercial/quotes/${granted.quote}/sent`, { channel: "email" });
  });

  // Refused: the clinic, to try and win back a lost quote. Its number is not
  // taken: refused, the quote is never issued.
  const refused = { name: clientOf("clinique").name };
  at(9, "16:30", "validations", "remise demandée (Clinique dentaire Les Alizés)", async () => {
    await ask(refused, quoteContent({ number: ctx.numbers.quote, date: nowFr(), object: "Banque d'accueil et placards des cabinets — offre révisée", client: "clinique", termsRule: ruleId(1), discount: 20,
      rows: [["Banque d'accueil en stratifié et chêne", 1, 21500], ["Placards de cabinet, portes battantes", 4, 5300], ["Pose", 1, 3500, "Forfait"]] }));
  });
  at(8, "09:30", "validations", "remise refusée (Clinique dentaire Les Alizés)", () => api("POST", `/api/approvals/${refused.approval}/reject`, { decisionReason: "À 20 % la marge passe sous le plancher : 10 % au plus, avec une pose en deux jours." }));

  // Waiting today: the visitor finds it in « Validations ».
  const waiting = { name: clientOf("bennis").name };
  ctx.sales.bennis2 = waiting;
  today(95, "validations", "remise demandée (M. Mehdi Bennis)", async () => {
    waiting.quote = take("quote");
    await ask(waiting, quoteContent({ number: waiting.quote, date: nowFr(), object: "Agencement de boutique — offre révisée", client: "bennis", termsRule: ruleId(0), discount: 15,
      note: "Offre valable pour une commande signée avant la fin du mois.",
      rows: [["Rayonnages muraux en chêne et métal", 1, 28500, "Ensemble"], ["Cabines d'essayage", 2, 9500], ["Comptoir caisse avec vitrine", 1, 11500], ["Livraison et pose à Agadir", 1, 5000, "Forfait"]] }));
  });
}

// --- The cash book: two months of movements, the receipts, the budgets ------------------

function planCash(s) {
  const { at, today, api, floor, ctx, tick } = s;
  const receiptOf = (entry) => `data:application/pdf;base64,${tinyPdf(["Justificatif de demonstration (document fictif)", "", `Atelier du Cèdre Bleu - depense n° ${entry.number}`, entry.label, `Montant : ${entry.amount} DH`, `Tiers : ${entry.party || "-"}`, `Date : ${entry.day.split("-").reverse().join("/")}`]).toString("base64")}`;

  // A movement, then what the expense becomes: « rapprochee » (justified,
  // approved above the threshold, ticked on the statement), « approuvee »,
  // « justifiee » or « declaree ».
  const move = ({ kind, amount, category, method, label, party = "", sale = null, campaign = "", confidential = false, state = "rapprochee", by = "direction" }) => async () => {
    const order = sale ? ctx.sales[sale]?.order ?? "" : "";
    const payload = { kind, amount, category, method, label, party, ...(order ? { orderNumber: order } : {}), ...(campaign ? { campaign } : {}), ...(confidential ? { confidential: true } : {}) };
    const { entry } = by === "atelier" ? await floor("POST", "/api/cash", payload) : await api("POST", "/api/cash", payload);
    if (kind !== "sortie" || state === "declaree") {
      return;
    }
    tick(1500);
    await api("POST", `/api/cash/${entry.number}/receipts`, { data: receiptOf(entry), name: `justificatif-${entry.number}.pdf` });
    if (state === "justifiee") {
      return;
    }
    if (entry.needsApproval) {
      tick(3600);
      await api("POST", `/api/cash/${entry.number}/approve`, {});
    }
    if (state === "approuvee") {
      return;
    }
    tick(1800);
    await api("POST", `/api/cash/${entry.number}/reconcile`, { note: method === "especes" ? "Pointé au comptage de la caisse." : "Pointé sur le relevé bancaire." });
  };
  const IN = "entree";
  const OUT = "sortie";
  const landlord = "SCI Les Ateliers du Port";
  const panels = "Panneaux du Littoral";
  const hardware = "Quincaillerie Les Deux Clés";
  const sawmill = "Scierie du Col Vert";
  const varnish = "Vernis et Teintes du Sud";
  const tools = "Outillage Pro Maghreb";
  const carrier = "Transports Rapides Chaouia";
  const lines = [
    [60, "08:30", { kind: IN, amount: 185000, category: "solde_depart", method: "virement", label: "Solde de départ — compte bancaire", party: "Banque de démonstration" }],
    [60, "08:35", { kind: IN, amount: 12000, category: "solde_depart", method: "especes", label: "Solde de départ — caisse de l'atelier" }],
    [55, "09:40", { kind: OUT, amount: 14000, category: "loyer", method: "virement", label: "Loyer de l'atelier d'Aïn Sebaâ", party: landlord }],
    [53, "10:00", { kind: IN, amount: 48960, category: "acompte_client", method: "virement", label: "Acompte 60 % — réception et têtes de lit", party: "Riad des Sept Horloges", sale: "riad" }],
    [52, "11:20", { kind: OUT, amount: 21600, category: "achat_matiere", method: "cheque", label: "Noyer massif et panneaux plaqués", party: sawmill, sale: "riad" }],
    [46, "10:15", { kind: IN, amount: 32700, category: "acompte_client", method: "cheque", label: "Acompte 50 % — cuisine en chêne", party: "Mme Nadia Berrada", sale: "berrada" }],
    [45, "11:00", { kind: OUT, amount: 12800, category: "achat_matiere", method: "virement", label: "Chêne massif et mélaminé chêne", party: panels, sale: "berrada" }],
    [44, "15:10", { kind: OUT, amount: 3250, category: "charges", method: "virement", label: "Électricité de l'atelier", party: "Distribution d'électricité" }],
    [42, "16:00", { kind: OUT, amount: 1400, category: "transport", method: "especes", label: "Livraison de panneaux", party: carrier, by: "atelier" }],
    [41, "17:10", { kind: OUT, amount: 62400, category: "salaire", method: "virement", label: "Salaires du mois", confidential: true }],
    [39, "10:20", { kind: IN, amount: 62208, category: "acompte_client", method: "virement", label: "Acompte 60 % — comptoir et banquettes", party: "Café des Deux Marées", sale: "cafe" }],
    [38, "11:30", { kind: OUT, amount: 26400, category: "achat_matiere", method: "cheque", label: "Chêne, tasseaux et mousse des banquettes", party: sawmill, sale: "cafe" }],
    [36, "14:30", { kind: OUT, amount: 4800, category: "fournisseur", method: "virement", label: "Charnières et coulisses", party: hardware }],
    [35, "09:50", { kind: OUT, amount: 2500, category: "publicite", method: "carte", label: "Publicité Instagram — cuisines sur mesure", party: "Régie publicitaire en ligne", campaign: "Cuisines d'automne" }],
    [33, "10:40", { kind: OUT, amount: 9300, category: "impots_taxes", method: "virement", label: "CNSS — déclaration du mois", party: "CNSS" }],
    [32, "15:00", { kind: IN, amount: 10000, category: "acompte_client", method: "especes", label: "Acompte partiel — dressing", party: "M. Rachid El Fassi", sale: "elfassi" }],
    [30, "09:40", { kind: OUT, amount: 14000, category: "loyer", method: "virement", label: "Loyer de l'atelier d'Aïn Sebaâ", party: landlord }],
    [30, "12:10", { kind: IN, amount: 1800, category: "vente_comptant", method: "especes", label: "Étagère murale vendue au showroom", by: "atelier" }],
    [29, "11:10", { kind: OUT, amount: 9600, category: "achat_matiere", method: "cheque", label: "Mélaminé chêne et miroirs", party: panels, sale: "elfassi" }],
    [28, "15:30", { kind: OUT, amount: 1150, category: "charges", method: "virement", label: "Internet et téléphonie", party: "Opérateur télécom" }],
    [27, "16:20", { kind: OUT, amount: 900, category: "transport", method: "especes", label: "Carburant de la camionnette", by: "atelier" }],
    [26, "10:30", { kind: OUT, amount: 6300, category: "fournisseur", method: "virement", label: "Fraises CNC et lames de scie", party: tools }],
    [25, "14:15", { kind: OUT, amount: 750, category: "autre_sortie", method: "especes", label: "Fournitures de bureau", by: "atelier" }],
    [24, "09:45", { kind: OUT, amount: 1800, category: "publicite", method: "carte", label: "Publicité Facebook — dressings", party: "Régie publicitaire en ligne", campaign: "Dressings sur mesure" }],
    [22, "10:50", { kind: OUT, amount: 18400, category: "impots_taxes", method: "virement", label: "TVA — déclaration du mois", party: "Direction générale des impôts" }],
    [21, "11:40", { kind: IN, amount: 33120, category: "vente_comptant", method: "carte", label: "Règlement à la commande — bibliothèque et meuble TV", party: "Mme Leila Chraibi", sale: "chraibi" }],
    [20, "10:05", { kind: IN, amount: 16320, category: "acompte_client", method: "cheque", label: "Appel de 20 % avant livraison", party: "Riad des Sept Horloges", sale: "riad" }],
    [20, "11:15", { kind: OUT, amount: 7900, category: "achat_matiere", method: "virement", label: "Noyer plaqué et quincaillerie", party: panels, sale: "chraibi" }],
    [19, "16:10", { kind: OUT, amount: 1250, category: "transport", method: "especes", label: "Livraison de bois massif", party: carrier, by: "atelier" }],
    [18, "15:00", { kind: OUT, amount: 3480, category: "charges", method: "virement", label: "Électricité de l'atelier", party: "Distribution d'électricité" }],
    [17, "12:20", { kind: IN, amount: 2400, category: "vente_comptant", method: "especes", label: "Deux tabourets d'exposition vendus", by: "atelier" }],
    [16, "14:40", { kind: OUT, amount: 31500, category: "achat_matiere", method: "cheque", label: "Placage noyer et panneaux pour la bibliothèque", party: sawmill, sale: "architectes" }],
    [15, "11:30", { kind: OUT, amount: 1200, category: "autre_sortie", method: "virement", label: "Remboursement de l'avoir — éclairage retiré", party: "Mme Leila Chraibi", sale: "chraibi" }],
    [15, "15:20", { kind: OUT, amount: 1350, category: "autre_sortie", method: "especes", label: "Entretien du compresseur", by: "atelier" }],
    [14, "10:10", { kind: IN, amount: 106560, category: "acompte_client", method: "virement", label: "Acompte 60 % — têtes de lit et chevets", party: "Hôtel Les Terrasses de l'Estuaire", sale: "hotel" }],
    [13, "11:00", { kind: OUT, amount: 42000, category: "achat_matiere", method: "virement", label: "Noyer, mousse et tissu des têtes de lit", party: sawmill, sale: "hotel" }],
    [12, "17:20", { kind: OUT, amount: 2800, category: "transport", method: "virement", label: "Livraison et pose à Marrakech", party: carrier, sale: "riad" }],
    [11, "17:10", { kind: OUT, amount: 62400, category: "salaire", method: "virement", label: "Salaires du mois", confidential: true }],
    [10, "15:40", { kind: OUT, amount: 3900, category: "fournisseur", method: "cheque", label: "Vernis polyuréthane et teintes", party: varnish }],
    [9, "10:30", { kind: IN, amount: 13440, category: "acompte_client", method: "virement", label: "Acompte 50 % — bureau de direction", party: "M. Amine Lahlou", sale: "lahlou" }],
    [9, "14:10", { kind: OUT, amount: 2200, category: "publicite", method: "carte", label: "Publicité Instagram — agencement de commerces", party: "Régie publicitaire en ligne", campaign: "Commerces et cafés" }],
    [8, "15:10", { kind: OUT, amount: 980, category: "charges", method: "virement", label: "Eau de l'atelier", party: "Distribution d'eau" }],
    [7, "12:30", { kind: IN, amount: 3600, category: "vente_comptant", method: "especes", label: "Console d'exposition vendue", by: "atelier" }],
    [6, "10:20", { kind: IN, amount: 16320, category: "solde_client", method: "virement", label: "Solde après la pose", party: "Riad des Sept Horloges", sale: "riad" }],
    [6, "11:40", { kind: OUT, amount: 5400, category: "achat_matiere", method: "cheque", label: "Chêne pour le bureau de direction", party: panels, sale: "lahlou" }],
    [5, "10:15", { kind: OUT, amount: 9450, category: "impots_taxes", method: "virement", label: "CNSS — déclaration du mois", party: "CNSS", state: "approuvee" }],
    [5, "16:00", { kind: OUT, amount: 1600, category: "autre_sortie", method: "especes", label: "Réparation de la scie à format", state: "justifiee", by: "atelier" }],
    [4, "16:30", { kind: OUT, amount: 1100, category: "transport", method: "especes", label: "Carburant de la camionnette", state: "declaree", by: "atelier" }],
    [3, "10:40", { kind: OUT, amount: 8200, category: "fournisseur", method: "virement", label: "Coulisses et ferrures de portes coulissantes", party: hardware, state: "justifiee" }],
    [3, "14:20", { kind: IN, amount: 2000, category: "autre_entree", method: "virement", label: "Remboursement d'un trop-perçu d'assurance", party: "Assurances du Détroit" }],
    [2, "09:50", { kind: OUT, amount: 1150, category: "charges", method: "virement", label: "Internet et téléphonie", party: "Opérateur télécom", state: "justifiee" }],
    [2, "11:30", { kind: OUT, amount: 14300, category: "achat_matiere", method: "cheque", label: "Complément de chêne teinté pour les banquettes", party: sawmill, sale: "cafe", state: "justifiee" }],
    [1, "10:10", { kind: IN, amount: 1500, category: "vente_comptant", method: "especes", label: "Planches à découper vendues au showroom", by: "atelier" }],
    [1, "14:30", { kind: OUT, amount: 1500, category: "publicite", method: "carte", label: "Publicité Instagram — têtes de lit", party: "Régie publicitaire en ligne", campaign: "Hôtels et riads", state: "justifiee" }],
    [1, "16:40", { kind: OUT, amount: 650, category: "transport", method: "especes", label: "Coursier — échantillons de teinte", state: "declaree", by: "atelier" }]
  ];
  for (const [day, time, line] of lines) {
    at(day, time, "caisse", `${line.label} (${line.amount} DH)`, move(line));
  }
  today(230, "caisse", "vente au comptoir du jour", move({ kind: IN, amount: 2900, category: "vente_comptant", method: "especes", label: "Table d'appoint d'exposition vendue", by: "atelier" }));
  today(170, "caisse", "complément d'acompte El Fassi", move({ kind: IN, amount: 4000, category: "acompte_client", method: "virement", label: "Complément d'acompte — dressing", party: "M. Rachid El Fassi", sale: "elfassi" }));
  today(140, "caisse", "transport du jour (budget dépassé)", move({ kind: OUT, amount: 3200, category: "transport", method: "virement", label: "Livraison des banquettes reprises à Tanger", party: carrier, sale: "cafe", state: "justifiee" }));
  today(110, "caisse", "achat de matière du jour", move({ kind: OUT, amount: 18500, category: "achat_matiere", method: "cheque", label: "Panneaux et chant pour les postes de travail", party: panels, state: "declaree" }));
  today(60, "caisse", "fournisseur du jour", move({ kind: OUT, amount: 6400, category: "fournisseur", method: "virement", label: "Sous-traitance de laquage", party: "Laquage Express", state: "justifiee" }));

  // A line typed twice, then cancelled: it stays in the book, struck through.
  at(8, "15:25", "caisse", "doublon annulé", async () => {
    const { entry } = await api("POST", "/api/cash", { kind: OUT, amount: 980, category: "charges", method: "virement", label: "Eau de l'atelier (saisie en double)", party: "Distribution d'eau", confirmDuplicate: true });
    tick(600);
    await api("POST", `/api/cash/${entry.number}/cancel`, { reason: "Saisie deux fois : la facture d'eau n'a été payée qu'une fois." });
  });

  at(31, "08:50", "budgets", "budgets mensuels et trésorerie minimale", () => api("PUT", "/api/budgets", {
    monthly: { achat_matiere: 90000, fournisseur: 25000, salaire: 65000, loyer: 14000, transport: 3000, publicite: 6000, charges: 8000, impots_taxes: 30000, autre_sortie: 4000 },
    cashFloor: 60000
  }));
  at(12, "09:00", "budgets", "budget de deux commandes", () => api("PUT", "/api/budgets", { orders: { [ctx.sales.cafe.order]: 45000, [ctx.sales.hotel.order]: 95000 } }));
}

// --- The workshop: each order at its step ------------------------------------------------

const STEP_OWNER = Object.freeze({
  etude_technique: PEOPLE.dessin,
  dessin_cnc: PEOPLE.dessin,
  approvisionnement: PEOPLE.atelier,
  decoupe_cnc: PEOPLE.cnc,
  assemblage: PEOPLE.menuisier,
  finition: PEOPLE.finition,
  controle_qualite: PEOPLE.atelier,
  livraison_installation: PEOPLE.poseur
});
const DXF_SAMPLE = "0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nSECTION\n2\nENTITIES\n0\nLINE\n8\n0\n10\n0.0\n20\n0.0\n11\n600.0\n21\n0.0\n0\nLINE\n8\n0\n10\n600.0\n20\n0.0\n11\n600.0\n21\n400.0\n0\nENDSEC\n0\nEOF\n";
const gcodeSample = (order) => `(Atelier du Cèdre Bleu - BC ${order} - fichier de demonstration)\nG21\nG90\nM3 S18000\nG0 X0 Y0 Z5\nG1 Z-18 F600\nG1 X600 Y0 F3000\nG1 X600 Y400\nG1 X0 Y400\nG1 X0 Y0\nG0 Z5\nM5\nM30\n`;

function planWorkshop(s) {
  const { at, today, api, floor, ctx, dayIso, stores } = s;
  const orderOf = (key) => {
    const number = ctx.sales[key]?.order;
    if (!number) {
      throw new Error(`le bon de commande de « ${key} » n'a pas été émis`);
    }
    return number;
  };
  const stepUrl = (key, step) => `/api/workshop/${orderOf(key)}/steps/${step}`;
  // An order's planning: who answers for each step and for when (days before
  // today; negative = to come).
  const planning = (key, day, dates) => at(day, "11:45", "atelier", `planning (${key})`, async () => {
    for (const [step, planned] of Object.entries(dates)) {
      await floor("PATCH", stepUrl(key, step), { responsible: STEP_OWNER[step], plannedDate: dayIso(planned) });
    }
  });
  // A step ends in the morning and the next begins in the afternoon: the day's
  // deposit, the validated file or the step before are then in the book.
  const begin = (key, step, day, note = "") => at(day, "14:00", "atelier", `${step} en cours (${key})`, () => floor("PATCH", stepUrl(key, step), { status: "en_cours", ...(note ? { note } : {}) }));
  const end = (key, step, day, note = "") => at(day, "09:10", "atelier", `${step} terminée (${key})`, () => floor("PATCH", stepUrl(key, step), { status: "terminee", ...(note ? { note } : {}) }));
  const span = (key, step, from, to) => {
    begin(key, step, from);
    end(key, step, to);
  };
  // The CNC drawing: the DXF filed then validated; the G-code filed by the
  // drafting agent (with its simulation, which the upload route cannot carry)
  // then validated with the workshop's agreement.
  const drawing = (key, { dxf, dxfOk = null, gcode = null, gcodeOk = null }) => {
    const files = {};
    at(dxf, "09:30", "atelier", `DXF déposé (${key})`, async () => {
      const { id } = await api("POST", `/api/workshop/${orderOf(key)}/cnc`, { content: Buffer.from(DXF_SAMPLE, "latin1").toString("base64"), name: `BC${orderOf(key)}-panneaux.dxf`, note: "Débit des panneaux et perçages, à valider avant le G-code." });
      files.dxf = id;
    });
    if (dxfOk !== null) {
      at(dxfOk, "11:10", "atelier", `DXF validé (${key})`, () => api("POST", `/api/workshop/${orderOf(key)}/cnc/${files.dxf}/decision`, { decision: "valider" }));
    }
    if (gcode !== null) {
      at(gcode, "15:10", "atelier", `G-code déposé (${key})`, async () => {
        const number = orderOf(key);
        const added = await stores.workshopStore.addCncFile(number, { bytes: Buffer.from(gcodeSample(number), "latin1"), name: `BC${number}-panneaux.nc`, format: "gcode", note: "Simulation sans collision, 42 min d'usinage.", by: "dessinateur_methodes", simulation: { ok: true, duree_min: 42 } });
        files.gcode = typeof added === "string" ? added : added?.id ?? null;
        if (!files.gcode) {
          const { orders } = await api("GET", "/api/workshop");
          files.gcode = orders.find((order) => String(order.number) === String(number))?.cnc?.find((file) => file.format === "gcode" && file.status === "a_valider")?.id ?? null;
        }
      });
    }
    if (gcodeOk !== null) {
      at(gcodeOk, "16:30", "atelier", `G-code validé (${key})`, () => api("POST", `/api/workshop/${orderOf(key)}/cnc/${files.gcode}/decision`, { decision: "valider", workshopValidation: `Simulation vue avec ${PEOPLE.cnc} : outils et origine conformes à la machine.` }));
    }
  };
  const control = (key, day, verdicts = {}) => at(day, "10:30", "atelier", `contrôle qualité (${key})`, async () => {
    const { qualityGrid } = await api("GET", "/api/workshop");
    const results = (qualityGrid?.points ?? []).map((point) => ({ point: point.id, result: verdicts[point.id] ? "non_conforme" : "conforme", ...(verdicts[point.id] ? { note: verdicts[point.id] } : {}) }));
    await floor("POST", `/api/workshop/${orderOf(key)}/quality-controls`, { controller: PEOPLE.atelier, results });
  });
  // The time spent: a line per person and per working day, from day `from` to day `to`.
  const hours = (key, step, who, from, to, perDay, note = "") => at(to, "17:40", "atelier", `temps noté (${key}, ${step}, ${who})`, async () => {
    for (let day = from; day >= to; day -= 1) {
      if (new Date(`${dayIso(day)}T12:00:00`).getDay() !== 0) {
        await floor("POST", `/api/workshop/${orderOf(key)}/time`, { step, who, hours: perDay, day: dayIso(day), note });
      }
    }
  });
  const team = (key, day, roles) => at(day, "11:50", "atelier", `équipe de la commande (${key})`, () => api("PATCH", `/api/workshop/${orderOf(key)}/team`, roles));

  at(SETUP_DAY, "10:20", "atelier", "durées des étapes et coût horaire", () => api("PUT", "/api/workshop-capacity", {
    steps: {
      etude_technique: { days: 3, parallel: 3 }, dessin_cnc: { days: 3, parallel: 2 }, approvisionnement: { days: 5, parallel: 4 }, decoupe_cnc: { days: 3, parallel: 2 },
      assemblage: { days: 8, parallel: 3 }, finition: { days: 6, parallel: 2 }, controle_qualite: { days: 1, parallel: 2 }, livraison_installation: { days: 2, parallel: 1 }
    },
    hourlyCost: "95"
  }));

  // 1. The riad: delivered and installed.
  planning("riad", 55, { etude_technique: 50, dessin_cnc: 47, approvisionnement: 45, decoupe_cnc: 42, assemblage: 33, finition: 25, controle_qualite: 24, livraison_installation: 12 });
  team("riad", 55, { lead: PEOPLE.atelier, leadPhone: "0600000002", drafter: PEOPLE.dessin, drafterPhone: "0600000005" });
  span("riad", "etude_technique", 53, 50);
  drawing("riad", { dxf: 50, dxfOk: 49, gcode: 48, gcodeOk: 47 });
  span("riad", "approvisionnement", 50, 45);
  span("riad", "decoupe_cnc", 45, 42);
  span("riad", "assemblage", 42, 33);
  span("riad", "finition", 33, 25);
  control("riad", 24);
  span("riad", "livraison_installation", 14, 12);
  hours("riad", "decoupe_cnc", PEOPLE.cnc, 44, 43, 7, "Débit et usinage des panneaux");
  hours("riad", "assemblage", PEOPLE.menuisier, 41, 34, 7.5, "Montage des têtes de lit et de la banque");
  hours("riad", "assemblage", PEOPLE.apprenti, 39, 36, 7, "Ponçage et préparation des chevets");
  hours("riad", "finition", PEOPLE.finition, 32, 27, 6.5, "Huile, deux couches");
  hours("riad", "livraison_installation", PEOPLE.poseur, 14, 13, 9, "Pose à Marrakech");
  const reserves = {};
  at(12, "17:00", "atelier", "réserves à la livraison (riad)", async () => {
    const deliveryNote = ctx.sales.riad.deliveryNote ?? "";
    reserves.first = (await api("POST", `/api/workshop/${orderOf("riad")}/reserves`, { deliveryNote, text: "Un chevet de la chambre 4 a un éclat sur le chant : à reprendre sur place." })).reserve.number;
    await api("POST", `/api/workshop/${orderOf("riad")}/reserves`, { deliveryNote, text: "Le tiroir de la banque de réception frotte à la fermeture : coulisse à régler." });
  });
  at(8, "15:30", "atelier", "réserve levée (riad)", () => api("POST", `/api/workshop/${orderOf("riad")}/reserves/${reserves.first}/lift`, { note: "Chant repris et reteinté sur place par le poseur ; la gérante a signé." }));

  // 2. The oak kitchen: the finishing drags, the order is late.
  planning("berrada", 47, { etude_technique: 43, dessin_cnc: 40, approvisionnement: 37, decoupe_cnc: 31, assemblage: 18, finition: 6, controle_qualite: 4, livraison_installation: 1 });
  team("berrada", 47, { lead: PEOPLE.atelier, leadPhone: "0600000002", drafter: PEOPLE.dessin });
  span("berrada", "etude_technique", 46, 43);
  drawing("berrada", { dxf: 43, dxfOk: 42, gcode: 41, gcodeOk: 40 });
  span("berrada", "approvisionnement", 42, 37);
  span("berrada", "decoupe_cnc", 37, 31);
  span("berrada", "assemblage", 31, 18);
  begin("berrada", "finition", 17, "Vernis mat en trois couches : la cabine est partagée avec la commande du café.");
  hours("berrada", "assemblage", PEOPLE.menuisier, 30, 19, 7, "Caissons, îlot et façades");
  hours("berrada", "finition", PEOPLE.finition, 16, 13, 5, "Deux couches sur trois");
  hours("berrada", "finition", PEOPLE.finition, 3, 2, 4, "Reprise de la troisième couche");

  // 3. The café: quality control failed, the order is blocked.
  planning("cafe", 41, { etude_technique: 36, dessin_cnc: 33, approvisionnement: 30, decoupe_cnc: 26, assemblage: 16, finition: 7, controle_qualite: 5, livraison_installation: -3 });
  team("cafe", 41, { lead: PEOPLE.atelier, leadPhone: "0600000002", drafter: PEOPLE.dessin });
  span("cafe", "etude_technique", 39, 36);
  drawing("cafe", { dxf: 36, dxfOk: 35, gcode: 34, gcodeOk: 33 });
  span("cafe", "approvisionnement", 35, 30);
  span("cafe", "decoupe_cnc", 30, 26);
  span("cafe", "assemblage", 26, 16);
  span("cafe", "finition", 16, 7);
  control("cafe", 5, { finition: "Teinte des banquettes non uniforme : trois assises plus claires que le comptoir.", chants: "Chant décollé sur deux tasseaux de l'habillage mural." });
  hours("cafe", "assemblage", PEOPLE.menuisier, 25, 17, 7.5, "Comptoir et banquettes");
  hours("cafe", "assemblage", PEOPLE.apprenti, 23, 19, 7, "Tasseaux de l'habillage mural");
  hours("cafe", "finition", PEOPLE.finition, 12, 8, 6, "Teinte et vernis");

  // 4. The dressing room: being assembled.
  planning("elfassi", 34, { etude_technique: 29, dessin_cnc: 26, approvisionnement: 21, decoupe_cnc: 14, assemblage: -3, finition: -8, controle_qualite: -9, livraison_installation: -12 });
  span("elfassi", "etude_technique", 31, 29);
  drawing("elfassi", { dxf: 29, dxfOk: 28, gcode: 27, gcodeOk: 26 });
  span("elfassi", "approvisionnement", 27, 21);
  span("elfassi", "decoupe_cnc", 20, 14);
  begin("elfassi", "assemblage", 8);
  hours("elfassi", "assemblage", PEOPLE.menuisier, 7, 4, 6.5, "Caissons montés, portes en attente");

  // 5. The architects: started without a deposit on a waiver, at the CNC cut.
  planning("architectes", 27, { etude_technique: 21, dessin_cnc: 15, approvisionnement: 10, decoupe_cnc: -2, assemblage: -12, finition: -18, controle_qualite: -19, livraison_installation: -22 });
  team("architectes", 27, { lead: PEOPLE.atelier, leadPhone: "0600000002", architect: "Mme Kenza Raji, Ligne Claire Architectes", architectPhone: "0520000016", liaison: PEOPLE.commerciale, drafter: PEOPLE.dessin });
  at(25, "09:15", "atelier", "dérogation d'acompte (architectes)", () => api("POST", `/api/workshop/${orderOf("architectes")}/deposit-waiver`, { reason: "Client prescripteur : le virement de l'acompte suit la signature de son propre client. Lancement autorisé par la direction." }));
  span("architectes", "etude_technique", 25, 21);
  drawing("architectes", { dxf: 21, dxfOk: 19, gcode: 17, gcodeOk: 15 });
  span("architectes", "approvisionnement", 18, 10);
  begin("architectes", "decoupe_cnc", 3);
  hours("architectes", "decoupe_cnc", PEOPLE.cnc, 2, 1, 6, "Bibliothèque : 38 panneaux sur 64");

  // 6. The bookcase: its DXF waits for the direction's validation.
  planning("chraibi", 22, { etude_technique: 12, dessin_cnc: -1, approvisionnement: -4, decoupe_cnc: -7, assemblage: -13, finition: -18, controle_qualite: -19, livraison_installation: -21 });
  span("chraibi", "etude_technique", 20, 12);
  drawing("chraibi", { dxf: 2 });

  // 7. The hotel: the supply is late.
  planning("hotel", 16, { etude_technique: 11, dessin_cnc: 8, approvisionnement: 3, decoupe_cnc: -4, assemblage: -14, finition: -22, controle_qualite: -24, livraison_installation: -28 });
  team("hotel", 16, { lead: PEOPLE.atelier, leadPhone: "0600000002", liaison: PEOPLE.commerciale, drafter: PEOPLE.dessin });
  span("hotel", "etude_technique", 14, 11);
  drawing("hotel", { dxf: 10, dxfOk: 9 });
  begin("hotel", "approvisionnement", 9, "Le noyer des têtes de lit est commandé ; le fournisseur annonce une livraison partielle.");

  // 8. The director's desk: study under way, its technical sheet waits for validation.
  planning("lahlou", 10, { etude_technique: -1, dessin_cnc: -4, approvisionnement: -7, decoupe_cnc: -10, assemblage: -16, finition: -20, controle_qualite: -21, livraison_installation: -24 });
  begin("lahlou", "etude_technique", 7);
  at(4, "15:45", "atelier", "fiche technique à valider (lahlou)", async () => {
    const panel = { length: 2800, width: 2070, margin: 10, kerf: 4 };
    const saw = [{ type: "sciage_panneaux", machine: "Scie à format", instructions: "Débit au format fini, fil dans la longueur." }];
    const cnc = [...saw, { type: "cnc", machine: "Centre d'usinage 3 axes", instructions: "Perçages d'assemblage et rainure du passe-câbles." }];
    const part = (ref, name, length, width, quantity, operations) => ({
      ref, name, material: "Panneau plaqué chêne 19 mm", length, width, thickness: 19, quantity, confirmed: true, grain: true, operations, stock: panel,
      ...(operations.some((operation) => operation.type === "cnc") ? { materialId: "plaque-chene-19", contour: { shape: "rectangle" }, features: [] } : {})
    });
    const result = await api("POST", `/api/workshop/${orderOf("lahlou")}/technical-sheet`, { sheet: {
      title: "Bureau de direction en chêne et meuble de rangement bas", units: "mm",
      parts: [
        part("B-01", "Plateau du bureau", 2000, 900, 1, cnc),
        part("B-02", "Joue du bureau", 720, 850, 2, cnc),
        part("B-03", "Voile de fond du bureau", 1900, 400, 1, saw),
        part("R-01", "Côté du meuble de rangement", 800, 450, 2, cnc),
        part("R-02", "Dessus et dessous du meuble", 1800, 450, 2, saw),
        part("R-03", "Porte du meuble de rangement", 760, 446, 4, cnc)
      ]
    } });
    ctx.sales.lahlou.sheet = result.sheet?.id ?? null;
  });

  // 9. The pastry shop: to start, no deposit received. Only its planning is set.
  planning("patisserie", 4, { etude_technique: -3, dessin_cnc: -6, approvisionnement: -9, decoupe_cnc: -12, assemblage: -18, finition: -23, controle_qualite: -24, livraison_installation: -26 });

  // The client's follow-up link, opened for two orders.
  for (const key of ["berrada", "hotel"]) {
    at(15, "12:05", "atelier", `lien de suivi du client (${key})`, () => api("POST", `/api/workshop/${orderOf(key)}/portal`, { action: "ouvrir" }));
  }
  today(125, "atelier", "temps du jour (elfassi)", () => floor("POST", `/api/workshop/${orderOf("elfassi")}/time`, { step: "assemblage", who: PEOPLE.menuisier, hours: 3.5, note: "Pose des rails des portes coulissantes" }));
}

// --- The stock, the staff and the administration ---------------------------------------------

// The registers no sale writes in. Their routes take one line at a time from a
// conversation with an agent; here each book is written directly, at its date.
function planBackOffice({ stores, at, today, dayIso }) {
  const { stockBook, hrBook, adminBook } = stores;
  if (!stockBook || !hrBook || !adminBook) {
    return;
  }
  const SUPPLIERS = { panneaux: "Panneaux du Littoral", quincaillerie: "Quincaillerie Les Deux Clés", scierie: "Scierie du Col Vert", vernis: "Vernis et Teintes du Sud" };

  // The materials kept in stock: [name, unit, minimum, supplier, delay in days, first delivery, price].
  const MATERIALS = [
    ["MDF 18 mm", "panneau", 20, SUPPLIERS.panneaux, 5, 60, 285],
    ["Mélaminé chêne clair 18 mm", "panneau", 15, SUPPLIERS.panneaux, 5, 40, 340],
    ["Contreplaqué bouleau 15 mm", "panneau", 10, SUPPLIERS.panneaux, 7, 18, 420],
    ["Placage noyer", "m²", 25, SUPPLIERS.scierie, 10, 70, 180],
    ["Chêne massif avivé", "mètre linéaire", 40, SUPPLIERS.scierie, 10, 130, 95],
    ["Charnières invisibles", "pièce", 100, SUPPLIERS.quincaillerie, 3, 400, 14],
    ["Coulisses à sortie totale 500 mm", "pièce", 40, SUPPLIERS.quincaillerie, 3, 120, 85],
    ["Vernis polyuréthane mat", "litre", 20, SUPPLIERS.vernis, 4, 60, 110],
    ["Colle vinylique", "kg", 15, SUPPLIERS.quincaillerie, 3, 40, 32]
  ];
  at(SETUP_DAY - 2, "10:20", "stock", "matières au registre", async () => {
    for (const [name, unit, minimum, supplier, leadTimeDays, quantity, unitCost] of MATERIALS) {
      await stockBook.addItem({ name, unit, minimum, supplier, leadTimeDays });
      await stockBook.record({ item: name, kind: "entree", quantity, supplier, unitCost, note: "Stock à l'ouverture du registre" });
    }
  });
  // What each order took: [days ago, material, quantity, purchase order].
  const TAKEN = [
    [44, "MDF 18 mm", 14, "118"], [43, "Placage noyer", 22, "118"], [41, "Charnières invisibles", 96, "118"], [40, "Coulisses à sortie totale 500 mm", 38, "118"],
    [30, "Mélaminé chêne clair 18 mm", 16, "119"], [29, "Charnières invisibles", 84, "119"], [28, "Coulisses à sortie totale 500 mm", 44, "119"],
    [25, "MDF 18 mm", 12, "120"], [24, "Chêne massif avivé", 46, "120"], [23, "Contreplaqué bouleau 15 mm", 12, "120"], [16, "Vernis polyuréthane mat", 26, "118"],
    [13, "Mélaminé chêne clair 18 mm", 11, "121"], [12, "Coulisses à sortie totale 500 mm", 38, "121"], [6, "Vernis polyuréthane mat", 18, "119"], [5, "Colle vinylique", 14, "120"], [3, "Placage noyer", 26, "122"]
  ];
  for (const [day, item, quantity, orderNumber] of TAKEN) {
    at(day, "08:40", "stock", `sortie (${item}, BC ${orderNumber})`, () => stockBook.record({ item, kind: "sortie", quantity, orderNumber, by: PEOPLE.atelier }));
  }
  at(20, "17:10", "stock", "inventaire (colle)", () => stockBook.record({ item: "Colle vinylique", kind: "inventaire", quantity: 36, note: "Deux bidons entamés et secs", by: PEOPLE.atelier }));
  // A supplier order validated and delivered, and one that waits for the direction.
  at(21, "11:15", "stock", "commande fournisseur livrée", async () => {
    const order = await stockBook.prepareSupplierOrder({ supplier: SUPPLIERS.panneaux, lines: [{ item: "MDF 18 mm", quantity: 30, unitCost: 285 }, { item: "Mélaminé chêne clair 18 mm", quantity: 20, unitCost: 340 }], expectedDate: dayIso(15), note: "Réassort des panneaux" });
    await stockBook.decideSupplierOrder(order.number, { approve: true });
  });
  at(15, "09:30", "stock", "réception de la commande fournisseur", () => stockBook.receiveSupplierOrder(1, { note: "Livraison complète, panneaux contrôlés", by: PEOPLE.atelier }));
  today(190, "stock", "commande fournisseur à valider", () => stockBook.prepareSupplierOrder({ supplier: SUPPLIERS.quincaillerie, lines: [{ item: "Coulisses à sortie totale 500 mm", quantity: 120, unitCost: 85 }, { item: "Charnières invisibles", quantity: 300, unitCost: 14 }], expectedDate: dayIso(-3), note: "Coulisses en rupture : les dressings en cours en ont besoin", by: PEOPLE.atelier }));

  // The staff: [key, role, start of the contract in days ago, kind, category, end in days from now].
  const STAFF = [
    ["atelier", "Chef d'atelier", 2380, "cdi", "cadre", null], ["commerciale", "Commerciale showroom", 1290, "cdi", "employe", null], ["dessin", "Dessinatrice", 940, "cdi", "employe", null],
    ["cnc", "Opérateur CNC", 1610, "cdi", "ouvrier", null], ["menuisier", "Menuisier", 2050, "cdi", "ouvrier", null], ["finition", "Vernisseur", 1480, "cdi", "ouvrier", null],
    ["poseur", "Poseur", 160, "cdd", "ouvrier", 22], ["apprenti", "Apprenti menuisier", 130, "stage", "", 50]
  ];
  at(SETUP_DAY - 1, "15:30", "rh", "salariés et contrats", async () => {
    for (const [key, role, since, kind, category, end] of STAFF) {
      await hrBook.addEmployee({ name: PEOPLE[key], role, startDate: dayIso(since) });
      await hrBook.setContract({ who: PEOPLE[key], kind, start: dayIso(since), end: end === null ? "" : dayIso(-end), category });
    }
  });
  at(36, "09:00", "rh", "congé pris (menuisier)", async () => {
    const leave = await hrBook.requestLeave({ who: PEOPLE.menuisier, kind: "annuel", from: dayIso(33), to: dayIso(29), note: "Congé annuel" });
    await hrBook.decideLeave(leave.number, { decision: "approuve" });
  });
  at(19, "08:20", "rh", "absence justifiée (vernisseur)", () => hrBook.record({ who: PEOPLE.finition, kind: "absence", date: dayIso(19), hours: 8, reason: "Rendez-vous médical", justified: true }));
  at(12, "08:45", "rh", "retard (opérateur CNC)", () => hrBook.record({ who: PEOPLE.cnc, kind: "retard", date: dayIso(12), hours: 1, reason: "Panne de transport" }));
  at(6, "18:30", "rh", "heures supplémentaires (menuisier)", () => hrBook.record({ who: PEOPLE.menuisier, kind: "heures_sup", date: dayIso(6), hours: 3, reason: "Assemblage du comptoir du café" }));
  at(45, "10:00", "rh", "formation planifiée (vernisseur)", () => hrBook.planTraining({ title: "Vernis à l'eau : application et séchage", who: PEOPLE.finition, from: dayIso(38), to: dayIso(37), provider: SUPPLIERS.vernis }));
  at(36, "09:20", "rh", "formation réalisée (vernisseur)", () => hrBook.updateTraining(1, { status: "realisee" }));
  at(9, "11:00", "rh", "formation planifiée", () => hrBook.planTraining({ title: "Sécurité des machines à commande numérique", who: PEOPLE.apprenti, from: dayIso(-12), to: dayIso(-13), provider: "Organisme de formation agréé" }));
  at(14, "16:00", "rh", "poste ouvert et candidatures", async () => {
    const position = await hrBook.openPosition({ title: "Menuisier poseur", category: "ouvrier", kind: "cdi", need: "Deux chantiers de pose par semaine à partir du mois prochain" });
    await hrBook.addCandidate({ position: position.number, name: "Othmane Sebti", phone: "0600000031", source: "Recommandation d'un salarié", note: "Six ans de pose de cuisines" });
    await hrBook.addCandidate({ position: position.number, name: "Hajar Lamrani", phone: "0600000032", source: "Annonce en ligne", note: "Diplômée en menuiserie d'agencement" });
  });
  today(240, "rh", "congé demandé (dessinatrice)", () => hrBook.requestLeave({ who: PEOPLE.dessin, kind: "annuel", from: dayIso(-9), to: dayIso(-13), note: "Demande déposée ce matin", by: PEOPLE.dessin }));

  // The administration: suppliers, contracts, deadlines and mail.
  at(SETUP_DAY - 1, "16:40", "administratif", "fournisseurs, contrats et échéances", async () => {
    await adminBook.addSupplier({ name: SUPPLIERS.panneaux, trade: "Panneaux et dérivés du bois", contact: "M. Anas Filali", phone: "0520000041", email: "commandes.panneaux@exemple.ma", ice: "000000000000241", terms: "30 jours fin de mois" });
    await adminBook.addSupplier({ name: SUPPLIERS.quincaillerie, trade: "Quincaillerie d'ameublement", contact: "Mme Sanaa Ziani", phone: "0520000042", email: "ventes.quincaillerie@exemple.ma", ice: "000000000000242", terms: "Comptant à la livraison" });
    await adminBook.addSupplier({ name: SUPPLIERS.scierie, trade: "Bois massif et placages", contact: "M. Jalal Mansouri", phone: "0530000043", email: "contact.scierie@exemple.ma", ice: "000000000000243", terms: "50 % à la commande, solde à 30 jours" });
    await adminBook.addSupplier({ name: SUPPLIERS.vernis, trade: "Vernis, teintes et colles", contact: "Mme Ghita Benali", phone: "0520000044", email: "pro.vernis@exemple.ma", ice: "000000000000244", terms: "30 jours" });
    await adminBook.addContract({ title: "Bail de l'atelier d'Aïn Sebaâ", kind: "bail", party: "Bailleur de la zone industrielle", start: dayIso(1040), termMonths: 36, renewal: "tacite", noticeDays: 90, amount: "14 000 DH", period: "mensuel" });
    await adminBook.addContract({ title: "Assurance multirisque de l'atelier", kind: "assurance", party: "Assurances du Détroit", start: dayIso(340), termMonths: 12, renewal: "tacite", noticeDays: 30, amount: "18 600 DH", period: "annuel" });
    await adminBook.addContract({ title: "Leasing du centre d'usinage CNC", kind: "leasing", party: "Banque de démonstration", start: dayIso(700), termMonths: 48, renewal: "aucune", amount: "11 200 DH", period: "mensuel" });
    await adminBook.addContract({ title: "Maintenance du compresseur et de l'aspiration", kind: "maintenance", party: "Atelier de maintenance industrielle", start: dayIso(310), termMonths: 12, renewal: "expresse", noticeDays: 30, amount: "1 350 DH", period: "trimestriel" });
    await adminBook.addDeadline({ title: "Déclaration et paiement de la TVA", kind: "fiscale", due: dayIso(-5), recurrence: "mensuelle", warnDays: 7 });
    await adminBook.addDeadline({ title: "Déclaration CNSS du mois", kind: "sociale", due: dayIso(-3), recurrence: "mensuelle", warnDays: 5 });
    await adminBook.addDeadline({ title: "Prime de l'assurance multirisque", kind: "assurance", due: dayIso(-25), recurrence: "annuelle", warnDays: 30 });
    await adminBook.addDeadline({ title: "Contrôle annuel des extincteurs", kind: "administrative", due: dayIso(2), recurrence: "annuelle", warnDays: 15, note: "Le certificat est demandé par l'assurance" });
  });
  at(8, "10:10", "administratif", "courrier reçu à traiter", () => adminBook.receiveMail({ party: "Administration fiscale", subject: "Demande de pièces justificatives — TVA du trimestre", date: dayIso(8), reference: "DEMO-2231", replyBy: dayIso(-6) }));
  at(17, "11:30", "administratif", "courrier reçu et traité", async () => {
    const mail = await adminBook.receiveMail({ party: "Assurances du Détroit", subject: "Avis d'échéance de la prime multirisque", date: dayIso(17) });
    await adminBook.closeMail(mail.number);
  });
  today(150, "administratif", "courrier préparé à valider", () => adminBook.prepareMail({ party: "Hôtel Les Terrasses de l'Estuaire", subject: "Planning de pose des têtes de lit", body: "Madame, Monsieur,\n\nNous vous confirmons la pose des têtes de lit et des chevets par étage, sur trois jours, dès la fin du contrôle qualité en atelier. Notre chef d'atelier vous appellera pour arrêter les dates avec votre gouvernante.\n\nCordialement,\nAtelier du Cèdre Bleu" }));
}

// --- The report: what was written, and what failed ------------------------------------------

async function summary(s, outcome, startedAt) {
  const { api, log } = s;
  const read = async (url) => api("GET", url).catch(() => null);
  const [clients, register, workshop] = await Promise.all([read("/api/clients"), read("/api/documents/register"), read("/api/workshop")]);
  const done = [...outcome.values()].reduce((sum, count) => sum + count.done, 0);
  const failed = [...outcome.values()].reduce((sum, count) => sum + count.failed, 0);
  const report = Object.freeze({
    done,
    failed,
    clients: clients?.clients?.length ?? null,
    documents: register?.documents?.length ?? null,
    orders: workshop?.orders?.length ?? null,
    seconds: Math.round((Date.now() - startedAt) / 100) / 10
  });
  log(`[seed] ${done} gestures in ${report.seconds} s, ${failed} failed — ${report.clients ?? "?"} clients, ${report.documents ?? "?"} documents, ${report.orders ?? "?"} workshop orders`);
  return report;
}
