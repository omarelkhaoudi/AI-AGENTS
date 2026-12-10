import { MOVEMENT_KINDS, StockBookError, quantityText } from "./stock-book.js";
import { frenchDay } from "./sales-book.js";
import { materialNeeds } from "./material-needs.js";
import { SUPPLIER_ORDER_STATUSES } from "./supplier-orders.js";

// The agents' tools on the register of stock (stock-book.js). Achats keeps
// it; Production notes what it takes for a purchase order; the Director does
// all. Each answers in the agents' words and never throws the book's error.

const REGISTER_TOOL = Object.freeze({
  type: "function",
  name: "registre_stock",
  description: "Le registre de stock réel : chaque matière avec la quantité en stock, le minimum fixé par la direction, le fournisseur et son délai, le coût moyen d'achat ; les matières sous leur minimum ou en rupture ; les mouvements des 30 derniers jours ; ce que chaque bon de commande a consommé. À lire avant toute réponse sur le stock ou les achats.",
  parameters: { type: "object", additionalProperties: false, properties: {}, required: [] }
});

const ITEM_TOOL = Object.freeze({
  type: "function",
  name: "matiere_stock",
  description: "Ajoute une matière au registre de stock, ou change son minimum, son fournisseur ou son délai, sur ce que la direction dit (« on garde toujours 10 panneaux de MDF 18 mm », « les charnières viennent de chez X en 5 jours »). Jamais de minimum, de fournisseur ou de délai supposé.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: { type: "string", enum: ["ajouter", "modifier", "retirer"], description: "retirer : la matière n'est plus suivie (ses mouvements restent)." },
      matiere: { type: "string", description: "Nom de la matière (« MDF 18 mm »)." },
      unite: { type: "string", description: "ajouter : l'unité de comptage (panneau, m², mètre linéaire, kg, litre, pièce) ; la demander si elle manque. Chaîne vide sinon." },
      minimum: { type: "string", description: "Stock minimum dit par la direction, dans l'unité ; « aucun » pour l'enlever ; chaîne vide si non dit." },
      fournisseur: { type: "string", description: "Fournisseur habituel s'il est dit ; chaîne vide sinon." },
      delai_jours: { type: "string", description: "Délai de livraison du fournisseur en jours s'il est dit ; chaîne vide sinon." }
    },
    required: ["action", "matiere", "unite", "minimum", "fournisseur", "delai_jours"]
  }
});

const MOVEMENT_TOOL = Object.freeze({
  type: "function",
  name: "mouvement_stock",
  description: "Note UN mouvement de stock qui a eu lieu : une entrée (livraison d'un fournisseur), une sortie (matière prise pour un bon de commande, ou perdue/abîmée) ou un inventaire (la quantité comptée ; le registre note l'écart). Une sortie ne peut pas dépasser le stock connu.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      matiere: { type: "string" },
      type: { type: "string", enum: Object.keys(MOVEMENT_KINDS) },
      quantite: { type: "number", description: "Entrée ou sortie : la quantité, dans l'unité de la matière. Inventaire : la quantité comptée (0 si plus rien)." },
      date: { type: "string", description: "JJ/MM/AAAA, ou chaîne vide pour aujourd'hui." },
      bon_commande: { type: "string", description: "Sortie : le numéro du BC pour lequel la matière est prise ; chaîne vide si perte ou casse." },
      fournisseur: { type: "string", description: "Entrée : le fournisseur s'il est dit ; chaîne vide sinon." },
      prix_unitaire_ht: { type: "string", description: "Entrée : prix unitaire HT en DH s'il est dit ; chaîne vide sinon, jamais supposé." },
      note: { type: "string", description: "Ce qui a été précisé (n° de bon de livraison, casse…) ; chaîne vide sinon." }
    },
    required: ["matiere", "type", "quantite", "date", "bon_commande", "fournisseur", "prix_unitaire_ht", "note"]
  }
});

const CANCEL_TOOL = Object.freeze({
  type: "function",
  name: "annuler_mouvement_stock",
  description: "Annule une ligne du registre de stock notée par erreur (numéro de ligne lu dans registre_stock). La ligne reste visible, barrée.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      numero: { type: "integer" },
      raison: { type: "string" }
    },
    required: ["numero", "raison"]
  }
});

