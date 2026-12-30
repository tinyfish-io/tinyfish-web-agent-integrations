import type { INodeProperties } from 'n8n-workflow';

export const operationField: INodeProperties = {
	displayName: 'Operation',
	name: 'operation',
	type: 'options',
	noDataExpression: true,
	// Stays runSse: n8n does not save a parameter left at its default, so a new
	// default would change existing workflows.
	default: 'runSse',
	options: [
		{
			name: 'Fetch',
			value: 'fetch',
			action: 'Fetch page content',
			description:
				'Read up to 10 URLs at once, rendered in a real browser so JavaScript pages work, and get clean markdown, HTML or JSON. One output item per page.',
		},
		{
			name: 'Get Run',
			value: 'getRun',
			action: 'Get run details',
			description: 'Retrieve the status and result of a previously started async run by its ID',
		},
		{
			name: 'List Runs',
			value: 'listRuns',
			action: 'List automation runs',
			description:
				'List past automation runs with optional status filter. Useful for monitoring or retrieving results.',
		},
		{
			name: 'Run (Async)',
			value: 'runAsync',
			action: 'Run automation asynchronously',
			description:
				'Returns a run ID immediately without waiting. Use with Get Run to poll for results. Best for batch processing multiple URLs in parallel.',
		},
		{
			name: 'Run (SSE Streaming)',
			value: 'runSse',
			action: 'Run automation with SSE streaming',
			description:
				'Recommended for most tasks. Streams real-time progress events and returns the final result. Best for tasks that may take 30+ seconds.',
		},
		{
			name: 'Run (Sync)',
			value: 'runSync',
			action: 'Run automation synchronously',
			description:
				'Execute and wait for the complete result in a single response. Use for quick extractions under 60 seconds.',
		},
		{
			name: 'Search',
			value: 'search',
			action: 'Search the web',
			description:
				'Search the web and get ranked results with title, URL and snippet. One output item per result. Free tier available.',
		},
	],
};

export const searchFields: INodeProperties[] = [
	{
		displayName: 'Query',
		name: 'query',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'best open source vector databases 2026',
		description: 'What to search the web for',
		displayOptions: {
			show: {
				operation: ['search'],
			},
		},
	},
	{
		displayName: 'Options',
		name: 'searchOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: {
			show: {
				operation: ['search'],
			},
		},
		options: [
			{
				displayName: 'Exclude Domains',
				name: 'excludeDomains',
				type: 'string',
				default: '',
				placeholder: 'reddit.com, pinterest.com',
				description:
					'Comma-separated domains to leave out of the results. Subdomains are left out too.',
			},
			{
				displayName: 'Fetch Page Content',
				name: 'fetchPageContent',
				type: 'boolean',
				default: false,
				description:
					"Whether to also read each result's page and return it in the result's fetch field (text, title, final_url), or fetch_error when that page could not be read. Slower than a search without it.",
			},
			{
				displayName: 'Include Domains',
				name: 'includeDomains',
				type: 'string',
				default: '',
				placeholder: 'docs.python.org, github.com',
				description: 'Comma-separated domains to search only within',
			},
			{
				displayName: 'Language',
				name: 'language',
				type: 'string',
				default: '',
				placeholder: 'en',
				description: 'Two-letter language code for the results, such as en, de or ja',
			},
			{
				displayName: 'Location',
				name: 'location',
				type: 'string',
				default: '',
				placeholder: 'US',
				description: 'Two-letter country code to search from, such as US, GB or JP',
			},
			{
				displayName: 'Page',
				name: 'page',
				type: 'number',
				default: 0,
				typeOptions: { minValue: 0, maxValue: 10 },
				description: 'Results page, starting at 0. Each page has up to 10 results.',
			},
		],
	},
];

export const fetchFields: INodeProperties[] = [
	{
		displayName: 'URLs',
		name: 'urls',
		type: 'string',
		typeOptions: { rows: 3 },
		default: '',
		required: true,
		placeholder: 'https://example.com/pricing, https://example.com/docs',
		description:
			'One or more URLs to read, separated by commas, spaces or new lines. A comma inside a URL is kept. Up to 10 are fetched per request; more are sent in batches.',
		displayOptions: {
			show: {
				operation: ['fetch'],
			},
		},
	},
	{
		displayName: 'Options',
		name: 'fetchOptions',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: {
			show: {
				operation: ['fetch'],
			},
		},
		options: [
			{
				displayName: 'Format',
				name: 'format',
				type: 'options',
				default: 'markdown',
				options: [
					{ name: 'Markdown', value: 'markdown' },
					{ name: 'HTML', value: 'html' },
					{ name: 'JSON', value: 'json', description: 'A structured document tree' },
				],
			},
			{
				displayName: 'Include Links',
				name: 'links',
				type: 'boolean',
				default: false,
				description: 'Whether to also return the links found on each page',
			},
			{
				displayName: 'Include Image Links',
				name: 'imageLinks',
				type: 'boolean',
				default: false,
				description: 'Whether to also return the image URLs found on each page',
			},
		],
	},
];

