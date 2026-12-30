# TinyFish API Postman Collection

A Postman collection for the TinyFish APIs: Search, Fetch, and the Web Agent.

## Use it

1. Import `TinyFish API.postman_collection.json` into Postman.
2. Set the `TINYFISH_API_KEY` collection variable to your API key. Create one at https://agent.tinyfish.ai/api-keys?utm_source=postman&utm_medium=integration.
3. Send requests. The collection sends the key in the `X-API-Key` header.

**Start Run (Async)** saves the returned `run_id` to the collection variable, so **Get Run** and **Cancel Run** use it automatically.

## Tested

`newman run "TinyFish API.postman_collection.json"` returned 200 for all six requests, and both test scripts passed.

This collection is not yet published on the Postman API Network. Publishing needs a TinyFish team workspace on Postman.
