// The shell's own behaviours, apart from the cockpit's data (app.js): the menu
// that folds to a rail of icons, the account's menu, the bell of the header,
// and the command palette (Ctrl+K).
//
// Everything here works on what the page already holds — the menu's buttons,
// the counters app.js keeps up to date — and calls no route: to open a view it
// changes the address (#stock), which app.js follows; to act it clicks the
// page's own button.

const STORED_SIDEBAR = "cockpitSidebar";

// « Équipe RH » → « equipe rh »: what is typed is compared without accents.
export function plain(value) {
  return String(value ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
}

// How well an entry answers what was typed: 0 when it does not, more when the
// words start the label than when they are found inside it or in its keywords.
export function commandScore(entry, query) {
  const words = plain(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) {
    return 1;
  }
  const label = plain(entry.label);
  const more = plain(entry.keywords ?? "");
  let score = 0;
  for (const word of words) {
    if (label.startsWith(word)) {
      score += 4;
    } else if (label.split(/\s+/).some((part) => part.startsWith(word))) {
      score += 3;
    } else if (label.includes(word)) {
      score += 2;
    } else if (more.includes(word)) {
      score += 1;
    } else {
      return 0;
    }
  }
  return score;
}

function read(key) {
  try {
    return globalThis.localStorage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function keep(key, value) {
  try {
    globalThis.localStorage?.setItem(key, value);
  } catch {
    // Storage may be blocked; the choice still holds for this visit.
  }
}

const iconMarkup = (name) => `<svg class="i" aria-hidden="true"><use href="#i-${name}"/></svg>`;
const escapeText = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);

// --- the menu that folds -------------------------------------------------------

function initSidebar(root) {
  const button = document.querySelector("#sidebar-collapse");
  if (!button) {
    return () => {};
  }
  const apply = (collapsed) => {
    if (collapsed) {
      root.dataset.sidebar = "collapsed";
    } else {
      delete root.dataset.sidebar;
    }
    button.setAttribute("aria-pressed", String(collapsed));
    button.title = collapsed ? "Déplier le menu" : "Réduire le menu";
    // Folded, an icon says its name on hover.
    for (const item of document.querySelectorAll(".nav-item")) {
      const label = item.querySelector(".nav-label")?.textContent?.trim() ?? "";
      if (collapsed && label) {
        item.title = label;
      } else {
        item.removeAttribute("title");
      }
    }
  };
  apply(read(STORED_SIDEBAR) === "collapsed");
  const toggle = () => {
    const collapsed = root.dataset.sidebar !== "collapsed";
    apply(collapsed);
    keep(STORED_SIDEBAR, collapsed ? "collapsed" : "open");
  };
  button.addEventListener("click", toggle);
  return toggle;
}

// --- the account's menu ---------------------------------------------------------

function initSessionMenu() {
  const trigger = document.querySelector("#session-trigger");
  const menu = document.querySelector("#session-menu");
  if (!trigger || !menu) {
    return;
  }
  const open = (shown) => {
    menu.hidden = !shown;
    trigger.setAttribute("aria-expanded", String(shown));
    if (shown) {
      const name = document.querySelector("#session-menu-name");
      if (name) {
        name.textContent = document.querySelector("#session-name")?.textContent ?? "";
      }
    }
  };
  trigger.addEventListener("click", (event) => {
    event.stopPropagation();
    open(menu.hidden);
  });
  // Choosing an entry closes the menu; so does a click elsewhere, or Escape.
  menu.addEventListener("click", (event) => {
    if (event.target.closest(".menu-item")) {
      open(false);
    }
  });
  document.addEventListener("click", (event) => {
    if (!menu.hidden && !event.target.closest("#session-box")) {
      open(false);
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) {
      open(false);
      trigger.focus();
    }
  });
}

// --- the bell: what waits for a decision ---------------------------------------

function initBell() {
  const bell = document.querySelector("#topbar-approvals");
  const count = document.querySelector("#topbar-approvals-count");
  const source = document.querySelector("#approval-count");
  if (!bell || !count || !source) {
    return;
  }
  const mirror = () => {
    count.textContent = source.textContent;
    count.hidden = source.hidden;
    const waiting = source.hidden ? 0 : Number(source.textContent) || 0;
    bell.title = waiting > 0 ? `${waiting} validation${waiting > 1 ? "s" : ""} en attente` : "Aucune validation en attente";
  };
  mirror();
  new MutationObserver(mirror).observe(source, { attributes: true, childList: true, characterData: true, subtree: true });
  bell.addEventListener("click", () => {
    globalThis.location.hash = "#approvals";
  });
}

// --- the command palette ---------------------------------------------------------

function commandEntries(toggleSidebar) {
  const entries = [];
  // Every view the menu offers to this person (a view their rights hide is not listed).
  for (const item of document.querySelectorAll(".nav-item[data-view]")) {
    if (item.hidden) {
      continue;
    }
    const label = item.querySelector(".nav-label")?.textContent?.trim();
    const icon = item.querySelector("use")?.getAttribute("href")?.replace("#i-", "") ?? "arrow";
    if (label) {
      entries.push({ group: "Aller à", label, icon, keywords: item.dataset.view, run: () => { globalThis.location.hash = `#${item.dataset.view}`; } });
    }
  }
  // The frequent requests of the briefing: chosen here, written in the composer.
  for (const chip of document.querySelectorAll(".chip[data-scenario]")) {
    const label = chip.textContent.trim();
    entries.push({ group: "Demander au Director", label, icon: "sparkles", keywords: chip.dataset.scenario, hint: "Director", run: () => askDirector(chip.dataset.scenario) });
  }
  const click = (selector) => () => document.querySelector(selector)?.click();
  entries.push(
    { group: "Actions", label: "Écrire au Director", icon: "send", keywords: "message demande question agent", hint: "/", run: () => askDirector("") },
    { group: "Actions", label: "Changer de thème", icon: "sun", keywords: "sombre clair nuit jour dark light apparence", run: click("#theme-toggle") },
    { group: "Actions", label: "Réduire ou déplier le menu", icon: "sidebar", keywords: "menu barre laterale navigation", run: toggleSidebar },
    { group: "Actions", label: "Sécurité du compte", icon: "shield", keywords: "mot de passe double authentification code", run: click("#security-button") },
    { group: "Actions", label: "Raccourcis clavier", icon: "keyboard", keywords: "aide touches", run: click("#shortcuts-button") },
    { group: "Actions", label: "Se déconnecter", icon: "logout", keywords: "quitter sortir session", run: click("#logout-button") }
  );
  return entries;
}

// The briefing, its composer in hand, with what was asked written in it. Sent
// by the person, never from here.
function askDirector(text) {
  globalThis.location.hash = "#director";
  const field = document.querySelector("#director-message");
  if (!field) {
    return;
  }
  if (text) {
    field.value = text;
    field.dispatchEvent(new Event("input", { bubbles: true }));
  }
  globalThis.setTimeout(() => field.focus(), 60);
}

function initPalette(toggleSidebar) {
  const dialog = document.createElement("dialog");
  dialog.id = "command-palette";
  dialog.className = "command-palette";
  dialog.setAttribute("aria-label", "Rechercher une vue ou une action");
  dialog.innerHTML = `
    <div class="command-field">${iconMarkup("search")}<input type="text" placeholder="Une vue, une action… ou une question pour le Director" aria-label="Rechercher" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="command-list"></div>
    <div class="command-list" id="command-list" role="listbox"></div>
    <div class="command-foot"><span><kbd>↑</kbd><kbd>↓</kbd> choisir</span><span><kbd>Entrée</kbd> ouvrir</span><span><kbd>Échap</kbd> fermer</span></div>`;
  document.body.append(dialog);
  const field = dialog.querySelector("input");
  const list = dialog.querySelector(".command-list");
  let shown = [];
  let selected = 0;

  const paint = () => {
    list.querySelectorAll(".command-item").forEach((node, index) => {
      node.setAttribute("aria-selected", String(index === selected));
      if (index === selected) {
        node.scrollIntoView({ block: "nearest" });
      }
    });
  };
  const render = () => {
    const query = field.value;
    shown = commandEntries(toggleSidebar)
      .map((entry, index) => ({ entry, index, score: commandScore(entry, query) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => (query.trim() ? b.score - a.score : 0) || a.index - b.index)
      .map((item) => item.entry);
    // What was typed can always be asked of the Director.
    if (query.trim().length > 2) {
      shown.push({ group: "Demander au Director", label: `Demander : « ${query.trim()} »`, icon: "sparkles", hint: "Director", run: () => askDirector(query.trim()) });
    }
    selected = 0;
    if (shown.length === 0) {
      list.innerHTML = `<p class="command-empty">Rien ne correspond. Écrivez une question : le Director la reçoit.</p>`;
      return;
    }
    let group = "";
    list.innerHTML = shown.map((entry, index) => {
      const head = entry.group !== group && !query.trim() ? `<p class="command-group">${escapeText(entry.group)}</p>` : "";
      group = entry.group;
      return `${head}<button type="button" class="command-item" role="option" data-index="${index}">${iconMarkup(entry.icon)}<span>${escapeText(entry.label)}</span>${entry.hint ? `<small>${escapeText(entry.hint)}</small>` : ""}</button>`;
    }).join("");
    paint();
  };
  const run = (index) => {
    const entry = shown[index];
    if (!entry) {
      return;
    }
    dialog.close();
    entry.run();
  };
  const open = () => {
    if (dialog.open) {
      return;
    }
    field.value = "";
    render();
    dialog.showModal();
    field.focus();
  };

  field.addEventListener("input", render);
  field.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      selected = (selected + (event.key === "ArrowDown" ? 1 : shown.length - 1)) % Math.max(shown.length, 1);
      paint();
    }
    if (event.key === "Enter") {
      event.preventDefault();
      run(selected);
    }
  });
  list.addEventListener("click", (event) => {
    const item = event.target.closest(".command-item");
    if (item) {
      run(Number(item.dataset.index));
    }
  });
  list.addEventListener("pointermove", (event) => {
    const item = event.target.closest(".command-item");
    if (item && Number(item.dataset.index) !== selected) {
      selected = Number(item.dataset.index);
      paint();
    }
  });
  // A click on the veil around the palette closes it.
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      dialog.close();
    }
  });
  document.querySelector("#command-open")?.addEventListener("click", open);
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "k") {
      event.preventDefault();
      if (dialog.open) {
        dialog.close();
      } else {
        open();
      }
    }
  });
}

