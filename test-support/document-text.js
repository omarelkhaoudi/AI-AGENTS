import { inflateRawSync, inflateSync } from "node:zlib";
import { PDFDocument, PDFName, PDFRawStream } from "pdf-lib";

// The words of a produced PDF or Word file, read back for a test: what a
// reader of the document would see, headers, footers and metadata included.

function inflateIfNeeded(stream) {
  let data = Buffer.from(stream.getContents());
  if (String(stream.dict.get(PDFName.of("Filter"))) === "/FlateDecode") {
    try {
      data = inflateSync(data);
    } catch {
      return "";
    }
  }
  return data.toString("latin1");
}

// The renderer embeds subset fonts: the page writes hex strings that only the
// font's ToUnicode map turns back into words.
function parseToUnicode(text) {
  const map = new Map();
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      map.set(parseInt(pair[1], 16), String.fromCharCode(parseInt(pair[2].slice(0, 4), 16)));
    }
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const row of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
      const lo = parseInt(row[1], 16);
      const hi = parseInt(row[2], 16);
      const start = parseInt(row[3].slice(0, 4), 16);
      for (let code = lo; code <= hi && code - lo < 512; code += 1) {
        map.set(code, String.fromCharCode(start + (code - lo)));
      }
    }
  }
  return map;
}

// Each font of a page has its own map, and the same code means another
// character in each: a run is decoded with the font its Tf operator selected.
function pageFontMaps(context, page) {
  const maps = new Map();
  const resources = context.lookup(page.node.get(PDFName.of("Resources")));
  const fonts = resources ? context.lookup(resources.get(PDFName.of("Font"))) : null;
  if (!fonts) {
    return maps;
  }
  for (const [name, ref] of fonts.entries()) {
    const font = context.lookup(ref);
    const toUnicode = context.lookup(font?.get(PDFName.of("ToUnicode")));
    if (toUnicode instanceof PDFRawStream) {
      maps.set(String(name).replace(/^\//, ""), parseToUnicode(inflateIfNeeded(toUnicode)));
    }
  }
  return maps;
}

export async function pdfText(bytes) {
  const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
  const context = pdf.context;
  let out = [pdf.getTitle(), pdf.getAuthor(), pdf.getSubject(), pdf.getCreator(), pdf.getProducer(), (pdf.getKeywords() ?? "")].filter(Boolean).join("\n");
  for (const page of pdf.getPages()) {
    const maps = pageFontMaps(context, page);
    const contents = context.lookup(page.node.get(PDFName.of("Contents")));
    const streams = contents && contents.asArray ? contents.asArray().map((ref) => context.lookup(ref)) : [contents];
    let raw = "";
    for (const stream of streams) {
      if (stream instanceof PDFRawStream) raw += inflateIfNeeded(stream);
    }
    let current = null;
    for (const token of raw.matchAll(/\/([^\s/]+)\s+[\d.]+\s+Tf|<([0-9A-Fa-f\s]{4,})>|\(((?:[^()\\]|\\.)*)\)\s*Tj/g)) {
      if (token[1] !== undefined) {
        current = maps.get(token[1]) ?? null;
        continue;
      }
      if (token[3] !== undefined) {
        out += `\n${token[3]}`;
        continue;
      }
      out += "\n";
      const hex = token[2].replace(/\s+/g, "");
      for (let i = 0; i + 4 <= hex.length; i += 4) {
        out += current?.get(parseInt(hex.slice(i, i + 4), 16)) ?? "";
      }
    }
  }
  return out;
}

// The four bytes that begin a zip entry ("PK" alone also matches the central
// directory, and walking from there reads garbage).
const LOCAL_FILE_HEADER = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

function zipEntries(bytes) {
  const buffer = Buffer.from(bytes);
  const entries = [];
  let offset = 0;
  while ((offset = buffer.indexOf(LOCAL_FILE_HEADER, offset)) !== -1) {
    const method = buffer.readUInt16LE(offset + 8);
    const compressed = buffer.readUInt32LE(offset + 18);
    const nameLength = buffer.readUInt16LE(offset + 26);
    const extraLength = buffer.readUInt16LE(offset + 28);
    const name = buffer.slice(offset + 30, offset + 30 + nameLength).toString("latin1");
    const start = offset + 30 + nameLength + extraLength;
    const data = buffer.slice(start, start + compressed);
    entries.push({ name, read: () => (method === 8 ? inflateRawSync(data).toString("utf8") : data.toString("utf8")) });
    offset = start + (compressed || 1);
  }
  return entries;
}

// The XML of the body of a Word file, as written.
export function docxDocumentXml(bytes) {
  return zipEntries(bytes).find((entry) => entry.name === "word/document.xml")?.read() ?? "";
}

// The text of the body, the headers, the footers and the properties.
export function docxText(bytes) {
  return zipEntries(bytes)
    .filter((entry) => /^(word\/(document|header\d*|footer\d*)\.xml|docProps\/(core|app)\.xml)$/.test(entry.name))
    .map((entry) => {
      const xml = entry.read();
      const runs = [...xml.matchAll(/<w:t[^>]*>([^<]*)<\/w:t>/g)].map((match) => match[1]);
      const props = entry.name.startsWith("docProps") ? [xml.replace(/<[^>]+>/g, " ")] : [];
      return [...runs, ...props].join("\n");
    })
    .join("\n")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}
