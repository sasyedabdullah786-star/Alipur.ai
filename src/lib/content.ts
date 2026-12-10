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

type UiStrings = { placeholder: string; send: string; newChat: string; history: string; sources: string; stop: string; retry: string; thinking: string; emptyTitle: string; emptyText: string; notFatwa: string; general: string }
export const ui: Record<string, UiStrings> = {
  en: { placeholder: 'Ask Alipur AI…', send: 'Send', newChat: 'New conversation', history: 'Conversations on this device', sources: 'Sources', stop: 'Stop', retry: 'Try again', thinking: 'Checking approved sources…', emptyTitle: 'What would you like to know?', emptyText: 'Ask in your own words. Answers show their sources.', notFatwa: 'Information from approved sources — not a fatwa. For a personal ruling, ask your Marja’s office or a qualified scholar.', general: 'General answer — no approved source was used.' },
  // Kannada, Urdu and Roman Urdu UI strings should be reviewed by native speakers before launch.
  kn: { placeholder: 'ಅಲೀಪುರ್ AI ಯನ್ನು ಕೇಳಿ…', send: 'ಕಳುಹಿಸಿ', newChat: 'ಹೊಸ ಸಂಭಾಷಣೆ', history: 'ಈ ಸಾಧನದ ಸಂಭಾಷಣೆಗಳು', sources: 'ಮೂಲಗಳು', stop: 'ನಿಲ್ಲಿಸಿ', retry: 'ಮತ್ತೆ ಪ್ರಯತ್ನಿಸಿ', thinking: 'ಅನುಮೋದಿತ ಮೂಲಗಳನ್ನು ಪರಿಶೀಲಿಸಲಾಗುತ್ತಿದೆ…', emptyTitle: 'ನೀವು ಏನು ತಿಳಿಯಲು ಬಯಸುತ್ತೀರಿ?', emptyText: 'ನಿಮ್ಮ ಸ್ವಂತ ಮಾತುಗಳಲ್ಲಿ ಕೇಳಿ. ಉತ್ತರಗಳು ತಮ್ಮ ಮೂಲಗಳನ್ನು ತೋರಿಸುತ್ತವೆ.', notFatwa: 'ಅನುಮೋದಿತ ಮೂಲಗಳ ಮಾಹಿತಿ — ಇದು ಫತ್ವಾ ಅಲ್ಲ. ವೈಯಕ್ತಿಕ ತೀರ್ಪಿಗಾಗಿ ನಿಮ್ಮ ಮರ್ಜಾ ಕಚೇರಿ ಅಥವಾ ಅರ್ಹ ವಿದ್ವಾಂಸರನ್ನು ಕೇಳಿ.', general: 'ಸಾಮಾನ್ಯ ಉತ್ತರ — ಅನುಮೋದಿತ ಮೂಲವನ್ನು ಬಳಸಿಲ್ಲ.' },
  ur: { placeholder: 'علی پور اے آئی سے پوچھیں…', send: 'بھیجیں', newChat: 'نئی گفتگو', history: 'اس ڈیوائس پر گفتگو', sources: 'ماخذ', stop: 'روکیں', retry: 'دوبارہ کوشش کریں', thinking: 'منظور شدہ ماخذ دیکھے جا رہے ہیں…', emptyTitle: 'آپ کیا جاننا چاہتے ہیں؟', emptyText: 'اپنے الفاظ میں پوچھیں۔ جوابات اپنے ماخذ دکھاتے ہیں۔', notFatwa: 'منظور شدہ ماخذ سے معلومات — یہ فتویٰ نہیں ہے۔ ذاتی حکم کے لیے اپنے مرجع کے دفتر یا کسی مستند عالم سے پوچھیں۔', general: 'عمومی جواب — کوئی منظور شدہ ماخذ استعمال نہیں ہوا۔' },
  'roman-ur': { placeholder: 'Alipur AI se poochiye…', send: 'Bhejein', newChat: 'Nayi guftagu', history: 'Is device par guftagu', sources: 'Mawakhiz', stop: 'Rokein', retry: 'Dobara koshish karein', thinking: 'Manzoor-shuda mawakhiz dekhe ja rahe hain…', emptyTitle: 'Aap kya jaanna chahte hain?', emptyText: 'Apne alfaaz mein poochiye. Jawab apne mawakhiz dikhate hain.', notFatwa: 'Manzoor-shuda mawakhiz se maloomat — yeh fatwa nahin hai. Zaati hukm ke liye apne Marja ke daftar ya kisi mustanad aalim se poochiye.', general: 'Umumi jawab — koi manzoor-shuda mawakhiz istemal nahin hua.' },
}
