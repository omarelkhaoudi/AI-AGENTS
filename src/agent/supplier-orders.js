import { isoDay } from "./sales-book.js";

// The orders placed with suppliers and their invoices (CDC section 7,
// « bon de commande fournisseur », « facture fournisseur »), kept in the
// register of stock since they are the same materials:
//
//   préparée (à valider) → validée → reçue en partie → reçue
//                        ↘ refusée              (annulée tant que rien n'est reçu)
//
// - Achats prepares an order from materials of the register: quantities, the
//   supplier, the prices the supplier gave. An order engages the company: it
//   waits for the direction, who validates or refuses it in the cockpit.
// - What the supplier delivers is received against the order: each reception
//   is an entry in the stock, at the order's price, and the order says what
//   is still awaited.
// - The supplier's invoice is recorded against its order, and compared to
//   what was ordered and to what was received. A difference is told, never
//   corrected: the direction decides with the supplier.
//
// Nothing is supposed: a price not given stays unknown, and the amounts of
// an order are then not totalled.

export const SUPPLIER_ORDER_STATUSES = Object.freeze({
  a_valider: "à valider par la direction",
  validee: "validée, en attente de livraison",
  recue_partiellement: "reçue en partie",
  recue: "reçue",
  refusee: "refusée",
  annulee: "annulée"
});
const OPEN = ["a_valider", "validee", "recue_partiellement"];

const text = (value) => (typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "");
const round = (value) => Math.round(value * 1000) / 1000;
const money = (value) => Math.round(value * 100) / 100;
const numberOf = (value) => (typeof value === "number" ? value : text(value) === "" ? Number.NaN : Number(text(value).replace(/\s|dh|mad/gi, "").replace(",", ".")));

// What the order totals before tax, or null when a line has no price.
export function orderedHt(order) {
  return order.lines.every((line) => line.unitCost !== null) ? money(order.lines.reduce((sum, line) => sum + line.quantity * line.unitCost, 0)) : null;
}

export function receivedHt(order) {
  return order.lines.every((line) => line.unitCost !== null) ? money(order.lines.reduce((sum, line) => sum + line.received * line.unitCost, 0)) : null;
}

const invoicedTtc = (order) => money((order.invoices ?? []).reduce((sum, invoice) => sum + invoice.amountTtc, 0));

// The orders as the cockpit and the agents read them, the open ones first.
export function supplierOrdersOverview(state, today) {
  const orders = (state.purchases ?? []).map((order) => {
    const awaited = order.lines.filter((line) => line.received < line.quantity).map((line) => ({ name: line.name, unit: line.unit, quantity: round(line.quantity - line.received) }));
    const open = OPEN.includes(order.status);
    return {
      ...order,
      lines: order.lines.map((line) => ({ ...line })),
      invoices: (order.invoices ?? []).map((invoice) => ({ ...invoice })),
      statusLabel: SUPPLIER_ORDER_STATUSES[order.status],
      open,
      orderedHt: orderedHt(order),
      receivedHt: receivedHt(order),
      invoicedTtc: invoicedTtc(order),
      awaited: open && order.status !== "a_valider" ? awaited : [],
      late: Boolean(open && order.status !== "a_valider" && order.expectedDay && order.expectedDay < today && awaited.length > 0)
    };
  }).sort((a, b) => (a.open === b.open ? b.number - a.number : a.open ? -1 : 1));
  return {
    orders,
    toValidate: orders.filter((order) => order.status === "a_valider"),
    late: orders.filter((order) => order.late),
    // Invoices whose due day is known and passed, on an order still to settle
    // with the supplier (the payment itself is in the cash book).
    invoicesDue: orders.flatMap((order) => order.invoices.filter((invoice) => invoice.dueDay && invoice.dueDay <= today).map((invoice) => ({ ...invoice, order: order.number, supplier: order.supplier })))
  };
}

