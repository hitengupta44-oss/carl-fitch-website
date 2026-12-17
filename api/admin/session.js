const { signedIn, setCookie, send, guard } = require('../_lib/auth');

// POST {} -> are we signed in?   POST {"logout": true} -> sign out
module.exports = async (req, res) => {
  if (!guard(req, res, false)) return;
  if ((req.body || {}).logout) {
    setCookie(res, '');
    return send(res, 200, { ok: true, signedIn: false });
  }
  send(res, 200, { ok: true, signedIn: signedIn(req) });
};
