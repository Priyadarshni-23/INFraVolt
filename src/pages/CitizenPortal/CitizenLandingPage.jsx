import { Link } from 'react-router-dom'
import {
  ArrowRight,
  Camera,
  CheckCircle2,
  ClipboardCheck,
  FilePlus2,
  MapPin,
  Search,
  ShieldAlert,
  ShieldCheck,
  Wrench,
} from 'lucide-react'
import CitizenLayout from './CitizenLayout.jsx'

const workflowSteps = [
  {
    number: '1',
    title: 'Citizen submits complaint',
    description: 'Describe the infrastructure issue, mark the location on the map, and attach supporting photos without creating an account.',
    icon: FilePlus2,
  },
  {
    number: '2',
    title: 'Super Admin verifies details',
    description: 'Platform administrators review the description, contact details, coordinates, and photographs to verify the report.',
    icon: ShieldCheck,
  },
  {
    number: '3',
    title: 'Forwarded to Electricity Department',
    description: 'Only approved complaints are forwarded to the responsible Electricity Department for field inspection and action.',
    icon: ClipboardCheck,
  },
  {
    number: '4',
    title: 'Department acts & citizen tracks',
    description: 'Department staff update progress and mark resolved issues. Citizens can check status anytime using their reference number.',
    icon: Wrench,
  },
]

const reportableIssues = [
  'Damaged electric pole',
  'Fallen electric pole',
  'Transformer problem',
  'Exposed electrical wires',
  'Damaged distribution box',
  'Underground cable problem',
  'Other electricity infrastructure issues',
]

export default function CitizenLandingPage() {
  return (
    <CitizenLayout>
      <section className="cp-hero">
        <div className="cp-container cp-hero__grid">
          <div>
            <p className="cp-eyebrow">WELCOME TO THE INFRAVOLT CITIZEN PORTAL</p>
            <h1>Report electricity infrastructure issues directly—no login required.</h1>
            <p className="cp-hero__lead">
              INFraVolt is an electricity infrastructure monitoring and planning platform. This standalone
              citizen portal lets residents report damaged poles, transformer faults, exposed wires, and
              other network hazards directly to the verification team without creating an account.
            </p>
            <div className="cp-hero__actions">
              <Link className="cp-btn cp-btn--primary" to="/citizen/report">
                <FilePlus2 size={18} />
                Report a Complaint
                <ArrowRight size={17} />
              </Link>
              <Link className="cp-btn cp-btn--secondary" to="/citizen/track">
                <Search size={18} />
                Track Complaint
              </Link>
            </div>
            <div className="cp-hero__trust">
              <span><CheckCircle2 size={15} color="#29483b" /> No account or sign-up needed</span>
              <span><MapPin size={15} color="#29483b" /> GPS &amp; map pin autofill</span>
              <span><ShieldCheck size={15} color="#29483b" /> Super Admin verified before dispatch</span>
            </div>
          </div>

          <aside className="cp-hero-card" aria-label="Complaint verification workflow">
            <h2>How your report is processed</h2>
            <div className="cp-workflow-mini">
              {workflowSteps.map((step) => (
                <div className="cp-workflow-mini__step" key={step.number}>
                  <span className="cp-workflow-mini__num">{step.number}</span>
                  <div>
                    <strong>{step.title}</strong>
                    <p>{step.description}</p>
                  </div>
                </div>
              ))}
            </div>
          </aside>
        </div>
      </section>

      <section className="cp-section">
        <div className="cp-container">
          <div className="cp-alert cp-alert--warning" role="note" style={{ marginBottom: '36px' }}>
            <ShieldAlert size={20} style={{ flexShrink: 0, marginTop: '2px' }} />
            <div>
              <strong>Electrical safety reminder:</strong> Never touch or approach fallen poles, sparking
              transformers, or exposed live wires. Keep others away from a safe distance, take photographs
              only from a safe vantage point, and contact local emergency services for immediate danger.
            </div>
          </div>

          <div className="cp-section-head">
            <p className="cp-eyebrow">HOW TO REPORT</p>
            <h2>Submit a clear, actionable report in minutes.</h2>
            <p>
              Providing accurate location coordinates and clear photographs helps the Super Admin verify
              your report quickly and forward it to the right Electricity Department.
            </p>
          </div>

          <div className="cp-grid cp-grid--3">
            <article className="cp-card">
              <div className="cp-card__icon"><ClipboardCheck size={20} /></div>
              <h3>1. Describe the problem</h3>
              <p>
                Enter your contact information, choose the infrastructure category, and describe when and
                what you observed.
              </p>
            </article>
            <article className="cp-card">
              <div className="cp-card__icon"><MapPin size={20} /></div>
              <h3>2. Confirm exact location</h3>
              <p>
                Use the <strong>Use Current Location</strong> button to auto-fill address details from GPS,
                or manually enter the address and adjust the map pin.
              </p>
            </article>
            <article className="cp-card">
              <div className="cp-card__icon"><Camera size={20} /></div>
                <h3>3. Pin location &amp; track progress</h3>
                <p>
                  Verify coordinates on the Map or Satellite view with an automatic category illustration, then save your unique
                  reference number to check progress anytime.
                </p>
            </article>
          </div>
        </div>
      </section>

      <section className="cp-section cp-section--white">
        <div className="cp-container cp-grid cp-grid--2" style={{ alignItems: 'center' }}>
          <div>
            <p className="cp-eyebrow">VERIFICATION &amp; TRANSPARENCY</p>
            <h2 style={{ fontFamily: 'var(--cp-serif)', fontSize: '30px', color: 'var(--cp-forest)', margin: '0 0 12px' }}>
              What happens after you submit a complaint
            </h2>
            <p style={{ color: 'var(--cp-muted)', margin: '0 0 16px' }}>
              Every submission receives a unique reference number and enters the Super Admin verification
              queue with status <strong>Submitted</strong>. The Super Admin reviews the issue details,
              location accuracy, and photographs.
            </p>
            <p style={{ color: 'var(--cp-muted)', margin: '0 0 22px' }}>
              Approved complaints are forwarded to the appropriate Electricity Department, where teams
              update progress to <strong>In Progress</strong> and <strong>Resolved</strong>. If a report
              cannot be approved, a clear rejection reason is made visible on the tracking page.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
              <Link className="cp-btn cp-btn--primary" to="/citizen/report">
                Start a New Report
              </Link>
              <Link className="cp-btn cp-btn--soft" to="/citizen/track">
                Check Existing Status
              </Link>
              <Link className="cp-btn cp-btn--secondary" to="/citizen/about">
                About INFraVolt
              </Link>
            </div>
          </div>

          <div className="cp-card cp-card--subtle">
            <p className="cp-eyebrow">SUPPORTED CATEGORIES</p>
            <h3>Issues you can report</h3>
            <ul style={{ margin: '12px 0 0', paddingLeft: '20px', color: 'var(--cp-text)', display: 'grid', gap: '8px' }}>
              {reportableIssues.map((category) => (
                <li key={category}>{category}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </CitizenLayout>
  )
}
