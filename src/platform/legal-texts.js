import { QUESTIONS_MONTHS, SIGN_INS_MONTHS } from "./retention.js";

// The legal notice and the privacy page, in the portal's three languages.
// French is the reference. They say what the platform does today, read from
// its code: a change in what is kept, sent or counted changes them too.
//
// What the law asks to say, and where it is answered: law 09-08, article 5
// (who, why, to whom, what is compulsory, the rights, the CNDP's receipts, the
// open networks), articles 7 to 9 (the rights), 43 and 44 (the transfers);
// law 31-08, article 29 (who sells online). A jurist reads them before the
// commercial launch: this file is their draft, not their advice.
//
// A block: { title, text: [paragraphs], list: [lines], after: [paragraphs] }.
// {company}, {contact} and {cndp} are filled by public-pages.js.

export const LEGAL_PAGES = Object.freeze({
  notice: Object.freeze({ fr: "/mentions-legales", en: "/en/legal-notice", ar: "/ar/legal-notice" }),
  privacy: Object.freeze({ fr: "/confidentialite", en: "/en/privacy", ar: "/ar/privacy" })
});

const HOST = "Oracle Cloud Infrastructure";

// The identity's labels on the legal notice, by the field of site.js.
export const IDENTITY_LABELS = Object.freeze({
  legalName: { fr: "Raison sociale", en: "Registered name", ar: "الاسم القانوني" },
  legalForm: { fr: "Forme juridique", en: "Legal form", ar: "الشكل القانوني" },
  capital: { fr: "Capital social", en: "Share capital", ar: "رأس المال" },
  address: { fr: "Siège social", en: "Registered office", ar: "المقر الاجتماعي" },
  tradeRegister: { fr: "Registre du commerce", en: "Trade register", ar: "السجل التجاري" },
  taxId: { fr: "Identifiant fiscal", en: "Tax number", ar: "التعريف الضريبي" },
  ice: { fr: "ICE", en: "ICE (common company identifier)", ar: "التعريف الموحد للمقاولة (ICE)" },
  phone: { fr: "Téléphone", en: "Telephone", ar: "الهاتف" },
  email: { fr: "E-mail", en: "E-mail", ar: "البريد الإلكتروني" },
  publisher: { fr: "Responsable de la publication", en: "Publication manager", ar: "مسؤول النشر" },
  cndp: { fr: "CNDP (récépissé ou autorisation)", en: "CNDP (receipt or authorisation)", ar: "اللجنة الوطنية لحماية المعطيات (وصل أو إذن)" }
});

