import { randomUUID } from "node:crypto";
import { MAX_CAPTION_LENGTH, MAX_COMMENT_REPLY_LENGTH, MAX_MESSAGE_LENGTH, SOCIAL_PLATFORMS, parseMetaWebhook } from "../integrations/meta-social.js";
import { privacyMention } from "../company/company-profile.js";
import { instantOfLocalSlot, localSlotOf } from "./publication-calendar.js";
import { createPublication, markPublicationFailed, markPublicationPublished, markPublicationPublishing, prepareAndSubmitPublication, schedulePublication } from "./publication-service.js";

// The company's Facebook Page and Instagram account, worked by the agents under
// the direction's eye (CDC V2, section 7):
// - what people write comes in by the webhook and lands in the social inbox;
// - the Community Manager answers, qualifies the prospects and hands them to
//   the Commercial; Marketing prepares the posts;
// - nothing goes out on its own: every reply and every post is an approval in
//   the cockpit's « À valider », and only the direction's « Approuver » sends it.
// Without the Meta keys everything still works inside the cockpit (inbox,
// prospects, posts waiting for approval); only the sending waits.

export const SOCIAL_REPLY_ACTION = "reply_social_message";
const SOCIAL_CHANNELS = Object.freeze(["instagram", "facebook"]);

export class SocialServiceError extends Error {
  constructor(message, code) {
    super(message);
    this.name = "SocialServiceError";
    this.code = code;
  }
}

export function isSocialReplyApproval(approval) {
  return typeof approval?.metadata?.socialReplyId === "string" && approval.metadata.socialReplyId.length > 0;
}

