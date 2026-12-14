export const TINYFISH_DOMAIN_TYPES = ["web", "news", "research_paper"] as const;
export type TinyFishDomainType = (typeof TINYFISH_DOMAIN_TYPES)[number];
export const TINYFISH_MAX_SEARCH_COUNT = 10;
export const TINYFISH_MAX_PAGE = 10;
export const TINYFISH_MAX_RECENCY_MINUTES = 5_256_000;
