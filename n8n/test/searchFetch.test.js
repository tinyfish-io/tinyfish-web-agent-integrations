// Runs against the built node: `npm test` builds first.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { Workflow } = require('n8n-workflow');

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

// Each case: what a user types in the URLs field, and the URLs that must be sent.
const URL_LIST_CASES = [
	['comma, no space', 'https://a.com,https://b.com', ['https://a.com', 'https://b.com']],
	['space before the comma', 'https://a.com ,https://b.com', ['https://a.com', 'https://b.com']],
	['comma and space (the placeholder)', 'https://a.com, https://b.com', ['https://a.com', 'https://b.com']],
	['new lines', 'https://a.com\nhttps://b.com\r\nhttps://c.com', ['https://a.com', 'https://b.com', 'https://c.com']],
	['new lines with trailing commas', 'https://a.com,\nhttps://b.com,', ['https://a.com', 'https://b.com']],
	['comma inside a URL', 'https://en.wikipedia.org/wiki/Washington,_D.C.', ['https://en.wikipedia.org/wiki/Washington,_D.C.']],
	[
		'comma inside a URL, then a comma list',
		'https://en.wikipedia.org/wiki/Washington,_D.C.,https://b.com , http://c.com',
		['https://en.wikipedia.org/wiki/Washington,_D.C.', 'https://b.com', 'http://c.com'],
	],
	['upper-case scheme after a comma', 'https://a.com,HTTPS://b.com', ['https://a.com', 'HTTPS://b.com']],
	['duplicates', 'https://a.com,https://a.com', ['https://a.com']],
];

for (const [name, input, expected] of URL_LIST_CASES) {
	test(`fetch splits the URL list: ${name}`, async () => {
		const ctx = context({ operation: 'fetch', urls: input }, (options) => ({
			results: options.body.urls.map((u) => ({ url: u, text: 'x' })),
			errors: [],
		}));

		await run(ctx);

		assert.deepEqual(ctx.requests[0].body.urls, expected);
	});
}

/** 12 URLs; the second batch (URLs 10 and 11) fails with a 503. */
function failingSecondBatch(opts) {
	const urls = Array.from({ length: 12 }, (_, i) => `https://example.com/${i}`);
	let call = 0;
	return context(
		{ operation: 'fetch', urls: urls.join('\n') },
		(options) => {
			call += 1;
			if (call === 2) {
				const error = new Error('Service unavailable');
				error.httpCode = '503';
				throw error;
			}
			return { results: options.body.urls.map((u) => ({ url: u, text: 'x' })), errors: [] };
		},
		opts,
	);
}

test('fetch fails the node when a later batch fails (On Error: stop)', async () => {
	const ctx = failingSecondBatch();

	await assert.rejects(run(ctx), /Service unavailable/);
	assert.equal(ctx.requests.length, 2);
});

test('fetch keeps pages already read when a later batch fails and the node continues on fail', async () => {
	const ctx = failingSecondBatch({ continueOnFail: true });

	const [items] = await run(ctx);

	assert.equal(items.length, 12);
	assert.equal(items.filter((item) => item.json.success === true).length, 10);
	const failed = items.filter((item) => item.json.success === false).map((item) => item.json);
	assert.deepEqual(
		failed.map((f) => [f.url, f.error]),
		[
			['https://example.com/10', 'request_failed'],
			['https://example.com/11', 'request_failed'],
		],
	);
	assert.match(failed[1].message, /Service unavailable/);
});

test('fetch still fails the item when the first batch fails', async () => {
	const ctx = context({ operation: 'fetch', urls: 'https://example.com/a' }, () => {
		throw new Error('Unauthorized');
	});

	await assert.rejects(run(ctx));
});

test('fetch with continue on fail turns a first-batch error (bad key) into an error item', async () => {
	const ctx = context(
		{ operation: 'fetch', urls: 'https://example.com/a' },
		() => {
			throw new Error('Unauthorized');
		},
		{ continueOnFail: true },
	);

	const [items] = await run(ctx);

	assert.equal(ctx.requests.length, 1);
	assert.equal(items.length, 1);
	assert.match(items[0].json.error, /Unauthorized|problem/i);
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
	// n8n's linter wants operation options alphabetized by name
	assert.deepEqual(
		operation.options.map((o) => o.value),
		['fetch', 'getRun', 'listRuns', 'runAsync', 'runSse', 'runSync', 'search'],
	);
});

// A real Search response with fetch "{}", trimmed to one page that was read and one that was not.
const searchWithFetch = require('./search-with-fetch.json');

test('search sends no fetch parameter when Fetch Page Content is off or not set', async () => {
	for (const searchOptions of [{}, { fetchPageContent: false }]) {
		const ctx = context({ operation: 'search', query: 'q', searchOptions }, () => ({ results: [] }));
		await run(ctx);
		assert.deepEqual(ctx.requests[0].qs, { query: 'q' });
	}
});

