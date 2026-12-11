// Self-check for the agent-path trust boundary. Run: npm run check
import assert from 'node:assert/strict';
import { safePath } from './orchestrator.mjs';

const root = '/tmp/ws';
assert.equal(safePath(root, 'index.html', ['index.html']).rel, 'index.html');
assert.equal(safePath(root, './src/a.js', ['src/']).rel, 'src/a.js');
assert.equal(safePath(root, 'src/deep/a.js', ['src']).rel, 'src/deep/a.js');
assert.equal(safePath(root, 'app.js', null).rel, 'app.js');
for (const bad of ['../x', 'a/../../x', '/etc/passwd', '', '.vercel/project.json', '.git/config', 'x\0y', 42])
  assert.equal(safePath(root, bad, null), null, `should reject ${bad}`);
assert.equal(safePath(root, 'styles.css', ['index.html']), null, 'outside scope');
assert.equal(safePath(root, 'srcx/a.js', ['src']), null, 'prefix is not a folder match');
console.log('safePath: all checks passed');
