import { Link } from 'react-router-dom'
import ThemeToggle from './ThemeToggle.jsx'
import './Auth.css'

function AuthShell({ eyebrow, title, description, children }) {
  return (
    <main className="auth-page">
      <header className="auth-header">
        <Link className="auth-brand" to="/" aria-label="INFraVolt home">
          <img
            src="/infravolt-logo.png"
            alt="INFraVolt — Intelligent Infrastructure"
            className="auth-brand-logo"
          />
        </Link>
        <ThemeToggle />
      </header>
      <section className="auth-card" aria-labelledby="auth-title">
        <p className="auth-eyebrow">{eyebrow}</p>
        <h1 id="auth-title">{title}</h1>
        <p className="auth-description">{description}</p>
        {children}
      </section>
      <p className="auth-footnote">Infrastructure planning support for informed decisions.</p>
    </main>
  )
}

export default AuthShell