test('search with Fetch Page Content sends fetch={} and passes fetch and fetch_error through', async () => {
	const ctx = context(
		{ operation: 'search', query: 'example domain iana', searchOptions: { fetchPageContent: true } },
		() => searchWithFetch,
	);

	const [items] = await run(ctx);

	assert.deepEqual(ctx.requests[0].qs, { query: 'example domain iana', fetch: '{}' });
	assert.equal(items.length, 2);
	assert.deepEqual(items[0].json.fetch, searchWithFetch.results[0].fetch);
	assert.equal(items[0].json.fetch.final_url, 'http://www.iana.org/help/example-domains');
	assert.deepEqual(items[1].json.fetch_error, {
		error: 'Content fetch temporarily unavailable',
		status: 503,
	});
	assert.equal('fetch' in items[1].json, false);
});

test('the Fetch Page Content option is an off-by-default boolean under Search options', () => {
	const { description } = new Tinyfish();
	const options = description.properties.find((p) => p.name === 'searchOptions').options;
	const option = options.find((o) => o.name === 'fetchPageContent');
	assert.equal(option.type, 'boolean');
	assert.equal(option.default, false);
	assert.deepEqual(
		options.map((o) => o.displayName),
		[...options.map((o) => o.displayName)].sort(),
	);
});

// Loads a saved node through n8n's real Workflow class, which fills in parameter defaults
// before the node runs, and reads parameters from that node like n8n does.
function workflowContext(params, respond, typeVersion) {
	const tinyfish = new Tinyfish();
	const node = {
		id: '1',
		name: 'TinyFish',
		type: 'n8n-nodes-tinyfish.tinyfish',
		typeVersion,
		position: [0, 0],
		parameters: { ...params },
	};
	const nodeTypes = {
		getByNameAndVersion: () => tinyfish,
		getKnownTypes: () => ({ [node.type]: tinyfish }),
	};
	const workflow = new Workflow({
		id: 'test',
		name: 'test',
		nodes: [node],
		connections: {},
		nodeTypes,
	});
	const loaded = workflow.getNode('TinyFish');
	const ctx = context(loaded.parameters, respond);
	ctx.getNode = () => loaded;
	return ctx;
}

test('List Runs keeps 20 for saved version 1 nodes that left Limit at its default, and uses 50 for version 2', async () => {
	const respond = () => ({ data: [], pagination: { has_more: false } });
	const cases = [
		{
			typeVersion: 1,
			params: { operation: 'listRuns', returnAll: false },
			expected: 20,
			defaultLimit: 20,
		},
		{ typeVersion: 1, params: { operation: 'listRuns' }, expected: 20 },
		{
			typeVersion: 1,
			params: { operation: 'listRuns', returnAll: false, limit: 35 },
			expected: 35,
			defaultLimit: 20,
		},
		{
			typeVersion: 1,
			params: { operation: 'listRuns', returnAll: false, limit: 50 },
			expected: 50,
			defaultLimit: 20,
		},
		{
			typeVersion: 2,
			params: { operation: 'listRuns', returnAll: false },
			expected: 50,
			defaultLimit: 50,
		},
		{ typeVersion: 2, params: { operation: 'listRuns' }, expected: 50 },
		{
			typeVersion: 2,
			params: { operation: 'listRuns', returnAll: false, limit: 50 },
			expected: 50,
			defaultLimit: 50,
		},
		{
			typeVersion: 2,
			params: { operation: 'listRuns', returnAll: false, limit: 7 },
			expected: 7,
			defaultLimit: 50,
		},
	];
	for (const c of cases) {
		const label = 'version ' + c.typeVersion + ' params ' + JSON.stringify(c.params);
		const ctx = workflowContext(c.params, respond, c.typeVersion);
		assert.equal(ctx.getNode().parameters.limit, c.expected, label);
		await run(ctx);
		assert.equal(ctx.requests.length, 1, label);
		const url = new URL(ctx.requests[0].url, 'https://agent.tinyfish.ai');
		const qsLimit = ctx.requests[0].qs?.limit ?? url.searchParams.get('limit');
		assert.equal(Number(qsLimit), c.expected, label);
	}
});

test('List Runs uses the version default when Return All is an expression', () => {
	for (const [typeVersion, expected] of [
		[1, 20],
		[2, 50],
	]) {
		const params = { operation: 'listRuns', returnAll: '={{ false }}' };
		const ctx = workflowContext(params, () => ({}), typeVersion);
		assert.equal(ctx.getNode().parameters.limit, expected, 'version ' + typeVersion);
		const saved = workflowContext({ ...params, limit: 35 }, () => ({}), typeVersion);
		assert.equal(saved.getNode().parameters.limit, 35, 'version ' + typeVersion);
	}
});

test('List Runs with Return All still pages through runs on both node versions', async () => {
	for (const typeVersion of [1, 2]) {
		const ctx = workflowContext(
			{ operation: 'listRuns', returnAll: true },
			() => ({ data: [], pagination: { has_more: false } }),
			typeVersion,
		);
		await run(ctx);
		assert.equal(ctx.requests.length, 1);
		assert.equal(Number(ctx.requests[0].qs.limit), 100);
	}
});
