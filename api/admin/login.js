const { checkLogin, makeToken, setCookie, send, guard, sleep } = require('../_lib/auth');

module.exports = async (req, res) => {
  if (!guard(req, res, false)) return;
  const { email, password } = req.body || {};
  if (!checkLogin(email, password)) {
    await sleep(800); // slows down password guessing
    return send(res, 401, { error: 'Wrong email or password.' });
  }
  setCookie(res, makeToken());
  send(res, 200, { ok: true });
};
