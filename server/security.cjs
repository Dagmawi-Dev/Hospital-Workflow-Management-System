const { randomBytes, scrypt, timingSafeEqual, createHash } = require('node:crypto');
const { promisify } = require('node:util');

const derive = promisify(scrypt);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function requiredText(value, label, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new HttpError(400, `Enter a valid ${label}.`);
  }
  return value.trim();
}

function optionalText(value, label, max) {
  if (value === undefined || value === null || value === '') return undefined;
  return requiredText(value, label, max);
}

function patientFields(body, today = new Date().toISOString().slice(0, 10)) {
  const fullName = requiredText(body.fullName, 'full name', 120).replace(/\s+/gu, ' ');
  const phone = requiredText(body.phone, 'phone number', 40).replace(/[ ().-]/g, '');
  if (!/^\+?\d{7,15}$/.test(phone)) throw new HttpError(400, 'Enter a valid phone number.');
  const birthDate = requiredText(body.birthDate, 'date of birth', 10);
  const date = new Date(`${birthDate}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDate) || Number.isNaN(date.valueOf()) ||
      date.toISOString().slice(0, 10) !== birthDate || birthDate > today || birthDate.startsWith('0000')) {
    throw new HttpError(400, 'Enter a valid date of birth.');
  }
  const fields = { fullName, phone, birthDate };
  if (body.gender !== undefined) {
    if (!['', 'Female', 'Male', 'Other'].includes(body.gender)) throw new HttpError(400, 'Choose a listed gender.');
    fields.gender = body.gender;
  }
  if (body.photo !== undefined) {
    const photo = body.photo;
    if (photo !== '') {
      const prefix = 'data:image/jpeg;base64,';
      if (typeof photo !== 'string' || photo.length > 100000 || !photo.startsWith(prefix)) {
        throw new HttpError(400, 'Choose a smaller profile picture.');
      }
      const data = photo.slice(prefix.length);
      const bytes = Buffer.from(data, 'base64');
      if (bytes.toString('base64') !== data || bytes.length < 100 || bytes.readUInt16BE(0) !== 0xffd8 ||
          bytes.readUInt16BE(bytes.length - 2) !== 0xffd9) throw new HttpError(400, 'Invalid profile picture.');
      // Canvas produces a square JPEG. Check its frame size before storing.
      let valid = false;
      for (let i = 2; i + 9 < bytes.length && bytes[i] === 255; ) {
        const marker = bytes[i+1];
        if (marker === 0xda) break;
        if (marker === 0xc0 || marker === 0xc2) {
          valid = bytes.readUInt16BE(i+5) === 256 && bytes.readUInt16BE(i+7) === 256;
          break;
        }
        i += 2 + bytes.readUInt16BE(i+2);
      }
      if (!valid) throw new HttpError(400, 'Invalid photo dimensions.');
    }
    fields.photo = photo;
  }
  return fields;
}

function calendarDate(value, label = 'date') {
  const raw = requiredText(value, label, 10);
  const parsed = new Date(`${raw}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(parsed.valueOf()) ||
      parsed.toISOString().slice(0, 10) !== raw || raw.startsWith('0000')) {
    throw new HttpError(400, `Enter a valid ${label}.`);
  }
  return raw;
}

function appointmentFields(body, today = new Date().toISOString().slice(0, 10)) {
  const doctorId = requiredText(body.doctorId, 'doctor ID', 64);
  const date = calendarDate(body.date, 'appointment date');
  if (date < today) {
    throw new HttpError(400, 'Choose today or a future appointment date.');
  }
  const time = requiredText(body.time, 'time slot', 20);
  const fields = { doctorId, date, time };
  const opdType = optionalText(body.opdType, 'OPD type', 40);
  if (opdType !== undefined) fields.opdType = opdType;
  const roomNumber = optionalText(body.roomNumber, 'room number', 40);
  if (roomNumber !== undefined) fields.roomNumber = roomNumber;
  return fields;
}

function appointmentDecisionFields(body) {
  const status = requiredText(body.status, 'appointment status', 20);
  if (!['Accepted', 'Rejected', 'Cancelled', 'Completed'].includes(status)) {
    throw new HttpError(400, 'Choose a valid appointment status.');
  }
  const fields = { status };
  const reason = optionalText(body.reason, 'reason', 200);
  if (reason !== undefined) fields.reason = reason;
  const roomNumber = optionalText(body.roomNumber, 'room number', 40);
  if (roomNumber !== undefined) fields.roomNumber = roomNumber;
  return fields;
}

function nonNegativeNumber(value, max, label) {
  if (typeof value === 'boolean' || value === null || value === '' ||
      (typeof value === 'string' && value.trim() === '')) {
    throw new HttpError(400, label);
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0 || num > max) {
    throw new HttpError(400, label);
  }
  return num;
}

function doctorFields(body) {
  const fullName = requiredText(body.fullName, 'full name', 120).replace(/\s+/gu, ' ');
  const specialization = requiredText(body.specialization, 'specialization', 80);
  const experience = nonNegativeNumber(body.experience, 70, 'Enter valid years of experience.');
  const fees = nonNegativeNumber(body.fees, 100000, 'Enter a valid consultation fee.');
  const fields = { fullName, specialization, experience, fees };
  if (body.accountId !== undefined && body.accountId !== '') {
    fields.accountId = requiredText(body.accountId, 'account ID', 64);
  }
  if (body.availableTimes !== undefined) {
    if (!Array.isArray(body.availableTimes) || body.availableTimes.length === 0 || body.availableTimes.length > 24) {
      throw new HttpError(400, 'Provide valid available time slots.');
    }
    fields.availableTimes = [...new Set(body.availableTimes.map(slot => requiredText(slot, 'time slot', 20)))];
  }
  return fields;
}

function credentials(body, signup = false) {
  const email = requiredText(body.email, 'email', 254).toLowerCase();
  const password = body.password;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof password !== 'string' ||
      password.length < (signup ? 12 : 1) || password.length > 128) {
    throw new HttpError(400, signup ? 'Enter a valid email and a password of at least 12 characters.' : 'Enter your email and password.');
  }
  return { email, password };
}

async function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  const key = await derive(password, salt, 64);
  return `${salt}:${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const salt = stored?.split(':')[0] ?? '00000000000000000000000000000000';
  const candidate = Buffer.from(await hashPassword(password, salt));
  const expected = Buffer.from(stored ?? '');
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex');
}

module.exports = {
  HttpError,
  requiredText,
  optionalText,
  patientFields,
  calendarDate,
  appointmentFields,
  appointmentDecisionFields,
  doctorFields,
  credentials,
  hashPassword,
  verifyPassword,
  digest,
};
