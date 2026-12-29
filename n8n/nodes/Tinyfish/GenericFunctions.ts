import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	IHttpRequestOptions,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeOperationError } from 'n8n-workflow';

import { CLIENT_HEADERS } from './clientHeaders';

const API_BASE_URL = 'https://agent.tinyfish.ai';
export const SEARCH_URL = 'https://api.search.tinyfish.ai';
export const FETCH_URL = 'https://api.fetch.tinyfish.ai';
export const FETCH_MAX_URLS = 10;

/**
 * Map known TinyFish API error codes to actionable user messages.
 */
function getActionableMessage(error: unknown): string | undefined {
	const cause = (error as Record<string, unknown>)?.cause as Record<string, unknown> | undefined;
	const body = cause?.body as Record<string, unknown> | undefined;
	const errorObj = body?.error as Record<string, unknown> | undefined;

	if (!errorObj) return undefined;

	const code = errorObj.code as string | undefined;
	const message = errorObj.message as string | undefined;
	const details = errorObj.details as Record<string, string> | undefined;

	switch (code) {
		case 'MISSING_API_KEY':
			return 'API key is missing. Add your TinyFish API key in the node credentials.';
		case 'INVALID_API_KEY':
			return 'Invalid API key. Verify your key at https://agent.tinyfish.ai/api-keys or generate a new one.';
		case 'UNAUTHORIZED':
			return 'Authentication failed. Check your account status at https://agent.tinyfish.ai/api-keys.';
		case 'FORBIDDEN':
			return 'Insufficient credits or no active subscription. Check your account at https://agent.tinyfish.ai/api-keys.';
		case 'NOT_FOUND':
			return `${message || 'Resource not found'}. Verify the run ID is correct.`;
		case 'INVALID_INPUT': {
			if (details) {
				const detailStr = Object.entries(details)
					.map(([k, v]) => `${k}: ${v}`)
					.join(', ');
				return `Invalid input (${detailStr}). Check your URL and goal parameters.`;
			}
			return `Invalid input: ${message || 'Validation failed'}. Check your URL and goal parameters.`;
		}
		case 'RATE_LIMIT_EXCEEDED':
			return 'Rate limit exceeded. Wait a few minutes and try again, or reduce request frequency.';
		case 'INTERNAL_ERROR':
			return `TinyFish server error: ${message || 'An unexpected error occurred'}. Try again later.`;
		default:
			return undefined;
	}
}

/**
 * Make an authenticated request to the TinyFish API. `path` is either a path on
 * the Agent API or a full https URL (Search and Fetch have their own hosts).
 * Sends each request once: there is no retry here, so a failed agent run is never
 * started twice. Use the node's Retry On Fail setting to retry.
 */
export async function tinyfishApiRequest(
	this: IExecuteFunctions,
	method: IHttpRequestMethods,
	path: string,
	body: IDataObject = {},
	qs: IDataObject = {},
	options: Partial<IHttpRequestOptions> = {},
): Promise<IDataObject> {
	const requestOptions: IHttpRequestOptions = {
		method,
		url: /^https:\/\//.test(path) ? path : `${API_BASE_URL}${path}`,
		qs,
		json: true,
		...options,
	};

	if (Object.keys(body).length > 0) {
		requestOptions.body = body;
	}

	try {
		return (await this.helpers.httpRequestWithAuthentication.call(
			this,
			'tinyfishApi',
			requestOptions,
		)) as IDataObject;
	} catch (error) {
		const actionableMessage = getActionableMessage(error);
		if (actionableMessage) {
			throw new NodeApiError(this.getNode(), error as JsonObject, {
				message: actionableMessage,
			});
		}
		throw new NodeApiError(this.getNode(), error as JsonObject);
	}
}

/**
 * Build the automation payload from node parameters.
 * Mirrors dify/tools/base.py _build_automation_payload().
 */
