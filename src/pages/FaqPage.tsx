import { PageHero } from '../components/PageHero'
import { PageLayout } from '../components/PageLayout'
import { Link } from '../lib/router'

const faqs: Array<[string, string]> = [
  ['Is Alipur AI an official or government service?', 'No. It is an independent community project and is not endorsed by any government body, religious office or institution.'],
  ['Can I treat an answer as a fatwa?', 'No. Answers are information drawn from approved sources. For a personal ruling, ask your Marja’s office or a qualified scholar.'],
  ['Why does it ask which Marja I follow?', 'Rulings can differ between Marjas. Alipur AI answers for one Marja at a time and never blends them.'],
  ['What happens when it has no source?', 'It says so. General answers are labelled “General answer — no approved source was used.” Please verify important details yourself.'],
  ['Are my conversations stored?', 'They are saved on your own device so you can return to them. Your question is sent to the server and to the AI service to produce an answer. See the privacy page.'],
  ['Which languages work?', 'You can ask in English, Kannada, Urdu or Roman Urdu. Non-English interface text is still awaiting native-speaker review, so tell us about any mistakes.'],
  ['How do I report a wrong answer?', 'Message us on the contact page with the question, the answer and, if you can, a reliable source.'],
]
export default function FaqPage() {
  return (
    <PageLayout title="FAQ — Alipur AI">
      <PageHero eyebrow="Questions" title="Straight answers." />
      <section className="section"><div className="container container-narrow">
        <div className="faq">{faqs.map(([q, a]) => <details key={q}><summary>{q}</summary><p>{a}</p></details>)}</div>
        <p className="cite" style={{ marginTop: 20 }}>More: <Link className="text-link" to="/privacy">Privacy</Link> · <Link className="text-link" to="/contact">Contact</Link></p>
      </div></section>
    </PageLayout>
  )
}
