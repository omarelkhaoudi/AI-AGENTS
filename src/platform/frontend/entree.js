// Before the page is drawn: an address of the account pages (#/connexion, an
// e-mail's link) or an open session must not show the public page first.
// portail.js takes the mark away once it has shown the right view.
const entryPath = location.hash.replace(/^#\/?/, "").split("?")[0];
if (entryPath === "bienvenue") {
  delete document.documentElement.dataset.entry;
} else if (entryPath) {
  document.documentElement.dataset.entry = "app";
}
