// Run by `npm install`: makes Git use the hooks in .githooks (the tests run before every push).
// Does nothing outside a Git checkout, for example when the app is being packaged.
const { execFileSync } = require('child_process');
try { execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { stdio: 'ignore' }); } catch {}
