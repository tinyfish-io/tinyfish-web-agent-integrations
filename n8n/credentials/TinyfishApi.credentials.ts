import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
} from 'n8n-workflow';

import { CLIENT_HEADERS } from '../nodes/Tinyfish/clientHeaders';

export class TinyfishApi implements ICredentialType {
	name = 'tinyfishApi';

	displayName = 'TinyFish API';

	icon = { light: 'file:tinyfish.svg', dark: 'file:tinyfish.dark.svg' } as const;

	documentationUrl = 'https://docs.tinyfish.ai';

	properties: INodeProperties[] = [
		{
			displayName: 'API Key',
			name: 'apiKey',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'Your TinyFish API key, used for Search, Fetch and the Web Agent. Get one at https://agent.tinyfish.ai/api-keys.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				'X-API-Key': '={{$credentials.apiKey}}',
				...CLIENT_HEADERS,
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL: 'https://agent.tinyfish.ai',
			url: '/v1/runs',
			method: 'GET',
			qs: { limit: '1' },
		},
	};
}