export const NEEDS_TOOL = Object.freeze({
  type: "function",
  name: "besoins_matieres",
  description: "Les besoins matières réels des commandes encore à l'atelier : pour chaque bon de commande dont la fiche technique est validée, ses matières (pièces, dimensions, nombre de panneaux du calepinage), ce qui a déjà été sorti du stock pour lui, et ce que le registre de stock tient de chaque matière ; les commandes dont le besoin est inconnu faute de fiche validée ; les matières sous leur minimum. À lire pour « que faut-il commander », « a-t-on la matière pour le BC 171 ».",
  parameters: { type: "object", additionalProperties: false, properties: {}, required: [] }
});

export const SUPPLIER_ORDERS_TOOL = Object.freeze({
  type: "function",
  name: "commandes_fournisseur",
  description: "Les commandes passées aux fournisseurs, réelles : pour chacune son fournisseur, ses lignes (matière, quantité, prix HT, déjà reçu), son état (à valider par la direction, validée, reçue en partie, reçue, refusée, annulée), ce qui est encore attendu et depuis quand, ses factures fournisseur et leurs échéances. À lire avant d'en préparer une autre ou de répondre « où en est la commande passée à tel fournisseur ».",
  parameters: { type: "object", additionalProperties: false, properties: {}, required: [] }
});

export const SUPPLIER_ORDER_TOOL = Object.freeze({
  type: "function",
  name: "commande_fournisseur",
  description: "Prépare une commande fournisseur, note ce qui en est reçu, ou l'annule. preparer : les matières du registre de stock, leur quantité, le prix unitaire HT donné par le fournisseur (chaîne vide s'il n'est pas connu : ne jamais le supposer) ; la commande attend alors la validation de la direction dans le cockpit (vue Stock), tu ne la valides jamais toi-même et tu ne dis pas qu'elle est passée. recevoir : ce qui a été livré sur une commande validée (lignes vides : tout ce qui reste attendu) ; chaque réception entre au stock au prix de la commande. annuler : une commande que rien n'a encore livré, avec la raison.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      action: { type: "string", enum: ["preparer", "recevoir", "annuler"] },
      numero: { type: "string", description: "Numéro de la commande fournisseur (recevoir, annuler) ; chaîne vide pour preparer." },
      fournisseur: { type: "string", description: "preparer : le fournisseur ; chaîne vide si toutes les matières ont le même fournisseur habituel au registre." },
      lignes: {
        type: "array",
        description: "preparer : ce qui est commandé. recevoir : ce qui est livré, ou tableau vide pour tout le reste attendu.",
        items: {
          type: "object",
          additionalProperties: false,
          properties: {
            matiere: { type: "string", description: "Nom de la matière au registre de stock." },
            quantite: { type: "string" },
            prix_unitaire_ht: { type: "string", description: "preparer : prix unitaire HT en DH s'il est connu, sinon chaîne vide. recevoir : chaîne vide." }
          },
          required: ["matiere", "quantite", "prix_unitaire_ht"]
        }
      },
      bon_commande: { type: "string", description: "preparer : numéro du BC client pour lequel on commande, sinon chaîne vide." },
      livraison_prevue: { type: "string", description: "preparer : date annoncée par le fournisseur, JJ/MM/AAAA, sinon chaîne vide." },
      date: { type: "string", description: "recevoir : date de la livraison JJ/MM/AAAA si ce n'est pas aujourd'hui, sinon chaîne vide." },
      raison: { type: "string", description: "annuler : pourquoi ; sinon une note libre ou chaîne vide." }
    },
    required: ["action", "numero", "fournisseur", "lignes", "bon_commande", "livraison_prevue", "date", "raison"]
  }
});

export const SUPPLIER_INVOICE_TOOL = Object.freeze({
  type: "function",
  name: "facture_fournisseur",
  description: "Enregistre la facture reçue d'un fournisseur sur sa commande fournisseur validée : son numéro tel qu'il est écrit, sa date, son montant TTC, son échéance si elle est écrite. Le cockpit la compare à ce qui a été commandé et reçu et rend les écarts : dis-les à la direction, ne les corrige pas. Une facture déjà enregistrée est refusée. Le paiement lui-même se note au journal de caisse.",
  parameters: {
    type: "object",
    additionalProperties: false,
    properties: {
      commande: { type: "string", description: "Numéro de la commande fournisseur." },
      numero_facture: { type: "string" },
      date: { type: "string", description: "Date de la facture JJ/MM/AAAA ; chaîne vide pour aujourd'hui." },
      montant_ttc: { type: "string", description: "Montant TTC en DH écrit sur la facture." },
      echeance: { type: "string", description: "Échéance JJ/MM/AAAA si elle est écrite, sinon chaîne vide." }
    },
    required: ["commande", "numero_facture", "date", "montant_ttc", "echeance"]
  }
});

