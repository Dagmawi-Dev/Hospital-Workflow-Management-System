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
  return { fullName, phone, birthDate };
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

module.exports = { HttpError, requiredText, patientFields, credentials, hashPassword, verifyPassword, digest };