export function buildAutomationPayload(this: IExecuteFunctions, itemIndex: number): IDataObject {
	const url = this.getNodeParameter('url', itemIndex) as string;
	const goal = this.getNodeParameter('goal', itemIndex) as string;
	const options = this.getNodeParameter('options', itemIndex, {}) as IDataObject;

	const payload: IDataObject = {
		url,
		goal,
		browser_profile: (options.browserProfile as string) || 'lite',
		api_integration: 'n8n',
	};

	if (options.proxyEnabled) {
		const proxyConfig: IDataObject = { enabled: true };
		if (options.proxyCountryCode) {
			proxyConfig.country_code = options.proxyCountryCode as string;
		}
		payload.proxy_config = proxyConfig;
	}

	return payload;
}

/**
 * Consume an SSE stream from the TinyFish run-sse endpoint.
 * Uses native fetch() for streaming support.
 * Returns the final COMPLETE result as structured JSON.
 */
export async function consumeSseStream(
	this: IExecuteFunctions,
	payload: IDataObject,
): Promise<IDataObject> {
	const credentials = await this.getCredentials('tinyfishApi');
	const apiKey = credentials.apiKey as string;

	let lastProgress = '';
	const response = await fetch(`${API_BASE_URL}/v1/automation/run-sse`, {
		method: 'POST',
		headers: {
			'X-API-Key': apiKey,
			'Content-Type': 'application/json',
			...CLIENT_HEADERS,
		},
		body: JSON.stringify(payload),
	});

	if (!response.ok) {
		const errorText = await response.text();
		throw new NodeOperationError(
			this.getNode(),
			`API request failed with status ${response.status}: ${errorText}`,
		);
	}

	if (!response.body) {
		throw new NodeOperationError(this.getNode(), 'Response body is empty');
	}

	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	let finalResult: IDataObject | null = null;
	let runId = '';
	let streamingUrl = '';

	while (true) {
		const { done, value } = await reader.read();

		buffer += decoder.decode(value, { stream: true });
		if (done) {
			buffer += decoder.decode();
		}
		const lines = buffer.split('\n');
		buffer = lines.pop() ?? '';

		for (const line of lines) {
			if (!line.startsWith('data: ')) continue;

			let eventData: IDataObject;
			try {
				eventData = JSON.parse(line.slice(6)) as IDataObject;
			} catch {
				continue;
			}

			const eventType = eventData.type as string;

			// The API sends run_id, streaming_url and result (see the SSE API reference);
			// the camelCase names are kept as a fallback.
			if (!runId) runId = (eventData.run_id as string) || (eventData.runId as string) || '';

			if (eventType === 'STREAMING_URL') {
				streamingUrl =
					(eventData.streaming_url as string) || (eventData.streamingUrl as string) || '';
			} else if (eventType === 'PROGRESS') {
				lastProgress = (eventData.purpose as string) || '';
			} else if (eventType === 'COMPLETE') {
				const status = eventData.status as string;
				if (status === 'COMPLETED') {
					finalResult = {
						status: 'COMPLETED',
						runId,
						streamingUrl,
						lastProgress,
						resultJson: eventData.result ?? eventData.resultJson ?? {},
					};
				} else {
					finalResult = {
						status: status || 'FAILED',
						runId,
						lastProgress,
						error: eventData.error || 'Unknown error',
					};
				}
			}
		}

		if (done) break;
	}

	if (!finalResult) {
		throw new NodeOperationError(this.getNode(), 'SSE stream ended without a COMPLETE event');
	}

	return finalResult;
}