export const DIRECTOR_STOCK_TOOLS = Object.freeze([REGISTER_TOOL, NEEDS_TOOL, ITEM_TOOL, MOVEMENT_TOOL, CANCEL_TOOL, SUPPLIER_ORDERS_TOOL, SUPPLIER_ORDER_TOOL, SUPPLIER_INVOICE_TOOL]);
export const STOCK_TOOL_NAMES = Object.freeze(DIRECTOR_STOCK_TOOLS.map((tool) => tool.name));
const AGENT_TOOLS = Object.freeze({
  purchasing: DIRECTOR_STOCK_TOOLS,
  production: [REGISTER_TOOL, NEEDS_TOOL, MOVEMENT_TOOL],
  // Finance reads the supplier orders and records their invoices.
  finance: [SUPPLIER_ORDERS_TOOL, SUPPLIER_INVOICE_TOOL]
});

export function stockTools(context, agentId) {
  return (AGENT_TOOLS[agentId] ?? []).map((tool) => ({ tool, run: (args) => runStockTool(tool.name, args, context, agentId) }));
}

const text = (value) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");
// "" is not said; « aucun » clears.
const said = (value) => {
  const raw = text(value);
  if (raw === "") {
    return undefined;
  }
  return /^(aucun|aucune|non|-)$/i.test(raw) ? "" : raw;
};

