import {useState,useEffect} from 'react';
import type { ReactNode } from 'react';
import './landing.css';

export type PortalEntry = 'patient' | 'reception' | 'admin';
type Props = { brand: ReactNode; onSignIn: (portal?: PortalEntry) => void; onRegister: () => void };
type Symbol = 'calendar' | 'person' | 'doctor' | 'bell' | 'shield' | 'desk' | 'arrow' | 'check';

function Icon({ name, size = 24 }: { name: Symbol; size?: number }) {
  const paths: Record<Symbol, ReactNode> = {
    calendar: <><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h2m4 0h2m-8 3h2"/></>,
    person: <><circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></>,
    doctor: <><path d="M5 3v6a5 5 0 0 0 10 0V3M3 3h4m6 0h4m-7 11v2a5 5 0 0 0 10 0v-3"/><circle cx="20" cy="10" r="3"/></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0v4c0 3-3 4-3 5h18c0-1-3-2-3-5zM10 21h4"/></>,
    shield: <><path d="M12 2 21 6v6c0 5-5 8-9 10-4-2-9-5-9-10V6z"/><path d="m8 12 3 3 5-6"/></>,
    desk: <><rect x="3" y="3" width="18" height="13" rx="2"/><path d="M12 16v5m-5 0h10m-11-9h3l2-4 3 4h4"/></>,
    arrow: <path d="M4 12h15m-6-6 6 6-6 6"/>,
    check: <path d="m5 12 4 4L19 6"/>,
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>;
}

const features: { icon: Symbol; title: string; description: string }[] = [
  { icon: 'person', title: 'Patient profiles', description: 'Register once, manage your personal details and help reception find your record.' },
  { icon: 'doctor', title: 'Find a doctor', description: 'Browse the doctor directory and check published appointment availability.' },
  { icon: 'calendar', title: 'Appointment requests', description: 'Choose an available time and track your request from submission to decision.' },
  { icon: 'bell', title: 'Stay informed', description: 'See appointment updates and review your appointment history in your portal.' },
];
const steps = [
  { title: 'Create your account', description: 'Register as a patient or sign in to your existing account.' },
  { title: 'Choose a doctor and time', description: 'Browse doctors and request an available appointment slot.' },
  { title: 'Follow your appointment', description: 'Check the decision and appointment updates in your portal.' },
];
const roles: { icon: Symbol; role: PortalEntry; label: string; text: string }[] = [
  { icon: 'person', role: 'patient', label: 'Patient portal', text: 'Find a doctor, request an appointment and manage your profile.' },
  { icon: 'desk', role: 'reception', label: 'Reception portal', text: 'Register patients, find records and coordinate appointments.' },
  { icon: 'shield', role: 'admin', label: 'Admin portal', text: 'Manage doctors, review requests and monitor hospital activity.' },
];

export function Landing({ brand, onSignIn, onRegister }: Props) {
  const [menuOpen,setMenuOpen]=useState(false);
  useEffect(()=>{if(!menuOpen)return;const close=(e:KeyboardEvent)=>{if(e.key==='Escape'){setMenuOpen(false);document.getElementById('landing-menu-toggle')?.focus();}};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close)},[menuOpen]);
  return <div className="th-landing" id="top">
    <a className="th-skip" href="#main-content">Skip to content</a>
    <header className="th-header">
      <nav className={'th-container th-nav'+(menuOpen?' menu-open':'')} aria-label="Main navigation">
        <a className="brand-home th-brand" href="#top" aria-label="TenaHub home">{brand}</a>
        <button className="mobile-menu-toggle" id="landing-menu-toggle" type="button" aria-label={menuOpen?'Close navigation':'Open navigation'} aria-expanded={menuOpen} aria-controls="landing-menu" onClick={()=>setMenuOpen(v=>!v)}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">{menuOpen?<path d="m6 6 12 12M18 6 6 18"/>:<path d="M4 6h16M4 12h16M4 18h16"/>}</svg></button>
        <div className="th-nav-links" id="landing-menu" onClick={()=>setMenuOpen(false)}>
          {roles.map(r=><button key={r.role} type="button" className="th-nav-portal" onClick={()=>onSignIn(r.role)}>{r.label}</button>)}
        </div>
        <div className="th-nav-actions">
          
          <button className="th-button th-small" onClick={onRegister}>Register as patient</button>
        </div>
      </nav>
    </header>
    <main id="main-content">
      <section className="th-hero" aria-labelledby="landing-title">
        <div className="th-container th-hero-grid">
          <div className="th-hero-copy">
            
            <h1 id="landing-title">Your hospital appointments, <em>made simpler.</em></h1>
            <p>Find available doctors, request visits and keep track of your appointments. Hospital staff can manage patient records and appointment requests from their own workspace.</p>
            <div className="th-actions">
              <button className="th-button" onClick={onRegister}>Create patient account <Icon name="arrow" size={19}/></button>
              <a className="th-inline-link" href="#portals">Choose your portal <Icon name="arrow" size={18}/></a>
            </div>

          </div>
          <div className="th-hero-art">
            <div className="th-image-shell">
              <div className="th-care-scene" role="img" aria-label="Sculptural blue appointment calendar with a stethoscope and medical cross">
  <div className="th-plinth"/><div className="th-calendar"><div className="th-calendar-top"><i/><i/></div><div className="th-calendar-grid">{Array.from({length:12},(_,i)=><span key={i} className={i===6?'chosen':''}>{i===6?<Icon name="check" size={22}/>:null}</span>)}</div></div>
  <svg className="th-stethoscope" viewBox="0 0 260 210" fill="none" aria-hidden="true"><path d="M42 23v42c0 42 75 42 75 0V23M79 96v36c0 61 118 61 118 0v-19" stroke="#203d69" strokeWidth="15" strokeLinecap="round"/><path d="M42 23v42c0 42 75 42 75 0V23M79 96v36c0 61 118 61 118 0v-19" stroke="#779bd1" strokeWidth="7" strokeLinecap="round"/><path d="M42 23h12m51 0h12" stroke="#eaf2ff" strokeWidth="18" strokeLinecap="round"/><circle cx="197" cy="104" r="23" fill="#c5d7ef" stroke="#587cad" strokeWidth="7"/><circle cx="197" cy="104" r="13" fill="#f4f8ff"/></svg>
  <div className="th-med-cross"><span>+</span></div>
</div>
            </div>
          </div>
        </div>
      </section>
      <section id="portals" className="th-portal-section">
        <div className="th-container">
          <div className="th-portal-heading"><h2>Choose your portal</h2><p>Use your existing patient or staff account.</p></div>
          <div className="th-roles">{roles.map(r => <button type="button" className="th-role" key={r.role} onClick={()=>onSignIn(r.role)}>
            <span className="th-icon-tile"><Icon name={r.icon} size={25}/></span>
            <span className="th-role-info"><strong>{r.label}</strong><span>{r.text}</span></span>
            <Icon name="arrow" size={20}/>
          </button>)}</div>
        </div>
      </section>
      <section id="features" className="th-section">
        <div className="th-container">
          <div className="th-section-heading"><h2>Services</h2></div>
          <div className="th-features">
            {features.map(f => <article className="th-feature" key={f.title}><span className="th-icon-tile"><Icon name={f.icon} size={27}/></span><h3>{f.title}</h3><p>{f.description}</p></article>)}
          </div>
        </div>
      </section>
      <section id="how-it-works" className="th-workflow th-section">
        <div className="th-container th-workflow-grid">
          <div className="th-workflow-visual" aria-hidden="true">
            <div className="th-preview">
              <div className="th-preview-head"><span className="th-icon-tile"><Icon name="calendar" size={21}/></span><div><strong>Appointment journey</strong><small>Illustrative workflow</small></div></div>
              <div className="th-preview-body">
                <div className="th-preview-line"><span className="th-mini-check"><Icon name="check" size={17}/></span><div><strong>Patient account</strong><small>Profile created</small></div></div>
                <div className="th-preview-line"><span className="th-mini-check"><Icon name="check" size={17}/></span><div><strong>Appointment request</strong><small>Doctor and time selected</small></div></div>
                <div className="th-preview-line"><span className="th-mini-wait"><Icon name="calendar" size={17}/></span><div><strong>Hospital review</strong><small>Awaiting a decision</small></div><span className="th-pending">Pending</span></div>
                <div className="th-preview-note"><Icon name="bell" size={17}/> Check your portal for updates.</div>
              </div>
            </div>
          </div>
          <div><h2>How to request an appointment</h2>
            <ol className="th-steps">{steps.map((step, i) => <li key={step.title}><span>{i+1}</span><div><h3>{step.title}</h3><p>{step.description}</p></div></li>)}</ol>
            <button className="th-button" onClick={onRegister}>Get started <Icon name="arrow" size={18}/></button>
          </div>
        </div>
      </section>
    </main>
    <footer className="th-footer">
      <div className="th-container">
        <div className="th-footer-grid">
          <div><a href="#top" className="brand-home th-brand" aria-label="TenaHub home">{brand}</a><p>Hospital workflow management system.</p></div>
          <div><h3>Explore</h3><a href="#features">Features</a><a href="#how-it-works">How it works</a><a href="#portals">Portals</a></div>
          <div><h3>Account</h3><button onClick={()=>onSignIn()}>Sign in</button><button onClick={onRegister}>Patient registration</button></div>
        </div>
        <div className="th-footer-bottom"><span>© {new Date().getFullYear()} TenaHub</span></div>
      </div>
    </footer>
  </div>;
}

