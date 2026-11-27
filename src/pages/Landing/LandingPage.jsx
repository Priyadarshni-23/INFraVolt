import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Banknote,
  Cable,
  Check,
  ChevronRight,
  ClipboardCheck,
  Compass,
  Layers3,
  Map,
  MapPin,
  Menu,
  Network,
  ShieldCheck,
  Trees,
  X,
  Zap,
} from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import ThemeToggle from '../../components/common/ThemeToggle.jsx'
import './LandingPage.css'

const navigation = [
  ['About', 'about'],
  ['Solutions', 'solutions'],
  ['How it works', 'workflow'],
  ['Technology', 'analysis'],
]

const solutionCards = [
  {
    icon: Cable,
    title: 'Underground cables',
    description:
      'Explore underground cable options against utility conflicts, soil, groundwater, flooding and construction conditions.',
    number: '01',
  },
  {
    icon: Network,
    title: 'Aerial bunched cables',
    description:
      'Assess ABC systems as an alternative for overhead distribution routes and local operating conditions.',
    number: '02',
  },
  {
    icon: Trees,
    title: 'Covered conductors',
    description:
      'Consider covered conductors where tree interference and other exposure risks need careful review.',
    number: '03',
  },
  {
    icon: ShieldCheck,
    title: 'Stronger overhead networks',
    description:
      'Review pole condition, foundations and network strengthening requirements street by street.',
    number: '04',
  },
  {
    icon: Zap,
    title: 'Transformers & upgrades',
    description:
      'Identify potential distribution-capacity constraints and transformer improvement needs.',
    number: '05',
  },
]

const workflowSteps = [
  {
    number: '01',
    title: 'Survey',
    description:
      'Capture street conditions, infrastructure details, photographs and location information in the field.',
    icon: MapPin,
  },
  {
    number: '02',
    title: 'Analyse',
    description:
      'Bring condition records and environmental risk factors together for a clearer view of each street.',
    icon: Activity,
  },
  {
    number: '03',
    title: 'Validate',
    description:
      'Qualified engineers review survey information and assess technical feasibility before decisions are made.',
    icon: ClipboardCheck,
  },
  {
    number: '04',
    title: 'Plan',
    description:
      'Compare suitable options, review preliminary costs and prioritise projects with greater clarity.',
    icon: Compass,
  },
]

const analysisFeatures = [
  {
    icon: Activity,
    eyebrow: '01 / RISK ASSESSMENT',
    title: 'See the factors that shape risk.',
    description:
      'Bring cyclone exposure, flooding, tree interference, asset condition and outage history into one street-level view.',
    visual: 'risk',
  },
  {
    icon: Compass,
    eyebrow: '02 / FEASIBILITY',
    title: 'Understand what is practical.',
    description:
      'Review underground utilities, soil, groundwater, road conditions, construction requirements and engineering considerations.',
    visual: 'feasibility',
  },
  {
    icon: Banknote,
    eyebrow: '03 / COST ESTIMATION',
    title: 'Compare costs with context.',
    description:
      'Organise preliminary material, labour, civil work, restoration and maintenance estimates for review.',
    visual: 'cost',
  },
]

const capabilityCards = [
  {
    icon: Layers3,
    title: 'Infrastructure Intelligence',
    description:
      'Understand street-level infrastructure, asset locations, existing conditions and distribution network information.',
    visual: 'network',
  },
  {
    icon: ShieldCheck,
    title: 'Risk Assessment',
    description:
      'Identify potential risks associated with cyclones, strong winds, flooding, damaged poles, tree interference and frequent power outages.',
    visual: 'risk',
  },
  {
    icon: Compass,
    title: 'Feasibility and Solution Analysis',
    description:
      'Evaluate underground cables, Aerial Bunched Cables, covered conductors and other infrastructure upgrades based on actual site conditions.',
    visual: 'feasibility',
  },
  {
    icon: Banknote,
    title: 'Cost and Priority Planning',
    description:
      'Compare preliminary project costs, evaluate alternatives and help electricity departments prioritise infrastructure improvements.',
    visual: 'cost',
  },
]

const advantages = [
  ['Centralised information', 'Keep infrastructure records and survey details connected.'],
  ['Street-level visibility', 'Understand where risks and infrastructure needs are concentrated.'],
  ['Solution comparison', 'Review multiple infrastructure approaches side by side.'],
  ['Engineering review', 'Include qualified technical validation in the planning process.'],
  ['Preliminary cost insight', 'Organise early cost considerations before project approval.'],
  ['Evidence-led priorities', 'Use consistent information to support project sequencing.'],
]

