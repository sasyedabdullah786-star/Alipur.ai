import { Component, type ReactNode } from 'react'
import { Icon } from './Icon'

type State = { failed: boolean }

/** Last-resort screen: a render error must never leave a blank page. */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  state: State = { failed: false }
  static getDerivedStateFromError(): State { return { failed: true } }
  componentDidCatch(error: unknown) { console.error('UI error:', error instanceof Error ? error.message : error) }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div className="state-screen" role="alert">
        <div className="state-icon"><Icon name="alert" size={28} /></div>
        <h1>Something went wrong</h1>
        <p>This page could not be shown. Your conversations saved on this device are safe.</p>
        <div className="state-actions">
          <button className="btn btn-primary" onClick={() => window.location.reload()}><Icon name="refresh" size={18} /> Reload the page</button>
          <a className="btn btn-ghost" href="/">Go to home</a>
        </div>
      </div>
    )
  }
}
