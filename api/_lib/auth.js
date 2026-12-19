// Shared helpers for the image admin (Vercel serverless functions).
// Settings come from Vercel > Project > Settings > Environment Variables:
//   ADMIN_EMAIL     the one email that may sign in
//   ADMIN_PASSWORD  its password (set by the site owner; never stored in the code)
//   GITHUB_TOKEN    fine-grained token for this repository only, "Contents: Read and write"
//   GITHUB_REPO     optional, default below
//   GITHUB_BRANCH   optional, default "main"
const crypto = require('crypto');

// The one email allowed to sign in. ADMIN_EMAIL in Vercel overrides it.
const ALLOWED_EMAIL = '';

const COOKIE = 'cf_admin';
const HOURS = 8;

function adminEmail() {
  return String(process.env.ADMIN_EMAIL || ALLOWED_EMAIL).trim().toLowerCase();
}

function configured() {
  return Boolean(adminEmail() && process.env.ADMIN_PASSWORD && process.env.GITHUB_TOKEN);
}

// Signing key: changes when the password or token changes, so old sessions stop working.
function key() {
  return crypto.createHash('sha256')
    .update('carl-fitch-admin|' + process.env.ADMIN_PASSWORD + '|' + process.env.GITHUB_TOKEN)
    .digest();
}

function same(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function checkLogin(email, password) {
  if (!configured()) return false;
  const okEmail = same(String(email || '').trim().toLowerCase(), adminEmail());
  const okPass = same(String(password || ''), process.env.ADMIN_PASSWORD);
  return okEmail && okPass;
}

function makeToken() {
  const exp = Date.now() + HOURS * 3600 * 1000;
  const body = adminEmail() + '|' + exp;
  const sig = crypto.createHmac('sha256', key()).update(body).digest('hex');
  return Buffer.from(body).toString('base64url') + '.' + sig;
}

function readCookie(req) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return '';
}

function signedIn(req) {
  if (!configured()) return false;
  const token = readCookie(req);
  const [b64, sig] = token.split('.');
  if (!b64 || !sig) return false;
  const body = Buffer.from(b64, 'base64url').toString();
  const want = crypto.createHmac('sha256', key()).update(body).digest('hex');
  if (sig.length !== want.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return false;
  const [email, exp] = body.split('|');
  return email === adminEmail() && Number(exp) > Date.now();
}

function setCookie(res, token) {
  const age = token ? HOURS * 3600 : 0;
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/api/admin; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`);
}

function send(res, status, data) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).end(JSON.stringify(data));
}

// Only POST with JSON and our own header: blocks forms posted from other sites.
function guard(req, res, needLogin = true) {
  if (req.method !== 'POST') { send(res, 405, { error: 'Use POST.' }); return false; }
  if (req.headers['x-cf-admin'] !== '1' || !String(req.headers['content-type'] || '').includes('application/json')) {
    send(res, 400, { error: 'Bad request.' }); return false;
  }
  if (!configured()) { send(res, 503, { error: 'The admin is not set up yet: ADMIN_EMAIL, ADMIN_PASSWORD and GITHUB_TOKEN must be set in Vercel.' }); return false; }
  if (needLogin && !signedIn(req)) { send(res, 401, { error: 'Please sign in again.' }); return false; }
  return true;
}

// Signature for values the browser carries between calls of one publish.
const sign = (s) => crypto.createHmac('sha256', key()).update('part|' + s).digest('hex');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { checkLogin, makeToken, signedIn, setCookie, send, guard, sleep, configured, sign, same };