const revealVariants = {
  hidden: { opacity: 0, y: 22 },
  visible: { opacity: 1, y: 0 },
}

function Reveal({ children, className = '', delay = 0 }) {
  const reduceMotion = useReducedMotion()

  return (
    <motion.div
      className={className}
      initial={reduceMotion ? false : 'hidden'}
      whileInView="visible"
      viewport={{ once: true, amount: 0.15 }}
      variants={revealVariants}
      transition={{ duration: reduceMotion ? 0 : 0.58, delay, ease: [0.2, 0.7, 0.2, 1] }}
    >
      {children}
    </motion.div>
  )
}

function BrandMark({ inverse = false }) {
  return (
    <Link className={`brand${inverse ? ' brand--inverse' : ''}`} to="/#home" aria-label="INFraVolt home">
      <img
        src="/infravolt-logo.png"
        alt="INFraVolt — Intelligent Infrastructure"
        className={`brand-logo-img${inverse ? ' brand-logo-img--inverse' : ''}`}
      />
    </Link>
  )
}

function SectionHeading({ eyebrow, title, description, align = 'left' }) {
  return (
    <div className={`section-heading section-heading--${align}`}>
      {eyebrow && <p className="eyebrow">{eyebrow}</p>}
      <h2>{title}</h2>
      {description && <p className="section-heading__description">{description}</p>}
    </div>
  )
}

function Navbar() {
  const [menuOpen, setMenuOpen] = useState(false)
  const [scrolled, setScrolled] = useState(false)
  const reduceMotion = useReducedMotion()

  useEffect(() => {
    const updateScrollState = () => setScrolled(window.scrollY > 24)
    updateScrollState()
    window.addEventListener('scroll', updateScrollState, { passive: true })
    return () => window.removeEventListener('scroll', updateScrollState)
  }, [])

  const closeMenu = () => setMenuOpen(false)
  const navigateTo = (event, target) => {
    event.preventDefault()
    closeMenu()
    window.setTimeout(() => {
      window.history.pushState(null, '', `#${target}`)
      document.getElementById(target)?.scrollIntoView({
        behavior: reduceMotion ? 'auto' : 'smooth',
      })
    }, 240)
  }

  return (
    <header className={`site-header${scrolled ? ' site-header--scrolled' : ''}`}>
      <div className="site-header__inner">
        <BrandMark />
        <nav className="desktop-nav" aria-label="Main navigation">
          {navigation.map(([label, target]) => (
            <a key={target} href={`#${target}`}>
              {label}
            </a>
          ))}
        </nav>
        <div className="site-header__actions">
          <Link className="login-link" to="/login">
            Log in <ArrowUpRight size={14} strokeWidth={1.8} />
          </Link>
          <Link className="button button--small button--green" to="/register">
            Get started <ArrowRight size={15} strokeWidth={1.8} />
          </Link>
          <ThemeToggle />
          <button
            className="menu-toggle"
            type="button"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((isOpen) => !isOpen)}
          >
            {menuOpen ? <X size={21} /> : <Menu size={21} />}
          </button>
        </div>
      </div>
      <AnimatePresence>
        {menuOpen && (
          <motion.nav
            className="mobile-nav"
            aria-label="Mobile navigation"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.22 }}
          >
            {navigation.map(([label, target]) => (
              <a key={target} href={`#${target}`} onClick={(event) => navigateTo(event, target)}>
                {label} <ChevronRight size={17} />
              </a>
            ))}
            <Link to="/login" onClick={closeMenu}>
              Log in <ArrowUpRight size={16} />
            </Link>
            <Link to="/register" onClick={closeMenu}>
              Get started <ArrowRight size={16} />
            </Link>
          </motion.nav>
        )}
      </AnimatePresence>
    </header>
  )
}