export const NOTICE = Object.freeze({
  fr: {
    title: "Mentions légales",
    description: "Qui édite et qui héberge Le Gérant, et comment nous joindre.",
    editor: "L'éditeur du site",
    pending: "Les informations de la société éditrice sont en cours de publication. D'ici là, écrivez-nous avec le formulaire de contact : une personne vous répond.",
    blocks: [
      { title: "L'hébergement", text: [`Le site, les espaces des entreprises et leurs bases de données sont hébergés par ${HOST}, dans son centre de données de Marseille, en France.`] },
      { title: "Ce que montre ce site", text: ["Les échanges présentés sur la page d'accueil et toute la démonstration utilisent une entreprise et des données inventées. Ils montrent le fonctionnement du service, pas les résultats d'un client."] },
      { title: "L'intelligence artificielle", text: ["Les agents préparent, résument et proposent à partir des données de l'entreprise. Une réponse peut contenir une erreur : elle se vérifie avant une décision importante, et ne remplace ni un comptable, ni un juriste, ni un conseiller."] },
      { title: "La propriété intellectuelle", text: ["Le nom Le Gérant, son logo, les textes et le logiciel appartiennent à l'éditeur. Les données saisies par une entreprise dans son espace restent à cette entreprise."] },
      { title: "Vos données personnelles", text: ["Elles sont décrites dans la page Confidentialité."] }
    ]
  },
  en: {
    title: "Legal notice",
    description: "Who publishes and hosts Le Gérant, and how to reach us.",
    editor: "The publisher of the site",
    pending: "The publishing company's details are about to be published. Until then, write to us with the contact form: a person answers.",
    blocks: [
      { title: "Hosting", text: [`The site, the companies' spaces and their databases are hosted by ${HOST}, in its data centre in Marseille, France.`] },
      { title: "What this site shows", text: ["The conversations on the home page and the whole demonstration use an invented company and invented data. They show how the service works, not a customer's results."] },
      { title: "Artificial intelligence", text: ["The agents prepare, summarise and suggest from the company's data. An answer may contain a mistake: check it before an important decision. It replaces neither an accountant, nor a lawyer, nor an adviser."] },
      { title: "Intellectual property", text: ["The name Le Gérant, its logo, the texts and the software belong to the publisher. The data a company enters in its space remains that company's."] },
      { title: "Your personal data", text: ["It is described on the Privacy page."] }
    ]
  },
  ar: {
    title: "الإشعار القانوني",
    description: "من ينشر Le Gérant ومن يستضيفه، وكيفية الاتصال بنا.",
    editor: "ناشر الموقع",
    pending: "معلومات الشركة الناشرة قيد النشر. في انتظار ذلك، راسلنا عبر نموذج الاتصال: سيجيبك شخص من الفريق.",
    blocks: [
      { title: "الاستضافة", text: [`تستضيف ${HOST} الموقع وفضاءات الشركات وقواعد بياناتها في مركز بياناتها بمدينة مرسيليا في فرنسا.`] },
      { title: "ما يعرضه هذا الموقع", text: ["تستعمل المحادثات المعروضة في الصفحة الرئيسية والعرض التوضيحي بأكمله شركة وبيانات وهمية. وهي تُظهر طريقة عمل الخدمة، لا نتائج أحد الزبناء."] },
      { title: "الذكاء الاصطناعي", text: ["يحضّر الوكلاء ويلخّصون ويقترحون انطلاقًا من بيانات الشركة. قد تتضمن الإجابة خطأً: يجب التحقق منها قبل أي قرار مهم، وهي لا تعوّض المحاسب ولا القانوني ولا المستشار."] },
      { title: "الملكية الفكرية", text: ["اسم Le Gérant وشعاره ونصوصه وبرنامجه ملك للناشر. أما البيانات التي تدخلها شركة في فضائها فتبقى ملكًا لها."] },
      { title: "بياناتك الشخصية", text: ["تصفها صفحة الخصوصية."] }
    ]
  }
});