// --- the keyboard's shortcuts, said ---------------------------------------------

function initShortcuts(mac) {
  const button = document.querySelector("#shortcuts-button");
  if (!button) {
    return;
  }
  const ctrl = mac ? "⌘" : "Ctrl";
  const dialog = document.createElement("dialog");
  dialog.className = "security-dialog";
  dialog.setAttribute("aria-labelledby", "shortcuts-title");
  const rows = [
    [[ctrl, "K"], "Rechercher une vue ou une action"],
    [["/"], "Écrire au Director"],
    [[ctrl, "Entrée"], "Envoyer le message"],
    [["Échap"], "Fermer ce qui est ouvert"]
  ];
  dialog.innerHTML = `
    <div class="flex items-start justify-between gap-4">
      <div><p class="eyebrow">Aide</p><h2 id="shortcuts-title" class="text-[20px]">Raccourcis clavier</h2></div>
      <button type="button" class="icon-close" title="Fermer">${iconMarkup("x")}<span class="visually-hidden">Fermer</span></button>
    </div>
    <dl class="shortcut-list">${rows.map(([keys, label]) => `<div><dt>${escapeText(label)}</dt><dd>${keys.map((key) => `<kbd>${escapeText(key)}</kbd>`).join("")}</dd></div>`).join("")}</dl>`;
  document.body.append(dialog);
  dialog.querySelector(".icon-close").addEventListener("click", () => dialog.close());
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) {
      dialog.close();
    }
  });
  button.addEventListener("click", () => dialog.showModal());
}

