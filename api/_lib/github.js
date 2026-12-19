// Saves admin changes to the GitHub repository; Vercel redeploys the site on each commit.
const REPO = () => process.env.GITHUB_REPO || 'quietopsdev/carl-fitch-website';
const BRANCH = () => process.env.GITHUB_BRANCH || 'main';

function fail(status, message) { const e = new Error(message); e.status = status; return e; }

async function gh(path, opts = {}) {
  const r = await fetch(`https://api.github.com/repos/${REPO()}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'carl-fitch-admin',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) { const e = fail(502, `GitHub ${r.status}: ${data.message || 'request failed'}`); e.github = r.status; throw e; }
  return data;
}
const post = (path, body, method = 'POST') => gh(path, { method, body: JSON.stringify(body) });

// ---- what the admin may write ----
const IMG = /^assets\/img\/[A-Za-z0-9_\-./]+\.(jpe?g|png|webp)$/i;
const NEW_IMG = /^assets\/img\/(covers|prod)\/[a-z0-9-]+\.jpg$/;       // pictures for new catalogues and products
const TEXT = /^((nl\/)?[a-z0-9-]+\.html|content\/(edits|catalogues|products)\.json)$/;
const validPath = (p) => typeof p === 'string' && IMG.test(p) && !p.includes('..') && !p.includes('//');
const validText = (p) => typeof p === 'string' && TEXT.test(p);

// Pages may only carry the site's own script: no other scripts, frames, inline handlers or script links.
function safePage(path, t) {
  if (path.endsWith('.json')) { try { JSON.parse(t); return true; } catch (_) { return false; } }
  if (!/^<!doctype html>/i.test(t) || !/<\/html>\s*$/i.test(t)) return false;
  for (const tag of t.match(/<[a-z][^>]*>/gi) || []) {
    if (/^<script/i.test(tag) && !/^<script src="(\.\.\/)?assets\/js\/site\.js(\?v=[a-z0-9]+)?">$/.test(tag)) return false;
    if (/^<(iframe|frame|object|embed|base|applet)\b/i.test(tag)) return false;
    const bare = tag.replace(/"[^"]*"/g, '""');                        // the site quotes every value with "
    if (/=\s*[^"\s]/.test(bare) || /[\s"/]on[a-z]+\s*=/i.test(bare) || /=\s*"\s*(javascript|data|vbscript):/i.test(tag)) return false;
    if (/^<meta/i.test(tag) && /http-equiv/i.test(tag)) return false;
    if (/^<form/i.test(tag) && !/ action="https:\/\/formsubmit\.co\//.test(tag)) return false;
    if (/^<link/i.test(tag) && /stylesheet/i.test(tag) && !/ href="(\.\.\/)?assets\/css\//.test(tag)) return false;
  }
  return true;
}

// The file's first bytes must match its extension.
function matchesType(path, buf) {
  const ext = path.split('.').pop().toLowerCase();
  if (ext === 'jpg' || ext === 'jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === 'png') return buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (ext === 'webp') return buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP';
  return false;
}

// ---- reading ----
const files = async (treeSha) => new Map((await gh(`/git/trees/${treeSha}?recursive=1`)).tree.filter((t) => t.type === 'blob').map((t) => [t.path, t.sha]));
async function headCommit() { return (await gh(`/git/ref/heads/${BRANCH()}`)).object.sha; }
async function commitAt(sha) { const c = await gh(`/git/commits/${sha}`); return { sha, tree: c.tree.sha, parents: c.parents.map((p) => p.sha), message: c.message }; }

// ---- writing ----
const uploadBlob = async (b64) => (await post('/git/blobs', { content: b64, encoding: 'base64' })).sha;
const addTree = async (base, entries) => (await post('/git/trees', { base_tree: base, tree: entries.map((e) => ({ mode: '100644', type: 'blob', ...e })) })).sha;
async function commit(message, tree, parent) {
  const made = await post('/git/commits', { message, tree, parents: [parent] });
  try { await post(`/git/refs/heads/${BRANCH()}`, { sha: made.sha, force: false }, 'PATCH'); } catch (e) {
    if (e.github === 422) throw fail(409, 'The website was changed by someone else at the same moment. Please try again.');
    throw e;
  }
  return made.sha;
}

const pubId = (message) => (message.match(/^Publish-Id: ([a-z0-9-]+)$/m) || [])[1] || null;

async function history() {
  const list = await gh(`/commits?sha=${encodeURIComponent(BRANCH())}&per_page=60`);
  return list.filter((c) => c.commit.message.startsWith('Admin:')).map((c) => ({ sha: c.sha, date: c.commit.committer.date, message: c.commit.message.split('\n')[0].slice(7) }));
}

// Put back what one admin publish changed, as a new commit. Refuses if something newer touched the same files.
async function undo(sha) {
  const c = await commitAt(sha);
  if (!c.message.startsWith('Admin:') || c.parents.length !== 1) throw fail(400, 'Only changes published from the admin can be undone here.');
  const head = await commitAt(await headCommit()), parent = await commitAt(c.parents[0]);
  const [now, was, then] = await Promise.all([files(head.tree), files(parent.tree), files(c.tree)]);
  const entries = [], clash = [], id = pubId(c.message);
  for (const path of new Set([...was.keys(), ...then.keys()])) {
    if (was.get(path) === then.get(path) || path === 'content/edits.json') continue;
    if (!validPath(path) && !validText(path)) throw fail(400, 'This change cannot be undone here.');
    if (now.get(path) !== then.get(path)) clash.push(path); else entries.push({ path, sha: was.get(path) || null });
  }
  if (clash.length) throw fail(409, `A newer change touched the same place (${clash.slice(0, 3).join(', ')}${clash.length > 3 ? '…' : ''}). Undo the newer change first.`);
  if (!entries.length) throw fail(400, 'There is nothing left to undo in this change.');
  const last = `u-${Date.now().toString(36)}`;
  if (now.has('content/edits.json')) {   // switch those edits off (or on again) for later rebuilds
    const blob = await gh(`/git/blobs/${now.get('content/edits.json')}`);
    const log = JSON.parse(Buffer.from(blob.content, 'base64').toString('utf8')), off = new Set(log.off || []);
    if (id) { if (off.has(id)) off.delete(id); else off.add(id); }
    entries.push({ path: 'content/edits.json', content: JSON.stringify({ ...log, off: [...off], last }, null, 1) + '\n' });
  }
  const title = c.message.split('\n')[0].slice(7);
  const tree = await addTree(head.tree, entries);
  const made = await commit(`Admin: undo "${title}"${id ? `\n\nPublish-Id: ${id}` : ''}`, tree, head.sha);
  return { commit: made, last };
}

module.exports = { validPath, validText, newImage: (p) => NEW_IMG.test(p), safePage, matchesType, files, headCommit, commitAt, uploadBlob, addTree, commit, history, undo, fail };
