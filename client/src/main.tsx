import { Landing } from './Landing';
import type { PortalEntry } from './Landing';
import { Appointments } from './Appointments';
import { Dashboard, PortalIcon } from './Dashboard';
import './portal.css';
import './staff.css';
import {DialogProvider,Feedback,useConfirm} from './Dialogs';
import {StaffHome,PatientSearch,AuditHistory,Users} from './Staff';
import { Avatar, PortraitFields } from './Portrait';
import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import './style.css';

type Role = 'patient' | 'reception' | 'admin' | string;
type PatientSummary = { patientId: string; fullName: string; demo?:boolean };
type Patient = PatientSummary & { phone: string; birthDate: string; gender?: string; photo?: string; address?: string; emergencyContact?: string };
type Audit = { actor: string | null; action: string; target: string | null; timestamp: string; outcome: string };
type View = 'landing' | 'home' | 'signup' | 'register' | 'profile' | 'edit' | 'doctors' | 'appointments' | 'notifications' | 'patients' | 'audit' | 'users';

class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function api<T>(path: string, method = 'GET', body?: object): Promise<T> {
  const response = await fetch('/api' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new ApiError(response.status, data?.error ?? 'The service is unavailable. Try again.');
  }
  return data as T;
}

function Field({ label, name, type = 'text', value, placeholder, maxLength, minLength, autoComplete }: {
  label: string; name: string; placeholder?: string; type?: string; value?: string; maxLength?: number;
  minLength?: number; autoComplete?: string;
}) {
  return <label>{label}<input required placeholder={placeholder} name={name} type={type} defaultValue={value}
    maxLength={maxLength} minLength={minLength} autoComplete={autoComplete}
    max={type === 'date' ? new Date().toISOString().slice(0, 10) : undefined} /></label>;
}

function PatientFields({ patient }: { patient?: Patient }) {
  return <>
    <Field name="fullName" label="Full name" value={patient?.fullName} maxLength={120} autoComplete="name" />
    <Field name="phone" label="Phone number" type="tel" value={patient?.phone} maxLength={40} autoComplete="tel" />
    <Field name="birthDate" label="Date of birth" type="date" value={patient?.birthDate} />
  </>;
}

function PasswordField({ signup = false }: { signup?: boolean }) {
  const [visible, setVisible] = useState(false);
  return <div className="password-field">
    <label htmlFor="account-password">Password</label>
    <div>
      <input id="account-password" required name="password" type={visible ? 'text' : 'password'}
        minLength={signup ? 12 : undefined} maxLength={128}
        placeholder={signup ? 'At least 12 characters' : 'Enter your password'}
        autoComplete={signup ? 'new-password' : 'current-password'} />
      <button type="button" aria-label={visible ? 'Hide password' : 'Show password'}
        onClick={() => setVisible(!visible)}>
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M2 12Q12 -4 22 12Q12 28 2 12Z" /><circle cx="12" cy="12" r="3" />
          {visible && <path d="M3 3L21 21" />}
        </svg>
      </button>
    </div>
  </div>;
}

function Table({ headings, children }: { headings: string[]; children: ReactNode }) {
  return <div className="table-wrap"><table><thead><tr>{headings.map(heading =>
    <th key={heading} scope="col">{heading}</th>)}</tr></thead><tbody>{children}</tbody></table></div>;
}

function publicView(): View {
  if (location.hash === '#signin') return 'home';
  if (location.hash === '#signup') return 'signup';
  return 'landing';
}

function accountUrl(view: View) {
  const hash = view === 'signup' ? '#signup' : view === 'home' ? '#signin' : '';
  return location.pathname + location.search + hash;
}

