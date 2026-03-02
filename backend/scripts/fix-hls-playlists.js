// scripts/fix-hls-playlists.js
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', 'uploads', 'hls');

function fixChildIndex(dir, variant='0') {
  const child = path.join(dir, 'index.m3u8');
  if (!fs.existsSync(child)) return false;

  const txt = fs.readFileSync(child, 'utf8');
  const lines = txt.split(/\r?\n/);

  // if segments already prefixed, skip
  if (lines.some(l => /#EXTINF/.test(l)) && lines.some(l => /^\s*0\//.test(l) || /^\s*v0\//.test(l))) {
    return false;
  }

  // If the TS files actually live under variant folder, prefix them
  const segDir = path.join(dir, variant);
  if (!fs.existsSync(segDir)) return false;

  let changed = false;
  const out = lines.map(l => {
    if (/^\s*#/.test(l) || !l.trim()) return l;
    // Only rewrite .ts or .m4s lines that aren't already path-prefixed
    if (/^[A-Za-z0-9_\-]+\.((ts)|(m4s))$/.test(l.trim())) {
      changed = true;
      return `${variant}/${l.trim()}`;
    }
    return l;
  });

  if (changed) {
    fs.writeFileSync(child, out.join('\n'), 'utf8');
  }
  return changed;
}

function run() {
  if (!fs.existsSync(root)) {
    console.error('HLS root not found:', root);
    process.exit(1);
  }
  const dirs = fs.readdirSync(root).filter(d => /^\d+$/.test(d));
  let fixes = 0;
  for (const id of dirs) {
    const dir = path.join(root, id);
    // Try 0 first, then v0
    const ok0 = fixChildIndex(dir, '0');
    const okv0 = ok0 ? false : fixChildIndex(dir, 'v0');
    if (ok0 || okv0) {
      console.log(`fixed ${id} (${ok0 ? '0' : 'v0'})`);
      fixes++;
    }
  }
  console.log(`Done. Patched ${fixes} playlist(s).`);
}

run();
