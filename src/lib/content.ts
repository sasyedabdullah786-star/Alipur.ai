/** Shared product copy. Written to describe what the system does — never to promise coverage it does not have. */
export type Area = { id: string; title: string; text: string; prompt: string; note: string }

export const areas: Area[] = [
  {
    id: 'alipur', title: 'Alipur',
    text: 'Local information, community knowledge, history, places and resources around Alipur, Karnataka.',
    prompt: 'Tell me about Alipur', note: 'Answered only from sources a reviewer has approved.',
  },
  {
    id: 'shia', title: 'Twelver Shia Islam',
    text: 'Educational and religious knowledge — beliefs, history, practices and terms explained in plain words.',
    prompt: 'What is the meaning of Ashura?', note: 'Educational information, not a fatwa.',
  },
  {
    id: 'marja', title: 'Marja-specific guidance',
    text: 'Each Marja’s official guidance is kept apart. Alipur AI asks whom you follow and never blends rulings between authorities.',
    prompt: 'What does Ayatollah Sistani’s office say about khums?', note: 'One authority at a time.',
  },
  {
    id: 'iran', title: 'Iranian institutions and research',
    text: 'Official institutions, academic research, seminaries and independent sources are labelled as different kinds of source.',
    prompt: 'What is the Qom seminary?', note: 'Source type is shown with every citation.',
  },
  {
    id: 'general', title: 'General knowledge',
    text: 'Everyday questions about learning, health information, forms, money and more, explained simply.',
    prompt: 'Explain how to read a bank passbook', note: 'Clearly marked when no approved source was used.',
  },
]

export const principles = [
  { icon: 'shieldCheck', title: 'Accuracy over confidence', text: 'If Alipur AI cannot verify something from an approved source, it says so instead of guessing.' },
  { icon: 'book', title: 'Sources you can open', text: 'Answers carry numbered citations. Tap one to see the source, who published it and the passage used.' },
  { icon: 'languages', title: 'Your language', text: 'Ask and read in English, Kannada, Urdu or Roman Urdu — switch any time.' },
] as const

export const chatSuggestions: Record<string, string[]> = {
  en: ['Tell me about Alipur', 'How do I get to Alipur from Bengaluru?', 'What is the meaning of Ashura?', 'Explain how to fill a bank form'],
  kn: ['ಅಲೀಪುರದ ಬಗ್ಗೆ ತಿಳಿಸಿ', 'ಬೆಂಗಳೂರಿನಿಂದ ಅಲೀಪುರಕ್ಕೆ ಹೇಗೆ ಹೋಗುವುದು?', 'ಆಶೂರಾ ಎಂದರೇನು?', 'ಬ್ಯಾಂಕ್ ಫಾರ್ಮ್ ಹೇಗೆ ತುಂಬುವುದು?'],
  ur: ['علی پور کے بارے میں بتائیں', 'بنگلورو سے علی پور کیسے پہنچیں؟', 'عاشورا کا کیا مطلب ہے؟', 'بینک فارم کیسے بھرتے ہیں؟'],
  'roman-ur': ['Alipur ke baare mein bataiye', 'Bengaluru se Alipur kaise pahunchein?', 'Ashura ka kya matlab hai?', 'Bank form kaise bharte hain?'],
}

export type FeedbackReasonKey = 'incorrect_information' | 'missing_information' | 'wrong_language' | 'citation_problem'

type UiStrings = {
  placeholder: string
  send: string
  newChat: string
  history: string
  sources: string
  stop: string
  retry: string
  thinking: string
  emptyTitle: string
  emptyText: string
  guideText: string
  notFatwa: string
  general: string
  limitedEvidence: string
  insufficientEvidence: string
  machineTranslated: string
  marjaTranslationWarning: string
  marjaLabel: string
  officialSource: string
  reviewedSource: string
  liveSource: string
  googleSearchSource: string
  googleGeneralNote: string
  translatedSource: string
  updatedLabel: string
  helpful: string
  notHelpful: string
  reportProblem: string
  feedbackThanks: string
  feedbackTitle: string
  feedbackPlaceholder: string
  sendFeedback: string
  cancel: string
  reasons: Record<FeedbackReasonKey, string>
}

