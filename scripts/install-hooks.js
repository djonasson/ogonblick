// Run by `npm install`: makes Git use the hooks in .githooks (the tests run before every push).
// Only when this folder is itself the Git checkout: not when the app is being packaged, and not
// when the project merely sits inside some other repository, whose hooks are none of our business.
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
try {
  const root = path.join(__dirname, '..');
  const top = execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  if (fs.realpathSync(top) === fs.realpathSync(root)) execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: root, stdio: 'ignore' });
} catch {}