export function initShell() {
  // Not a page (a test that loads the module with a stand-in document).
  if (typeof document === "undefined" || typeof globalThis.HTMLElement !== "function" || !(document.documentElement instanceof globalThis.HTMLElement)) {
    return;
  }
  const root = document.documentElement;
  const mac = /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "");
  if (mac) {
    for (const key of document.querySelectorAll(".topbar-search kbd")) {
      if (key.textContent === "Ctrl") {
        key.textContent = "⌘";
      }
    }
  }
  // The company's initial on its mark, in the menu and in a phone's header.
  const company = document.querySelector(".brand-text span")?.textContent?.split("·")[0]?.trim() ?? "";
  if (company) {
    for (const mark of document.querySelectorAll(".sidebar .brand-mark, .topbar-mark")) {
      mark.textContent = company[0].toUpperCase();
    }
  }
  const toggleSidebar = initSidebar(root);
  initSessionMenu();
  initBell();
  initPalette(toggleSidebar);
  initShortcuts(mac);
  // The header draws its line only once the page has scrolled under it.
  const topbar = document.querySelector(".topbar");
  const scrolled = () => topbar?.toggleAttribute("data-scrolled", globalThis.scrollY > 4);
  globalThis.addEventListener("scroll", scrolled, { passive: true });
  scrolled();
  // Transitions of the layout start only now: the page does not slide open.
  globalThis.requestAnimationFrame?.(() => { root.dataset.shellReady = ""; });
}
