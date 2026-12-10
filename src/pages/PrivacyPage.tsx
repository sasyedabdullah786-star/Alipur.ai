import { PageHero } from '../components/PageHero'
import { PageLayout } from '../components/PageLayout'
import { Link } from '../lib/router'

export default function PrivacyPage() {
  return (
    <PageLayout title="Privacy — Alipur AI">
      <PageHero eyebrow="Privacy" title="What happens to your questions." />
      <section className="section"><div className="container container-narrow prose">
        <h2>Asking questions</h2>
        <p>No account is needed. When you send a question, it (with up to six recent messages for context) goes to our server, which searches approved sources and sends the question and those excerpts to Google’s Gemini service to write the answer. Our server does not store question text in its logs.</p>
        <h2>On your device</h2>
        <p>Your conversations, language, theme and motion preferences are kept in your browser’s storage on this device. They are not uploaded. You can delete them in <Link className="text-link" to="/settings">Settings</Link>.</p>
        <h2>Accounts</h2>
        <p>If you sign in, Firebase Authentication handles your email or Google sign-in. Accounts are used for administration tools only.</p>
        <h2>Please don’t share</h2>
        <p>Avoid putting passwords, ID numbers or other private details into the chat.</p>
        <p className="cite">This is a plain-language summary of how the product is built, not legal advice. A formal policy should be reviewed before wider launch.</p>
      </div></section>
    </PageLayout>
  )
}
