import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
type Api = <T>(path:string, method?:string, body?:object)=>Promise<T>;
type Booking = { appointmentId:string; doctorName:string; startAt:string; status:string };
type Update = {notificationId:string; doctorName:string; startAt:string; status:string; createdAt?:string};
type Page<T> = {items:T[];nextCursor:string|null};
export const specialties = ['General Medicine','Cardiology','Pediatrics','Dermatology','Orthopedics','Neurology','Ophthalmology','Obstetrics and Gynecology'];
export const specialtyIcons = ['✚','♡','☺','✧','✣','◎','◉','✿'];
const fmt = (date:string) => new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Addis_Ababa',dateStyle:'medium',timeStyle:'short'}).format(new Date(date));
export function PortalIcon({name}:{name:string}) {
  const paths:Record<string,ReactNode> = {home:<><path d="m3 10 9-7 9 7v11H3z"/><path d="M9 21v-7h6v7"/></>,doctors:<><path d="M5 3v6a5 5 0 0 0 10 0V3M3 3h4m6 0h4m-7 11v2a5 5 0 0 0 10 0v-3"/><circle cx="20" cy="10" r="3"/></>,appointments:<><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18m-13 5h2m4 0h2"/></>,notifications:<><path d="M18 8a6 6 0 0 0-12 0v4c0 3-3 4-3 5h18c0-1-3-2-3-5zM10 21h4"/></>,profile:<><circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/></>,arrow:<path d="M4 12h15m-6-6 6 6-6 6"/>,check:<path d="m5 12 4 4L19 6"/>,clock:<><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></>};
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name] || paths.home}</svg>;
}
async function all<T>(api:Api,path:string):Promise<T[]> {
  let cursor:string|null=null; const items:T[]=[];
  do { const page:Page<T> = await api<Page<T>>(path+(cursor?'?cursor='+encodeURIComponent(cursor):'')); items.push(...page.items); cursor=page.nextCursor; } while(cursor);
  return items;
}
export function Dashboard({api,patient,onNavigate,onSpecialty,onExpired}:{api:Api;patient:{fullName:string;patientId:string}|null;onNavigate:(view:'doctors'|'appointments'|'notifications'|'profile')=>void;onSpecialty:(specialty:string)=>void;onExpired:()=>void}) {
  const [bookings,setBookings]=useState<Booking[]|null>(null);
  const [updates,setUpdates]=useState<Update[]|null>(null);
  const [error,setError]=useState('');
  const [refresh,setRefresh]=useState(0);
  useEffect(()=>{let live=true;setError('');setBookings(null);setUpdates(null);
    Promise.all([all<Booking>(api,'/me/appointments'),all<Update>(api,'/me/appointment-notifications')]).then(([b,u])=>{if(live){setBookings(b);setUpdates(u);}}).catch(e=>{if(live){if(e?.status===401)onExpired();else setError('Could not load the appointment overview.');}});
    return ()=>{live=false};
  },[refresh]);
  const upcoming=(bookings||[]).filter(a=>a.status==='approved' && +new Date(a.startAt)>Date.now()).sort((a,b)=>a.startAt.localeCompare(b.startAt));
  const pending=(bookings||[]).filter(a=>a.status==='pending');
  const recent=(updates||[]).slice().sort((a,b)=>(b.createdAt||b.startAt).localeCompare(a.createdAt||a.startAt)).slice(0,3);
  return <div className="patient-dashboard">
    <section className="portal-hero">
      <div><h2>Welcome{patient?.fullName?', '+patient.fullName.split(' ')[0]:''}.</h2><p>Find your doctor and manage your appointments in one place.</p><button onClick={()=>onNavigate('doctors')}>Find a doctor <PortalIcon name="arrow"/></button></div>
      <img src="/auth-login.webp" alt="" />
    </section>
    {error && <div className="error" role="alert">{error} <button className="secondary" onClick={()=>setRefresh(x=>x+1)}>Try again</button></div>}
    <div className="portal-stats">{[{label:'Upcoming confirmed',count:upcoming.length,icon:'appointments'},{label:'Pending requests',count:pending.length,icon:'clock'},{label:'All appointments',count:bookings?.length||0,icon:'check'}].map(s=><button key={s.label} className="portal-stat" onClick={()=>onNavigate('appointments')}><span className="portal-icon"><PortalIcon name={s.icon}/></span><strong>{bookings?s.count:'—'}</strong><span>{s.label}</span></button>)}</div>
    <div className="portal-section"><div className="portal-heading"><h2>Next appointment</h2><button className="text-action" onClick={()=>onNavigate('appointments')}>View all →</button></div>
      {upcoming[0]?<div className="portal-next"><span className="portal-icon"><PortalIcon name="doctors"/></span><div><strong>{upcoming[0].doctorName}</strong><p>{fmt(upcoming[0].startAt)}</p></div><span className="appointment-status status-approved">Approved</span></div>:<div className="portal-empty"><PortalIcon name="appointments"/><p>{bookings?'No upcoming confirmed appointments.':error?'Appointment overview unavailable.':'Loading appointments…'}</p><button className="secondary" onClick={()=>onNavigate('doctors')}>Browse doctors</button></div>}
    </div>
    <div className="portal-section"><div className="portal-heading"><h2>Explore specialties</h2><button className="text-action" onClick={()=>onNavigate('doctors')}>See all →</button></div><div className="specialty-grid">{specialties.map((s,i)=><button key={s} onClick={()=>onSpecialty(s)}><span aria-hidden="true">{specialtyIcons[i]}</span>{s}</button>)}</div></div>
    <div className="portal-section"><div className="portal-heading"><h2>Recent activity</h2><button className="text-action" onClick={()=>onNavigate('notifications')}>View all →</button></div>{recent.length?recent.map(n=><div className="portal-next" key={n.notificationId}><span className="portal-icon"><PortalIcon name="notifications"/></span><div><strong>Appointment {n.status}</strong><p>{n.doctorName} · {fmt(n.startAt)}</p></div></div>):<p>{updates?'No appointment updates yet.':error?'Updates unavailable.':'Loading updates…'}</p>}</div>
  </div>
}
