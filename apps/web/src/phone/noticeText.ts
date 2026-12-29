// What this app does with its owner's location, item by item, before it starts and any time
// after. India's data protection law asks for such a notice in plain words, with the purpose,
// the owner's rights and where to complain, in English or a language of the Constitution's
// Eighth Schedule; Hindi and Marathi are two of those. How long things are kept is for the
// admin's rules to say (keeping.ts), and who runs this too.

import type { Keeping } from "#core/keeping.ts";

export const LANGUAGES = [
  ["en", "English"],
  ["hi", "हिन्दी"],
  ["mr", "मराठी"],
] as const;
export type Language = (typeof LANGUAGES)[number][0];

type Times = Record<keyof Keeping, string>;
type Words = { title: string; items: (t: Times) => [string, string][]; gps: string; simulated: string };

const UNITS: Record<Language, (n: number, unit: "hour" | "day" | "year") => string> = {
  en: (n, unit) => `${n} ${unit}${n === 1 ? "" : "s"}`,
  hi: (n, unit) => `${n} ${{ hour: "घंटे", day: "दिन", year: "साल" }[unit]}`,
  mr: (n, unit) => `${n} ${{ hour: "तास", day: "दिवस", year: n === 1 ? "वर्ष" : "वर्षे" }[unit]}`,
};

export function noticeItems(language: Language, keeping: Keeping): [string, string][] {
  const time = (seconds: number) => {
    const days = seconds / 86_400;
    if (days === 1) return UNITS[language](24, "hour");
    return days % 365 === 0 ? UNITS[language](days / 365, "year") : UNITS[language](days, "day");
  };
  return NOTICE[language].items({ phone: time(keeping.phone), batches: time(keeping.batches), answers: time(keeping.answers) });
}

export const NOTICE: Record<Language, Words> = {
  en: {
    title: "Your location, on your phone",
    items: ({ phone, batches, answers }) => [
      ["What is recorded", "Where this phone is, every 10 seconds, while this page is open."],
      ["Where it stays", `On this phone only, for ${phone}. Then it is deleted.`],
      ["What is sent", "Every minute a seal, which is a code that says nothing about where you were, with the times it covers and how many readings looked odd."],
      ["What the server keeps", `The seals, for ${batches}. Who asked what and what came of it, for ${answers}, in a log that it can't change without your phone noticing.`],
      ["Who may ask", "Nobody, until you allow them. They get proof that you were at a place at some time, or no proof. They never get your position."],
      ["What it is for", "So that you can prove you were somewhere, for attendance for example, without showing where else you go."],
      ["What you can do", "At any time: pause it, take a permission back, look at your data, save it, or have it deleted, here and on the server. See the Privacy and Records tabs."],
      ["Where to complain", "To the organisation that asks. In India you can then go to the Data Protection Board."],
    ],
    gps: "Use this phone's GPS",
    simulated: "Use a made-up position, for a demo",
  },
  hi: {
    title: "आपकी लोकेशन, आपके ही फ़ोन में",
    items: ({ phone, batches, answers }) => [
      ["क्या दर्ज होता है", "यह फ़ोन कहाँ है, हर 10 सेकंड में, जब तक यह पेज खुला है।"],
      ["यह कहाँ रहता है", `सिर्फ़ इसी फ़ोन में, ${phone} तक। उसके बाद मिटा दिया जाता है।`],
      ["क्या भेजा जाता है", "हर मिनट एक सील, यानी एक कोड जिससे यह पता नहीं चलता कि आप कहाँ थे। साथ में यह कि सील किस समय की है और कितनी रीडिंग अजीब लगीं।"],
      ["सर्वर क्या रखता है", `सील ${batches} तक। किसने क्या पूछा और उसका क्या हुआ, यह ${answers} तक, एक ऐसे रिकॉर्ड में जिसे सर्वर बदले तो आपके फ़ोन को पता चल जाता है।`],
      ["कौन पूछ सकता है", "कोई नहीं, जब तक आप अनुमति न दें। उन्हें बस यह सबूत मिलता है कि आप किसी समय उस जगह पर थे, या कोई सबूत नहीं मिलता। आपकी सही लोकेशन उन्हें कभी नहीं मिलती।"],
      ["यह किसलिए है", "ताकि आप साबित कर सकें कि आप किसी जगह पर थे, जैसे हाज़िरी के लिए, और यह न बताना पड़े कि आप और कहाँ जाते हैं।"],
      ["आप क्या कर सकते हैं", "कभी भी इसे रोकें, अनुमति वापस लें, अपना डेटा देखें, सेव करें या मिटवाएँ, फ़ोन से भी और सर्वर से भी। इसके लिए Privacy और Records टैब देखें।"],
      ["शिकायत कहाँ करें", "पहले उस संस्था से जो पूछ रही है। उसके बाद भारत में आप डेटा संरक्षण बोर्ड (Data Protection Board) जा सकते हैं।"],
    ],
    gps: "इस फ़ोन का GPS इस्तेमाल करें",
    simulated: "डेमो के लिए नकली लोकेशन इस्तेमाल करें",
  },
  mr: {
    title: "तुमचे ठिकाण, तुमच्याच फोनमध्ये",
    items: ({ phone, batches, answers }) => [
      ["काय नोंदवले जाते", "हा फोन कुठे आहे, दर 10 सेकंदांनी, हे पेज उघडे असेपर्यंत."],
      ["ते कुठे राहते", `फक्त याच फोनमध्ये, ${phone}. त्यानंतर ते पुसले जाते.`],
      ["काय पाठवले जाते", "दर मिनिटाला एक सील, म्हणजे असा कोड ज्यावरून तुम्ही कुठे होता हे कळत नाही. सोबत ते सील कोणत्या वेळेचे आहे आणि किती नोंदी विचित्र वाटल्या हे."],
      ["सर्व्हर काय ठेवतो", `सील, ${batches}. कोणी काय विचारले आणि त्याचे काय झाले हे ${answers}, अशा नोंदीत की सर्व्हरने ती बदलली तर तुमच्या फोनला कळते.`],
      ["कोण विचारू शकते", "तुम्ही परवानगी देईपर्यंत कोणीही नाही. त्यांना फक्त एवढाच पुरावा मिळतो की तुम्ही एखाद्या वेळी त्या ठिकाणी होता, किंवा काहीच पुरावा मिळत नाही. तुमचे नेमके ठिकाण त्यांना कधीच मिळत नाही."],
      ["हे कशासाठी आहे", "तुम्ही एखाद्या ठिकाणी होता हे सिद्ध करता यावे म्हणून, जसे हजेरीसाठी, आणि तुम्ही इतर कुठे जाता हे सांगावे लागू नये म्हणून."],
      ["तुम्ही काय करू शकता", "कधीही हे थांबवा, परवानगी मागे घ्या, तुमचा डेटा पाहा, सेव्ह करा किंवा पुसून टाका, फोनवरूनही आणि सर्व्हरवरूनही. त्यासाठी Privacy आणि Records टॅब पाहा."],
      ["तक्रार कुठे करावी", "आधी विचारणाऱ्या संस्थेकडे. त्यानंतर भारतात तुम्ही डेटा संरक्षण मंडळाकडे (Data Protection Board) जाऊ शकता."],
    ],
    gps: "या फोनचा GPS वापरा",
    simulated: "डेमोसाठी बनावट ठिकाण वापरा",
  },
};