function App() {
  const confirm=useConfirm();
  const [menuOpen,setMenuOpen]=useState(false);
  useEffect(()=>{if(!menuOpen)return;const close=(e:KeyboardEvent)=>{if(e.key==='Escape'){setMenuOpen(false);document.getElementById('workspace-menu-toggle')?.focus();}};window.addEventListener('keydown',close);return()=>window.removeEventListener('keydown',close)},[menuOpen]);
  const [role, setRole] = useState<Role | null>(null);
  const [view, setView] = useState<View>(publicView);
  const [entry, setEntry] = useState<PortalEntry | undefined>();
  const [doctorSpecialty, setDoctorSpecialty] = useState('');
  const [profileDirty, setProfileDirty] = useState(false);
  const [patient, setPatient] = useState<Patient | null>(null);
  const [matches, setMatches] = useState<PatientSummary[] | null>(null);
  const [events, setEvents] = useState<Audit[] | null>(null);
  const [busy, setBusy] = useState(true);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  function clearRecords() {
    setProfileDirty(false);
    setPatient(null);
    setMatches(null);
    setEvents(null);
  }

  useEffect(() => {
    if (role) return;
    function restore() {
      setView(publicView());
      setEntry(undefined);
      setError('');
      setNotice('');
    }
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [role]);

  useEffect(() => {
    if (!role) window.scrollTo(0, 0);
  }, [view, role]);

  async function show(view: View) {
    if (profileDirty && !await confirm('Discard unsaved profile changes?','Discard changes','Discard')) return;
    setMenuOpen(false);
    setProfileDirty(false);
    if (view === 'doctors') setDoctorSpecialty('');
    if (!role && view !== publicView()) history.pushState(null, '', accountUrl(view));
    setView(view);
    setNotice('');
    setError('');
  }

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        clearRecords();
        setRole(null);
        history.replaceState(null, '', accountUrl('home'));
        setView('home');
      }
      setError(cause instanceof Error ? cause.message : 'The request failed.');
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    void run(async () => {
      try {
        const session = await api<{ role: Role }>('/session');
        setRole(session.role);
        setView('home');
      } catch (cause) {
        if (view !== 'landing' && !(cause instanceof ApiError && cause.status === 401)) throw cause;
      }
    });
  }, []);

  useEffect(() => {
    if (role === 'patient') void run(async () => setPatient(await api<Patient>('/me/patient')));

  }, [role]);

  function submit(fn: (values: Record<string, FormDataEntryValue>) => Promise<void>) {
    return (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (event.currentTarget.querySelector('.photo-controls button:disabled')) return;
      const fields = Object.fromEntries(new FormData(event.currentTarget));
      void run(() => fn(fields));
    };
  }

  function openPatient(id: string) {
    void run(async () => {
      setPatient(await api<Patient>('/patients/' + encodeURIComponent(id)));
      setView('profile');
    });
  }

  async function signOut() {
    if (profileDirty && !await confirm('Discard unsaved profile changes and sign out?','Sign out','Discard and sign out')) return;
    setProfileDirty(false);
    void run(async () => {
      await api('/logout', 'POST', {});
      clearRecords();
      setRole(null);
      history.replaceState(null, '', accountUrl('home'));
      setView('home');
      setNotice('You signed out.');
    });
  }

  let title = entry === 'patient' ? 'Patient sign in' : entry === 'reception' ? 'Reception sign in' : entry === 'admin' ? 'Admin sign in' : 'Welcome back';
  let content: ReactNode;

  if (!role && view === 'signup') {
    title = 'Create patient account';
    content = <><p>Already registered at reception? Ask staff for help before creating an account.</p>
      <form key="signup" onSubmit={submit(async fields => {
        await api('/signup', 'POST', fields);
        history.replaceState(null, '', accountUrl('home'));
        setView('home');
        setNotice('Account created. Sign in to view your patient profile.');
      })}>
        <Field name="fullName" label="Full name" placeholder="First and last name" maxLength={120} autoComplete="name" />
        <div className="account-pair">
          <Field name="phone" type="tel" label="Phone number" placeholder="09XX XXX XXX" maxLength={40} autoComplete="tel" />
          <Field name="birthDate" label="Date of birth" type="date" autoComplete="bday" />
        </div>
        <Field name="email" label="Email address" placeholder="you@example.com" type="email" maxLength={254} autoComplete="email" />
        <PasswordField signup />
        <button disabled={busy}>Create account</button>
      </form></>;
  } else if (!role) {
    content = <><p>Sign in with your account credentials. Your account determines which portal you can access.</p>
      <form onSubmit={submit(async fields => {
        const session = await api<{ role: Role }>('/session', 'POST', fields);
        clearRecords();
        setRole(session.role);
        setView('home');
      })}>
        <Field name="email" label="Email address" placeholder="you@example.com" type="email" maxLength={254} autoComplete="username" />
        <PasswordField />
        <button disabled={busy}>Sign in</button>
      </form></>;
  } else if (role === 'patient' && patient && view === 'edit') {
    title = 'Edit profile';
    content = <form className="patient-edit" onChange={()=>setProfileDirty(true)} onSubmit={submit(async fields => {
      const saved = await api<Patient>('/me/patient', 'PATCH', fields);
      setPatient(saved);
      setProfileDirty(false);
      setView('profile');
      setNotice('Profile saved.');
    })}>
      <PortraitFields patient={patient} />
      <Field name="phone" label="Phone number" type="tel" value={patient.phone} maxLength={40} autoComplete="tel" />
      <Field name="fullName" label="Full name" value={patient.fullName} maxLength={120} autoComplete="name" />
      <label>Address <input name="address" maxLength={200} defaultValue={patient.address || ''} autoComplete="street-address" /></label>
      <label>Emergency contact (name and phone) <input name="emergencyContact" maxLength={120} defaultValue={patient.emergencyContact || ''} /></label>
      <div className="protected-fields"><label>Patient ID<input readOnly value={patient.patientId}/></label><label>Date of birth<input readOnly value={patient.birthDate}/></label><p>Contact reception to correct date of birth. Your patient ID cannot be changed.</p></div>
      <div className="actions">
        <button disabled={busy}>Save changes</button>
        <button type="button" className="secondary" disabled={busy} onClick={() => show('profile')}>Cancel</button>
      </div>
    </form>;
  } else if (role === 'reception' && (view === 'register' || (view === 'edit' && patient))) {
    const editing = view === 'edit' && patient !== null;
    title = editing ? 'Edit patient profile' : 'Register a patient';
    content = <><p>{editing ? 'Correct the basic patient details.' : 'Check for an existing patient before creating a record.'}</p>
      <form key={view} onChange={()=>setProfileDirty(true)} onSubmit={submit(async fields => {
        const saved = editing && patient
          ? await api<Patient>('/patients/' + encodeURIComponent(patient.patientId), 'PATCH', fields)
          : await api<Patient>('/patients', 'POST', fields);
        setPatient(saved);
        setProfileDirty(false);
        setMatches(null);
        setView('profile');
        setNotice(editing ? 'Patient profile saved.' : 'Patient registered. Record and audit event saved.');
      })}>
        <PortraitFields patient={editing ? patient ?? undefined : undefined} />
        <PatientFields patient={editing ? patient ?? undefined : undefined} />
        <label>Address (optional)<input name="address" maxLength={200} defaultValue={editing?patient?.address:''}/></label>
        <label>Emergency contact (optional)<input name="emergencyContact" maxLength={120} defaultValue={editing?patient?.emergencyContact:''}/></label>
        <div className="actions"><button disabled={busy}>{editing ? 'Save changes' : 'Save registration'}</button>
          <button type="button" className="secondary" disabled={busy} onClick={() => show(editing ? 'profile' : 'home')}>Cancel</button></div>
      </form></>;
  } else if (role === 'patient' && view === 'home') {
    title = 'Dashboard';
    content = <Dashboard api={api} patient={patient} onNavigate={show} onSpecialty={s=>{setDoctorSpecialty(s); setView('doctors');}} onExpired={()=>{clearRecords();setRole(null);setView('home');setError('Sign in to continue.');}}/>;
  } else if (role && ['doctors','appointments','notifications'].includes(view)) {
    title = view === 'doctors' ? 'Doctor directory' : view === 'appointments' ? 'Appointments' : 'Appointment notifications';
    content = <Appointments key={view + role + (patient?.patientId ?? '')} role={role} api={api} selected={patient} initialSpecialty={doctorSpecialty} view={view as 'doctors' | 'appointments' | 'notifications'} onSessionExpired={() => { clearRecords(); setRole(null); setView('home'); setError('Sign in to continue.'); }} />;
  } else if (role === 'patient' || (role === 'reception' && view === 'profile' && patient)) {
    title = role === 'patient' ? 'Your patient profile' : 'Patient profile';
    content = patient ? <>
      <div className="profile-summary">
        <Avatar {...patient} />
        <h2>{patient.fullName}{patient.demo&&<small className="staff-badge">Demo patient</small>}</h2>
        <button disabled={busy} onClick={() => show('edit')}>Edit profile</button>
      </div>
      <dl className="profile-details">
        <div><dt>Patient ID</dt><dd>{patient.patientId}</dd></div>
        <div><dt>Phone number</dt><dd>{patient.phone}</dd></div>
        <div><dt>Date of birth</dt><dd>{patient.birthDate}</dd></div>
        <div><dt>Gender</dt><dd>{patient.gender || 'Not specified'}</dd></div>
        <div><dt>Address</dt><dd>{patient.address || 'Not provided'}</dd></div>
        <div><dt>Emergency contact</dt><dd>{patient.emergencyContact || 'Not provided'}</dd></div>
      </dl>
      {role === 'reception' && <div className="actions"><button onClick={()=>show('doctors')}>Book appointment</button><button className="secondary" onClick={()=>show('appointments')}>Appointment history</button><button className="secondary" onClick={() => show('patients')}>Back to search</button></div>}
    </> : <p>{busy ? 'Loading profile…' : 'No patient profile is available.'}</p>;
  } else if ((role==='reception'||role==='admin')&&view==='home') {
    title=role==='admin'?'Administration':'Reception workspace';
    content=<StaffHome api={api} role={role} onNavigate={show} onSelect={openPatient}/>;
  } else if(role==='reception'&&view==='patients'){
    title='Patient directory';content=<PatientSearch api={api} onSelect={openPatient} onRegister={()=>show('register')}/>;
  } else if(role==='admin'&&view==='audit'){
    title='Activity log';content=<AuditHistory api={api}/>;
  } else if(role==='admin'&&view==='users'){
    title='User accounts';content=<Users api={api}/>;
  } else {
    title = 'Access denied';
    content = <p>Your account has no Sprint 1 patient or audit permissions.</p>;
  }

  const brand = <span className="brand"><img src="/favicon.svg" alt="" width="36" height="36" />
    <strong>Tena<span>Hub</span></strong></span>;
  const workspace = role === 'reception' ? 'Reception' : role === 'admin' ? 'Administration' : role === 'patient' ? 'Patient portal' : 'Workspace';

  if (!role && view !== 'landing') {
    const signup = view === 'signup';
    return <main className="auth">
      <div className="auth-nav">
        <a href={accountUrl('landing')} onClick={event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          show('landing');
        }}>
          <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M20 12H4m7-7-7 7 7 7" />
          </svg>
          Back to home
        </a>
      </div>
      <div className="auth-card">
        <div className="auth-art"><img src={signup ? "/auth-signup.webp" : "/auth-login.webp"} alt="" /></div>
        <section key={view} aria-labelledby="auth-title">
          <a className="brand-home" href="/">{brand}</a>
          <h1 id="auth-title">{title}</h1>
          {error && <Feedback message={error} error/>}
          {notice && <Feedback message={notice}/>}
          {content}
          <div className="auth-switch">
            {signup ? 'Already have an account?' : 'New patient?'}{' '}
            <button type="button" disabled={busy} onClick={() => {setEntry('patient');void show(signup ? 'home' : 'signup');}}>
              {signup ? 'Sign in' : 'Create patient account'}
            </button>
          </div>
        </section>
      </div>
    </main>;
  }

  if (!role) return <Landing brand={brand} onSignIn={portal => {setEntry(portal);void show('home');}} onRegister={() => {setEntry('patient');void show('signup');}} />;

  return <div className={'workspace-layout' + (role === 'patient' ? ' patient-portal' : ' staff-portal')}>
    <aside className={'workspace-sidebar'+(menuOpen?' menu-open':'')}>
      <div className="sidebar-brand">{brand}<span className="workspace-name">{workspace}</span></div>
      <button type="button" className="mobile-menu-toggle" id="workspace-menu-toggle" aria-label={menuOpen?'Close navigation':'Open navigation'} aria-expanded={menuOpen} aria-controls="workspace-menu" onClick={()=>setMenuOpen(v=>!v)}><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">{menuOpen?<path d="m6 6 12 12M18 6 6 18"/>:<path d="M4 6h16M4 12h16M4 18h16"/>}</svg></button>
      <nav id="workspace-menu" className="sidebar-nav" aria-label="Workspace navigation">
        {(role==='reception'||role==='admin')&&<button className="nav-item" aria-current={view==='home'?'page':undefined} onClick={()=>show('home')}><PortalIcon name="home"/>Overview</button>}
        {role === 'reception' && <>
          <button className="nav-item" aria-current={['patients','profile','edit'].includes(view) ? 'page' : undefined} disabled={busy} onClick={() => show('patients')}><PortalIcon name="profile"/>Patient directory</button>
          <button className="nav-item" aria-current={view === 'register' ? 'page' : undefined} disabled={busy} onClick={() => show('register')}><PortalIcon name="profile"/>New registration</button>
        </>}
        {role === 'patient' && <button className="nav-item" aria-current={view === 'home' ? 'page' : undefined} onClick={() => show('home')}><PortalIcon name="home"/> <span>Home</span></button>}
        {role === 'admin' && <><button className="nav-item" aria-current={view==='users'?'page':undefined} onClick={()=>show('users')}><PortalIcon name="profile"/>User accounts</button><button className="nav-item" aria-current={view==='audit'?'page':undefined} onClick={()=>show('audit')}><PortalIcon name="check"/>Activity log</button></>}
        {['patient','reception','admin'].includes(role) && <>
          <button className="nav-item" aria-current={view === 'doctors' ? 'page' : undefined} onClick={() => show('doctors')}>{<PortalIcon name="doctors"/>}<span>Doctors</span></button>
          <button className="nav-item" aria-current={view === 'appointments' ? 'page' : undefined} onClick={() => show('appointments')}>{<PortalIcon name="appointments"/>}<span>Appointments</span></button>
          {role === 'patient' && <button className="nav-item" aria-current={view === 'notifications' ? 'page' : undefined} onClick={() => show('notifications')}>{role === 'patient' && <PortalIcon name="notifications"/>}<span>Notifications</span></button>}
        </>}
        {role === 'patient' && <button className="nav-item" aria-current={['profile','edit'].includes(view) ? 'page' : undefined} onClick={() => show('profile')}><PortalIcon name="profile"/><span>My profile</span></button>}
      </nav>
      <button className="secondary sign-out" onClick={()=>{setMenuOpen(false);void signOut()}} disabled={busy}>Sign out</button>
    </aside>
    <main className="workspace-main">
      <div className="workspace-page-heading"><h1>{title}</h1><span>{workspace}</span></div>
      <section className={'content-panel' + (role==='patient' && view==='home' ? ' dashboard-panel' : '')} aria-label={title}>
        {error && <Feedback message={error} error/>}
        {notice && <Feedback message={notice}/>}
        {content}
      </section>
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<DialogProvider><App /></DialogProvider>);