function HeroArtwork() {
  return (
    <div className="hero-art" aria-label="Illustration of mapped electricity infrastructure">
      <div className="hero-art__topline">
        <span><span className="status-dot" /> NETWORK OVERVIEW</span>
        <span>ILLUSTRATIVE PLANNING VIEW</span>
      </div>
      <div className="hero-art__map">
        <svg viewBox="0 0 680 430" role="img" aria-labelledby="hero-map-title">
          <title id="hero-map-title">A mapped electricity distribution network</title>
          <defs>
            <pattern id="map-grid" width="42" height="42" patternUnits="userSpaceOnUse">
              <path d="M42 0H0V42" fill="none" stroke="#d7ddd2" strokeWidth="1" />
            </pattern>
            <linearGradient id="map-wash" x1="0" x2="1" y1="0" y2="1">
              <stop offset="0" stopColor="#edf0e8" />
              <stop offset="1" stopColor="#e4e9df" />
            </linearGradient>
          </defs>
          <rect width="680" height="430" fill="url(#map-wash)" />
          <rect width="680" height="430" fill="url(#map-grid)" opacity=".8" />
          <path d="M-20 326 130 243l95 26 103-106 102 29 104-117 166-17" fill="none" stroke="#fff" strokeWidth="30" />
          <path d="M-20 326 130 243l95 26 103-106 102 29 104-117 166-17" fill="none" stroke="#c7cec4" strokeWidth="1.5" strokeDasharray="5 7" />
          <path d="m37 110 128 46 58 86 103 20 57 70 87 27 82 59" fill="none" stroke="#fff" strokeWidth="18" />
          <path d="m37 110 128 46 58 86 103 20 57 70 87 27 82 59" fill="none" stroke="#c7cec4" strokeWidth="1.5" />
          <path d="m84 367 102-63 81-10 65-48 103 5 66-48 94-17" fill="none" stroke="#567765" strokeWidth="3" strokeDasharray="8 8" />
          <path d="m84 367 102-63 81-10 65-48 103 5 66-48 94-17" fill="none" stroke="#567765" strokeWidth="1" />
          <path d="m116 113 20-10 20 10v23l-20 11-20-11v-23Zm352 72 20-10 20 10v23l-20 11-20-11v-23Zm-205 134 20-10 20 10v23l-20 11-20-11v-23Z" fill="#fff" stroke="#42634f" strokeWidth="2" />
          <circle cx="136" cy="122" r="4" fill="#c77d5a" />
          <circle cx="472" cy="195" r="4" fill="#c77d5a" />
          <circle cx="256" cy="257" r="4" fill="#c77d5a" />
          <g fill="#73857a" fontFamily="Inter, sans-serif" fontSize="10" letterSpacing="1.4">
            <text x="50" y="80">NETWORK SECTOR</text>
            <text x="450" y="345">DISTRIBUTION CORRIDOR</text>
            <text x="285" y="116">ASSESSMENT AREA</text>
          </g>
        </svg>
        <div className="map-control map-control--top">
          <span className="map-control__pin"><MapPin size={14} /></span>
          <span><b>Street-level view</b><small>Infrastructure layers</small></span>
        </div>
        <div className="map-control map-control--bottom">
          <span className="map-control__line" />
          <span><b>Distribution route</b><small>Planning layer selected</small></span>
          <ArrowUpRight size={16} />
        </div>
        <div className="map-legend"><span /> Surveyed route</div>
      </div>
      <div className="hero-art__footer">
        <div><span className="hero-art__icon"><Layers3 size={16} /></span><span><b>Infrastructure layers</b><small>Assets · risk · survey</small></span></div>
        <span className="hero-art__scale">SCHEMATIC VIEW</span>
      </div>
    </div>
  )
}

function Hero() {
  const reduceMotion = useReducedMotion()

  return (
    <section className="hero-section" id="home">
      <div className="hero-section__inner">
        <motion.div
          className="hero-copy"
          initial={reduceMotion ? false : { opacity: 0, y: 18 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.7, ease: [0.2, 0.7, 0.2, 1] }}
        >
          <p className="hero-kicker"><span /> SMART ELECTRICITY INFRASTRUCTURE PLANNING</p>
          <h1>Building smarter <em>electricity</em> infrastructure.</h1>
          <p className="hero-description">
            Analyse infrastructure risks, evaluate engineering feasibility and make smarter electricity network planning decisions with one intelligent platform.
          </p>
          <div className="hero-actions">
            <a className="button button--green" href="#solutions">
              Explore platform <ArrowRight size={16} />
            </a>
            <a className="text-link" href="#workflow">
              Discover how it works <span><ArrowDown size={15} /></span>
            </a>
          </div>
          <div className="hero-proof">
            <span className="hero-proof__icon"><Check size={13} /></span>
            <span>Planning support, grounded in field information and engineering review.</span>
          </div>
        </motion.div>
        <Reveal className="hero-visual" delay={0.12}>
          <HeroArtwork />
        </Reveal>
      </div>
      <div className="hero-meta" aria-label="Platform capabilities">
        <span>BUILT FOR ELECTRICITY DEPARTMENTS</span>
        <div><span><MapPin size={14} /> STREET-LEVEL CONTEXT</span><span><ShieldCheck size={14} /> ENGINEER-REVIEWED</span><span><Activity size={14} /> DATA-INFORMED PLANNING</span></div>
      </div>
    </section>
  )
}