// The methods the register of stock gains. `tools` are the register's own:
// findItem(state, reference), today(), pastDay(value), fail(message, code),
// balance(movements, itemId).
export function supplierOrderMethods({ book, clock, findItem, today, pastDay, fail, balance }) {
  const stamp = (by) => ({ at: clock().toISOString(), by: text(by) || "direction" });
  const find = (state, reference) => {
    const wanted = text(reference).replace(/^(cf|commande fournisseur)?\s*(n°|no|n)?\s*/i, "");
    const order = (state.purchases ?? []).find((entry) => String(entry.number) === wanted);
    if (!order) {
      fail(`Aucune commande fournisseur n° ${wanted || "?"} au registre.`, "SUPPLIER_ORDER_NOT_FOUND");
    }
    return order;
  };
  const amount = (value, label, code, { zero = false } = {}) => {
    const parsed = numberOf(value);
    if (!Number.isFinite(parsed) || parsed < 0 || (!zero && parsed === 0)) {
      fail(`${label} : un nombre ${zero ? "positif ou nul" : "plus grand que zéro"} est attendu (« ${text(value)} »).`, code);
    }
    return parsed;
  };

  return {
    async supplierOrders() {
      return supplierOrdersOverview(await book.load(), today());
    },

    // lines: [{ item, quantity, unitCost }]. expectedDate may be in the future.
    async prepareSupplierOrder({ supplier = "", lines = [], orderNumber = "", expectedDate = "", note = "", by = "direction" } = {}) {
      if (!Array.isArray(lines) || lines.length === 0) {
        fail("Une commande fournisseur a au moins une ligne : la matière et la quantité.", "SUPPLIER_ORDER_EMPTY");
      }
      let expectedDay = null;
      if (text(expectedDate)) {
        expectedDay = isoDay(text(expectedDate));
        if (!expectedDay) {
          fail(`Date de livraison illisible « ${text(expectedDate)} » : écrire JJ/MM/AAAA.`, "STOCK_DATE_INVALID");
        }
      }
      return book.change((state) => {
        state.purchases ??= [];
        const read = lines.map((line) => {
          const item = findItem(state, line?.item);
          const cost = line?.unitCost === null || line?.unitCost === undefined || text(line.unitCost) === "" ? null : money(amount(line.unitCost, `Prix unitaire HT de ${item.name}`, "STOCK_COST_INVALID", { zero: true }));
          return { item: item.id, name: item.name, unit: item.unit, quantity: round(amount(line?.quantity, `Quantité de ${item.name}`, "STOCK_QUANTITY_INVALID")), unitCost: cost, received: 0, usual: item.supplier };
        });
        if (new Set(read.map((line) => line.item)).size !== read.length) {
          fail("La même matière est écrite deux fois : une ligne par matière.", "SUPPLIER_ORDER_LINE_TWICE");
        }
        // The supplier said, or the only one these materials usually come from.
        const usual = [...new Set(read.map((line) => line.usual).filter(Boolean))];
        const chosen = text(supplier) || (usual.length === 1 ? usual[0] : "");
        if (!chosen) {
          fail("Dire chez quel fournisseur la commande est passée.", "SUPPLIER_ORDER_SUPPLIER_MISSING");
        }
        const order = {
          number: state.purchases.reduce((highest, entry) => Math.max(highest, entry.number), 0) + 1,
          supplier: chosen,
          day: today(),
          expectedDay,
          orderNumber: text(orderNumber).replace(/^(bc)?\s*(n°|no|n)?\s*/i, ""),
          note: text(note),
          lines: read.map(({ usual: _usual, ...line }) => line),
          status: "a_valider",
          created: stamp(by),
          decided: null,
          invoices: []
        };
        state.purchases.push(order);
        return structuredClone(order);
      });
    },

    // The direction's word: validated, the order may be sent to the supplier
    // and received; refused, it says why.
    async decideSupplierOrder(reference, { approve, reason = "", by = "direction" } = {}) {
      if (!approve && !text(reason)) {
        fail("Dire pourquoi la commande est refusée, pour qu'Achats la corrige.", "SUPPLIER_ORDER_REASON_MISSING");
      }
      return book.change((state) => {
        const order = find(state, reference);
        if (order.status !== "a_valider") {
          fail(`La commande fournisseur n° ${order.number} est déjà ${SUPPLIER_ORDER_STATUSES[order.status]}.`, "SUPPLIER_ORDER_DECIDED");
        }
        order.status = approve ? "validee" : "refusee";
        order.decided = { ...stamp(by), approved: Boolean(approve), reason: text(reason) };
        return structuredClone(order);
      });
    },

    // Given up before anything came. What was received is not undone here.
    async cancelSupplierOrder(reference, { reason = "", by = "direction" } = {}) {
      if (!text(reason)) {
        fail("Dire pourquoi la commande est annulée.", "SUPPLIER_ORDER_REASON_MISSING");
      }
      return book.change((state) => {
        const order = find(state, reference);
        if (!["a_valider", "validee"].includes(order.status)) {
          fail(`La commande fournisseur n° ${order.number} est ${SUPPLIER_ORDER_STATUSES[order.status]} : elle ne s'annule plus.`, "SUPPLIER_ORDER_NOT_CANCELLABLE");
        }
        order.status = "annulee";
        order.cancelled = { ...stamp(by), reason: text(reason) };
        return structuredClone(order);
      });
    },

    // What came: lines [{ item, quantity }], or nothing for all that is still
    // awaited. Each line is an entry of the stock, at the order's price.
    async receiveSupplierOrder(reference, { lines = null, date = "", note = "", by = "direction" } = {}) {
      const when = pastDay(date);
      return book.change((state) => {
        const order = find(state, reference);
        if (order.status === "a_valider") {
          fail(`La commande fournisseur n° ${order.number} attend la validation de la direction : rien ne se reçoit avant.`, "SUPPLIER_ORDER_NOT_VALIDATED");
        }
        if (!["validee", "recue_partiellement"].includes(order.status)) {
          fail(`La commande fournisseur n° ${order.number} est ${SUPPLIER_ORDER_STATUSES[order.status]}.`, "SUPPLIER_ORDER_CLOSED");
        }
        const wanted = Array.isArray(lines) && lines.length > 0
          ? lines.map((line) => {
            const item = findItem(state, line?.item);
            const ordered = order.lines.find((entry) => entry.item === item.id);
            if (!ordered) {
              fail(`${item.name} n'est pas sur la commande fournisseur n° ${order.number} : noter cette livraison par une entrée de stock.`, "SUPPLIER_ORDER_LINE_UNKNOWN");
            }
            return { ordered, quantity: round(amount(line?.quantity, `Quantité reçue de ${item.name}`, "STOCK_QUANTITY_INVALID")) };
          })
          : order.lines.filter((line) => line.received < line.quantity).map((ordered) => ({ ordered, quantity: round(ordered.quantity - ordered.received) }));
        const received = [];
        for (const { ordered, quantity } of wanted) {
          if (round(ordered.received + quantity) > ordered.quantity) {
            fail(`${ordered.name} : ${round(ordered.quantity - ordered.received)} ${ordered.unit} restent attendus sur la commande n° ${order.number}, pas ${quantity}. Un surplus livré se note par une entrée de stock à part.`, "SUPPLIER_ORDER_OVER_RECEIVED");
          }
          const onHand = balance(state.movements, ordered.item);
          const movement = {
            number: state.movements.reduce((highest, entry) => Math.max(highest, entry.number), 0) + 1,
            item: ordered.item,
            name: ordered.name,
            unit: ordered.unit,
            kind: "entree",
            day: when,
            quantity,
            orderNumber: "",
            supplier: order.supplier,
            unitCost: ordered.unitCost,
            note: [`commande fournisseur n° ${order.number}`, text(note)].filter(Boolean).join(" — "),
            purchase: order.number,
            ...stamp(by),
            cancelled: null
          };
          state.movements.push(movement);
          ordered.received = round(ordered.received + quantity);
          const item = state.items.find((entry) => entry.id === ordered.item);
          if (item && !item.supplier) {
            item.supplier = order.supplier;
          }
          received.push({ ...movement, onHand: round(onHand + quantity) });
        }
        order.status = order.lines.every((line) => line.received >= line.quantity) ? "recue" : "recue_partiellement";
        return { order: structuredClone(order), movements: received };
      });
    },

    // The supplier's invoice, against its order. Returns the order, the
    // invoice and what does not match (differences), for the direction.
    async recordSupplierInvoice(reference, { invoiceNumber = "", date = "", amountTtc, dueDate = "", note = "", by = "direction" } = {}) {
      if (!text(invoiceNumber)) {
        fail("Donner le numéro écrit sur la facture du fournisseur.", "SUPPLIER_INVOICE_NUMBER_MISSING");
      }
      const total = money(amount(amountTtc, "Montant TTC de la facture", "SUPPLIER_INVOICE_AMOUNT_INVALID"));
      const day = pastDay(date);
      let dueDay = null;
      if (text(dueDate)) {
        dueDay = isoDay(text(dueDate));
        if (!dueDay) {
          fail(`Échéance illisible « ${text(dueDate)} » : écrire JJ/MM/AAAA.`, "STOCK_DATE_INVALID");
        }
      }
      return book.change((state) => {
        const order = find(state, reference);
        if (["a_valider", "refusee", "annulee"].includes(order.status)) {
          fail(`La commande fournisseur n° ${order.number} est ${SUPPLIER_ORDER_STATUSES[order.status]} : aucune facture ne s'y rattache.`, "SUPPLIER_ORDER_NOT_VALIDATED");
        }
        const same = (state.purchases ?? []).find((entry) => entry.supplier.toLowerCase() === order.supplier.toLowerCase() && (entry.invoices ?? []).some((invoice) => invoice.number.toLowerCase() === text(invoiceNumber).toLowerCase()));
        if (same) {
          fail(`La facture n° ${text(invoiceNumber)} de ${order.supplier} est déjà enregistrée, sur la commande fournisseur n° ${same.number}.`, "SUPPLIER_INVOICE_TWICE");
        }
        order.invoices ??= [];
        const invoice = { number: text(invoiceNumber), day, amountTtc: total, dueDay, note: text(note), ...stamp(by) };
        order.invoices.push(invoice);
        const ordered = orderedHt(order);
        const received = receivedHt(order);
        const invoiced = invoicedTtc(order);
        const differences = [];
        if (order.lines.every((line) => line.received === 0)) {
          differences.push("rien n'est encore reçu sur cette commande");
        } else if (order.status === "recue_partiellement") {
          differences.push(`la commande n'est reçue qu'en partie (reste : ${order.lines.filter((line) => line.received < line.quantity).map((line) => `${round(line.quantity - line.received)} ${line.unit} de ${line.name}`).join(", ")})`);
        }
        if (ordered === null) {
          differences.push("la commande n'a pas de prix sur toutes ses lignes : le montant facturé ne peut pas lui être comparé");
        } else if (invoiced < ordered - 0.01) {
          differences.push(`facturé ${invoiced} DH TTC, moins que les ${ordered} DH HT commandés`);
        }
        return { order: structuredClone(order), invoice: { ...invoice }, orderedHt: ordered, receivedHt: received, invoicedTtc: invoiced, differences };
      });
    }
  };
}

