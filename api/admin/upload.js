const { send, guard } = require('../_lib/auth');
const { validPath, matchesType, uploadBlob } = require('../_lib/github');

// POST {"path": "assets/img/...", "data": "<base64>"} -> {"sha": "..."}  (one image per call, under 3 MB)
module.exports = async (req, res) => {
  if (!guard(req, res)) return;
  const { path, data } = req.body || {};
  if (!validPath(path)) return send(res, 400, { error: 'Only pictures of the website can be replaced.' });
  if (typeof data !== 'string' || !data) return send(res, 400, { error: 'No image data.' });
  const buf = Buffer.from(data, 'base64');
  if (buf.length > 3 * 1024 * 1024) return send(res, 413, { error: 'Image is too large (max 3 MB).' });
  if (!matchesType(path, buf)) return send(res, 400, { error: 'The image type does not match the file name.' });
  try {
    const sha = await uploadBlob(data);
    send(res, 200, { ok: true, sha });
  } catch (e) {
    send(res, e.status === 401 || e.status === 403 ? 502 : 500, { error: e.message });
  }
};
