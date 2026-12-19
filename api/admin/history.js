const { send, guard } = require('../_lib/auth');
const { history, undo } = require('../_lib/github');

// POST {} -> the latest admin changes    POST {"undo": "<commit>"} -> put back what that change replaced
module.exports = async (req, res) => {
  if (!guard(req, res)) return;
  const sha = (req.body || {}).undo;
  try {
    if (sha === undefined) return send(res, 200, { ok: true, list: await history() });
    if (!/^[0-9a-f]{40}$/.test(String(sha))) return send(res, 400, { error: 'Bad request.' });
    send(res, 200, { ok: true, ...(await undo(sha)) });
  } catch (e) {
    send(res, e.status || 500, { error: e.message });
  }
};