export function createSocialService({ inbox, client = null, config = { configured: false, missing: [] }, repository, teamBook = null, clock = () => new Date(), privacyNotice = privacyMention() }) {
  let publishing = null;
  // Posts Meta took, whose « published » could not be written yet.
  const sentPosts = new Map();

  // Law 09-08: a person who writes in private is told once, in the first
  // answer, who processes their data and where to exercise their rights. A
  // public comment is not the place for it; a refused or failed answer did not
  // reach them, so the next one carries it.
  async function firstPrivateAnswer(item) {
    if (item.kind === "comment" || !privacyNotice) {
      return false;
    }
    for (const earlier of await inbox.replies({ limit: 1000 })) {
      if (earlier.kind === "comment" || ["refusee", "echec"].includes(earlier.status)) {
        continue;
      }
      const other = earlier.itemId === item.id ? item : await inbox.item(earlier.itemId);
      if (other && other.platform === item.platform && other.senderId === item.senderId) {
        return false;
      }
    }
    return true;
  }

  async function log(entry) {
    try {
      await teamBook?.log(entry);
    } catch {
      // The feed is a courtesy to the other agents; it never blocks a send.
    }
  }

  // Whether the Page is subscribed to the application, as last asked.
  let subscription = null;

  const service = Object.freeze({
    connected: Boolean(client),

    status() {
      return {
        connecte: Boolean(client),
        instagram: Boolean(client?.instagram),
        manquant: [...(config.missing ?? [])],
        abonnementPage: subscription ? { ...subscription } : null
      };
    },

    // Subscribes the Page to the application (Meta sends nothing without
    // it). Never throws: the result is kept for the status and returned.
    async subscribePage() {
      if (!client) {
        return null;
      }
      try {
        const { fields } = await client.subscribePage();
        subscription = { ok: true, champs: fields, at: clock().toISOString(), erreur: null };
      } catch (error) {
        subscription = { ok: false, champs: [], at: clock().toISOString(), erreur: error.message ?? String(error), code: error.code ?? null };
      }
      return { ...subscription };
    },

    // A webhook call from Meta, already authenticated by its signature.
    async receive(body) {
      const added = await inbox.record(parseMetaWebhook(body, config));
      for (const item of added) {
        await log({
          agent: "community_manager",
          kind: "reseaux",
          text: `${SOCIAL_PLATFORMS[item.platform]} — ${item.kind === "comment" ? "commentaire" : "message"} de ${item.senderName || "un abonné"} : ${item.text || "(pièce jointe)"}`,
          ref: item.id,
          by: "meta"
        });
      }
      return added;
    },

    inbox: (filters) => inbox.list(filters),
    item: (id) => inbox.item(id),
    replies: (filters) => inbox.replies(filters),
    prospects: (filters) => inbox.prospects(filters),
    prospect: (id) => inbox.prospect(id),

    // The CM's answer to a message or a comment, put in « À valider ».
    // revision: the approval this answer replaces, changed by a person
    // before it was decided (reviseReply).
    async proposeReply({ itemId, text, by = "community_manager", revision = null }) {
      const item = await inbox.item(itemId);
      if (!item) {
        throw new SocialServiceError(`Message inconnu : ${itemId}.`, "SOCIAL_ITEM_NOT_FOUND");
      }
      const written = typeof text === "string" ? text.trim() : "";
      const limit = item.kind === "comment" ? MAX_COMMENT_REPLY_LENGTH : MAX_MESSAGE_LENGTH[item.platform];
      if (!written) {
        throw new SocialServiceError("La réponse est vide.", "SOCIAL_REPLY_EMPTY");
      }
      const body = !written.includes(privacyNotice) && await firstPrivateAnswer(item) ? `${written}\n\n${privacyNotice}` : written;
      if (body.length > limit) {
        throw new SocialServiceError(`La réponse dépasse ${limit} caractères (${body.length}).`, "SOCIAL_REPLY_TOO_LONG");
      }
      if (item.status === "reponse_a_valider") {
        throw new SocialServiceError("Une réponse à ce message attend déjà la validation de la direction.", "SOCIAL_REPLY_PENDING");
      }
      const approvalId = randomUUID();
      const reply = await inbox.addReply({ itemId, text: body, by, approvalId });
      const where = `${SOCIAL_PLATFORMS[item.platform]}, ${item.kind === "comment" ? "réponse publique sous un commentaire" : "message privé"}`;
      try {
        const approval = await repository.createApproval({
          id: approvalId,
          requestingAgent: by,
          requestedAction: SOCIAL_REPLY_ACTION,
          reason: `${where} à ${item.senderName || "un abonné"}.\nIl/elle a écrit : « ${item.text || "(pièce jointe)"} »\nRéponse proposée${revision ? ` (modifiée par ${revision.by})` : ""} : « ${body} »`,
          affectedResource: `reseaux:${item.id}`,
          risk: item.kind === "comment" ? "high" : "medium",
          status: "pending",
          metadata: { socialReplyId: reply.id, platform: item.platform, kind: item.kind, recipient: item.senderName || "", prepared: revision?.original ?? body, ...(revision ? { revisedFrom: revision.approvalId, revisedBy: revision.by } : {}) }
        });
        return { reply, approval };
      } catch (error) {
        await inbox.settleReply(reply.id, { status: "echec", error: "La demande de validation n'a pas pu être créée.", by });
        throw error;
      }
    },

    // « Modifier »: a person changes the answer before it is decided. The
    // approval shows the exact text it sends, so the old one is closed
    // (refused as « remplacée ») and the new text waits for its own decision.
    async reviseReply(approvalId, { text, by = "direction" } = {}) {
      const approval = await repository.getApproval(approvalId);
      if (!approval || !isSocialReplyApproval(approval)) {
        throw new SocialServiceError("Réponse à valider introuvable.", "SOCIAL_REPLY_NOT_FOUND");
      }
      const old = await inbox.reply(approval.metadata.socialReplyId);
      if (approval.status !== "pending" || !old || old.status !== "a_valider") {
        throw new SocialServiceError("Cette réponse est déjà décidée : elle ne se modifie plus.", "SOCIAL_REPLY_DECIDED");
      }
      const written = typeof text === "string" ? text.trim() : "";
      if (!written) {
        throw new SocialServiceError("La réponse est vide.", "SOCIAL_REPLY_EMPTY");
      }
      if (written === old.text) {
        return { reply: old, approval, unchanged: true };
      }
      const item = await inbox.item(old.itemId);
      const limit = item.kind === "comment" ? MAX_COMMENT_REPLY_LENGTH : MAX_MESSAGE_LENGTH[item.platform];
      if (written.length > limit) {
        throw new SocialServiceError(`La réponse dépasse ${limit} caractères (${written.length}).`, "SOCIAL_REPLY_TOO_LONG");
      }
      await repository.rejectApproval(approvalId, { approverId: by, decisionReason: "Remplacée par une version modifiée." });
      await inbox.settleReply(old.id, { status: "refusee", by });
      return service.proposeReply({ itemId: old.itemId, text: written, by: old.by, revision: { approvalId, by, original: approval.metadata.prepared ?? old.text } });
    },

    // The direction decided on a reply: approved, it is sent; refused, it is
    // dropped and the message waits for another answer.
    async decideReply(approval) {
      const reply = await inbox.reply(approval.metadata.socialReplyId);
      if (!reply || reply.status !== "a_valider") {
        return { reply, sent: false };
      }
      const by = approval.approverId ?? "direction";
      if (approval.status === "rejected") {
        return { reply: await inbox.settleReply(reply.id, { status: "refusee", by }), sent: false };
      }
      if (approval.status !== "approved") {
        return { reply, sent: false };
      }
      const item = await inbox.item(reply.itemId);
      if (!client) {
        const settled = await inbox.settleReply(reply.id, { status: "echec", error: "Facebook / Instagram ne sont pas encore reliés au cockpit (clés Meta absentes) : réponse à envoyer depuis l'application.", by });
        return { reply: settled, sent: false };
      }
      try {
        const externalId = item.kind === "comment"
          ? await client.replyToComment({ platform: item.platform, commentId: item.commentId, text: reply.text })
          : await client.sendMessage({ platform: item.platform, recipientId: item.senderId, text: reply.text });
        const settled = await inbox.settleReply(reply.id, { status: "envoyee", externalId, by });
        await log({ agent: "community_manager", kind: "reseaux", text: `Réponse envoyée sur ${SOCIAL_PLATFORMS[item.platform]} à ${item.senderName || "un abonné"} : ${reply.text}`, ref: item.id, by });
        return { reply: settled, sent: true };
      } catch (error) {
        const settled = await inbox.settleReply(reply.id, { status: "echec", error: error.message, by });
        return { reply: settled, sent: false, error: { code: error.code ?? "SOCIAL_SEND_FAILED", message: error.message } };
      }
    },

    // A prospect sheet, created or completed by the CM (or the Commercial,
    // who follows it up to the quote).
    async upsertProspect({ id = "", itemId = "", fields = {}, status = "", by, note = "" }) {
      if (itemId && !(await inbox.item(itemId))) {
        throw new SocialServiceError(`Message inconnu : ${itemId}.`, "SOCIAL_ITEM_NOT_FOUND");
      }
      const prospect = await inbox.upsertProspect({ id, itemId, fields, status, by, note });
      if (!prospect) {
        throw new SocialServiceError(`Prospect inconnu : ${id}.`, "SOCIAL_PROSPECT_NOT_FOUND");
      }
      if (!id) {
        await log({ agent: by, kind: "prospect", text: `Fiche prospect ${prospect.id} créée : ${prospect.nom || prospect.compte || "sans nom"}${prospect.besoin ? ` — ${prospect.besoin}` : ""}.`, ref: prospect.id, by });
      }
      return prospect;
    },

    // The CM hands a qualified prospect to the Commercial, who will see it in
    // its news before its next mission (and in prospects_reseaux).
    async handOver({ id, note = "", by = "community_manager" }) {
      const current = await inbox.prospect(id);
      if (!current) {
        throw new SocialServiceError(`Prospect inconnu : ${id}.`, "SOCIAL_PROSPECT_NOT_FOUND");
      }
      if (!current.besoin) {
        throw new SocialServiceError("Le besoin du prospect n'est pas renseigné : complétez la fiche avant de la transmettre.", "SOCIAL_PROSPECT_INCOMPLETE");
      }
      const prospect = await inbox.upsertProspect({ id, status: "transmis", by, note: note || "Transmis au Commercial pour devis." });
      // Written as the CM's entry: an agent's news are what the others did.
      await log({
        agent: by,
        kind: "prospect",
        text: `Prospect ${prospect.id} transmis au Commercial pour devis :${[prospect.nom || prospect.compte, prospect.ville, prospect.besoin, prospect.budget && `budget ${prospect.budget}`].filter(Boolean).join(" — ")}.`,
        detail: note,
        ref: prospect.id,
        by
      });
      return prospect;
    },

    // A post, put in « À valider » for a day and a time in Morocco. Instagram
    // only posts a picture, at a public https address Meta can fetch.
    async proposePublication({ channel, caption, hashtags = [], date, time, imageUrl = "", by = "marketing" }) {
      if (!SOCIAL_CHANNELS.includes(channel)) {
        throw new SocialServiceError(`Réseau non relié : ${channel}. Réseaux possibles : instagram, facebook.`, "SOCIAL_CHANNEL_UNSUPPORTED");
      }
      const text = typeof caption === "string" ? caption.trim() : "";
      if (!text) {
        throw new SocialServiceError("Le texte de la publication est vide.", "SOCIAL_CAPTION_EMPTY");
      }
      const tags = (Array.isArray(hashtags) ? hashtags : []).map((tag) => String(tag).trim()).filter(Boolean);
      const full = `${text}${tags.length ? `\n\n${tags.map((tag) => `#${tag.replace(/^#+/, "")}`).join(" ")}` : ""}`;
      if (full.length > MAX_CAPTION_LENGTH) {
        throw new SocialServiceError(`Le texte et les hashtags dépassent ${MAX_CAPTION_LENGTH} caractères.`, "SOCIAL_CAPTION_TOO_LONG");
      }
      const image = typeof imageUrl === "string" ? imageUrl.trim() : "";
      if (image && !/^https:\/\/\S+$/i.test(image)) {
        throw new SocialServiceError("La photo doit être à une adresse publique https://…", "SOCIAL_IMAGE_INVALID");
      }
      if (channel === "instagram" && !image) {
        throw new SocialServiceError("Instagram ne publie qu'avec une photo : donnez son adresse publique https://… (JPEG).", "SOCIAL_IMAGE_REQUIRED");
      }
      let scheduledAt;
      try {
        scheduledAt = instantOfLocalSlot(date, time);
      } catch (error) {
        throw new SocialServiceError(`${error.message} Format attendu : date AAAA-MM-JJ et heure HH:MM (heure du Maroc).`, "SOCIAL_SLOT_INVALID");
      }
      const draft = await createPublication(repository, { channel, caption: text, hashtags: tags, authorAgentId: by, metadata: { imageUrl: image || null } });
      const slot = localSlotOf(scheduledAt).replace("T", " à ");
      const { publication, approval } = await prepareAndSubmitPublication(repository, draft.id, {
        scheduledAt,
        now: clock().toISOString(),
        requestingAgent: by,
        risk: "high",
        reason: `Publication ${SOCIAL_PLATFORMS[channel]} prévue le ${slot} (heure du Maroc)${image ? `, avec la photo ${image}` : ", sans photo"}.\n« ${full} »`
      });
      await log({ agent: by, kind: "reseaux", text: `Publication ${SOCIAL_PLATFORMS[channel]} du ${slot} proposée à la direction.`, ref: publication.id, by });
      return { publication, approval };
    },

    // Sends the posts whose time has come: an approved post is scheduled,
    // a scheduled one is published once its time has come. A post Meta
    // refuses is marked failed with Meta's reason; scheduling it again is the
    // direction's call. Two calls never run at once.
    async publishDue(now = clock()) {
      if (!client) {
        return { published: [], failed: [] };
      }
      if (publishing) {
        return publishing;
      }
      publishing = (async () => {
        const published = [];
        const failed = [];
        const tell = (publication, text) => log({ agent: publication.authorAgentId || "marketing", kind: "reseaux", text, ref: publication.id, by: "cockpit" });
        const fail = async (publication, error, text) => {
          failed.push(await markPublicationFailed(repository, publication.id, error));
          await tell(publication, text);
        };
        const confirmSent = async (publication) => {
          try {
            published.push(await markPublicationPublished(repository, publication.id, sentPosts.get(publication.id)));
          } catch {
            // The books did not answer: noted at the next turn, from sentPosts.
            return;
          }
          sentPosts.delete(publication.id);
          await tell(publication, `Publié sur ${SOCIAL_PLATFORMS[publication.channel]} : ${publication.caption.slice(0, 120)}`);
        };
        for (const channel of SOCIAL_CHANNELS) {
          // Left « publishing » by an earlier turn: sent by this process and not
          // yet noted, or cut by a stop, and then only a person can tell.
          for (const publication of await repository.listPublications({ status: "publishing", channel })) {
            if (sentPosts.has(publication.id)) {
              await confirmSent(publication);
            } else {
              const message = `Le serveur s'est arrêté pendant l'envoi : la publication est peut-être déjà en ligne. Vérifiez la page ${SOCIAL_PLATFORMS[channel]} avant de la programmer à nouveau.`;
              await fail(publication, { code: "SOCIAL_PUBLISH_INTERRUPTED", message }, `Publication ${SOCIAL_PLATFORMS[channel]} interrompue. ${message}`);
            }
          }
          for (const publication of await repository.listPublications({ status: "approved", channel })) {
            await schedulePublication(repository, publication.id);
          }
          for (const publication of await repository.listPublications({ status: "scheduled", channel })) {
            if (!publication.scheduledAt || Date.parse(publication.scheduledAt) > now.getTime()) {
              continue;
            }
            const caption = `${publication.caption}${publication.hashtags.length ? `\n\n${publication.hashtags.map((tag) => `#${tag}`).join(" ")}` : ""}`;
            // Written first: a process that stops during the send finds the post
            // « publishing » at its next start, and does not send it again.
            await markPublicationPublishing(repository, publication.id);
            let externalId;
            try {
              externalId = await client.publish({ channel, caption, imageUrl: publication.metadata?.imageUrl ?? "" });
            } catch (error) {
              await fail(publication, { code: error.code ?? "SOCIAL_PUBLISH_FAILED", message: error.message }, `Publication ${SOCIAL_PLATFORMS[channel]} refusée par Meta : ${error.message}`);
              continue;
            }
            // Out: whatever happens now, it is never told as refused.
            sentPosts.set(publication.id, { externalId, publishedAt: new Date().toISOString() });
            await confirmSent(publication);
          }
        }
        return { published, failed };
      })();
      try {
        return await publishing;
      } finally {
        publishing = null;
      }
    },

    // Followers and the last posts as Meta counts them, with what waits in
    // the cockpit.
    async overview() {
      const [waiting, prospects] = await Promise.all([inbox.list({ status: "a_traiter", limit: 1000 }), inbox.prospects({ limit: 1000 })]);
      const cockpit = {
        messages_a_traiter: waiting.length,
        prospects: prospects.length,
        prospects_par_statut: prospects.reduce((counts, prospect) => ({ ...counts, [prospect.status]: (counts[prospect.status] ?? 0) + 1 }), {})
      };
      if (!client) {
        return { connecte: false, cockpit, note: "Facebook / Instagram ne sont pas encore reliés : les chiffres des comptes arriveront une fois les clés Meta posées." };
      }
      return { connecte: true, cockpit, ...(await client.overview()) };
    }
  });
  return service;
}