export async function runStockTool(name, args, { books, workshop = null }, by) {
  const stock = books?.stock;
  if (!stock) {
    return { ok: false, erreur: "Le registre de stock n'est pas disponible : je n'ai pas l'information." };
  }
  try {
    switch (name) {
      case REGISTER_TOOL.name:
        return describeOverview(await stock.overview());
      case NEEDS_TOOL.name:
        if (!workshop) {
          return { ok: false, erreur: "Le carnet d'atelier n'est pas disponible : je n'ai pas l'information." };
        }
        return describeNeeds(materialNeeds(await workshop.book(), await stock.overview()));
      case SUPPLIER_ORDERS_TOOL.name:
        return describeSupplierOrders(await stock.supplierOrders());
      case SUPPLIER_ORDER_TOOL.name: {
        const lines = (Array.isArray(args.lignes) ? args.lignes : []).map((line) => ({ item: line.matiere, quantity: line.quantite, unitCost: said(line.prix_unitaire_ht) ?? null }));
        if (args.action === "preparer") {
          const order = await stock.prepareSupplierOrder({ supplier: text(args.fournisseur), lines, orderNumber: text(args.bon_commande), expectedDate: text(args.livraison_prevue), note: text(args.raison), by });
          await books.team?.log({ agent: "purchasing", kind: "stock", text: `Commande fournisseur n° ${order.number} préparée pour ${order.supplier} : à valider par la direction.`, ref: `commande-fournisseur:${order.number}`, by }).catch(() => {});
          return { ok: true, preparee: supplierOrderLine(order), suite: "Elle attend la validation de la direction dans le cockpit (vue Stock). Rien n'est commandé tant qu'elle n'est pas validée." };
        }
        if (args.action === "recevoir") {
          const { order, movements } = await stock.receiveSupplierOrder(args.numero, { lines, date: args.date, note: text(args.raison), by });
          await books.team?.log({ agent: "purchasing", kind: "stock", text: `Réception sur la commande fournisseur n° ${order.number} (${order.supplier}) : ${movements.map((movement) => `${quantityText(movement.quantity, movement.unit)} de ${movement.name}`).join(", ")}.`, ref: `commande-fournisseur:${order.number}`, by }).catch(() => {});
          return { ok: true, recu: movements.map((movement) => `${quantityText(movement.quantity, movement.unit)} de ${movement.name} (en stock : ${quantityText(movement.onHand, movement.unit)})`), commande: supplierOrderLine(order) };
        }
        if (args.action === "annuler") {
          return { ok: true, annulee: supplierOrderLine(await stock.cancelSupplierOrder(args.numero, { reason: args.raison, by })) };
        }
        return { ok: false, erreur: "Action attendue : preparer, recevoir ou annuler." };
      }
      case SUPPLIER_INVOICE_TOOL.name: {
        const result = await stock.recordSupplierInvoice(args.commande, { invoiceNumber: args.numero_facture, date: args.date, amountTtc: args.montant_ttc, dueDate: args.echeance, by });
        await books.team?.log({ agent: "finance", kind: "stock", text: `Facture fournisseur n° ${result.invoice.number} de ${result.order.supplier} enregistrée sur la commande fournisseur n° ${result.order.number} : ${result.invoice.amountTtc} DH TTC.`, ref: `commande-fournisseur:${result.order.number}`, by }).catch(() => {});
        return {
          ok: true,
          enregistree: `facture n° ${result.invoice.number} du ${frenchDay(result.invoice.day)}, ${result.invoice.amountTtc} DH TTC${result.invoice.dueDay ? `, échéance le ${frenchDay(result.invoice.dueDay)}` : ", sans échéance écrite"}`,
          commande: supplierOrderLine(result.order),
          commande_ht: result.orderedHt ?? "inconnu : une ligne n'a pas de prix",
          recu_ht: result.receivedHt ?? "inconnu",
          facture_ttc_au_total: result.invoicedTtc,
          ecarts: result.differences.length > 0 ? result.differences : "aucun écart relevé",
          suite: "Le paiement se note au journal de caisse, avec le nom du fournisseur."
        };
      }
      case ITEM_TOOL.name: {
        if (args.action === "ajouter") {
          const item = await stock.addItem({ name: args.matiere, unit: args.unite, minimum: said(args.minimum) ?? null, supplier: text(args.fournisseur), leadTimeDays: said(args.delai_jours) ?? null, by });
          return { ok: true, ajoutee: describeItem(item), suite: item.minimum === null ? "Pas de minimum : aucune alerte de stock pour cette matière tant que la direction n'en fixe pas." : undefined, stock_initial: "0 : noter le stock réel par un inventaire (mouvement_stock, type inventaire)." };
        }
        const item = await stock.updateItem(args.matiere, args.action === "retirer"
          ? { active: false, by }
          : { minimum: said(args.minimum), supplier: said(args.fournisseur), leadTimeDays: said(args.delai_jours), unit: said(args.unite), by });
        return { ok: true, [args.action === "retirer" ? "retiree" : "modifiee"]: describeItem(item) };
      }
      case MOVEMENT_TOOL.name: {
        const movement = await stock.record({ item: args.matiere, kind: args.type, quantity: args.quantite, date: args.date, orderNumber: args.bon_commande, supplier: args.fournisseur, unitCost: said(args.prix_unitaire_ht) ?? null, note: args.note, by });
        await books.team?.log({ agent: by in AGENT_TOOLS ? by : "purchasing", kind: "stock", text: `${movementLine(movement)}.`, ref: `stock:${movement.number}`, by }).catch(() => {});
        return { ok: true, ligne: movementLine(movement), en_stock: quantityText(movement.onHand, movement.unit) };
      }
      case CANCEL_TOOL.name: {
        const movement = await stock.cancel(args.numero, { reason: args.raison, by });
        return { ok: true, annulee: `ligne n° ${movement.number} (${MOVEMENT_KINDS[movement.kind]} de ${movement.name} du ${frenchDay(movement.day)})`, en_stock: quantityText(movement.onHand, movement.unit) };
      }
      default:
        return { ok: false, erreur: `Outil de stock inconnu : ${name}.` };
    }
  } catch (error) {
    if (error instanceof StockBookError) {
      return { ok: false, erreur: error.message };
    }
    throw error;
  }
}

// One supplier order in a line, as the agents say it.
export function supplierOrderLine(order) {
  const total = order.lines.every((line) => line.unitCost !== null) ? Math.round(order.lines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0) * 100) / 100 : null;
  return [
    `commande fournisseur n° ${order.number} du ${frenchDay(order.day)}, ${order.supplier}`,
    order.lines.map((line) => `${quantityText(line.quantity, line.unit)} de ${line.name}${line.unitCost !== null ? ` à ${line.unitCost} DH HT` : " (prix non donné)"}${line.received > 0 ? `, reçu ${quantityText(line.received, line.unit)}` : ""}`).join(" ; "),
    total !== null ? `total ${total} DH HT` : "total inconnu",
    SUPPLIER_ORDER_STATUSES[order.status],
    order.expectedDay ? `livraison annoncée le ${frenchDay(order.expectedDay)}` : "",
    order.orderNumber ? `pour le BC n° ${order.orderNumber}` : "",
    order.decided?.reason ? `(${order.decided.reason})` : ""
  ].filter(Boolean).join(" — ");
}

