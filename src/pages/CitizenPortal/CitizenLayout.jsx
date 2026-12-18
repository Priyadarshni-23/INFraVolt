import { useState } from 'react'
import { Link, NavLink } from 'react-router-dom'
import { FilePlus2, Menu, ShieldAlert, X } from 'lucide-react'
import CitizenAssistant from './CitizenAssistant.jsx'
import './CitizenPortal.css'

const navItems = [
  { to: '/citizen', label: 'Home', end: true },
  { to: '/citizen/about', label: 'About' },
  { to: '/citizen/help', label: 'Help Us' },
  { to: '/citizen/track', label: 'Track Complaint' },
]

export default function CitizenLayout({ children }) {
  const [mobileOpen, setMobileOpen] = useState(false)

  return (
    <div className="citizen-portal">
      <header className="cp-header">
        <div className="cp-header__inner">
          <Link className="cp-brand" to="/citizen" aria-label="INFraVolt Citizen Portal Home">
            <img
              src="/infravolt-logo.png"
              alt="INFraVolt"
              className="cp-brand__logo"
            />
            <span className="cp-brand__badge">Citizen Portal</span>
          </Link>

          <nav className="cp-nav" aria-label="Citizen Portal Navigation">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `cp-nav__link${isActive ? ' is-active' : ''}`}
              >
                {item.label}
              </NavLink>
            ))}
            <Link className="cp-nav__cta" to="/citizen/report">
              <FilePlus2 size={16} />
              Report a Complaint
            </Link>
          </nav>

          <button
            type="button"
            className="cp-mobile-toggle"
            aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((prev) => !prev)}
          >
            {mobileOpen ? <X size={20} /> : <Menu size={20} />}
          </button>
        </div>

        {mobileOpen && (
          <nav className="cp-mobile-menu" aria-label="Citizen Mobile Navigation">
            {navItems.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `cp-nav__link${isActive ? ' is-active' : ''}`}
                onClick={() => setMobileOpen(false)}
              >
                {item.label}
              </NavLink>
            ))}
            <Link
              className="cp-nav__cta"
              to="/citizen/report"
              onClick={() => setMobileOpen(false)}
            >
              <FilePlus2 size={16} />
              Report a Complaint
            </Link>
          </nav>
        )}
      </header>

      <main className="cp-main">{children}</main>

      <footer className="cp-footer">
        <div className="cp-container">
          <div className="cp-footer__grid">
            <div>
              <img src="/infravolt-logo.png" alt="INFraVolt" className="cp-footer__logo" />
              <p style={{ margin: '0 0 12px', fontSize: '14px', color: '#d5e0d4', maxWidth: '420px' }}>
                INFraVolt Citizen Complaint Portal enables residents to report visible electricity
                infrastructure hazards without creating an account. Every report is reviewed by the
                Super Admin before reaching the Electricity Department.
              </p>
              <p style={{ margin: 0, fontSize: '13px', color: '#f3d7a4', display: 'flex', gap: '8px', alignItems: 'center' }}>
                <ShieldAlert size={15} />
                For immediate electrical emergencies, keep a safe distance and contact local emergency services.
              </p>
            </div>

            <div>
              <h3>Citizen Portal</h3>
              <div className="cp-footer__links">
                <Link to="/citizen">Home</Link>
                <Link to="/citizen/about">About INFraVolt</Link>
                <Link to="/citizen/help">Help Us</Link>
                <Link to="/citizen/report">Report a Complaint</Link>
                <Link to="/citizen/track">Track Complaint</Link>
              </div>
            </div>

            <div>
              <h3>Support Contact</h3>
              <div className="cp-footer__links">
                <a href="mailto:helloinfravolt@gmail.com">helloinfravolt@gmail.com</a>
                <a href="tel:+917539514865">+91 7539514865</a>
                <span>Office address: Not yet published</span>
              </div>
            </div>
          </div>

          <div className="cp-footer__bottom">
            <span>© 2026 INFraVolt Citizen Portal. No account or login required.</span>
            <span>Reports verified prior to Electricity Department dispatch.</span>
          </div>
        </div>
      </footer>

      <CitizenAssistant />
    </div>
  )
}
