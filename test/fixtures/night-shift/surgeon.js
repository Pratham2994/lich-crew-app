// Stand-in for the Surgeon agent. Run as `node surgeon.js <spec path>` with the
// Head_Copy as the working folder. The logic is fixed, the spec is only checked.
import fs from 'node:fs';
import path from 'node:path';

const spec = process.argv[process.argv.length - 1];
if (!fs.existsSync(spec)) {
	console.error(`shim spec not found: ${spec}`);
	process.exit(1);
}

const dir = path.join(process.cwd(), '.lich', 'shims', 'url-regex');
fs.mkdirSync(dir, { recursive: true });

fs.writeFileSync(
	path.join(dir, 'package.json'),
	`${JSON.stringify({ name: 'url-regex', version: '5.0.2', main: 'index.js' }, null, '\t')}\n`
);

// 5.0.2 stopped sorting the TLD list by length, so { strict: false } matches
// "example.com" as "example.co". The shim sorts the same array the real module
// reads (longest first, as 5.0.0 did) and delegates everything else unchanged.
fs.writeFileSync(
	path.join(dir, 'index.js'),
	`'use strict';
const { createRequire } = require('node:module');
const real = require('./real');
const tlds = createRequire(require.resolve('./real'))('tlds');

module.exports = options => {
	if (options && options.strict === false) {
		tlds.sort((a, b) => b.length - a.length);
	}

	return real(options);
};
`
);
