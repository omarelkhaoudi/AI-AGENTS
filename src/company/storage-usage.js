import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";

// What a company keeps on the server (cahier des charges plateforme, section
// 11: « Stockage : limite de fichiers et espace disponible »): the files of its
// data folder (photos, receipts, signatures, agents' documents, the books kept
// as files), its issued documents and their filing. Measured at most once a
// minute; the books kept in the database are not counted.

const CACHE_MS = 60_000;

async function measureDir(dir) {
  let bytes = 0;
  let files = 0;
  const walk = async (path) => {
    let entries;
    try {
      entries = await readdir(path, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = join(path, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else if (entry.isFile()) {
        const info = await stat(full).catch(() => null);
        if (info) {
          bytes += info.size;
          files += 1;
        }
      }
    }
  };
  await walk(dir);
  return { bytes, files };
}

export function createStorageMeter({ dirs = [], clock = () => Date.now() } = {}) {
  let cached = null;
  return Object.freeze({
    async usage({ fresh = false } = {}) {
      if (!fresh && cached && clock() - cached.at < CACHE_MS) {
        return cached.value;
      }
      let bytes = 0;
      let files = 0;
      for (const dir of [...new Set(dirs.filter(Boolean))]) {
        const measured = await measureDir(dir);
        bytes += measured.bytes;
        files += measured.files;
      }
      const value = Object.freeze({ bytes, files, usedMb: Math.round((bytes / (1024 * 1024)) * 10) / 10 });
      cached = { at: clock(), value };
      return value;
    }
  });
}

// Whether the offer's storage is full: what it used reached what it gives.
export function storageFull(usage, limitMb) {
  return typeof limitMb === "number" && usage.bytes >= limitMb * 1024 * 1024;
}
