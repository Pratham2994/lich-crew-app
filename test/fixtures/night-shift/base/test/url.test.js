const test = require('node:test');
const assert = require('node:assert');
const urlRegex = require('url-regex');

test('default regex finds a url in text', () => {
	const found = 'see http://a.b.com/x and more'.match(urlRegex());
	assert.strictEqual(found[0], 'http://a.b.com/x');
});

test('exact regex accepts a bare url', () => {
	assert.strictEqual(urlRegex({ exact: true }).test('https://example.com'), true);
});

test('exact regex rejects text around a url', () => {
	assert.strictEqual(urlRegex({ exact: true }).test('x https://example.com'), false);
});

test('default regex needs a protocol', () => {
	assert.strictEqual('example.com'.match(urlRegex()), null);
});

test('strict false finds a url without a protocol', () => {
	const found = 'visit example.community today'.match(urlRegex({ strict: false }));
	assert.strictEqual(found[0], 'example.community');
});
