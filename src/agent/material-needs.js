import { sawNesting } from "./fabrication.js";

// What the open orders need in materials (CDC section 9, « besoins
// matières »), read from the registers the cockpit holds and nothing else:
//
// - the technical sheet the direction validated for each order still in the
//   workshop: its parts, their material, their dimensions and their number;
//   for the parts sawn in panels, the number of panels of the sheet's own
//   nesting;
// - the register of stock: what is on hand of a material that carries the
//   same name, and what was already taken out for the order.
//
// Nothing is estimated. An order without a validated sheet has needs the
// cockpit cannot tell, and is listed as such. A material of a sheet that the
// register of stock does not carry under the same name is said to be absent
// from it: the cockpit does not guess that two names are the same material.

const plain = (value) => String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const round = (value) => Math.round(value * 1000) / 1000;

// The materials of one validated sheet: one line per material and thickness.
export function sheetMaterials(sheet) {
  const parts = Array.isArray(sheet?.data?.parts) ? sheet.data.parts : [];
  let nesting = [];
  let nestingError = "";
  try {
    nesting = sawNesting(parts);
  } catch (error) {
    nestingError = error.message;
  }
  const lines = new Map();
  for (const part of parts) {
    const material = String(part.material ?? "").trim();
    if (!material) {
      continue;
    }
    const thickness = Number.isFinite(Number(part.thickness)) ? Number(part.thickness) : null;
    const key = JSON.stringify([plain(material), thickness]);
    const line = lines.get(key) ?? { material, thickness, pieces: 0, areaM2: 0, parts: [], panels: null, panel: null };
    const quantity = Number(part.quantity) || 0;
    line.pieces += quantity;
    line.areaM2 = round(line.areaM2 + (Number(part.length) * Number(part.width) * quantity) / 1_000_000 || line.areaM2);
    line.parts.push(`${part.ref} ${part.name} : ${quantity} × ${part.length} × ${part.width}${thickness !== null ? ` × ${thickness}` : ""} mm`);
    lines.set(key, line);
  }
  for (const group of nesting) {
    const line = lines.get(JSON.stringify([plain(group.material), Number.isFinite(Number(group.thickness)) ? Number(group.thickness) : null]));
    if (line) {
      line.panels = (line.panels ?? 0) + group.sheets.length;
      line.panel = group.stock ? `${group.stock.length} × ${group.stock.width} mm` : line.panel;
    }
  }
  return { lines: [...lines.values()], nestingError };
}

// orders: the workshop book. overview: the stock register's (stockOverview).
export function materialNeeds(orders, overview) {
  const items = overview?.items ?? [];
  const byName = new Map(items.map((item) => [plain(item.name), item]));
  const taken = new Map((overview?.consumption ?? []).map((entry) => [String(entry.orderNumber), entry.lines]));
  const open = orders.filter((order) => !order.finished);
  const known = [];
  const unknown = [];
  const totals = new Map();
  for (const order of open) {
    const sheet = order.technicalSheets?.at(-1);
    if (!sheet || sheet.status !== "valide") {
      unknown.push({ number: order.number, client: order.client, object: order.object, why: sheet ? "fiche technique pas encore validée" : "pas de fiche technique" });
      continue;
    }
    const { lines, nestingError } = sheetMaterials(sheet);
    const out = taken.get(String(order.number)) ?? [];
    const claimed = new Map();
    known.push({
      number: order.number,
      client: order.client,
      object: order.object,
      sheetVersion: sheet.version ?? 1,
      nestingError,
      taken: out,
      lines: lines.map((line) => {
        const item = byName.get(plain(line.material)) ?? null;
        const total = totals.get(plain(line.material)) ?? { material: line.material, item, orders: [], pieces: 0, panels: 0, taken: 0, panelsKnown: true };
        total.orders.push(order.number);
        total.pieces += line.pieces;
        total.panels += line.panels ?? 0;
        // What already left the stock for this order is no longer to find.
        const used = out.filter((entry) => plain(entry.name) === plain(line.material)).reduce((sum, entry) => sum + entry.quantity, 0);
        const left = Math.max(0, used - (claimed.get(plain(line.material)) ?? 0));
        const counted = Math.min(left, line.panels ?? 0);
        claimed.set(plain(line.material), (claimed.get(plain(line.material)) ?? 0) + counted);
        total.taken += counted;
        total.panelsKnown = total.panelsKnown && line.panels !== null;
        totals.set(plain(line.material), total);
        return { ...line, item };
      })
    });
  }
  return {
    orders: known,
    unknown,
    // By material, over every order: what is needed in panels when the sheets
    // say it, beside what the register holds. A shortage is told only when
    // both count the same thing: panels on one side, a register kept in
    // panels on the other.
    materials: [...totals.values()].map((total) => {
      const countable = total.item && total.panelsKnown && total.panels > 0 && /^(panneaux?|plaques?|feuilles?)$/.test(plain(total.item.unit));
      return {
        material: total.material,
        orders: [...new Set(total.orders)],
        pieces: total.pieces,
        panels: total.panelsKnown && total.panels > 0 ? total.panels : null,
        item: total.item,
        missing: countable ? Math.max(0, round(total.panels - total.taken - total.item.onHand)) : null
      };
    }).sort((a, b) => a.material.localeCompare(b.material, "fr")),
    alerts: overview?.alerts ?? [],
    hasStock: items.length > 0
  };
}
