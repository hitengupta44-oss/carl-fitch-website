const { send, guard } = require('../_lib/auth');
const { validPath, commitFiles } = require('../_lib/github');

// POST {"files": [{"path": "...", "sha": "..."}], "note": "optional"} -> one commit; Vercel then redeploys.
module.exports = async (req, res) => {
  if (!guard(req, res)) return;
  const { files, note } = req.body || {};
  if (!Array.isArray(files) || !files.length || files.length > 50) return send(res, 400, { error: 'Nothing to publish.' });
  for (const f of files) {
    if (!f || !validPath(f.path) || !/^[0-9a-f]{40}$/.test(String(f.sha))) return send(res, 400, { error: 'Bad file in the list.' });
  }
  const names = files.map((f) => f.path.split('/').pop());
  const extra = typeof note === 'string' && note.trim() ? ': ' + note.trim().slice(0, 120) : '';
  const message = `Admin: replace ${files.length} image${files.length > 1 ? 's' : ''}${extra}\n\n${files.map((f) => f.path).join('\n')}`;
  try {
    const sha = await commitFiles(files, message);
    send(res, 200, { ok: true, commit: sha, names });
  } catch (e) {
    send(res, e.status === 400 ? 400 : 500, { error: e.message });
  }
};
