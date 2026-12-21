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
  for (const [key, max] of [['address', 200], ['emergencyContact', 120]]) {
    if (key in body) fields[key] = body[key] === '' ? '' : requiredText(body[key], key === 'address' ? 'address' : 'emergency contact', max);
  }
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

function only(body, keys) {
  if (Array.isArray(body) || Object.keys(body).some(k => !keys.includes(k))) throw new HttpError(400, 'Unexpected fields.');
}

function instant(value, label = 'date and time') {
  const raw = requiredText(value, label, 35);
  const match = /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,3}))?)?(Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.exec(raw);
  if (!match) throw new HttpError(400, 'Provide an ISO date and time with timezone.');
  calendarDate(match[1], label);
  const parsed = new Date(raw);
  if (!Number.isFinite(+parsed)) throw new HttpError(400, 'Invalid date and time.');
  return parsed;
}

function doctorFields(body, partial = false) {
  only(body, ['fullName', 'specialty', 'accountId', 'experience', 'fees', 'description']);
  const fields = {};
  for (const [key, max] of [['fullName', 120], ['specialty', 80]]) {
    if (!partial || key in body) fields[key] = requiredText(body[key], key, max).replace(/\s+/gu, ' ');
  }
  for (const [key, max] of [['experience', 70], ['fees', 100000]]) {
    if (key in body) {
      if (typeof body[key] !== 'number' || !Number.isFinite(body[key]) || body[key] < 0 || body[key] > max)
        throw new HttpError(400, 'Invalid ' + key + '.');
      fields[key] = body[key];
    }
  }
  if ('description' in body) fields.description = body.description === '' ? '' : requiredText(body.description, 'description', 280);
  if ('accountId' in body) fields.accountId = body.accountId === null ? null : requiredText(body.accountId, 'account ID', 64);
  if (!Object.keys(fields).length) throw new HttpError(400, 'No changes supplied.');
  return fields;
}

function appointmentFields(body) {
  only(body, ['doctorId', 'slotId', 'channel', 'patientId']);
  const doctorId = requiredText(body.doctorId, 'doctor ID', 64);
  const slotId = requiredText(body.slotId, 'slot ID', 64);
  if (!['online', 'phone', 'walk-in'].includes(body.channel)) throw new HttpError(400, 'Invalid booking channel.');
  return { doctorId, slotId, channel: body.channel };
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
  only,
  instant,
  doctorFields,
  credentials,
  hashPassword,
  verifyPassword,
  digest,
};

