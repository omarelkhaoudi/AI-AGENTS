import { MAX_RETENTION_DAYS, MIN_RETENTION_DAYS } from "./retention.js";

// What the company is told about the processing of its data by AI and by
// outside providers (cahier des charges plateforme, section 10 : « informer
// les clients des traitements IA, des prestataires utilisés et des durées de
// conservation »). Built from the cockpit's own configuration, so the screen
// says what this cockpit does and not what a brochure promises.

// OPENAI_STORE_RESPONSES=false: the model's answers are not kept at OpenAI
// for the application (store: false); the reasoning then travels encrypted
// from one call to the next instead of being read back from OpenAI.
export function storesResponses(env = process.env) {
  return !/^(false|0|non|no|off)$/i.test(String(env.OPENAI_STORE_RESPONSES ?? "").trim());
}

export function withStorage(payload, env = process.env) {
  if (storesResponses(env)) {
    return payload;
  }
  return { ...payload, store: false, include: [...new Set([...(payload.include ?? []), "reasoning.encrypted_content"])] };
}

// OPENAI_KEY_OWNER=company: the key is the company's own (scripts/tenant.sh
// writes it when the company is created with its key).
export function ownsAiKey(env = process.env) {
  return String(env.OPENAI_KEY_OWNER ?? "").trim().toLowerCase() === "company";
}

export function dataProcessingNotice({ env = process.env, aiConfigured = false, model = "", whatsAppConfigured = false, emailConfigured = false, socialConfigured = false, retentionDays = null } = {}) {
  const stored = storesResponses(env);
  const own = ownsAiKey(env);
  return {
    ai: {
      active: aiConfigured,
      provider: "OpenAI",
      model: aiConfigured ? model : "",
      sent: [
        "le texte des demandes faites au Director et aux agents, et les données du cockpit qu'ils lisent pour y répondre (clients, devis, commandes, caisse, stock, selon les droits de la personne)",
        "les messages vocaux WhatsApp, pour leur transcription",
        "les PDF et photos joints à une demande, et les documents de référence importés pour les agents, pour leur lecture et leur recherche"
      ],
      notSent: ["les mots de passe et les codes de double authentification", "le RIB de l'entreprise", "ce que le rôle de la personne ne lui permet pas de lire"],
      key: own
        ? "une clé propre à votre entreprise : vos demandes ne partagent le compte OpenAI d'aucune autre société"
        : "la clé du service, commune aux sociétés hébergées : les demandes sont séparées par société dans le cockpit, mais passent par le même compte OpenAI",
      ownKey: own,
      storedByProvider: stored,
      storage: stored
        ? "les réponses du modèle sont conservées chez OpenAI le temps prévu par son service (réglage par défaut) ; elles peuvent être désactivées par l'hébergeur (OPENAI_STORE_RESPONSES=false)"
        : "les réponses du modèle ne sont pas conservées chez OpenAI pour l'application (store: false)",
      providerLogs: "OpenAI peut garder des journaux techniques pour la détection d'abus, selon ses propres conditions ; d'après ses conditions d'API, les données envoyées ne servent pas à entraîner ses modèles.",
      decisions: "L'IA prépare et propose : aucun document n'est émis, aucun message envoyé à un client et aucune décision engageant l'entreprise n'est prise sans la validation d'une personne."
    },
    providers: [
      { name: "OpenAI", role: "modèles d'IA (texte, transcription des vocaux, recherche dans les documents)", active: aiConfigured },
      { name: "Meta (WhatsApp Business, Instagram, Facebook)", role: "messages WhatsApp reçus et envoyés ; messages et publications des réseaux", active: whatsAppConfigured || socialConfigured },
      { name: "Fournisseur de messagerie de l'entreprise", role: "e-mails reçus et envoyés par le cockpit", active: emailConfigured },
      { name: "Hébergeur du cockpit", role: "serveur, base de données et sauvegardes chiffrées", active: true }
    ],
    retention: {
      conversationDays: retentionDays,
      conversations: retentionDays
        ? `Les conversations avec le Director et les agents, et le journal WhatsApp, sont supprimés ${retentionDays} jours après leur dernier message.`
        : "Aucune durée n'est fixée : les conversations et le journal WhatsApp sont gardés jusqu'à ce que la direction fixe une durée dans la fiche de l'entreprise.",
      bounds: { min: MIN_RETENTION_DAYS, max: MAX_RETENTION_DAYS },
      kept: "Les documents émis, la caisse, le carnet d'atelier et le journal d'audit ne sont pas des conversations : ils sont conservés (obligations comptables et preuve).",
      backups: "Les sauvegardes locales sont gardées 30 jours par défaut ; la durée des copies hors serveur se règle chez l'hébergeur du stockage. Une conversation supprimée reste dans les sauvegardes faites avant sa suppression, jusqu'à leur expiration."
    }
  };
}