function About() {
  return (
    <section className="about-section section-pad" id="about">
      <div className="about-layout content-width">
        <Reveal className="about-visual">
          <div className="about-visual__grid" aria-hidden="true" />
          <div className="about-visual__label"><span className="status-dot" /> CONNECTED NETWORK VIEW</div>
          <svg className="about-visual__diagram" viewBox="0 0 520 420" role="img" aria-label="Illustrative network map with connected infrastructure points">
            <path d="M52 302 133 244l72 22 74-102 75 28 75-91" />
            <path d="m93 94 74 52 38 71 82-6 69 92 64 7" />
            <path d="m52 302 79 41 92-26 76 41 113-20" />
            <circle cx="133" cy="244" r="8" /><circle cx="279" cy="164" r="8" /><circle cx="354" cy="192" r="8" /><circle cx="429" cy="101" r="8" /><circle cx="287" cy="211" r="8" /><circle cx="356" cy="303" r="8" />
          </svg>
          <div className="about-visual__note"><span><Map size={16} /></span><div><b>One connected view</b><small>Street data meets network context</small></div></div>
          <span className="about-visual__coordinate">SCHEMATIC NETWORK · NOT LIVE DATA</span>
        </Reveal>
        <Reveal className="about-copy" delay={0.08}>
          <p className="eyebrow">ABOUT INFRAVOLT</p>
          <h2>Make infrastructure planning <em>more intelligent.</em></h2>
          <p className="about-copy__lead">
            INFraVolt brings infrastructure information, field surveys, risk assessment and engineering feasibility into one connected planning platform.
          </p>
          <p className="about-copy__body">
            Planning a reliable electricity network means weighing asset condition, environmental exposure, construction feasibility, technical requirements and budget constraints. INFraVolt helps teams bring these factors together so they can compare options and plan with a clearer picture.
          </p>
          <div className="about-checklist">
            <span><Check size={15} /> Field information and network context</span>
            <span><Check size={15} /> Risk and feasibility considerations</span>
            <span><Check size={15} /> Human-led engineering validation</span>
          </div>
          <a className="text-link text-link--dark" href="#solutions">Explore infrastructure solutions <ArrowRight size={15} /></a>
        </Reveal>
      </div>
    </section>
  )
}

function Solutions() {
  return (
    <section className="solutions-section section-pad" id="solutions">
      <div className="content-width">
        <Reveal>
          <SectionHeading
            eyebrow="INFRASTRUCTURE SOLUTIONS"
            title={<>One platform. <em>Multiple solutions.</em></>}
            description="Explore practical infrastructure approaches with the conditions, risks and engineering requirements in view."
          />
        </Reveal>
        <div className="solution-grid">
          {solutionCards.map(({ icon: Icon, title, description, number }, index) => (
            <Reveal key={title} delay={index * 0.055} className="solution-reveal">
              <article className="solution-card">
                <div className="solution-card__top"><span className="solution-card__icon"><Icon size={20} strokeWidth={1.6} /></span><span>{number}</span></div>
                <h3>{title}</h3>
                <p>{description}</p>
                <a href="#workflow" aria-label={`Learn about ${title}`}><ArrowUpRight size={17} /></a>
              </article>
            </Reveal>
          ))}
        </div>
        <p className="solutions-note"><ShieldCheck size={15} /> Options are planning considerations and require qualified engineering assessment.</p>
      </div>
    </section>
  )
}