function describeSupplierOrders(overview) {
  const source = "commandes fournisseur du registre de stock (données réelles)";
  if (overview.orders.length === 0) {
    return { ok: true, source, info: "Aucune commande fournisseur n'est enregistrée." };
  }
  return {
    ok: true,
    source,
    a_valider_par_la_direction: overview.toValidate.map(supplierOrderLine),
    en_cours: overview.orders.filter((order) => order.open && order.status !== "a_valider").map((order) => `${supplierOrderLine(order)}${order.awaited.length > 0 ? ` — attendu : ${order.awaited.map((line) => `${quantityText(line.quantity, line.unit)} de ${line.name}`).join(", ")}` : ""}${order.late ? " — EN RETARD" : ""}`),
    terminees: overview.orders.filter((order) => !order.open).slice(0, 15).map(supplierOrderLine),
    factures: overview.orders.flatMap((order) => order.invoices.map((invoice) => `facture n° ${invoice.number} de ${order.supplier} (commande n° ${order.number}) du ${frenchDay(invoice.day)} : ${invoice.amountTtc} DH TTC${invoice.dueDay ? `, échéance le ${frenchDay(invoice.dueDay)}` : ""}`)),
    echeances_atteintes: overview.invoicesDue.map((invoice) => `facture n° ${invoice.number} de ${invoice.supplier} : ${invoice.amountTtc} DH TTC, échéance le ${frenchDay(invoice.dueDay)} — vérifier au journal de caisse si elle est payée`)
  };
}

function describeItem(item) {
  return [
    `${item.name} (en ${item.unit})`,
    item.minimum !== null ? `minimum ${quantityText(item.minimum, item.unit)}` : "sans minimum",
    item.supplier ? `fournisseur ${item.supplier}` : "",
    item.leadTimeDays !== null ? `délai ${item.leadTimeDays} j` : ""
  ].filter(Boolean).join(", ");
}

export function movementLine(movement) {
  const what = movement.kind === "inventaire"
    ? `Inventaire de ${movement.name} : ${quantityText(movement.counted, movement.unit)} comptés (écart ${movement.quantity > 0 ? "+" : ""}${quantityText(movement.quantity, movement.unit)})`
    : `${MOVEMENT_KINDS[movement.kind]} de ${quantityText(Math.abs(movement.quantity), movement.unit)} de ${movement.name}`;
  return [
    `n° ${movement.number} ${frenchDay(movement.day)} : ${what}`,
    movement.orderNumber ? `pour le BC n° ${movement.orderNumber}` : movement.kind === "sortie" ? "hors commande" : "",
    movement.supplier ? `de ${movement.supplier}` : "",
    movement.unitCost !== null && movement.unitCost !== undefined ? `à ${movement.unitCost} DH HT l'unité` : "",
    movement.note ? `(${movement.note})` : "",
    movement.cancelled ? `— ANNULÉE : ${movement.cancelled.reason}` : ""
  ].filter(Boolean).join(" ");
}