export const PRIVACY = Object.freeze({
  fr: {
    title: "Confidentialité",
    description: "Les données que Le Gérant utilise, pourquoi, combien de temps, et vos droits.",
    controller: "Le responsable du traitement est {company}. Pour toute question sur vos données : {contact}.",
    nobody: "l'éditeur du site (voir les mentions légales)",
    contact: "le formulaire de contact",
    intro: "Cette page dit quelles données nous utilisons, pourquoi, combien de temps, et comment exercer vos droits. Elle suit la loi marocaine 09-08 relative à la protection des personnes physiques à l'égard du traitement des données à caractère personnel.",
    blocks: [
      {
        title: "Les données que nous utilisons",
        list: [
          `Vous nous écrivez : votre nom, votre e-mail, votre entreprise si vous l'indiquez, et votre message. Ils servent à vous répondre et sont effacés du portail après ${QUESTIONS_MONTHS} mois.`,
          "Vous ouvrez un compte : votre nom, votre e-mail et une empreinte de votre mot de passe, jamais le mot de passe lui-même. Ils servent à vous identifier et sont gardés tant que le compte existe.",
          "Vous créez une entreprise : son nom, son pays, son secteur, son e-mail de contact, sa langue et son offre. Ils servent à ouvrir son espace et à gérer l'abonnement.",
          `Vous vous connectez : la date des connexions et des entrées dans les espaces, pour la sécurité des comptes. Elles sont effacées après ${SIGN_INS_MONTHS} mois.`,
          "Les journaux techniques du serveur : adresse IP, page demandée et heure. Ils servent à la sécurité et aux pannes ; leur taille est limitée et les nouveaux remplacent les anciens."
        ],
        after: ["Le nom et l'e-mail sont nécessaires pour vous répondre ou ouvrir un compte : sans eux, nous ne pouvons pas le faire. L'entreprise est facultative dans le formulaire de contact."]
      },
      {
        title: "Les données des entreprises clientes",
        text: ["Chaque entreprise a son espace et sa base de données, séparés de ceux des autres. Ce qu'elle y enregistre (clients, devis, commandes, factures, équipe) lui appartient : elle en est responsable, et nous le traitons pour elle. Si vos données figurent dans l'espace d'une entreprise, adressez-vous d'abord à elle.", "Notre support n'y entre que si sa direction lui ouvre un accès, pour quelques heures et en lecture seule."]
      },
      {
        title: "L'intelligence artificielle",
        text: ["Pour répondre, les agents envoient à OpenAI le texte de la demande et les données nécessaires à la réponse, ainsi que les messages vocaux et les documents joints. Les mots de passe des comptes ne sont pas envoyés. La direction de chaque entreprise lit le détail dans son espace, page « Données et IA ».", "Un envoi à un client, un paiement ou une modification importante attend la validation d'une personne."]
      },
      {
        title: "Qui reçoit ces données",
        list: [
          "Les personnes de notre équipe qui en ont besoin.",
          `${HOST}, qui héberge le service à Marseille, en France.`,
          "Notre prestataire de messagerie, pour les e-mails envoyés par le site.",
          "OpenAI, aux États-Unis, pour les demandes faites aux agents.",
          "Meta, si une entreprise relie son WhatsApp, son Instagram ou sa page Facebook."
        ],
        after: ["Nous ne vendons aucune donnée. Certains de ces prestataires sont hors du Maroc : ces transferts relèvent des articles 43 et 44 de la loi 09-08.", "Les données circulent sur Internet, un réseau ouvert : les échanges avec le site sont chiffrés, mais aucun réseau ouvert n'offre de garantie absolue."]
      },
      {
        title: "Les cookies et la mesure des visites",
        text: ["Le site dépose un seul cookie, quand vous vous connectez : il vous garde connecté 30 jours au plus et disparaît quand vous vous déconnectez. Il n'y a ni publicité ni outil de suivi d'un autre site.", "Nous comptons les visites de la page d'accueil, jour par jour : leur nombre, la langue et le site ou la campagne d'où elles viennent. Rien n'y désigne un visiteur : ni cookie, ni adresse IP, ni identifiant. Si votre navigateur demande à ne pas être suivi, la visite n'est pas comptée.", "Si vous créez un compte, nous notons avec lui la langue et la provenance de la visite, pour savoir ce qui nous fait connaître.", "Votre navigateur garde aussi, sur votre appareil, l'offre que vous avez choisie ou l'invitation reçue, le temps de finir votre inscription."]
      },
      {
        title: "Vos droits",
        list: [
          "Savoir si nous avons des données sur vous et en recevoir une copie, gratuitement.",
          "Les faire corriger ou effacer si elles sont fausses, incomplètes ou n'ont plus lieu d'être, gratuitement et sous dix jours.",
          "Vous opposer à leur utilisation pour un motif légitime, et refuser toute prospection sans donner de raison."
        ],
        after: ["Écrivez-nous : {contact}. Nous pouvons vous demander de prouver votre identité, pour ne pas remettre vos données à quelqu'un d'autre.", "Si notre réponse ne vous convient pas, vous pouvez saisir la Commission nationale de contrôle de la protection des données à caractère personnel (CNDP), à Rabat : www.cndp.ma."]
      }
    ],
    cndp: "Références des formalités auprès de la CNDP : {cndp}."
  },
  en: {
    title: "Privacy",
    description: "The data Le Gérant uses, why, for how long, and your rights.",
    controller: "The data controller is {company}. For any question about your data: {contact}.",
    nobody: "the publisher of the site (see the legal notice)",
    contact: "the contact form",
    intro: "This page says which data we use, why, for how long, and how to exercise your rights. It follows Moroccan law 09-08 on the protection of individuals with regard to the processing of personal data. The French version prevails.",
    blocks: [
      {
        title: "The data we use",
        list: [
          `You write to us: your name, your e-mail, your company if you give it, and your message. They are used to answer you and are deleted from the portal after ${QUESTIONS_MONTHS} months.`,
          "You open an account: your name, your e-mail and a fingerprint of your password, never the password itself. They are used to identify you and are kept as long as the account exists.",
          "You create a company: its name, country, sector, contact e-mail, language and plan. They are used to open its space and manage the subscription.",
          `You sign in: the dates of sign-ins and of entries into the spaces, for the security of accounts. They are deleted after ${SIGN_INS_MONTHS} months.`,
          "The server's technical logs: IP address, page requested and time. They are used for security and breakdowns; their size is limited and new ones replace old ones."
        ],
        after: ["The name and e-mail are needed to answer you or open an account: without them, we cannot. The company is optional in the contact form."]
      },
      {
        title: "The data of client companies",
        text: ["Each company has its own space and its own database, separate from the others. What it records there (customers, quotes, orders, invoices, team) belongs to it: it is responsible for it, and we process it on its behalf. If your data is in a company's space, contact that company first.", "Our support enters it only if its management opens an access, for a few hours and read-only."]
      },
      {
        title: "Artificial intelligence",
        text: ["To answer, the agents send OpenAI the text of the request and the data needed for the answer, as well as voice messages and attached documents. Account passwords are not sent. The management of each company reads the details in its space, on the “Données et IA” page.", "A message to a customer, a payment or an important change waits for a person's approval."]
      },
      {
        title: "Who receives this data",
        list: [
          "The people of our team who need it.",
          `${HOST}, which hosts the service in Marseille, France.`,
          "Our e-mail provider, for the e-mails the site sends.",
          "OpenAI, in the United States, for the requests made to the agents.",
          "Meta, if a company connects its WhatsApp, its Instagram or its Facebook page."
        ],
        after: ["We sell no data. Some of these providers are outside Morocco: these transfers fall under articles 43 and 44 of law 09-08.", "Data travels over the Internet, an open network: exchanges with the site are encrypted, but no open network offers an absolute guarantee."]
      },
      {
        title: "Cookies and the count of visits",
        text: ["The site sets a single cookie, when you sign in: it keeps you signed in for 30 days at most and disappears when you sign out. There is no advertising and no tracking tool from another site.", "We count the visits to the home page, day by day: how many, the language, and the site or campaign they come from. Nothing in it points to a visitor: no cookie, no IP address, no identifier. If your browser asks not to be tracked, the visit is not counted.", "If you create an account, we note with it the language and the origin of the visit, to know how people find us.", "Your browser also keeps, on your device, the plan you chose or the invitation you received, until your sign-up is finished."]
      },
      {
        title: "Your rights",
        list: [
          "Know whether we hold data about you and receive a copy, free of charge.",
          "Have it corrected or deleted if it is wrong, incomplete or no longer justified, free of charge and within ten days.",
          "Object to its use on legitimate grounds, and refuse any prospecting without giving a reason."
        ],
        after: ["Write to us: {contact}. We may ask you to prove your identity, so as not to hand your data to someone else.", "If our answer does not satisfy you, you can contact the Commission nationale de contrôle de la protection des données à caractère personnel (CNDP), in Rabat: www.cndp.ma."]
      }
    ],
    cndp: "References of the formalities with the CNDP: {cndp}."
  },
  ar: {
    title: "الخصوصية",
    description: "البيانات التي يستعملها Le Gérant، ولماذا، وكم من الوقت، وحقوقك.",
    controller: "المسؤول عن المعالجة هو {company}. لأي سؤال حول بياناتك: {contact}.",
    nobody: "ناشر الموقع (انظر الإشعار القانوني)",
    contact: "نموذج الاتصال",
    intro: "توضّح هذه الصفحة البيانات التي نستعملها، ولماذا، وكم من الوقت، وكيفية ممارسة حقوقك. وهي تتبع القانون المغربي 09-08 المتعلق بحماية الأشخاص الذاتيين تجاه معالجة المعطيات ذات الطابع الشخصي. النسخة الفرنسية هي المرجع.",
    blocks: [
      {
        title: "البيانات التي نستعملها",
        list: [
          `عندما تراسلنا: اسمك وبريدك الإلكتروني وشركتك إن ذكرتها ورسالتك. تُستعمل للرد عليك وتُحذف من البوابة بعد ${QUESTIONS_MONTHS} شهرًا.`,
          "عندما تفتح حسابًا: اسمك وبريدك الإلكتروني وبصمة مشفّرة لكلمة المرور، وليس كلمة المرور نفسها. تُستعمل للتعرّف عليك وتُحفظ ما دام الحساب قائمًا.",
          "عندما تنشئ شركة: اسمها وبلدها وقطاعها وبريدها الإلكتروني ولغتها وعرضها. تُستعمل لفتح فضائها وتدبير الاشتراك.",
          `عندما تسجّل الدخول: تواريخ تسجيل الدخول والدخول إلى الفضاءات، لأمان الحسابات. تُحذف بعد ${SIGN_INS_MONTHS} شهرًا.`,
          "السجلات التقنية للخادم: عنوان IP والصفحة المطلوبة والوقت. تُستعمل للأمان ومعالجة الأعطال؛ حجمها محدود ويحل الجديد منها محل القديم."
        ],
        after: ["الاسم والبريد الإلكتروني ضروريان للرد عليك أو لفتح حساب: لا يمكننا ذلك بدونهما. أما اسم الشركة فاختياري في نموذج الاتصال."]
      },
      {
        title: "بيانات الشركات الزبونة",
        text: ["لكل شركة فضاؤها وقاعدة بياناتها المنفصلان عن غيرها. ما تسجّله فيهما (زبناء، عروض أسعار، طلبيات، فواتير، فريق) ملك لها: هي المسؤولة عنه، ونحن نعالجه لحسابها. إذا كانت بياناتك في فضاء شركة، فتوجّه إليها أولًا.", "لا يدخل دعمنا إليه إلا إذا فتحت له إدارة الشركة ولوجًا، لبضع ساعات وللاطلاع فقط."]
      },
      {
        title: "الذكاء الاصطناعي",
        text: ["للإجابة، يرسل الوكلاء إلى OpenAI نص الطلب والبيانات الضرورية للجواب، وكذلك الرسائل الصوتية والوثائق المرفقة. لا تُرسل كلمات مرور الحسابات. تجد إدارة كل شركة التفاصيل في فضائها، في صفحة «Données et IA».", "كل إرسال إلى زبون أو أداء أو تعديل مهم ينتظر موافقة شخص."]
      },
      {
        title: "من يتوصل بهذه البيانات",
        list: [
          "أفراد فريقنا الذين يحتاجون إليها.",
          `${HOST} التي تستضيف الخدمة في مرسيليا بفرنسا.`,
          "مزوّد البريد الإلكتروني لدينا، للرسائل التي يرسلها الموقع.",
          "OpenAI في الولايات المتحدة، للطلبات الموجّهة إلى الوكلاء.",
          "Meta، إذا ربطت شركة حسابها على واتساب أو إنستغرام أو صفحتها على فيسبوك."
        ],
        after: ["لا نبيع أي بيانات. بعض هؤلاء المزوّدين خارج المغرب: تخضع عمليات النقل هذه للمادتين 43 و44 من القانون 09-08.", "تنتقل البيانات عبر الإنترنت، وهي شبكة مفتوحة: التبادلات مع الموقع مشفّرة، لكن لا توجد شبكة مفتوحة تقدّم ضمانًا مطلقًا."]
      },
      {
        title: "ملفات تعريف الارتباط وإحصاء الزيارات",
        text: ["يضع الموقع ملف تعريف ارتباط واحدًا عند تسجيل دخولك: يبقيك متصلًا 30 يومًا على الأكثر ويختفي عند تسجيل خروجك. لا توجد إعلانات ولا أداة تتبّع من موقع آخر.", "نحصي زيارات الصفحة الرئيسية يوميًا: عددها واللغة والموقع أو الحملة التي جاءت منها. لا شيء فيها يدل على زائر: لا ملف تعريف ارتباط ولا عنوان IP ولا معرّف. إذا كان متصفحك يطلب عدم التتبّع، فلا تُحتسب الزيارة.", "إذا أنشأت حسابًا، نسجّل معه اللغة ومصدر الزيارة، لمعرفة كيف يتعرّف الناس علينا.", "يحتفظ متصفحك أيضًا، على جهازك، بالعرض الذي اخترته أو الدعوة التي توصلت بها، إلى أن تكمل تسجيلك."]
      },
      {
        title: "حقوقك",
        list: [
          "معرفة ما إذا كانت لدينا بيانات عنك والحصول على نسخة منها مجانًا.",
          "تصحيحها أو حذفها إذا كانت خاطئة أو ناقصة أو لم يعد لها مبرر، مجانًا وخلال عشرة أيام.",
          "الاعتراض على استعمالها لسبب مشروع، ورفض أي استعمال لأغراض الدعاية دون ذكر سبب."
        ],
        after: ["راسلنا: {contact}. قد نطلب منك إثبات هويتك، حتى لا نسلّم بياناتك إلى شخص آخر.", "إذا لم يقنعك جوابنا، يمكنك اللجوء إلى اللجنة الوطنية لمراقبة حماية المعطيات ذات الطابع الشخصي (CNDP) بالرباط: www.cndp.ma."]
      }
    ],
    cndp: "مراجع الإجراءات لدى اللجنة الوطنية: {cndp}."
  }
});
