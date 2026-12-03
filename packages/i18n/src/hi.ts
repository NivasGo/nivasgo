import type { MessageKey } from "./en";

/**
 * Hindi (draft). Only the header, footer, language menu and help page are translated so far; every
 * other key falls back to English (`t()`), so the language switch already offers three languages.
 */
export const hi: Partial<Record<MessageKey, string>> = {
  login: "लॉग इन",
  signup: "साइन अप",
  logout: "लॉग आउट",
  listYourPg: "अपनी प्रॉपर्टी जोड़ें",
  "language.switch": "भाषा",
  "nav.skipToContent": "सीधे मुख्य सामग्री पर जाएं",
  "nav.main": "मुख्य मेनू",
  "footer.cities": "शहर",
  "footer.copyright": "© {year} NivasGo",
  "kinds.pg": "पीजी",
  "kinds.hostel": "हॉस्टल",
  "kinds.coliving": "को-लिविंग",
  "kinds.student_housing": "छात्र आवास",
  "kinds.all": "सभी जगहें",
  "tp.title": "पारदर्शिता रिपोर्ट",
  "legal.nav.grievance": "शिकायत अधिकारी",
  bookingsAndVisits: "बुकिंग और विज़िट",
  "account.title": "खाता",
  "city.change": "शहर बदलें",
  "header.findPlace": "जगह खोजें",
  "header.forOwners": "प्रॉपर्टी मालिकों के लिए",
  "header.help": "मदद",
  "header.menu": "मेनू",
  "header.closeMenu": "मेनू बंद करें",
  "header.city": "शहर",
  "language.current": "भाषा: {name}",
  "footer.tagline": "तेलंगाना और आंध्र प्रदेश में असली उपलब्धता के साथ सत्यापित रहने की जगहें।",
  "footer.owners": "प्रॉपर्टी मालिक",
  "footer.ownerApp": "मालिक ऐप",
  "footer.pricing": "कीमतें",
  "footer.ownerHelp": "मालिकों के लिए मदद",
  "footer.contact": "संपर्क करें",
  "footer.safety": "सुरक्षा",
  "footer.apps": "ऐप पाएं",
  "footer.terms": "शर्तें",
  "footer.privacy": "गोपनीयता",
  "footer.refunds": "रिफंड",
  "help.title": "मदद",
  "help.intro": "जगह खोजने वालों और प्रॉपर्टी मालिकों के लिए जवाब।",
  "help.contact.body":
    "किसी जगह, बुकिंग या अपने खाते के बारे में सवाल हों तो हमारे शिकायत अधिकारी को लिखें। उनका ईमेल, फ़ोन और समय शिकायत अधिकारी वाले पेज पर है।",
  "help.safety.body":
    "सत्यापित बैज का मतलब है कि हमारी टीम ने उसके साथ दिखाए गए दस्तावेज़ जाँचे हैं, और हर बैज अपना कारण दिखाता है। जब तक मालिक आपकी विज़िट या बुकिंग स्वीकार नहीं करता, सार्वजनिक पेज सिर्फ़ इलाका दिखाते हैं। कुछ भी भुगतान करने से पहले जगह देखें, और अगर जगह वैसी नहीं है जैसी दिखाई गई थी तो बुकिंग और विज़िट से समस्या बताएं।",
  "help.ownerApp.body":
    "प्रॉपर्टी मालिकों के लिए NivasGo ऐप (बेड मैप, मूव-इन, किराया, ऑफ़लाइन भी) जल्द ही App Store और Google Play पर आ रहा है। तब तक वेब पर मालिक कंसोल इस्तेमाल करें।",
  "help.pricing.body": "प्रॉपर्टी मालिकों के लिए कीमतें लॉन्च से पहले यहाँ प्रकाशित की जाएंगी।",
  "help.owners.body":
    "अपनी प्रॉपर्टी जोड़ें से अपनी प्रॉपर्टी, कमरे और फ़ोटो जोड़ें। लिस्टिंग खोज में दिखने से पहले हमारी टीम आपके दस्तावेज़ और फ़ोटो जाँचती है।",
};