export const ui: Record<string, UiStrings> = {
  en: {
    placeholder: 'Ask Alipur AI…',
    send: 'Send',
    newChat: 'New conversation',
    history: 'Conversations on this device',
    sources: 'Sources',
    stop: 'Stop',
    retry: 'Try again',
    thinking: 'Checking approved sources…',
    emptyTitle: 'What would you like to know?',
    emptyText: 'Ask in your own words. Answers show their sources.',
    guideText: 'Choose your language at the top. Local Alipur facts and religious questions cite verified sources.',
    notFatwa: 'Information from approved sources — not a fatwa. For a personal ruling, ask your Marja’s office or a qualified scholar.',
    general: 'General answer — no approved source was used.',
    limitedEvidence: 'Limited evidence was found — please check the sources below carefully.',
    insufficientEvidence: 'No approved source confirmed this specific detail yet.',
    machineTranslated: 'Translated summary from a source in another language.',
    marjaTranslationWarning: 'Translated explanation — not an official Marja-issued translation. Check the original citation if exact wording matters.',
    marjaLabel: 'Marja only',
    officialSource: 'Official source',
    reviewedSource: 'Educational / reviewed source',
    liveSource: 'Live verified',
    googleSearchSource: 'Google Search reference',
    googleGeneralNote: 'Answered by Google AI because no approved ABD"I source covered this query.',
    translatedSource: 'Translated from',
    updatedLabel: 'Date',
    helpful: 'Helpful',
    notHelpful: 'Not helpful',
    reportProblem: 'Report issue',
    feedbackThanks: 'Thank you — feedback shared for admin review.',
    feedbackTitle: 'What went wrong with this answer?',
    feedbackPlaceholder: 'Optional short note (no phone numbers or emails needed)…',
    sendFeedback: 'Send feedback',
    cancel: 'Cancel',
    reasons: {
      incorrect_information: 'Incorrect info',
      missing_information: 'Missing info',
      wrong_language: 'Wrong language',
      citation_problem: 'Citation issue',
    },
  },
  // Kannada, Urdu and Roman Urdu UI strings should be reviewed by native speakers before launch.
  kn: {
    placeholder: 'ಅಲೀಪುರ್ AI ಯನ್ನು ಕೇಳಿ…',
    send: 'ಕಳುಹಿಸಿ',
    newChat: 'ಹೊಸ ಸಂಭಾಷಣೆ',
    history: 'ಈ ಸಾಧನದ ಸಂಭಾಷಣೆಗಳು',
    sources: 'ಮೂಲಗಳು',
    stop: 'ನಿಲ್ಲಿಸಿ',
    retry: 'ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ',
    thinking: 'ಅನುಮೋದಿತ ಮೂಲಗಳನ್ನು ಪರಿಶೀಲಿಸಲಾಗುತ್ತಿದೆ…',
    emptyTitle: 'ನೀವು ಏನು ತಿಳಿಯಲು ಬಯಸುತ್ತೀರಿ?',
    emptyText: 'ನಿಮ್ಮ ಸ್ವಂತ ಮಾತುಗಳಲ್ಲಿ ಕೇಳಿ. ಉತ್ತರಗಳು ತಮ್ಮ ಮೂಲಗಳನ್ನು ತೋರಿಸುತ್ತವೆ.',
    guideText: 'ಮೇಲೆ ನಿಮ್ಮ ಭಾಷೆಯನ್ನು ಆಯ್ಕೆಮಾಡಿ. ಸ್ಥಳೀಯ ಮತ್ತು ಧಾರ್ಮಿಕ ಉತ್ತರಗಳು ಮೂಲಗಳನ್ನು ತೋರಿಸುತ್ತವೆ.',
    notFatwa: 'ಅನುಮೋದಿತ ಮೂಲಗಳ ಮಾಹಿತಿ — ಇದು ಫತ್ವಾ ಅಲ್ಲ. ವೈಯಕ್ತಿಕ ತೀರ್ಪಿಗಾಗಿ ನಿಮ್ಮ ಮರ್ಜಾ ಕಚೇರಿ ಅಥವಾ ಅರ್ಹ ವಿದ್ವಾಂಸರನ್ನು ಕೇಳಿ.',
    general: 'ಸಾಮಾನ್ಯ ಉತ್ತರ — ಅನುಮೋದಿತ ಮೂಲವನ್ನು ಬಳಸಿಲ್ಲ.',
    limitedEvidence: 'ಸೀಮಿತ ಪುರಾವೆ ಮಾತ್ರ ಲಭ್ಯವಿದೆ — ದಯವಿಟ್ಟು ಕೆಳಗಿನ ಮೂಲಗಳನ್ನು ಪರಿಶೀಲಿಸಿ.',
    insufficientEvidence: 'ಈ ಮಾಹಿತಿಯನ್ನು ದೃಢೀಕರಿಸುವ ಅನುಮೋದಿತ ಮೂಲ ಇನ್ನೂ ಲಭ್ಯವಿಲ್ಲ.',
    machineTranslated: 'ಬೇರೆ ಭಾಷೆಯ ಮೂಲದಿಂದ ಅನುವಾದಿತ ಸಾರಾಂಶ.',
    marjaTranslationWarning: 'ಅನುವಾದಿತ ವಿವರಣೆ — ಇದು ಮರ್ಜಾ ಕಚೇರಿಯ ಅಧಿಕೃತ ಅನುವಾದವಲ್ಲ.',
    marjaLabel: 'ಒಬ್ಬ ಮರ್ಜಾ ಮಾತ್ರ',
    officialSource: 'ಅಧಿಕೃತ ಮೂಲ',
    reviewedSource: 'ಪರಿಶೀಲಿಸಿದ ಶೈಕ್ಷಣಿಕ ಮೂಲ',
    liveSource: 'ನೇರ ಪರಿಶೀಲನೆ',
    googleSearchSource: 'Google ಹುಡುಕಾಟ ಮೂಲ',
    googleGeneralNote: 'ಅನುಮೋದಿತ ABD"I ಮೂಲದಲ್ಲಿ ಈ ಮಾಹಿತಿ ಇಲ್ಲದ ಕಾರಣ Google AI ಉತ್ತರಿಸಿದೆ.',
    translatedSource: 'ಮೂಲ ಭಾಷೆ:',
    updatedLabel: 'ದಿನಾಂಕ',
    helpful: 'ಉಪಯುಕ್ತ',
    notHelpful: 'ಉಪಯುಕ್ತವಲ್ಲ',
    reportProblem: 'ಸಮಸ್ಯೆ ತಿಳಿಸಿ',
    feedbackThanks: 'ಧನ್ಯವಾದಗಳು — ನಿಮ್ಮ ಪ್ರತಿಕ್ರಿಯೆ ಪರಿಶೀಲನೆಗೆ ಕಳುಹಿಸಲಾಗಿದೆ.',
    feedbackTitle: 'ಈ ಉತ್ತರದಲ್ಲಿ ಏನು ಸಮಸ್ಯೆಯಿದೆ?',
    feedbackPlaceholder: 'ಐಚ್ಛಿಕ ಚಿಕ್ಕ ಟಿಪ್ಪಣಿ (ಫೋನ್ ಅಥವಾ ಇಮೇಲ್ ಬೇಡ)…',
    sendFeedback: 'ಪ್ರತಿಕ್ರಿಯೆ ಕಳುಹಿಸಿ',
    cancel: 'ರದ್ದುಮಾಡಿ',
    reasons: {
      incorrect_information: 'ತಪ್ಪು ಮಾಹಿತಿ',
      missing_information: 'ಮಾಹಿತಿ ಕೊರತೆ',
      wrong_language: 'ತಪ್ಪು ಭಾಷೆ',
      citation_problem: 'ಮೂಲ/ಉಲ್ಲೇಖ ಸಮಸ್ಯೆ',
    },
  },
  ur: {
    placeholder: 'علی پور اے آئی سے پوچھیں…',
    send: 'بھیجیں',
    newChat: 'نئی گفتگو',
    history: 'اس ڈیوائس پر گفتگو',
    sources: 'ماخذ',
    stop: 'روکیں',
    retry: 'دوبارہ کوشش کریں',
    thinking: 'منظور شدہ ماخذ دیکھے جا رہے ہیں…',
    emptyTitle: 'آپ کیا جاننا چاہتے ہیں؟',
    emptyText: 'اپنے الفاظ میں پوچھیں۔ جوابات اپنے ماخذ دکھاتے ہیں۔',
    guideText: 'اوپر سے اپنی زبان منتخب کریں۔ مقامی اور دینی جوابات اپنے ماخذ کے ساتھ آتے ہیں۔',
    notFatwa: 'منظور شدہ ماخذ سے معلومات — یہ فتویٰ نہیں ہے۔ ذاتی حکم کے لیے اپنے مرجع کے دفتر یا کسی مستند عالم سے پوچھیں۔',
    general: 'عمومی جواب — کوئی منظور شدہ ماخذ استعمال نہیں ہوا۔',
    limitedEvidence: 'محدود شواہد ملے ہیں — براہِ کرم نیچے دیے گئے ماخذ ضرور دیکھیں۔',
    insufficientEvidence: 'اس بات کی تصدیق کے لیے ابھی کوئی منظور شدہ ماخذ موجود نہیں۔',
    machineTranslated: 'دوسری زبان کے ماخذ سے ترجمہ شدہ خلاصہ۔',
    marjaTranslationWarning: 'یہ خودکار ترجمہ یا خلاصہ ہے — مرجع کے دفتر کا سرکاری ترجمہ نہیں۔',
    marjaLabel: 'صرف ایک مرجع',
    officialSource: 'سرکاری / مستند ماخذ',
    reviewedSource: 'تعلیمی / منظور شدہ ماخذ',
    liveSource: 'براہِ راست تصدیق شدہ',
    googleSearchSource: 'گوگل سرچ حوالہ',
    googleGeneralNote: 'منظور شدہ ABD"I ماخذ میں یہ تفصیل نہ ہونے پر گوگل اے آئی سے جواب دیا گیا ہے۔',
    translatedSource: 'اصل زبان:',
    updatedLabel: 'تاریخ',
    helpful: 'مفید',
    notHelpful: 'مفید نہیں',
    reportProblem: 'مسئلہ بتائیں',
    feedbackThanks: 'شکریہ — آپ کی رائے ایڈمن کے جائزے کے لیے محفوظ ہو گئی ہے۔',
    feedbackTitle: 'اس جواب میں کیا مسئلہ تھا؟',
    feedbackPlaceholder: 'اختیاری مختصر وضاحت (فون یا ای میل نہ لکھیں)…',
    sendFeedback: 'رائے بھیجیں',
    cancel: 'منسوخ کریں',
    reasons: {
      incorrect_information: 'غلط معلومات',
      missing_information: 'نامکمل معلومات',
      wrong_language: 'غلط زبان',
      citation_problem: 'حوالہ / ماخذ کا مسئلہ',
    },
  },
  'roman-ur': {
    placeholder: 'Alipur AI se poochiye…',
    send: 'Bhejein',
    newChat: 'Nayi guftagu',
    history: 'Is device par guftagu',
    sources: 'Mawakhiz',
    stop: 'Rokein',
    retry: 'Dobara koshish karein',
    thinking: 'Manzoor-shuda mawakhiz dekhe ja rahe hain…',
    emptyTitle: 'Aap kya jaanna chahte hain?',
    emptyText: 'Apne alfaaz mein poochiye. Jawab apne mawakhiz dikhate hain.',
    guideText: 'Upar se apni zubaan chunein. Maqami aur deeni jawabaat mawakhiz ke sath aate hain.',
    notFatwa: 'Manzoor-shuda mawakhiz se maloomat — yeh fatwa nahin hai. Zaati hukm ke liye apne Marja ke daftar ya kisi mustanad aalim se poochiye.',
    general: 'Umumi jawab — koi manzoor-shuda mawakhiz istemal nahin hua.',
    limitedEvidence: 'Mehdood shawahid mile hain — neeche diye gaye mawakhiz zaroor check karein.',
    insufficientEvidence: 'Is baat ki tasdeeq ke liye abhi koi manzoor-shuda makhaz mojood nahin hai.',
    machineTranslated: 'Doosri zubaan ke makhaz se tarjuma kiya gaya khulasa.',
    marjaTranslationWarning: 'Yeh tarjuma AI se tayyar hua hai — Marja ke daftar ka sarkari tarjuma nahin hai.',
    marjaLabel: 'Sirf ek Marja',
    officialSource: 'Sarkari / Mustanad makhaz',
    reviewedSource: 'Taleemi / Reviewed makhaz',
    liveSource: 'Live tasdeeq-shuda',
    googleSearchSource: 'Google Search hawala',
    googleGeneralNote: 'Manzoor-shuda ABD"I makhaz mein yeh tafseel na hone par Google AI ne jawab diya hai.',
    translatedSource: 'Asal zubaan:',
    updatedLabel: 'Tareekh',
    helpful: 'Mufeed',
    notHelpful: 'Mufeed nahin',
    reportProblem: 'Masla batayein',
    feedbackThanks: 'Shukriya — aapki rai admin review ke liye bhej di gayi hai.',
    feedbackTitle: 'Is jawab mein kya masla tha?',
    feedbackPlaceholder: 'Chhota note likh sakte hain (phone ya email na likhein)…',
    sendFeedback: 'Rai bhejein',
    cancel: 'Cancel',
    reasons: {
      incorrect_information: 'Galat maloomat',
      missing_information: 'Adhoori maloomat',
      wrong_language: 'Galat zubaan',
      citation_problem: 'Hawala / source masla',
    },
  },
}
