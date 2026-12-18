import { Link } from 'react-router-dom'
import {
  Activity,
  Building2,
  ClipboardCheck,
  Compass,
  FilePlus2,
  Layers3,
  Search,
  ShieldCheck,
} from 'lucide-react'
import CitizenLayout from './CitizenLayout.jsx'

export default function CitizenAboutPage() {
  return (
    <CitizenLayout>
      <section className="cp-page-banner">
        <div className="cp-container">
          <p className="cp-eyebrow">ABOUT INFRAVOLT</p>
          <h1>Connecting citizen observations with verified electricity infrastructure planning.</h1>
          <p className="cp-page-banner__lead">
            INFraVolt brings street-level infrastructure information, field observations, risk assessment,
            and engineering review together so electricity departments can make informed, safer network
            decisions.
          </p>
        </div>
      </section>

      <section className="cp-section">
        <div className="cp-container cp-grid cp-grid--2">
          <article className="cp-card">
            <div className="cp-card__icon"><Layers3 size={20} /></div>
            <h3>What INFraVolt is</h3>
            <p>
              INFraVolt is an electricity infrastructure planning and monitoring platform. It organizes
              asset records, field surveys, environmental risk factors (such as flooding, wind exposure,
              and tree interference), technical feasibility assessments, and project cost planning across
              Super Admin, Electricity Department, Engineer, and Field Surveyor portals.
            </p>
          </article>

          <article className="cp-card">
            <div className="cp-card__icon"><Compass size={20} /></div>
            <h3>Purpose in improving electricity infrastructure</h3>
            <p>
              Distribution networks face visible wear, severe weather, pole damage, transformer issues,
              and overhead/underground cable risks. INFraVolt gives planners street-level visibility so
              maintenance, strengthening, and network upgrade options can be evaluated using real site
              conditions rather than fragmented notes.
            </p>
          </article>

          <article className="cp-card">
            <div className="cp-card__icon"><Activity size={20} /></div>
            <h3>Supporting monitoring and planning</h3>
            <p>
              By linking geographic coordinates, street details, asset conditions, and photographic
              evidence into one structured system, INFraVolt helps authorized teams identify priority
              locations, dispatch qualified field inspections, and track work from review through
              resolution.
            </p>
          </article>

          <article className="cp-card">
            <div className="cp-card__icon"><ClipboardCheck size={20} /></div>
            <h3>Why citizen reports are useful</h3>
            <p>
              Residents notice damaged poles, leaning structures, open distribution boxes, exposed wires,
              and localized transformer faults early. Public reporting supplements internal surveys with
              timely, location-tagged observations directly from the neighborhoods served by the grid.
            </p>
          </article>
        </div>
      </section>

      <section className="cp-section cp-section--white">
        <div className="cp-container">
          <div className="cp-section-head">
            <p className="cp-eyebrow">VERIFICATION &amp; ROUTING</p>
            <h2>How citizen reports are verified and sent to the Electricity Department</h2>
            <p>
              INFraVolt follows a strict, auditable review workflow so departments receive accurate,
              verified complaints.
            </p>
          </div>

          <div className="cp-grid cp-grid--3">
            <article className="cp-card cp-card--subtle">
              <div className="cp-card__icon"><FilePlus2 size={20} /></div>
              <h3>1. Submission without login</h3>
              <p>
                Citizens submit a complaint with contact details, category, description, map coordinates,
                and optional supporting photos. No citizen account is created.
              </p>
            </article>

            <article className="cp-card cp-card--subtle">
              <div className="cp-card__icon"><ShieldCheck size={20} /></div>
              <h3>2. Super Admin verification</h3>
              <p>
                Every valid complaint enters the Super Admin review module first. The Super Admin checks
                the description, address, coordinates, photographs, and contact details before approving
                or rejecting the submission with recorded remarks.
              </p>
            </article>

            <article className="cp-card cp-card--subtle">
              <div className="cp-card__icon"><Building2 size={20} /></div>
              <h3>3. Electricity Department action</h3>
              <p>
                Only Super Admin-approved complaints are forwarded to the responsible Electricity
                Department. Pending and rejected complaints never enter the Department queue. Department
                staff update progress and mark resolved complaints, visible on the tracking page.
              </p>
            </article>
          </div>

          <div style={{ marginTop: '28px', display: 'flex', flexWrap: 'wrap', gap: '12px' }}>
            <Link className="cp-btn cp-btn--primary" to="/citizen/report">Report a Complaint</Link>
            <Link className="cp-btn cp-btn--secondary" to="/citizen/track">
              <Search size={16} /> Track Complaint
            </Link>
            <Link className="cp-btn cp-btn--soft" to="/citizen/help">Need Help?</Link>
          </div>
        </div>
      </section>
    </CitizenLayout>
  )
}
