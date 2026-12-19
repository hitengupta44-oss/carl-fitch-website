const { send, guard, sign, same } = require('../_lib/auth');
const G = require('../_lib/github');

// One publish is sent in parts (each request must stay under 4.5 MB) and ends as ONE commit:
//   {files:[{path, content|null, base|null}], images:[{path, sha}], part?:{head, tree, sig}, last?, id, title, note}
// base = the git id of the version the admin edited; if the repository has a newer one, nothing is saved.
module.exports = async (req, res) => {
  if (!guard(req, res)) return;
  const { files = [], images = [], part, last, id, title, note } = req.body || {};
  try {
    if (!Array.isArray(files) || !Array.isArray(images) || files.length + images.length > 400) throw G.fail(400, 'Too much in one request.');
    for (const f of files) {
      if (!f || !G.validText(f.path)) throw G.fail(400, 'This file cannot be changed from the admin.');
      if (f.content !== null && (typeof f.content !== 'string' || !G.safePage(f.path, f.content))) throw G.fail(400, `Not saved: ${f.path} did not pass the safety check.`);
      if (f.content === null && !/product-[a-z0-9-]+\.html$/.test(f.path)) throw G.fail(400, 'Only product pages can be removed.');
    }
    for (const f of images) if (!f || !G.validPath(f.path) || !/^[0-9a-f]{40}$/.test(String(f.sha))) throw G.fail(400, 'Bad picture in the list.');
    if (part && !same(part.sig, sign(`${part.head}|${part.tree}`))) throw G.fail(400, 'Bad request.');

    const head = await G.commitAt(part ? part.head : await G.headCommit());
    const now = await G.files(head.tree);
    const stale = files.filter((f) => (now.get(f.path) || null) !== (f.base || null)).map((f) => f.path);
    if (stale.length) throw G.fail(409, 'The website has changed since this page was opened (or the last publish is still going live). Wait a minute, reload the admin and make the change again.');
    const unknown = images.filter((f) => !now.has(f.path) && !G.newImage(f.path)).map((f) => f.path);
    if (unknown.length) throw G.fail(400, 'These pictures are not on the website: ' + unknown.join(', '));

    const entries = files.map((f) => (f.content === null ? { path: f.path, sha: null } : { path: f.path, content: f.content })).concat(images.map((f) => ({ path: f.path, sha: f.sha })));
    let tree = part ? part.tree : head.tree;
    if (entries.length) tree = await G.addTree(tree, entries);
    if (!last) return send(res, 200, { ok: true, part: { head: head.sha, tree, sig: sign(`${head.sha}|${tree}`) } });

    if (tree === head.tree) throw G.fail(400, 'Nothing to publish.');
    const clean = (s, n) => String(s || '').replace(/[\r\n]+/g, ' ').trim().slice(0, n);
    const message = `Admin: ${clean(title, 120) || 'update'}${clean(note, 120) ? ': ' + clean(note, 120) : ''}` + (/^[a-z0-9-]{6,40}$/.test(String(id)) ? `\n\nPublish-Id: ${id}` : '');
    send(res, 200, { ok: true, commit: await G.commit(message, tree, head.sha) });
  } catch (e) {
    send(res, e.status || 500, { error: e.message });
  }
};