function Workflow() {
  return (
    <section className="workflow-section section-pad" id="workflow">
      <div className="content-width">
        <Reveal>
          <SectionHeading
            eyebrow="OUR WORKFLOW"
            title={<>From street-level data to <em>smarter planning.</em></>}
            description="A clear path from field observations to decisions—keeping the right people involved at every step."
          />
        </Reveal>
        <div className="workflow-track">
          {workflowSteps.map(({ number, title, description, icon: Icon }, index) => (
            <Reveal className="workflow-reveal" key={title} delay={index * 0.07}>
              <article className="workflow-step">
                <div className="workflow-step__top"><span className="workflow-step__number">{number}</span><span className="workflow-step__icon"><Icon size={19} strokeWidth={1.6} /></span></div>
                <h3>{title}</h3>
                <p>{description}</p>
                {index < workflowSteps.length - 1 && <span className="workflow-step__connector"><ArrowRight size={15} /></span>}
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

function AnalysisVisual({ type }) {
  if (type === 'network') {
    return (
      <div className="analysis-visual network-visual" aria-hidden="true">
        <svg viewBox="0 0 360 180">
          <path d="M22 135 83 99l53 17 58-67 55 18 70-41" />
          <path d="m43 35 61 36 34 46 58-4 49 37 74-11" />
          <path d="m23 152 77-37 60 15 48-31 70 11 56-23" />
          <circle cx="83" cy="99" r="7" />
          <circle cx="194" cy="49" r="7" />
          <circle cx="249" cy="67" r="7" />
          <circle cx="136" cy="117" r="6" />
          <circle cx="245" cy="136" r="6" />
          <circle cx="319" cy="41" r="6" />
        </svg>
        <div className="network-visual__legend"><span><i /> Asset locations</span><span><i /> Network links</span></div>
      </div>
    )
  }
  if (type === 'risk') {
    return (
      <div className="analysis-visual risk-visual" aria-hidden="true">
        <div className="risk-visual__map"><span /><span /><span /><i /><i /><i /><b>HIGHER EXPOSURE</b></div>
        <div className="risk-visual__legend"><span><i className="risk-low" /> Lower</span><span><i className="risk-mid" /> Moderate</span><span><i className="risk-high" /> Higher</span></div>
      </div>
    )
  }
  if (type === 'feasibility') {
    return (
      <div className="analysis-visual feasibility-visual" aria-hidden="true">
        <div className="feasibility-visual__road"><span className="road-center" /></div>
        <div className="utility-line utility-line--a" /><div className="utility-line utility-line--b" />
        <span className="utility-tag utility-tag--a"><i /> WATER MAIN</span>
        <span className="utility-tag utility-tag--b"><i /> EXISTING CABLE</span>
        <span className="feasibility-visual__pin"><MapPin size={17} /></span>
      </div>
    )
  }
  return (
    <div className="analysis-visual cost-visual" aria-hidden="true">
      <div className="cost-visual__heading"><span>PRELIMINARY COST VIEW</span><span>BY OPTION</span></div>
      <div className="cost-row"><span>Underground</span><i><b style={{ width: '76%' }} /></i><strong>High</strong></div>
      <div className="cost-row"><span>ABC system</span><i><b style={{ width: '49%' }} /></i><strong>Mid</strong></div>
      <div className="cost-row"><span>Covered line</span><i><b style={{ width: '34%' }} /></i><strong>Low</strong></div>
      <div className="cost-visual__foot"><span><Banknote size={14} /> Costs depend on local scope</span><ArrowUpRight size={15} /></div>
    </div>
  )
}

function Analysis() {
  return (
    <section className="analysis-section section-pad" id="analysis">
      <div className="content-width">
        <Reveal>
          <SectionHeading
            eyebrow="INTELLIGENT ANALYSIS"
            title={<>Understand risks before <em>decisions.</em></>}
            description="A shared foundation for evaluating what is happening, what may be feasible and what requires a closer look."
          />
        </Reveal>
        <div className="analysis-grid">
          {analysisFeatures.map(({ icon: Icon, eyebrow, title, description, visual }, index) => (
            <Reveal className="analysis-reveal" key={eyebrow} delay={index * 0.07}>
              <article className="analysis-card">
                <AnalysisVisual type={visual} />
                <div className="analysis-card__content">
                  <p className="eyebrow">{eyebrow}</p>
                  <h3><Icon size={17} strokeWidth={1.7} />{title}</h3>
                  <p>{description}</p>
                </div>
              </article>
            </Reveal>
          ))}
        </div>
        <p className="analysis-caveat"><span>NOTE</span> Outputs and estimates depend on available data and must be validated by qualified electrical engineers.</p>
      </div>
    </section>
  )
}

function Capabilities() {
  return (
    <section className="capabilities-section section-pad" id="capabilities">
      <div className="content-width">
        <Reveal>
          <SectionHeading
            eyebrow="PLANNING CAPABILITIES"
            title="From Infrastructure Data to Smarter Decisions."
            description="Transform street-level infrastructure information into informed, reliable and cost-conscious electricity planning decisions."
          />
        </Reveal>
        <div className="capability-grid">
          {capabilityCards.map(({ icon: Icon, title, description, visual }, index) => (
            <Reveal key={title} delay={index * 0.065}>
              <article className="capability-card">
                <AnalysisVisual type={visual} />
                <div className="capability-card__content">
                  <p className="eyebrow">CAPABILITY 0{index + 1}</p>
                  <h3><Icon size={17} strokeWidth={1.7} />{title}</h3>
                  <p>{description}</p>
                </div>
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

function Advantages() {
  return (
    <section className="advantages-section section-pad" id="advantages">
      <div className="content-width advantages-layout">
        <Reveal className="advantages-intro">
          <p className="eyebrow">A CLEARER VIEW OF THE NETWORK</p>
          <h2>Better visibility.<br /><em>Better planning.</em></h2>
          <p>Connect operational information with structured assessment to help teams make more considered infrastructure plans.</p>
          <a className="text-link text-link--dark" href="#call-to-action">See what INFraVolt can do <ArrowRight size={15} /></a>
        </Reveal>
        <div className="advantage-list">
          {advantages.map(([title, description], index) => (
            <Reveal key={title} delay={index * 0.04}>
              <article className="advantage-item">
                <span className="advantage-item__number">0{index + 1}</span>
                <div><h3>{title}</h3><p>{description}</p></div>
                <ArrowUpRight size={17} />
              </article>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  )
}

function CallToAction() {
  return (
    <section className="cta-section" id="call-to-action">
      <div className="cta-section__pattern" aria-hidden="true">
        <svg viewBox="0 0 680 360"><path d="M0 280 150 180l97 34 104-97 103 27 111-99 115 24" /><path d="M44 344 180 260l89 18 98-71 93 23 105-62 115 8" /><circle cx="351" cy="117" r="7" /><circle cx="555" cy="45" r="7" /></svg>
      </div>
      <Reveal className="cta-section__inner">
        <p className="eyebrow eyebrow--light">PLAN WITH GREATER CLARITY</p>
        <h2>Make the next infrastructure decision <em>with confidence.</em></h2>
        <p>Bring field information, engineering assessment and planning decisions together with INFraVolt.</p>
        <div className="cta-actions">
          <a className="button button--ivory" href="#solutions">Explore INFraVolt <ArrowRight size={16} /></a>
          <a className="cta-text-link" href="#capabilities">Explore capabilities <ArrowUpRight size={15} /></a>
        </div>
        <span className="cta-disclaimer"><ShieldCheck size={14} /> Built to support planning—not replace qualified engineering judgement.</span>
      </Reveal>
    </section>
  )
}

function Footer() {
  return (
    <footer className="site-footer" id="site-footer">
      <div className="content-width">
        <div className="footer-main">
          <div className="footer-brand">
            <BrandMark inverse />
            <p>Intelligent planning for reliable power infrastructure. A connected view of the information behind better network decisions.</p>
            <span className="footer-brand__tagline">INTELLIGENT PLANNING FOR RELIABLE POWER INFRASTRUCTURE.</span>
          </div>
          <div className="footer-column">
            <h3>Platform</h3>
            <a href="#about">About INFraVolt</a>
            <a href="#workflow">How It Works</a>
            <a href="#analysis">Technology</a>
            <a href="#capabilities">Capabilities</a>
          </div>
          <div className="footer-column footer-column--contact">
            <h3>Get in Touch</h3>
            <p>Interested in infrastructure planning with INFraVolt?</p>
            <a href="mailto:helloinfravolt@gmail.com">helloinfravolt@gmail.com</a>
            <a href="tel:+917539514865">+91 7539514865</a>
            <a className="footer-contact-link" href="#call-to-action">Contact Us <ArrowUpRight size={14} /></a>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© 2026 INFraVolt. All rights reserved.</span>
          <span>Platform for planning support. Engineering decisions remain with qualified professionals.</span>
          <div><a href="#site-footer">Privacy Policy</a><a href="#site-footer">Terms &amp; Conditions</a></div>
        </div>
      </div>
    </footer>
  )
}

function LandingPage() {
  return (
    <main className="landing-page">
      <Navbar />
      <Hero />
      <About />
      <Solutions />
      <Workflow />
      <Analysis />
      <Capabilities />
      <Advantages />
      <CallToAction />
      <Footer />
    </main>
  )
}

export default LandingPage