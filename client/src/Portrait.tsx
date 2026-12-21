import { useRef, useState } from 'react';

type Portrait = { photo?: string; gender?: string };

export function Avatar({ photo, gender }: Portrait) {
  if (photo) return <img className="avatar" src={photo} alt="Patient profile" />;
  const woman = gender === 'Female';
  const neutral = !woman && gender !== 'Male';
  return <svg className="avatar" viewBox="0 0 88 88" aria-hidden="true">
    <circle cx="44" cy="44" r="44" fill="#e0edff"/>
    <g className="portrait">
      {woman && <path fill="#222841" d="M17 59Q12 8 44 8Q76 8 71 59Q44 72 17 59"/>}
      <path fill={woman ? '#126e78' : '#3159ae'} d="M7 93Q10 59 44 59T81 93"/>
      {neutral ? <circle cx="44" cy="35" r="18" fill="#3159ae"/> : <>
        <rect x="37" y="48" width="14" height="20" rx="7" fill="#994d32"/>
        <rect x="25" y="16" width="38" height="42" rx="18" fill="#bc6942"/>
        <path fill="#222841" d={woman ? 'M24 40Q17 9 44 10Q68 10 64 39Q55 33 46 21Q37 32 24 36Z' : 'M24 39Q16 21 26 17Q27 8 39 10Q46 5 54 11Q67 10 67 25L63 39L58 25Q42 30 29 25Z'}/>
        <g fill="#222841" className="eyes"><circle cx="36" cy="38" r="2"/><circle cx="52" cy="38" r="2"/></g>
        <path d="M39 47Q44 52 49 47" stroke="white" strokeWidth="2" strokeLinecap="round" fill="none"/>
      </>}
    </g>
  </svg>;
}

async function thumbnail(file: File) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 5 * 1024 * 1024)
    throw new Error('Choose a JPG, PNG or WebP up to 5 MB.');
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, 256, 256);
    const edge = Math.min(image.width, image.height);
    ctx.drawImage(image, (image.width-edge)/2, (image.height-edge)/2, edge, edge, 0, 0, 256, 256);
    return canvas.toDataURL('image/jpeg', .82);
  } finally { image.close(); }
}

export function PortraitFields({ patient }: { patient?: Portrait }) {
  const [gender, setGender] = useState(patient?.gender === 'Male' || patient?.gender === 'Female' ? patient.gender : '');
  const [photo, setPhoto] = useState(patient?.photo ?? '');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  return <>
    <div className="photo-controls">
      <Avatar gender={gender} photo={photo} />
      <input ref={picker} hidden type="file" accept="image/png,image/jpeg,image/webp" aria-label="Patient photo"
        onChange={async e => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (!file) return;
          setMessage('');
          setLoading(true);
          try { setPhoto(await thumbnail(file)); }
          catch { setMessage('Choose a valid JPG, PNG or WebP up to 5 MB.'); }
          finally { setLoading(false); }
        }} />
      <input type="hidden" name="photo" value={photo} />
      <div>
        <button type="button" className="secondary" disabled={loading} onClick={() => picker.current?.click()}>
          {loading ? 'Loading…' : photo ? 'Change photo' : 'Add photo'}
        </button>
        {photo && <button type="button" className="remove-photo" disabled={loading}
          onClick={() => {setPhoto(''); setMessage('');}}>Remove</button>}
        <small>Optional · JPG, PNG or WebP up to 5 MB</small>
      </div>
    </div>
    {message && <p role="alert" className="error">{message}</p>}
    <label>Gender (optional)
      <select name={gender ? "gender" : undefined} value={gender} onChange={e => setGender(e.target.value)}>
        <option value="" disabled hidden>Select gender</option>
        <option>Male</option><option>Female</option>
      </select>
    </label>
  </>;
}