/** Bare host names for the Search API domain filters, e.g. `https://www.Example.com/x` -> `example.com`. */
export function toDomainList(value: string | undefined): string[] {
	const hosts = (value ?? '')
		.split(/[\s,]+/)
		.map((d) =>
			d
				.trim()
				.toLowerCase()
				.replace(/^[a-z]+:\/\//, '')
				.split('/')[0]
				.replace(/^www\./, ''),
		)
		.filter(Boolean);
	return [...new Set(hosts)];
}

function hostMatches(url: string, domains: string[]): boolean {
	let host: string;
	try {
		host = new URL(url).hostname.toLowerCase().replace(/^www\./, '');
	} catch {
		return false;
	}
	return domains.some((d) => host === d || host.endsWith(`.${d}`));
}

/**
 * Search the web. Returns the API's results, dropping any result from an
 * excluded domain: the API can return a few pages from an excluded domain.
 */
export async function tinyfishSearch(
	this: IExecuteFunctions,
	itemIndex: number,
): Promise<IDataObject[]> {
	const query = this.getNodeParameter('query', itemIndex) as string;
	const options = this.getNodeParameter('searchOptions', itemIndex, {}) as IDataObject;

	const qs: IDataObject = { query };
	const include = toDomainList(options.includeDomains as string | undefined);
	const exclude = toDomainList(options.excludeDomains as string | undefined);
	if (include.length) qs.include_domains = include.join(',');
	if (exclude.length) qs.exclude_domains = exclude.join(',');
	if (options.location) qs.location = options.location;
	if (options.language) qs.language = options.language;
	if (options.page) qs.page = options.page;
	// The Search API takes a JSON-encoded fetch configuration; "{}" uses its defaults
	if (options.fetchPageContent === true) qs.fetch = '{}';

	const response = await tinyfishApiRequest.call(this, 'GET', SEARCH_URL, {}, qs);
	const results = Array.isArray(response.results) ? (response.results as IDataObject[]) : [];
	return results.filter((r) => typeof r.url === 'string' && !hostMatches(r.url, exclude));
}

/**
 * Split the Fetch URLs field into unique URLs. Separators are whitespace, and a
 * comma that is followed by another http(s) URL. Any other comma stays in the
 * URL (`.../wiki/Washington,_D.C.`), and commas left at either end of a token
 * (`a.com, b.com`, `a.com ,b.com`) are list separators and are dropped.
 */
export function splitUrlList(raw: string): string[] {
	return [
		...new Set(
			raw
				.split(/\s+|,(?=\s*https?:\/\/)/i)
				.map((u) => u.replace(/^,+|,+$/g, ''))
				.filter(Boolean),
		),
	];
}

/**
 * Read pages as clean text. Sends up to 10 URLs per request. Pages the API could
 * not read come back with `success: false` and the reason, so one bad URL does
 * not fail the item. A failed request fails the node, unless it continues on
 * fail and some pages were already read: then those are kept and the URLs not
 * attempted come back with `success: false, error: 'request_failed'`.
 */
export async function tinyfishFetch(
	this: IExecuteFunctions,
	itemIndex: number,
): Promise<IDataObject[]> {
	const rawUrls = this.getNodeParameter('urls', itemIndex) as string;
	const options = this.getNodeParameter('fetchOptions', itemIndex, {}) as IDataObject;
	const urls = splitUrlList(rawUrls);
	if (urls.length === 0) {
		throw new NodeOperationError(this.getNode(), 'Add at least one URL to fetch', {
			itemIndex,
		});
	}

	const pages: IDataObject[] = [];
	for (let i = 0; i < urls.length; i += FETCH_MAX_URLS) {
		const body: IDataObject = {
			urls: urls.slice(i, i + FETCH_MAX_URLS),
			format: (options.format as string) || 'markdown',
		};
		if (options.links) body.links = true;
		if (options.imageLinks) body.image_links = true;

		let response: IDataObject;
		try {
			response = await tinyfishApiRequest.call(this, 'POST', FETCH_URL, body);
		} catch (error) {
			// Fail the node like any other request error, so the workflow's On Error
			// setting decides what happens. Only when it continues on fail do we keep
			// the pages already read and report the URLs not attempted.
			if (pages.length === 0 || !this.continueOnFail()) {
				// tinyfishApiRequest already wraps request errors in NodeApiError; pass those on as they are
				throw error instanceof NodeApiError || error instanceof NodeOperationError
					? error
					: new NodeApiError(this.getNode(), error as JsonObject, { itemIndex });
			}
			const message = (error as Error).message;
			for (const url of urls.slice(i)) {
				pages.push({ success: false, url, error: 'request_failed', message });
			}
			break;
		}
		for (const page of (response.results as IDataObject[] | undefined) ?? []) {
			pages.push({ success: true, ...page });
		}
		for (const failure of (response.errors as IDataObject[] | undefined) ?? []) {
			pages.push({ success: false, ...failure });
		}
	}
	return pages;
}
