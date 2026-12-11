// Runs against the built node: `npm test` builds first.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { Tinyfish } = require('../dist/nodes/Tinyfish/Tinyfish.node.js');

/** A minimal IExecuteFunctions: one input item, fixed parameters, recorded requests. */
function context(params, respond, { continueOnFail = false } = {}) {
	const requests = [];
	return {
		requests,
		getInputData: () => [{ json: {} }],
		getNodeParameter: (name, _i, fallback) => (name in params ? params[name] : fallback),
		getNode: () => ({ name: 'TinyFish', type: 'n8n-nodes-tinyfish.tinyfish', typeVersion: 1 }),
		continueOnFail: () => continueOnFail,
		helpers: {
			httpRequestWithAuthentication: async (credential, options) => {
				requests.push({ credential, ...options });
				return respond(options);
			},
			returnJsonArray: (data) => (Array.isArray(data) ? data : [data]).map((json) => ({ json })),
			constructExecutionMetaData: (items, { itemData }) =>
				items.map((item) => ({ ...item, pairedItem: itemData })),
		},
	};
}

const run = (ctx) => new Tinyfish().execute.call(ctx);

test('search sends the query and filters to the Search API and returns one item per result', async () => {
	const ctx = context(
		{
			operation: 'search',
			query: 'n8n web search',
			searchOptions: {
				includeDomains: 'https://www.Docs.n8n.io/path, github.com',
				location: 'US',
				language: 'en',
				page: 1,
			},
		},
		() => ({
			query: 'n8n web search',
			results: [
				{ position: 1, title: 'One', url: 'https://docs.n8n.io/a', snippet: 'a' },
				{ position: 2, title: 'No URL' },
				{ position: 3, title: 'Two', url: 'https://github.com/n8n-io/n8n', snippet: 'b' },
			],
		}),
	);

	const [items] = await run(ctx);

	assert.equal(ctx.requests.length, 1);
	const req = ctx.requests[0];
	assert.equal(req.credential, 'tinyfishApi');
	assert.equal(req.method, 'GET');
	assert.equal(req.url, 'https://api.search.tinyfish.ai');
	assert.deepEqual(req.qs, {
		query: 'n8n web search',
		include_domains: 'docs.n8n.io,github.com',
		location: 'US',
		language: 'en',
		page: 1,
	});
	assert.equal(req.body, undefined);
	assert.deepEqual(
		items.map((item) => item.json.title),
		['One', 'Two'],
	);
	assert.deepEqual(items[0].pairedItem, { item: 0 });
});

test('search drops results from excluded domains even when the API returns them', async () => {
	const ctx = context(
		{ operation: 'search', query: 'onyx', searchOptions: { excludeDomains: 'github.com' } },
		() => ({
			results: [
				{ title: 'Kept', url: 'https://docs.onyx.app/' },
				{ title: 'Leaked', url: 'https://github.com/onyx-dot-app/onyx' },
				{ title: 'Leaked sub', url: 'https://gist.github.com/x' },
				{ title: 'Not github', url: 'https://notgithub.com/' },
			],
		}),
	);

	const [items] = await run(ctx);

	assert.equal(ctx.requests[0].qs.exclude_domains, 'github.com');
	assert.deepEqual(
		items.map((item) => item.json.title),
		['Kept', 'Not github'],
	);
});

test('fetch posts URLs in batches of 10 and keeps failed pages as items', async () => {
	const urls = Array.from({ length: 12 }, (_, i) => `https://example.com/${i}`);
	const ctx = context(
		{
			operation: 'fetch',
			urls: `${urls.slice(0, 6).join(', ')}\n${urls.slice(6).join('\n')}\nhttps://example.com/0`,
			fetchOptions: { format: 'html', links: true },
		},
		(options) => ({
			results: options.body.urls
				.filter((u) => !u.endsWith('/11'))
				.map((u) => ({ url: u, title: 't', text: 'body' })),
			errors: options.body.urls
				.filter((u) => u.endsWith('/11'))
				.map((u) => ({ url: u, error: 'page_not_found', status: 404 })),
		}),
	);

	const [items] = await run(ctx);

	assert.deepEqual(
		ctx.requests.map((r) => [r.method, r.url, r.body.urls.length, r.body.format, r.body.links]),
		[
			['POST', 'https://api.fetch.tinyfish.ai', 10, 'html', true],
			['POST', 'https://api.fetch.tinyfish.ai', 2, 'html', true],
		],
	);
	assert.equal(items.length, 12);
	const failed = items.filter((item) => item.json.success === false);
	assert.deepEqual(failed.map((item) => item.json), [
		{ success: false, url: 'https://example.com/11', error: 'page_not_found', status: 404 },
	]);
});

test('fetch keeps commas inside a URL and drops list commas', async () => {
	const ctx = context(
		{
			operation: 'fetch',
			urls: 'https://en.wikipedia.org/wiki/Washington,_D.C., https://example.com/a,\nhttps://example.com/b',
		},
		(options) => ({ results: options.body.urls.map((u) => ({ url: u, text: 'x' })), errors: [] }),
	);

	await run(ctx);

	assert.deepEqual(ctx.requests[0].body.urls, [
		'https://en.wikipedia.org/wiki/Washington,_D.C.',
		'https://example.com/a',
		'https://example.com/b',
	]);
});

test('fetch keeps pages already read when a later batch fails', async () => {
	const urls = Array.from({ length: 12 }, (_, i) => `https://example.com/${i}`);
	let call = 0;
	const ctx = context({ operation: 'fetch', urls: urls.join('\n') }, (options) => {
		call += 1;
		if (call === 2) throw new Error('Service unavailable');
		return { results: options.body.urls.map((u) => ({ url: u, text: 'x' })), errors: [] };
	});

	const [items] = await run(ctx);

	assert.equal(items.length, 12);
	assert.equal(items.filter((item) => item.json.success === true).length, 10);
	const failed = items.filter((item) => item.json.success === false).map((item) => item.json.url);
	assert.deepEqual(failed, ['https://example.com/10', 'https://example.com/11']);
	assert.match(items[11].json.error, /Service unavailable/);
});

test('fetch still fails the item when the first batch fails', async () => {
	const ctx = context({ operation: 'fetch', urls: 'https://example.com/a' }, () => {
		throw new Error('Unauthorized');
	});

	await assert.rejects(run(ctx));
});

test('fetch with no URLs fails the item with a clear message', async () => {
	const ctx = context({ operation: 'fetch', urls: ' , \n' }, () => ({}));

	await assert.rejects(run(ctx), /Add at least one URL to fetch/);
	assert.equal(ctx.requests.length, 0);
});

test('agent runs still go to the Agent API', async () => {
	const ctx = context(
		{ operation: 'runSync', url: 'https://example.com', goal: 'Get the title', options: {} },
		() => ({ status: 'COMPLETED', result: { title: 'Example' } }),
	);

	const [items] = await run(ctx);

	assert.equal(ctx.requests[0].url, 'https://agent.tinyfish.ai/v1/automation/run');
	assert.equal(ctx.requests[0].body.goal, 'Get the title');
	assert.equal(items[0].json.status, 'COMPLETED');
});

test('the operation default stays runSse so saved workflows keep their behaviour', () => {
	const operation = new Tinyfish().description.properties.find((p) => p.name === 'operation');
	assert.equal(operation.default, 'runSse');
	assert.deepEqual(
		operation.options.map((o) => o.value).slice(0, 2),
		['search', 'fetch'],
	);
});
