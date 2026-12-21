import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import {Feedback,Modal,useConfirm} from './Dialogs';
import { PortalIcon, specialties, specialtyIcons } from './Dashboard';

type Api = <T>(path: string, method?: string, body?: object) => Promise<T>;
type Doctor = { doctorId: string; fullName: string; specialty: string; accountId?: string; description?: string; demo?: boolean };
type Slot = { slotId: string; startAt: string; endAt: string; published: boolean; activeAppointmentId?: string | null };
type Appointment = { appointmentId: string; patientId: string; patientName?: string; doctorName: string; startAt: string; status: string; channel: string; demo?: boolean; pendingExpiresAt: string };
type Notification = { notificationId: string; doctorName: string; startAt: string; status: string; createdAt?: string };
type Page<T> = { items: T[]; nextCursor: string | null };
type Selected = { patientId: string; fullName: string };
const format = (date: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Addis_Ababa', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(date));
const formatExact = (date: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Addis_Ababa', dateStyle: 'medium', timeStyle: 'medium' }).format(new Date(date));
const human = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
const empty = <T,>(): Page<T> => ({ items: [], nextCursor: null });

export function Appointments({ role, api, selected, view, initialSpecialty = '', onSessionExpired }: {
  role: string; api: Api; selected: Selected | null; initialSpecialty?: string; view: 'doctors' | 'appointments' | 'notifications'; onSessionExpired: () => void;
}) {
  const confirm=useConfirm();
  const admin = role === 'admin';
  const reception = role === 'reception';
  const [doctors, setDoctors] = useState<Page<Doctor>>(empty);
  const [slots, setSlots] = useState<Page<Slot>>(empty);
  const [history, setHistory] = useState<Page<Appointment>>(empty);
  const [notifications, setNotifications] = useState<Page<Notification>>(empty);
  const [doctor, setDoctor] = useState<Doctor | null>(null);
  const [edit, setEdit] = useState(false);
  const [q, setQ] = useState('');
  const [specialty, setSpecialty] = useState(initialSpecialty);
  const [channel, setChannel] = useState('phone');
  const [status, setStatus] = useState(role === 'admin' ? 'pending' : 'all');
  const [date, setDate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const eligible = !reception || !!selected;
  const historyPath = admin ? '/appointments' + (status === 'all' ? '' : '?status=' + status) : reception ? '/patients/' + selected?.patientId + '/appointments?' : '/me/appointments?';
  const pageUrl = (path: string, cursor?: string | null) => path + (cursor ? (path.includes('?') ? '&' : '?') + 'cursor=' + encodeURIComponent(cursor) : '');
  async function run(fn: () => Promise<void>) {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); } catch (cause) {
      if (typeof cause === 'object' && cause && 'status' in cause && cause.status === 401) onSessionExpired();
      else setError(cause instanceof Error ? cause.message : 'Request failed.');
    } finally { setBusy(false); }
  }
  async function loadDoctors(cursor?: string | null, filter = specialty) {
    const result = await api<Page<Doctor>>(pageUrl('/doctors?' + new URLSearchParams({ q, specialty: filter }), cursor));
    setDoctors(result);
  }
  async function loadSlots(doc: Doctor, cursor?: string | null, day = date) {
    const range = day ? '?from=' + encodeURIComponent(day + 'T00:00:00+03:00') + '&to=' + encodeURIComponent(new Date(+new Date(day + 'T00:00:00+03:00') + 86400000).toISOString()) : '';
    const result = await api<Page<Slot>>(pageUrl('/doctors/' + doc.doctorId + '/slots' + range, cursor));
    setSlots(result);
  }
  async function loadHistory(cursor?: string | null) { setHistory(await api<Page<Appointment>>(pageUrl(historyPath, cursor))); }
  async function loadNotifications(cursor?: string | null) { setNotifications(await api<Page<Notification>>(pageUrl('/me/appointment-notifications', cursor))); }
  useEffect(()=>{if(view!=='doctors')return;let live=true;const timer=setTimeout(()=>{api<Page<Doctor>>('/doctors?'+new URLSearchParams({q,specialty})).then(d=>{if(live)setDoctors(d)}).catch(e=>{if(live)setError(e.message)})},220);return()=>{live=false;clearTimeout(timer)}},[view,q,specialty]);
  useEffect(() => {
    if (view === 'appointments' && eligible) void run(() => loadHistory());
    if (view === 'notifications') void run(() => loadNotifications());
  }, [view, status, selected?.patientId]);
  function submitDoctor(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const accountId = String(data.get('accountId') || '').trim();
    const fields = { fullName: String(data.get('fullName')), specialty: String(data.get('specialty')), description: String(data.get('description') || ''), accountId: accountId || null };
    void run(async () => {
      const saved = await api<Doctor>(edit && doctor ? '/doctors/' + doctor.doctorId : '/doctors', edit ? 'PATCH' : 'POST', fields);
      setDoctor(saved); setEdit(false); await loadDoctors(); await loadSlots(saved); setNotice('Doctor saved.');
    });
  }
  function publish(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!doctor) return;
    const start = String(new FormData(e.currentTarget).get('start'));
    void run(async () => {
      await api('/doctors/' + doctor.doctorId + '/slots', 'POST', { startAt: start + ':00+03:00' });
      await loadSlots(doctor); setNotice('Slot published.');
    });
  }
  const next = (cursor: string | null, fn: (cursor: string) => Promise<void>) => cursor && <button className="secondary" disabled={busy} onClick={() => void run(() => fn(cursor))}>Next page</button>;
  const visibleHistory = [...history.items].filter(a=>admin||status==='all'||a.status===status).sort((a,b)=>b.startAt.localeCompare(a.startAt));
  return <div className="appointment-workspace">
    {reception && <p className="notice" role="status">{selected ? 'Verified patient: ' + selected.fullName + ' · ' + selected.patientId : 'Open the patient profile from Patient directory before assisted booking or history.'}</p>}
    {error && <Feedback error message={error}/>}
    {notice && <Feedback message={notice}/>}
    {busy && <p role="status">Working…</p>}
    {view === 'doctors' && <>
      <form className="sprint-form" onSubmit={e => { e.preventDefault(); void run(() => loadDoctors()); }}>
        <label>Search doctors<input value={q} onChange={e => setQ(e.target.value)} maxLength={120}/></label>
        <label>Specialty<input list="specialty-options" value={specialty} onChange={e => setSpecialty(e.target.value)} maxLength={80}/></label>
        <button disabled={busy}>Search</button><datalist id="specialty-options">{specialties.map(s=><option key={s} value={s}/>)}</datalist>
      </form>
      {!admin && <div className="specialty-filters" aria-label="Filter by specialty">{['',...specialties].map(s=><button key={s} className="secondary" aria-pressed={specialty===s} disabled={busy} onClick={()=>{setSpecialty(s);setDoctor(null);}}>{s||'All specialties'}</button>)}</div>}
      {admin && <div className="actions"><button className="secondary" disabled={busy} onClick={async()=>{if(await confirm('Add fictional demonstration doctors and seven days of availability? Existing records will not be overwritten.'))void run(async()=>{const r=await api<{doctors:number;slots:number}>('/doctors/demo-seed','POST',{});await loadDoctors();setNotice(r.doctors+' demo doctors and '+r.slots+' slots added.');});}}>Add / refresh demo doctors</button></div>}
      {admin && <button disabled={busy} onClick={() => { setDoctor(null); setEdit(true); setSlots(empty()); }}>+ Add doctor</button>}
      {admin && edit && <Modal title={doctor?"Edit doctor":"Add new doctor"} wide onClose={()=>{if(!busy)setEdit(false)}}><form className="doctor-editor" key={doctor?.doctorId ?? 'new'} onSubmit={submitDoctor}>
        {error&&<p className="error" role="alert">{error}</p>}<label>Full name<input name="fullName" required maxLength={120} defaultValue={doctor?.fullName}/></label>
        <label>Specialty<input name="specialty" required maxLength={80} defaultValue={doctor?.specialty}/></label>
        <label>Description (optional)<input name="description" maxLength={280} defaultValue={doctor?.description}/></label>
        <label>Doctor account ID (optional)<input name="accountId" maxLength={64} defaultValue={doctor?.accountId}/></label>
        <div className="actions"><button disabled={busy}>Save doctor</button><button type="button" className="secondary" onClick={() => setEdit(false)}>Cancel</button></div>
      </form></Modal>}
      <div className="doctor-grid">{doctors.items.map(doc => <article className="doctor-card" key={doc.doctorId}>
        <div className="doctor-avatar" aria-hidden="true">{specialtyIcons[specialties.indexOf(doc.specialty)] || <PortalIcon name="doctors"/>}</div><strong>{doc.fullName}</strong><span className="doctor-specialty">{doc.specialty}</span>{doc.demo && <small className="demo-tag">Demo profile</small>}{doc.description && <p>{doc.description}</p>}
        <button className="secondary" disabled={busy} onClick={() => { setDoctor(doc); setEdit(false); setDate(''); setSlots(empty()); void run(async()=>{await loadSlots(doc, null, ''); requestAnimationFrame(()=>document.querySelector('.slot-panel')?.scrollIntoView({behavior:'smooth',block:'start'}));}); }}>{admin ? 'Manage availability' : 'View availability'}</button>
      </article>)}</div>
      {!busy && !doctors.items.length && <p>No doctors found.</p>}
      {next(doctors.nextCursor, loadDoctors)}
      {doctor && !edit && <section className="slot-panel">
        <h2>{doctor.fullName} — {doctor.specialty}</h2>
        <p>All appointment times are Addis Ababa time (UTC+3).</p>
        {admin && <><button className="secondary" onClick={() => setEdit(true)} disabled={busy}>Edit doctor profile</button>
          <form className="sprint-form" onSubmit={publish}><label>Publish a 30-minute slot<input name="start" type="datetime-local" step="1800" required/></label><button disabled={busy}>Publish slot</button></form></>}
        <form className="sprint-form" onSubmit={e => { e.preventDefault(); void run(() => loadSlots(doctor)); }}>
          <label>Filter by day (optional)<input type="date" value={date} onChange={e => setDate(e.target.value)}/></label><button className="secondary" disabled={busy}>Refresh slots</button>
        </form>
        {reception && <label>Booking channel<select value={channel} onChange={e => setChannel(e.target.value)}><option value="phone">Phone</option><option value="walk-in">Walk-in</option></select></label>}
        <div className="slot-list">{[...slots.items].sort((a,b) => a.startAt.localeCompare(b.startAt)).map(slot => <div key={slot.slotId} className="slot-row"><span>{format(slot.startAt)} – {format(slot.endAt)}</span>
          {admin ? <button className="secondary" disabled={busy || !!slot.activeAppointmentId} onClick={() => void run(async () => {
            await api('/doctors/' + doctor.doctorId + '/slots/' + slot.slotId, 'PATCH', { published: !slot.published }); await loadSlots(doctor);
          })}>{slot.activeAppointmentId ? 'Reserved' : slot.published ? 'Unpublish' : 'Publish'}</button> : <button disabled={busy || !eligible} onClick={async () => { if (!await confirm('Request an appointment with '+doctor.fullName+' on '+format(slot.startAt)+'?')) return; void run(async () => {
            try {
              await api('/appointments','POST',{ doctorId: doctor.doctorId, slotId: slot.slotId, channel: reception ? channel : 'online', ...(reception ? { patientId: selected?.patientId } : {}) });
            } catch (cause) { await loadSlots(doctor); throw cause; }
            await loadSlots(doctor); setNotice('Request submitted. Awaiting administrator approval.');
          }); }}>Request appointment</button>}
        </div>)}</div>
        {!busy && !slots.items.length && <p>No available slots in this range.</p>}
        {next(slots.nextCursor, c => loadSlots(doctor,c))}
      </section>}
    </>}
    {view === 'appointments' && eligible && <>
      <section className="appointment-toolbar">
        <div className="appointment-toolbar-heading"><span className="appointment-tool-icon"><PortalIcon name="appointments"/></span><div><h2>{admin?'Appointment requests':'Appointment history'}</h2><p>{admin?'Review bookings, approve or reject requests, and manage reserved time slots.':'Track requests, confirmed bookings and past appointments.'}</p></div></div>
        <div className="appointment-toolbar-controls">
          <label className="appointment-filter">Status<select value={status} onChange={e=>{setHistory(empty());setStatus(e.target.value)}} disabled={busy}>{['all','pending','approved','rejected','cancelled','expired'].map(v=><option key={v} value={v}>{v==='all'?'All statuses':human(v)}</option>)}</select></label>
          <button className="secondary" disabled={busy} onClick={()=>void run(()=>loadHistory())}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2 6M20 4v7h-7" strokeLinecap="round" strokeLinejoin="round"/></svg>Refresh</button>
          {admin&&<button className="secondary release-reservations" disabled={busy} onClick={async()=>{if(!await confirm('Release expired pending reservations so other patients can book those time slots. Confirmed bookings are not affected.','Release expired reservations','Release reservations'))return;void run(async()=>{const result=await api<{count:number}>('/appointments/expire','POST',{});await loadHistory();setNotice(result.count===0?'No expired reservations to release.':result.count+' expired reservation'+(result.count===1?'':'s')+' released.');})}}><PortalIcon name="clock"/>Release expired reservations</button>}
        </div>
        {admin&&<p className="reservation-help"><PortalIcon name="clock"/><span>Expired pending requests temporarily reserve a time slot. Release them to make those slots available for booking again.</span></p>}
      </section>
      {visibleHistory.map(a => <article className="appointment-card appointment-record" key={a.appointmentId}>
        <div><div className="appointment-record-title"><span className="appointment-tool-icon"><PortalIcon name="doctors"/></span><div><strong>{a.doctorName}</strong>{a.demo&&<small className="demo-tag">Demo appointment</small>}</div></div><span className={'appointment-status status-' + a.status}>{human(a.status)}</span></div>
        <div className="appointment-record-details"><p><PortalIcon name="appointments"/>{format(a.startAt)}</p><p><span className="appointment-detail-label">Booking channel</span>{human(a.channel)}</p>{admin&&<p><span className="appointment-detail-label">Patient</span>{a.patientName || a.patientId}{a.patientName&&<small>{a.patientId}</small>}</p>}{a.status==='pending'&&<p><span className="appointment-detail-label">Reservation expires</span>{format(a.pendingExpiresAt)}</p>}</div>
        <div className="actions">
          {admin && a.status === 'pending' && ['approved','rejected'].map(decision => <button key={decision} disabled={busy || new Date(a.pendingExpiresAt) <= new Date()} className={decision === 'rejected' ? 'secondary' : ''} onClick={async () => { if(!await confirm('Change this appointment to '+decision+'?','Appointment decision',decision==='approved'?'Approve':'Reject'))return;void run(async () => {
            await api('/appointments/' + a.appointmentId + '/decision','PATCH',{decision}); await loadHistory(); setNotice('Appointment ' + decision + '.');
          });}}>{decision === 'approved' ? 'Approve' : 'Reject'}</button>)}
          {['pending','approved'].includes(a.status) && new Date(a.startAt) > new Date() && <button className="secondary" disabled={busy} onClick={async () => {
            if (await confirm('Cancel this appointment?')) void run(async () => { await api('/appointments/' + a.appointmentId + '/cancel','POST', reception ? { patientId: selected?.patientId } : {}); await loadHistory(); setNotice('Appointment cancelled.'); });
          }}>Cancel appointment</button>}
        </div>
      </article>)}
      {!busy && !visibleHistory.length && !error && <div className="appointment-empty"><span className="appointment-tool-icon"><PortalIcon name="appointments"/></span><strong>{status==='all'?'No appointments yet':'No '+status+' appointments'}</strong><p>{status==='all'?'Appointments will appear here when requests are submitted.':history.nextCursor?'Try another status or check the next page.':'Choose another status to see other appointment requests.'}</p>{status!=='all'&&<button className="secondary" onClick={()=>{setHistory(empty());setStatus('all')}}>View all appointments</button>}</div>}
      {next(history.nextCursor,loadHistory)}
    </>}
    {view === 'notifications' && <>
      <button className="secondary" disabled={busy} onClick={() => void run(() => loadNotifications())}>Refresh notifications</button>
      {[...notifications.items].sort((a,b) => (b.createdAt||b.startAt).localeCompare(a.createdAt||a.startAt)).map(n => <article className="appointment-card" key={n.notificationId}><div><strong>Appointment {n.status}</strong>{n.createdAt && <small>{formatExact(n.createdAt)}</small>}</div><p>{n.doctorName} · {format(n.startAt)}</p></article>)}
      {!busy && !notifications.items.length && <p>No notifications yet.</p>}
      {next(notifications.nextCursor,loadNotifications)}
    </>}
  </div>;
}

