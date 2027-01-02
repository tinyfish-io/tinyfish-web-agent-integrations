export interface TinyFishSearchParams {
  query: string;
  purpose?: string;
  location?: string;
  language?: string;
  domain_type?: 'web' | 'news' | 'research_paper';
  include_domains?: string;
  exclude_domains?: string;
  after_date?: string;
  before_date?: string;
  recency_minutes?: number;
  page?: number;
  [key: string]: unknown;
}

export interface TinyFishFetchBody {
  urls: string[];
  purpose?: string;
  format?: 'markdown' | 'html';
  links?: boolean;
  image_links?: boolean;
}

export interface TinyFishResponse {
  status: number;
  body: unknown;
}

export interface TinyFishClient {
  search(params: TinyFishSearchParams): Promise<TinyFishResponse>;
  fetch(body: TinyFishFetchBody): Promise<TinyFishResponse>;
}

const ALLOWED_SEARCH_QUERY_KEYS = [
  'query',
  'purpose',
  'location',
  'language',
  'domain_type',
  'include_domains',
  'exclude_domains',
  'after_date',
  'before_date',
  'recency_minutes',
  'page',
] as const;

export class HttpTinyFishClient implements TinyFishClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly clientName: string,
    private readonly fetchImpl: typeof globalThis.fetch = globalThis.fetch
  ) {}

  private headers(extra?: Record<string, string>): Record<string, string> {
    return {
      'X-API-Key': this.apiKey,
      'X-TF-Client-Name': this.clientName,
      Accept: 'application/json',
      ...extra,
    };
  }

  async search(params: TinyFishSearchParams): Promise<TinyFishResponse> {
    const qs = new URLSearchParams();
    for (const key of ALLOWED_SEARCH_QUERY_KEYS) {
      const val = params[key];
      if (val !== undefined && val !== null && val !== '') {
        qs.set(key, String(val));
      }
    }
    const url = `${this.baseUrl}/v1/search?${qs.toString()}`;
    const res = await this.fetchImpl(url, {
      method: 'GET',
      headers: this.headers(),
    });
    const text = await res.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }
    return { status: res.status, body };
  }

  async fetch(payload: TinyFishFetchBody): Promise<TinyFishResponse> {
    const url = `${this.baseUrl}/v1/fetch`;
    const res = await this.fetchImpl(url, {
      method: 'POST',
      headers: this.headers({ 'Content-Type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    const text = await res.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      body = { raw: text };
    }
    return { status: res.status, body };
  }
}
