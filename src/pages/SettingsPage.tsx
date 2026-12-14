import { useEffect, useState } from 'react'
import { Icon } from '../components/Icon'
import { PageHero } from '../components/PageHero'
import { PageLayout } from '../components/PageLayout'
import { useAuth } from '../lib/AuthContext'
import { chatStore, useChats } from '../lib/chatStore'
import { useT } from '../lib/i18n'
import { useLanguagePref, useMotionPref, useTheme, type Language, type MotionPref, type Theme } from '../lib/prefs'
import { Link } from '../lib/router'
import { isAdminUser } from '../lib/siteAccess'

export default function SettingsPage() {
  const { theme, setTheme } = useTheme()
  const { pref, setPref } = useMotionPref()
  const { language, setLanguage } = useLanguagePref()
  const { user, logout } = useAuth()
  const chats = useChats()
  const t = useT()
  const [confirm, setConfirm] = useState(false)
  const [admin, setAdmin] = useState(false)
  useEffect(() => {
    setAdmin(false)
    if (user) void isAdminUser(user).then(setAdmin)
  }, [user])
  return (
    <PageLayout title={`${t('My profile')} — Alipur AI`}>
      <PageHero eyebrow={t('My profile')} title={t('Make it yours.')} />
      <section className="section"><div className="container container-narrow settings">
        <div className="field"><label htmlFor="s-lang">{t('Language')}</label>
          <select id="s-lang" className="select" value={language} onChange={(e) => setLanguage(e.target.value as Language)}>
            <option value="en">English</option><option value="kn">ಕನ್ನಡ (Kannada)</option><option value="ur">اردو (Urdu)</option><option value="roman-ur">Roman Urdu</option></select></div>
        <div className="field"><label htmlFor="s-theme">{t('Appearance')}</label>
          <select id="s-theme" className="select" value={theme} onChange={(e) => setTheme(e.target.value as Theme)}><option value="system">{t('Match my device')}</option><option value="light">{t('Light')}</option><option value="dark">{t('Dark')}</option></select></div>
        <div className="field"><label htmlFor="s-motion">{t('Motion')}</label>
          <select id="s-motion" className="select" value={pref} onChange={(e) => setPref(e.target.value as MotionPref)}><option value="auto">{t('Automatic (follows your device)')}</option><option value="reduced">{t('Reduced — no scroll animation')}</option></select></div>
        <div className="field"><span className="field-label">{t('Conversations on this device')}</span>
          <small>{chats.length} {t('saved. They never leave this device.')}</small>
          {confirm ? (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-danger" onClick={() => { chatStore.clear(); setConfirm(false) }}><Icon name="trash" size={16} /> {t('Delete all')}</button>
              <button type="button" className="btn" onClick={() => setConfirm(false)}>{t('Cancel')}</button>
            </div>
          ) : <button type="button" className="btn" style={{ justifySelf: 'start' }} disabled={!chats.length} onClick={() => setConfirm(true)}>{t('Clear history…')}</button>}
        </div>
        <div className="field"><span className="field-label">{t('Account')}</span>
          {user ? <><small>{user.email}</small><div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}><button type="button" className="btn" onClick={() => void logout()}>{t('Sign out')}</button>{admin && <Link to="/admin" className="btn">Admin panel</Link>}{admin && <Link to="/admin/access" className="btn">Site access (admin)</Link>}</div></> : <Link to="/auth" className="btn" style={{ justifySelf: 'start' }}>{t('Sign In')}</Link>}
        </div>
      </div></section>
    </PageLayout>
  )
}
