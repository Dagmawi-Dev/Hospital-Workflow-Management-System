const { createHash } = require('node:crypto');
const roster = [
  ['Dr. Hana Tesfaye','General Medicine'], ['Dr. Samuel Bekele','General Medicine'],
  ['Dr. Meron Alemu','Cardiology'], ['Dr. Abel Mekonnen','Cardiology'],
  ['Dr. Selam Girma','Pediatrics'], ['Dr. Ruth Yohannes','Pediatrics'],
  ['Dr. Lidia Kebede','Dermatology'], ['Dr. Daniel Tadesse','Orthopedics'],
  ['Dr. Eden Getachew','Neurology'], ['Dr. Yonas Abebe','Ophthalmology'],
  ['Dr. Nardos Assefa','Obstetrics and Gynecology'], ['Dr. Bethlehem Worku','Dermatology'],
];
function stableId(prefix, value) {
  const h = createHash('sha256').update('tenahub-demo:'+value).digest('hex').slice(0,32);
  return prefix+'-'+h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-8'+h.slice(17,20)+'-'+h.slice(20);
}
function demoRecords(now = new Date()) {
  const doctors = roster.map(([fullName,specialty],i)=>({doctorId:stableId('D',String(i)),fullName,specialty,description:'Fictional '+specialty.toLowerCase()+' profile for the TenaHub demonstration.',demo:true,active:true,createdAt:now,updatedAt:now}));
  const day = new Date(+now+3*3600000).toISOString().slice(0,10);
  const midnight = +new Date(day+'T00:00:00+03:00');
  const slots = [];
  for (const doctor of doctors) for(let d=0;d<7;d++) for(const minutes of [540,570,600]) {
    const startAt = new Date(midnight + d*86400000 + minutes*60000);
    if (+startAt <= +now) continue;
    slots.push({slotId:stableId('S',doctor.doctorId+startAt.toISOString()),doctorId:doctor.doctorId,startAt,endAt:new Date(+startAt+1800000),published:true,activeAppointmentId:null,demo:true,createdAt:now,updatedAt:now});
  }
  return {doctors,slots};
}
module.exports={demoRecords};
