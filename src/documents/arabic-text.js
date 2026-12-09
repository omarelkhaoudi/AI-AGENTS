// Arabic on a PDF page (cahier des charges plateforme, Lot 1: documents in
// Arabic, right to left). pdf-lib draws the glyphs it is given in the order it
// is given them, with no shaping: a word must be handed over already joined
// (each letter in its isolated, final, initial or medial form, from Arabic
// Presentation Forms-B) and in the order it is seen, right to left. This module
// does both for a line, keeping the Latin words and the figures in it (a
// client's name, an amount, a date) as they read, left to right.

// Each letter: [isolated, final, initial, medial]; two forms: it joins only
// the letter before it (alef, dal, ra, waw…).
const FORMS = Object.freeze({
  "ء": [0xfe80],
  "آ": [0xfe81, 0xfe82],
  "أ": [0xfe83, 0xfe84],
  "ؤ": [0xfe85, 0xfe86],
  "إ": [0xfe87, 0xfe88],
  "ئ": [0xfe89, 0xfe8a, 0xfe8b, 0xfe8c],
  "ا": [0xfe8d, 0xfe8e],
  "ب": [0xfe8f, 0xfe90, 0xfe91, 0xfe92],
  "ة": [0xfe93, 0xfe94],
  "ت": [0xfe95, 0xfe96, 0xfe97, 0xfe98],
  "ث": [0xfe99, 0xfe9a, 0xfe9b, 0xfe9c],
  "ج": [0xfe9d, 0xfe9e, 0xfe9f, 0xfea0],
  "ح": [0xfea1, 0xfea2, 0xfea3, 0xfea4],
  "خ": [0xfea5, 0xfea6, 0xfea7, 0xfea8],
  "د": [0xfea9, 0xfeaa],
  "ذ": [0xfeab, 0xfeac],
  "ر": [0xfead, 0xfeae],
  "ز": [0xfeaf, 0xfeb0],
  "س": [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4],
  "ش": [0xfeb5, 0xfeb6, 0xfeb7, 0xfeb8],
  "ص": [0xfeb9, 0xfeba, 0xfebb, 0xfebc],
  "ض": [0xfebd, 0xfebe, 0xfebf, 0xfec0],
  "ط": [0xfec1, 0xfec2, 0xfec3, 0xfec4],
  "ظ": [0xfec5, 0xfec6, 0xfec7, 0xfec8],
  "ع": [0xfec9, 0xfeca, 0xfecb, 0xfecc],
  "غ": [0xfecd, 0xfece, 0xfecf, 0xfed0],
  "ف": [0xfed1, 0xfed2, 0xfed3, 0xfed4],
  "ق": [0xfed5, 0xfed6, 0xfed7, 0xfed8],
  "ك": [0xfed9, 0xfeda, 0xfedb, 0xfedc],
  "ل": [0xfedd, 0xfede, 0xfedf, 0xfee0],
  "م": [0xfee1, 0xfee2, 0xfee3, 0xfee4],
  "ن": [0xfee5, 0xfee6, 0xfee7, 0xfee8],
  "ه": [0xfee9, 0xfeea, 0xfeeb, 0xfeec],
  "و": [0xfeed, 0xfeee],
  "ى": [0xfeef, 0xfef0],
  "ي": [0xfef1, 0xfef2, 0xfef3, 0xfef4]
});

// Lam followed by one of these alefs is one glyph: [isolated, final].
const LAM_ALEF = Object.freeze({
  "آ": [0xfef5, 0xfef6],
  "أ": [0xfef7, 0xfef8],
  "إ": [0xfef9, 0xfefa],
  "ا": [0xfefb, 0xfefc]
});

const TATWEEL = "ـ";
const isMark = (char) => /[ً-ٰٟ]/.test(char);
const isArabicLetter = (char) => Object.hasOwn(FORMS, char) || char === TATWEEL;
const joinsForward = (char) => char === TATWEEL || (FORMS[char]?.length ?? 0) === 4;
const joinsBackward = (char) => char === TATWEEL || (Object.hasOwn(FORMS, char) && char !== "ء");

export function hasArabic(text) {
  return /[؀-ۿ]/.test(String(text ?? ""));
}

// One word joined, in reading order (right to left still to come). Marks
// (harakat) are dropped: the documents do not write them, and few fonts place
// them on presentation forms.
export function joinArabic(word) {
  const chars = [...String(word)].filter((char) => !isMark(char));
  const out = [];
  for (let index = 0; index < chars.length; index += 1) {
    const char = chars[index];
    if (!isArabicLetter(char)) {
      out.push(char);
      continue;
    }
    if (char === TATWEEL) {
      out.push(char);
      continue;
    }
    const previous = chars[index - 1];
    const joinedBefore = previous !== undefined && joinsForward(previous) && joinsBackward(char);
    const next = chars[index + 1];
    if (char === "ل" && LAM_ALEF[next]) {
      out.push(String.fromCharCode(LAM_ALEF[next][joinedBefore ? 1 : 0]));
      index += 1;
      continue;
    }
    const joinedAfter = next !== undefined && joinsForward(char) && joinsBackward(next);
    const forms = FORMS[char];
    const form = joinedBefore && joinedAfter ? forms[3] : joinedBefore ? forms[1] : joinedAfter ? forms[2] : forms[0];
    out.push(String.fromCharCode(form ?? forms[0]));
  }
  return out.join("");
}

// A line of a right-to-left document, as it is seen from left to right: the
// words in reverse order, each Arabic word joined and reversed, the runs of
// Latin words and figures kept as they read (« 1 200,00 DH », « 09/12/2026 »).
// A word of punctuation alone (« : ») follows the Arabic around it. A line
// with no Arabic in it is returned as it is.
export function visualLine(text) {
  const line = String(text ?? "");
  if (!hasArabic(line)) {
    return line;
  }
  const words = line.split(" ");
  const runs = [];
  for (const word of words) {
    const latin = !hasArabic(word) && /[\p{L}\p{N}]/u.test(word);
    const last = runs[runs.length - 1];
    if (latin && last?.latin) {
      last.words.push(word);
    } else {
      runs.push({ latin, words: [word] });
    }
  }
  return runs.reverse().map((run) => (run.latin
    ? run.words.join(" ")
    : run.words.reverse().map((word) => [...joinArabic(mirrorBrackets(word))].reverse().join("")).join(" "))).join(" ");
}

// The same line as the runs to draw, from left to right: the font engine
// (fontkit, under pdf-lib) lays a run of Arabic out right to left by itself, so
// an Arabic run is handed over joined but in reading order; a Latin run as it
// reads. One run per change of direction.
export function visualRuns(text) {
  const line = String(text ?? "");
  if (!hasArabic(line)) {
    return [{ text: line, rtl: false }];
  }
  const runs = [];
  for (const word of line.split(" ")) {
    const latin = !hasArabic(word) && /[\p{L}\p{N}]/u.test(word);
    const last = runs[runs.length - 1];
    if (last && last.latin === latin) {
      last.words.push(word);
    } else {
      runs.push({ latin, words: [word] });
    }
  }
  return runs.reverse().map((run) => ({
    text: run.latin ? run.words.join(" ") : run.words.map((word) => joinArabic(word)).join(" "),
    rtl: !run.latin
  }));
}

// In a right-to-left run, an opening bracket is drawn as the closing one.
function mirrorBrackets(word) {
  return word.replace(/[()[\]«»]/g, (char) => ({ "(": ")", ")": "(", "[": "]", "]": "[", "«": "»", "»": "«" })[char]);
}
