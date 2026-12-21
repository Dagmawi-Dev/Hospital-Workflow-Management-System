const {createHash}=require('node:crypto');
const {digest}=require('./security.cjs');
const names=['Abel Tesfaye','Abebe Kebede','Abigail Alemu','Hana Bekele','Hanna Getachew','Meron Tadesse','Mekdes Assefa','Samuel Girma','Selam Mekonnen','Sara Yohannes','Dawit Fikru','Daniel Berhanu','Eden Abebe','Eliana Hailu','Fenet Solomon','Gelila Desta','Bethel Mamo','Bereket Yilma','Yonas Abate','Liya Worku','Nahom Tsegaye','Ruth Amanuel','Tigist Demissie','Nardos Haile'];
function demoPatients(now=new Date()){
 return names.map((fullName,i)=>{
 const h=createHash('sha256').update('tenahub-patient-demo:'+i).digest('hex');
 const patientId='P-'+h.slice(0,8)+'-'+h.slice(8,12)+'-4'+h.slice(13,16)+'-8'+h.slice(17,20)+'-'+h.slice(20,32);
 const phone='000000'+String(i+1).padStart(4,'0'), birthDate=(1965+i*2)+'-06-15', nameKey=fullName.toLowerCase();
 return {patientId,fullName,nameKey,phone,birthDate,gender:[0,1,7,10,11,17,18,20].includes(i)?'Male':'Female',address:'Demo address, Addis Ababa',emergencyContact:'Demo contact — 0000000000',identityKey:digest(JSON.stringify([nameKey,phone,birthDate])),demo:true,createdAt:now,updatedAt:now};
 });
}
module.exports={demoPatients};
