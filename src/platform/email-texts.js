import { SERVER_TEXTS } from "./languages/texts.js";
import { siteLanguage } from "./languages/index.js";

// The portal's e-mails, in the language of the page they were asked from.
// Each gives a subject and lines; a link stands alone on its line, where
// email-layout.js makes it a button.

const TEXTS = Object.freeze({
  verify_email: {
    fr: ({ name, link, hours }) => ["Confirmez votre adresse e-mail", `Bonjour ${name},`, "", "Pour activer votre compte, confirmez votre adresse e-mail en ouvrant ce lien :", link, "", `Le lien est valable ${hours} heures et ne sert qu'une fois.`, "Si vous n'avez rien demandé, ignorez ce message : aucun compte ne sera activé."],
    en: ({ name, link, hours }) => ["Confirm your e-mail address", `Hello ${name},`, "", "To activate your account, confirm your e-mail address by opening this link:", link, "", `The link is valid for ${hours} hours and works only once.`, "If you did not ask for anything, ignore this message: no account will be activated."],
    ar: ({ name, link, hours }) => ["أكّد عنوانك الإلكتروني", `مرحبًا ${name}،`, "", "لتفعيل حسابك، أكّد عنوانك الإلكتروني بفتح هذا الرابط:", link, "", `الرابط صالح لمدة ${hours} ساعة ويُستعمل مرة واحدة فقط.`, "إذا لم تطلب شيئًا، فتجاهل هذه الرسالة: لن يُفعَّل أي حساب."]
  },
  signup_existing: {
    fr: ({ name, link }) => ["Une inscription avec votre adresse", `Bonjour ${name},`, "", "Quelqu'un vient d'essayer de créer un compte avec votre adresse e-mail, qui en a déjà un.", "Si c'était vous, connectez-vous, ou demandez un nouveau mot de passe si vous l'avez oublié :", link, "Sinon, vous n'avez rien à faire : votre compte n'a pas changé."],
    en: ({ name, link }) => ["A sign-up with your address", `Hello ${name},`, "", "Someone has just tried to create an account with your e-mail address, which already has one.", "If it was you, sign in, or ask for a new password if you forgot it:", link, "Otherwise there is nothing to do: your account has not changed."],
    ar: ({ name, link }) => ["تسجيل بعنوانك الإلكتروني", `مرحبًا ${name}،`, "", "حاول شخص للتو إنشاء حساب بعنوانك الإلكتروني الذي لديه حساب بالفعل.", "إذا كنت أنت، فسجّل الدخول، أو اطلب كلمة مرور جديدة إن نسيتها:", link, "وإلا فلا داعي لأي إجراء: لم يتغيّر حسابك."]
  },
  reset_password: {
    fr: ({ name, link, hours }) => ["Choisir un nouveau mot de passe", `Bonjour ${name},`, "", "Pour choisir un nouveau mot de passe, ouvrez ce lien :", link, "", `Le lien est valable ${hours} heure et ne sert qu'une fois.`, "Si vous n'avez rien demandé, ignorez ce message : votre mot de passe ne change pas."],
    en: ({ name, link, hours }) => ["Choose a new password", `Hello ${name},`, "", "To choose a new password, open this link:", link, "", `The link is valid for ${hours} hour and works only once.`, "If you did not ask for anything, ignore this message: your password does not change."],
    ar: ({ name, link }) => ["اختيار كلمة مرور جديدة", `مرحبًا ${name}،`, "", "لاختيار كلمة مرور جديدة، افتح هذا الرابط:", link, "", "الرابط صالح لمدة ساعة واحدة ويُستعمل مرة واحدة فقط.", "إذا لم تطلب شيئًا، فتجاهل هذه الرسالة: لن تتغيّر كلمة مرورك."]
  },
  invitation: {
    fr: ({ inviter, company, role, link, days }) => [`Invitation à rejoindre ${company}`, "Bonjour,", "", `${inviter} vous invite à rejoindre l'espace de ${company}, avec le rôle « ${role} ».`, "Pour accepter, ouvrez ce lien, puis créez votre compte ou connectez-vous avec cette adresse e-mail :", link, "", `Le lien est valable ${days} jours et ne sert qu'une fois.`, "Si vous ne connaissez pas cette entreprise, ignorez ce message."],
    en: ({ inviter, company, role, link, days }) => [`Invitation to join ${company}`, "Hello,", "", `${inviter} invites you to join the space of ${company}, with the role “${role}”.`, "To accept, open this link, then create your account or sign in with this e-mail address:", link, "", `The link is valid for ${days} days and works only once.`, "If you do not know this company, ignore this message."],
    ar: ({ inviter, company, role, link, days }) => [`دعوة للانضمام إلى ${company}`, "مرحبًا،", "", `يدعوك ${inviter} إلى الانضمام إلى فضاء ${company} بدور «${role}».`, "للقبول، افتح هذا الرابط، ثم أنشئ حسابك أو سجّل الدخول بهذا العنوان الإلكتروني:", link, "", `الرابط صالح لمدة ${days} أيام ويُستعمل مرة واحدة فقط.`, "إذا كنت لا تعرف هذه الشركة، فتجاهل هذه الرسالة."]
  }
});

// A label of the server (a role) in the e-mail's language.
export function labelIn(label, language) {
  const { column } = siteLanguage(language);
  return column === 0 ? label : SERVER_TEXTS.find((line) => line[0] === label)?.[column] ?? label;
}

export function emailText(kind, language, values) {
  const { code } = siteLanguage(language);
  const [subject, ...lines] = TEXTS[kind][code](values);
  return { kind, language: code, subject, text: lines.join("\n") };
}