export const runFields: INodeProperties[] = [
	{
		displayName: 'URL',
		name: 'url',
		type: 'string',
		default: '',
		required: true,
		validateType: 'url',
		placeholder: 'https://example.com',
		description:
			'The website URL to navigate to. Must include https://. The AI browser will load this page and execute the goal.',
		displayOptions: {
			show: {
				operation: ['runSse', 'runSync', 'runAsync'],
			},
		},
	},
	{
		displayName: 'Goal',
		name: 'goal',
		type: 'string',
		typeOptions: { rows: 4 },
		default: '',
		required: true,
		placeholder:
			'Extract all product names and prices. Return as JSON array with keys: name, price.',
		description:
			'Natural language instruction for what to accomplish on the website. For best results: specify the exact JSON schema you want returned, include termination conditions (e.g., stop after 20 items), and handle edge cases explicitly (e.g., if price shows Contact Us, set to null). Use numbered steps for multi-step workflows.',
		displayOptions: {
			show: {
				operation: ['runSse', 'runSync', 'runAsync'],
			},
		},
	},
	{
		displayName: 'Options',
		name: 'options',
		type: 'collection',
		placeholder: 'Add Option',
		default: {},
		displayOptions: {
			show: {
				operation: ['runSse', 'runSync', 'runAsync'],
			},
		},
		options: [
			{
				displayName: 'Browser Profile',
				name: 'browserProfile',
				type: 'options',
				default: 'lite',
				description:
					'Browser profile to use for execution. Start with Lite for speed; switch to Stealth if you get blocked.',
				options: [
					{
						name: 'Lite (Standard)',
						value: 'lite',
						description: 'Fast standard browser for sites without bot protection',
					},
					{
						name: 'Stealth (Anti-Detection)',
						value: 'stealth',
						description:
							'Anti-detection browser for sites with Cloudflare, DataDome, or CAPTCHAs. Slower but bypasses bot detection. Pair with proxy for best results.',
					},
				],
			},
			{
				displayName: 'Enable Proxy',
				name: 'proxyEnabled',
				type: 'boolean',
				default: false,
				description:
					'Whether to route the browser through a geographic proxy. Recommended when using Stealth mode for geo-restricted or bot-protected sites.',
			},
			{
				displayName: 'Proxy Country',
				name: 'proxyCountryCode',
				type: 'options',
				default: 'US',
				description:
					"Geographic location for the proxy. Choose the country closest to the target site's expected region.",
				displayOptions: {
					show: {
						proxyEnabled: [true],
					},
				},
				options: [
					{ name: 'Australia', value: 'AU' },
					{ name: 'Canada', value: 'CA' },
					{ name: 'France', value: 'FR' },
					{ name: 'Germany', value: 'DE' },
					{ name: 'Japan', value: 'JP' },
					{ name: 'United Kingdom', value: 'GB' },
					{ name: 'United States', value: 'US' },
				],
			},
		],
	},
];

export const getRunFields: INodeProperties[] = [
	{
		displayName: 'Run ID',
		name: 'runId',
		type: 'string',
		default: '',
		required: true,
		placeholder: 'run_abc123',
		description: 'The ID of the automation run to retrieve',
		displayOptions: {
			show: {
				operation: ['getRun'],
			},
		},
	},
];

const limitField: INodeProperties = {
	displayName: 'Limit',
	name: 'limit',
	type: 'number',
	default: 50,
	description: 'Max number of results to return',
	typeOptions: {
		minValue: 1,
		maxValue: 100,
	},
};

export const listRunsFields: INodeProperties[] = [
	{
		displayName: 'Return All',
		name: 'returnAll',
		type: 'boolean',
		default: false,
		description: 'Whether to return all results or only up to a given limit',
		displayOptions: {
			show: {
				operation: ['listRuns'],
			},
		},
	},
	// One Limit field per version. n8n fills in defaults before the node runs, so saved version 1
	// nodes with no saved Limit keep 20, and new version 2 nodes get 50.
	// Check @version first: n8n stops checking display conditions when it reaches an expression.
	{
		...limitField,
		default: 20,
		displayOptions: { show: { '@version': [1], operation: ['listRuns'], returnAll: [false] } },
	},
	{
		...limitField,
		displayOptions: {
			show: { '@version': [{ _cnd: { gte: 2 } }], operation: ['listRuns'], returnAll: [false] },
		},
	},
	{
		displayName: 'Filters',
		name: 'filters',
		type: 'collection',
		placeholder: 'Add Filter',
		default: {},
		displayOptions: {
			show: {
				operation: ['listRuns'],
			},
		},
		options: [
			{
				displayName: 'Status',
				name: 'status',
				type: 'options',
				default: '',
				description: 'Filter runs by status',
				options: [
					{ name: 'All', value: '' },
					{ name: 'Cancelled', value: 'CANCELLED' },
					{ name: 'Completed', value: 'COMPLETED' },
					{ name: 'Failed', value: 'FAILED' },
					{ name: 'Pending', value: 'PENDING' },
					{ name: 'Running', value: 'RUNNING' },
				],
			},
		],
	},
];
