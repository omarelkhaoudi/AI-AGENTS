import { join } from "node:path";
import { DATA_DIR, createFileJsonBook, createMemoryJsonBook } from "./json-book.js";

// « Reporter » for the validations the repository keeps (documents, discounts,
// publications, plans' steps): the day each one comes back, apart from the
// approval itself, which stays as it is until a person decides. A validation
// put off is still there; it is only out of the count until its day.

export const DEFAULT_VALIDATION_LATER_PATH = join(DATA_DIR, "validations-reportees.json");
const MAX_POSTPONE_DAYS = 60;
const EMPTY = Object.freeze({ approvals: {} });

export function createMemoryValidationLaterBook() {
  return createMemoryJsonBook(EMPTY);
}

export function createFileValidationLaterBook({ path = DEFAULT_VALIDATION_LATER_PATH } = {}) {
  return createFileJsonBook(path, EMPTY);
}

export function postponeDate(until, now) {
  const day = Date.parse(until);
  if (!Number.isFinite(day) || day <= now) {
    return { error: "Reporter à quand ? Une date à venir est attendue." };
  }
  if (day > now + MAX_POSTPONE_DAYS * 86_400_000) {
    return { error: `On reporte de ${MAX_POSTPONE_DAYS} jours au plus.` };
  }
  return { at: new Date(day).toISOString() };
}

export function createValidationLater({ book = createMemoryValidationLaterBook(), clock = () => new Date() } = {}) {
  return Object.freeze({
    async postpone(id, until, { by = "direction" } = {}) {
      return book.change((state) => {
        state.approvals[String(id)] = { until, by, at: clock().toISOString() };
        // What came back or was decided long ago leaves the book.
        for (const [key, entry] of Object.entries(state.approvals)) {
          if (Date.parse(entry.until) < clock().getTime() - 7 * 86_400_000) {
            delete state.approvals[key];
          }
        }
        return { until };
      });
    },

    // The day each validation put off comes back, for those still put off.
    async untilOf(ids) {
      const { approvals } = await book.load();
      const now = clock().getTime();
      return Object.fromEntries(ids.map((id) => [id, approvals[String(id)]?.until]).filter(([, until]) => until && Date.parse(until) > now));
    }
  });
}
