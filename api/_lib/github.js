// Writes replacement images to the GitHub repository; Vercel redeploys the site on each commit.
const REPO = () => process.env.GITHUB_REPO || 'hitengupta44-oss/carl-fitch-website';
const BRANCH = () => process.env.GITHUB_BRANCH || 'main';

async function gh(path, opts = {}) {
  const r = await fetch(`https://api.github.com/repos/${REPO()}${path}`, {
    ...opts,
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'carl-fitch-image-admin',
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
    },
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const err = new Error(`GitHub ${r.status}: ${data.message || 'request failed'}`);
    err.status = r.status;
    throw err;
  }
  return data;
}

// Only existing raster images under assets/img/ may be replaced.
const PATH_RE = /^assets\/img\/[A-Za-z0-9_\-./]+\.(jpe?g|png|webp)$/i;
function validPath(p) {
  return typeof p === 'string' && PATH_RE.test(p) && !p.includes('..') && !p.includes('//');
}

// The file's first bytes must match its extension.
function matchesType(path, buf) {
  const ext = path.split('.').pop().toLowerCase();
  if (ext === 'jpg' || ext === 'jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === 'png') return buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (ext === 'webp') return buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP';
  return false;
}

async function uploadBlob(b64) {
  const blob = await gh('/git/blobs', { method: 'POST', body: JSON.stringify({ content: b64, encoding: 'base64' }) });
  return blob.sha;
}

async function commitFiles(files, message) {
  const ref = await gh(`/git/ref/heads/${BRANCH()}`);
  const head = ref.object.sha;
  const commit = await gh(`/git/commits/${head}`);
  const tree = await gh(`/git/trees/${commit.tree.sha}?recursive=1`);
  const existing = new Set(tree.tree.filter((t) => t.type === 'blob').map((t) => t.path));
  const missing = files.filter((f) => !existing.has(f.path)).map((f) => f.path);
  if (missing.length) {
    const err = new Error('These images are not on the website: ' + missing.join(', '));
    err.status = 400;
    throw err;
  }
  const newTree = await gh('/git/trees', {
    method: 'POST',
    body: JSON.stringify({ base_tree: commit.tree.sha, tree: files.map((f) => ({ path: f.path, mode: '100644', type: 'blob', sha: f.sha })) }),
  });
  const made = await gh('/git/commits', { method: 'POST', body: JSON.stringify({ message, tree: newTree.sha, parents: [head] }) });
  await gh(`/git/refs/heads/${BRANCH()}`, { method: 'PATCH', body: JSON.stringify({ sha: made.sha }) });
  return made.sha;
}

module.exports = { validPath, matchesType, uploadBlob, commitFiles };
