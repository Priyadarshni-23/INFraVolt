import { Link } from 'react-router-dom'
import {
  Camera,
  HelpCircle,
  Mail,
  MapPin,
  Phone,
  Search,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react'
import CitizenLayout from './CitizenLayout.jsx'

const faqs = [
  {
    q: 'Do I need to create an account or log in to submit a complaint?',
    a: 'No. The INFraVolt Citizen Portal is completely open to the public without registration or sign-in. You can submit a complaint and track its status directly using your reference number and contact verification.',
  },
  {
    q: 'What should I do if I deny location permission or GPS is inaccurate?',
    a: 'You can enter the street, area, city, district, state, postal code, and coordinates manually, or click directly on the interactive map (or drag the pin) to place the marker at the exact spot.',
  },
  {
    q: 'Why does my complaint go to the Super Admin before the Electricity Department?',
    a: 'All citizen submissions are reviewed by the Super Admin first to verify the description, location, and supporting photographs. Only approved complaints are forwarded to the responsible Electricity Department.',
  },
  {
    q: 'How do I check my complaint status later?',
    a: 'Save the unique Complaint Reference Number shown after submission (for example, IVC-2026-8K4M2P). Open Track Complaint and enter both the reference number and your registered contact number or email address.',
  },
  {
    q: 'Are my personal details or photographs visible to other members of the public?',
    a: 'No. Citizen contact details, full addresses, internal admin notes, and uploaded photographs are restricted to authorized platform staff. Public tracking only displays safe status updates when verified with your matching contact detail.',
  },
]

export default function CitizenHelpPage() {
  return (
    <CitizenLayout>
      <section className="cp-page-banner">
        <div className="cp-container">
          <p className="cp-eyebrow">HELP US &amp; CITIZEN GUIDE</p>
          <h1>Support, reporting guidance, and contact information.</h1>
          <p className="cp-page-banner__lead">
            Follow these guidelines to submit accurate electricity infrastructure complaints, attach
            helpful photographs safely, and track verification progress.
          </p>
        </div>
      </section>

      <section className="cp-section">
        <div className="cp-container">
          <div className="cp-grid cp-grid--3" style={{ marginBottom: '28px' }}>
            <article className="cp-card">
              <div className="cp-card__icon"><Mail size={20} /></div>
              <h3>Contact Email</h3>
              <p>
                <a href="mailto:helloinfravolt@gmail.com" style={{ color: 'var(--cp-forest)', fontWeight: 600 }}>
                  helloinfravolt@gmail.com
                </a>
              </p>
              <p style={{ marginTop: '8px', fontSize: '13.5px' }}>
                For general inquiries regarding the INFraVolt platform and citizen reporting.
              </p>
            </article>

            <article className="cp-card">
              <div className="cp-card__icon"><Phone size={20} /></div>
              <h3>Contact Number</h3>
              <p>
                <a href="tel:+917539514865" style={{ color: 'var(--cp-forest)', fontWeight: 600 }}>
                  +91 7539514865
                </a>
              </p>
              <p style={{ marginTop: '8px', fontSize: '13.5px' }}>
                Official INFraVolt contact line listed on the platform.
              </p>
            </article>

            <article className="cp-card">
              <div className="cp-card__icon"><MapPin size={20} /></div>
              <h3>Office Address</h3>
              <p style={{ fontWeight: 600, color: 'var(--cp-text)' }}>
                Information to be provided
              </p>
              <p style={{ marginTop: '8px', fontSize: '13.5px' }}>
                A physical office address is not yet published in the INFraVolt platform records and
                will be added once confirmed by platform administration.
              </p>
            </article>
          </div>

          <div className="cp-alert cp-alert--warning" style={{ marginBottom: '32px' }}>
            <ShieldAlert size={20} style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong>Safety first:</strong> Never approach, touch, or attempt to move downed poles,
              exposed conductors, or damaged distribution boxes. Stay at a safe distance while taking
              photographs and call local emergency services for active electrical hazards.
            </div>
          </div>

          <div className="cp-grid cp-grid--2">
            <article className="cp-card">
              <div className="cp-card__icon"><HelpCircle size={20} /></div>
              <h3>Instructions for reporting problems</h3>
              <ul style={{ margin: '10px 0 0', paddingLeft: '18px', color: 'var(--cp-muted)', display: 'grid', gap: '8px' }}>
                <li>Open the <Link to="/citizen/report" style={{ color: 'var(--cp-forest)', fontWeight: 600 }}>Report a Complaint</Link> page.</li>
                <li>Provide your full name, active phone number, and valid email address so we can verify tracking later.</li>
                <li>Select the category that best matches the problem and write a concise title and clear description.</li>
                <li>Record the date and time when you noticed the issue.</li>
                <li>Copy and safely store the Complaint Reference Number generated after submission.</li>
              </ul>
            </article>

            <article className="cp-card">
              <div className="cp-card__icon"><MapPin size={20} /></div>
              <h3>Providing accurate complaint locations</h3>
              <ul style={{ margin: '10px 0 0', paddingLeft: '18px', color: 'var(--cp-muted)', display: 'grid', gap: '8px' }}>
                <li>Click <strong>Use Current Location</strong> when you are safely near the site to retrieve GPS coordinates and auto-populate address fields.</li>
                <li>Review auto-filled street, area, city, district, state, and postal code fields and correct anything incomplete.</li>
                <li>Click anywhere on the map or drag the pin to fine-tune the exact pole, transformer, or cable location.</li>
                <li>If GPS permission is denied, enter the address fields and coordinates manually or click the location on the map.</li>
              </ul>
            </article>

            <article className="cp-card">
              <div className="cp-card__icon"><Camera size={20} /></div>
              <h3>Map layers &amp; reference images</h3>
              <ul style={{ margin: '10px 0 0', paddingLeft: '18px', color: 'var(--cp-muted)', display: 'grid', gap: '8px' }}>
                <li>Switch between <strong>Map</strong> (OpenStreetMap) and <strong>Satellite</strong> view to confirm the exact location without losing your pin.</li>
                <li>When you choose a complaint category, INFraVolt automatically shows an <strong>illustrative reference image</strong> so you can confirm you selected the right issue type.</li>
                <li>Reference images are illustrative guides only—never approach live or damaged electrical equipment to take photos.</li>
              </ul>
            </article>

            <article className="cp-card">
              <div className="cp-card__icon"><ShieldCheck size={20} /></div>
              <h3>Verification &amp; complaint tracking</h3>
              <ul style={{ margin: '10px 0 0', paddingLeft: '18px', color: 'var(--cp-muted)', display: 'grid', gap: '8px' }}>
                <li><strong>Verification:</strong> The Super Admin inspects every submitted complaint before approving and forwarding it to the Electricity Department.</li>
                <li><strong>Tracking:</strong> Visit <Link to="/citizen/track" style={{ color: 'var(--cp-forest)', fontWeight: 600 }}>Track Complaint</Link> with your Reference Number and either your registered phone number or email address.</li>
                <li><strong>Visibility:</strong> You will see the current status, public remarks, department assignment progress, and resolution status.</li>
              </ul>
            </article>
          </div>
        </div>
      </section>

      <section className="cp-section cp-section--white">
        <div className="cp-container">
          <div className="cp-section-head">
            <p className="cp-eyebrow">FREQUENTLY ASKED QUESTIONS</p>
            <h2>Common questions from citizens</h2>
          </div>

          <div className="cp-card">
            {faqs.map((item) => (
              <details className="cp-faq-item" key={item.q}>
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            ))}
          </div>

          <div style={{ marginTop: '24px', display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
            <Link className="cp-btn cp-btn--primary" to="/citizen/report">Report a Complaint</Link>
            <Link className="cp-btn cp-btn--secondary" to="/citizen/track">
              <Search size={16} /> Track Complaint
            </Link>
          </div>
        </div>
      </section>
    </CitizenLayout>
  )
}