function describeNeeds(needs) {
  const source = "fiches techniques validées du carnet d'atelier et registre de stock du cockpit (données réelles)";
  if (needs.orders.length === 0 && needs.unknown.length === 0) {
    return { ok: true, source, info: "Aucune commande n'est à l'atelier : aucun besoin matière à couvrir.", ...(needs.alerts.length > 0 ? { sous_minimum: needs.alerts.map(alertLine) } : {}) };
  }
  const held = (item) => (item ? `au registre : ${quantityText(item.onHand, item.unit)}${item.status === "rupture" ? " (RUPTURE)" : item.status === "sous_minimum" ? " (SOUS LE MINIMUM)" : ""}` : "absente du registre de stock sous ce nom");
  return {
    ok: true,
    source,
    par_matiere: needs.materials.map((entry) => [
      `${entry.material} : ${entry.pieces} pièce(s) pour le(s) BC ${entry.orders.join(", ")}`,
      entry.panels !== null ? `${entry.panels} panneau(x) d'après le calepinage` : "",
      held(entry.item),
      entry.missing !== null && entry.missing > 0 ? `MANQUE ${entry.missing} panneau(x)${entry.item.supplier ? `, fournisseur ${entry.item.supplier}` : ""}${entry.item.leadTimeDays !== null ? `, délai ${entry.item.leadTimeDays} j` : ""}` : ""
    ].filter(Boolean).join(" ; ")),
    par_commande: needs.orders.map((order) => ({
      commande: `BC ${order.number} (${order.client}${order.object ? `, ${order.object}` : ""}), fiche technique v${order.sheetVersion}`,
      matieres: order.lines.map((line) => [
        `${line.material}${line.thickness !== null ? ` ${line.thickness} mm` : ""} : ${line.pieces} pièce(s)`,
        line.panels !== null ? `${line.panels} panneau(x) de ${line.panel}` : line.areaM2 > 0 ? `${line.areaM2} m² de pièces finies` : "",
        held(line.item)
      ].filter(Boolean).join(" ; ")),
      pieces: order.lines.flatMap((line) => line.parts),
      deja_sorti_du_stock: order.taken.length > 0 ? order.taken.map((line) => `${quantityText(line.quantity, line.unit)} de ${line.name}`) : "rien",
      ...(order.nestingError ? { calepinage: `impossible : ${order.nestingError}` } : {})
    })),
    besoin_inconnu: needs.unknown.map((order) => `BC ${order.number} (${order.client}${order.object ? `, ${order.object}` : ""}) : ${order.why}`),
    sous_minimum: needs.alerts.map(alertLine),
    ...(needs.hasStock ? {} : { registre_stock: "vide : aucune matière n'est suivie, la comparaison au stock est impossible." }),
    methode: "Les besoins viennent des fiches techniques validées par la direction, jamais d'une estimation. Une matière n'est comparée au stock que si le registre la porte sous le même nom ; un manque n'est annoncé qu'en panneaux, quand le calepinage les compte et que le registre tient la matière en panneaux. Les chutes et la quincaillerie ne sont pas comptées."
  };
}

function alertLine(item) {
  return `${item.name} : ${quantityText(item.onHand, item.unit)} pour un minimum de ${quantityText(item.minimum, item.unit)}${item.supplier ? `, fournisseur ${item.supplier}` : ""}${item.leadTimeDays !== null ? `, délai ${item.leadTimeDays} j` : ""}`;
}

function describeOverview(overview) {
  if (overview.items.length === 0) {
    return { ok: true, info: "Le registre de stock est vide : aucune matière n'est encore suivie. Demande à la direction quelles matières elle garde en stock (nom, unité, minimum, fournisseur), puis note le stock réel par un inventaire." };
  }
  return {
    ok: true,
    source: "registre de stock du cockpit (données réelles)",
    matieres: overview.items.map((item) => [
      `${item.name} : ${quantityText(item.onHand, item.unit)}`,
      item.minimum !== null ? `minimum ${quantityText(item.minimum, item.unit)}` : "sans minimum",
      item.status === "rupture" ? "RUPTURE" : item.status === "sous_minimum" ? "SOUS LE MINIMUM" : "",
      item.supplier ? `fournisseur ${item.supplier}` : "",
      item.leadTimeDays !== null ? `délai ${item.leadTimeDays} j` : "",
      item.averageCost !== null ? `coût moyen ${item.averageCost} DH HT` : ""
    ].filter(Boolean).join(", ")),
    a_commander: overview.alerts.map((item) => `${item.name} : ${quantityText(item.onHand, item.unit)} pour un minimum de ${quantityText(item.minimum, item.unit)}${item.arrivesBy ? ` ; commandé aujourd'hui, arrive vers le ${frenchDay(item.arrivesBy)}` : " ; délai du fournisseur inconnu"}`),
    valeur_du_stock_ht: overview.value !== null ? `${overview.value} DH${overview.unpriced > 0 ? ` (sans ${overview.unpriced} matière(s) dont aucune entrée n'a de prix)` : ""}` : "inconnue : aucune entrée n'a de prix",
    mouvements_30_jours: overview.recent.slice(0, 40).map(movementLine),
    consommation_par_bc: overview.consumption.slice(0, 15).map((order) => `BC n° ${order.orderNumber} : ${order.lines.map((line) => quantityText(line.quantity, line.unit) + " de " + line.name).join(", ")}`)
  };
}
