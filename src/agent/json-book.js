import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

// Where the books of the company are kept: one JSON file each under data/
// (ignored by git), like the plans and the workshop book, or memory for a test.
// Changes are applied one at a time, so two requests never overwrite each other,
// and a file is written to a temporary file then renamed, so a crash never
// leaves half a file.

const PROJECT_ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
export const DATA_DIR = join(PROJECT_ROOT, "data");

export function createMemoryJsonBook(empty) {
  let value = structuredClone(empty);
  return withQueue({
    load: async () => structuredClone(value),
    save: async (next) => {
      value = structuredClone(next);
    }
  });
}

// A book's state read with what an empty one holds: an object takes the
// missing keys of empty; a list (the plans) is taken as it is.
const filled = (empty, state) => (Array.isArray(empty) ? (Array.isArray(state) ? state : structuredClone(empty)) : { ...structuredClone(empty), ...(state ?? {}) });

// With a database (storeBooksInDatabase, called once by the server process),
// every book of data/ is kept in it, one row each, named after its file
// (data/equipe.json → « equipe »): the file is copied in once and left where it
// was. Without one, the books are their files, as always.
let BOOKS_REPOSITORY = null;
export function storeBooksInDatabase(repository) {
  BOOKS_REPOSITORY = repository;
}

// « equipe » for data/equipe.json, « dossier/x » for data/dossier/x.json.
export function bookNameOf(path) {
  const inside = relative(DATA_DIR, path);
  const name = inside.startsWith("..") ? basename(path) : inside.split(sep).join("/");
  return name.replace(/\.json$/i, "");
}

export function createFileJsonBook(path, empty) {
  if (BOOKS_REPOSITORY) {
    return createRepositoryJsonBook({ repository: BOOKS_REPOSITORY, name: bookNameOf(path), empty, importFrom: path });
  }
  return withQueue({
    load: async () => {
      try {
        return filled(empty, JSON.parse(await readFile(path, "utf8")));
      } catch (error) {
        if (error.code === "ENOENT") {
          return structuredClone(empty);
        }
        throw error;
      }
    },
    save: async (next) => {
      await mkdir(dirname(path), { recursive: true });
      const temporary = `${path}.tmp`;
      await writeFile(temporary, JSON.stringify(next, null, 2));
      await rename(temporary, path);
    }
  });
}

// A book kept in the database (the cockpit_books table) through the
// repository. At its first start it takes, once, what the JSON file importFrom
// holds, and leaves that file where it is (a way back to the previous
// version); without a file it starts empty. onImport(count) says what came in.
export function createRepositoryJsonBook({ repository, name, empty, importFrom = null, onImport = () => {} }) {
  let ready = null;
  const first = async () => {
    if (await repository.readBook(name)) {
      return;
    }
    let state = structuredClone(empty);
    let imported = null;
    if (importFrom) {
      try {
        state = filled(empty, JSON.parse(await readFile(importFrom, "utf8")));
        imported = importFrom;
      } catch (error) {
        if (error.code !== "ENOENT") {
          throw error;
        }
      }
    }
    await repository.writeBook(name, state, { importedFrom: imported });
    if (imported) {
      onImport(state);
    }
  };
  return withQueue({
    load: async () => {
      ready ??= first().catch((error) => {
        ready = null;
        throw error;
      });
      await ready;
      const row = await repository.readBook(name);
      return filled(empty, row?.state);
    },
    save: async (next) => {
      await repository.writeBook(name, next);
    }
  });
}

function withQueue({ load, save }) {
  let queue = Promise.resolve();
  return Object.freeze({
    load,
    // Reads the book, lets change() modify it, saves it, and returns what
    // change() returned. A change that throws saves nothing.
    change(change) {
      const run = queue.then(async () => {
        const book = await load();
        const outcome = await change(book);
        await save(book);
        return outcome;
      });
      queue = run.catch(() => {});
      return run;
    }
  });
}
