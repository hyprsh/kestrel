# The API

The [API reference](/api/reference/) renders every operation of the REST API, so you can read it before you install Kestrel. A running instance serves its own spec at `{base}/api/v2/openapi.json`, without a login. Both are built from the contract in [`server/src/api/contract`](../../server/src/api/contract/).

## Authentication

Scripts authenticate with the single full-access key from Settings > Account > API key (or `KESTREL_API_KEY`, see [Configuration](configuration.md#kestrel_api_key)), sent as `X-Api-Key: kst_...`. Only the header works. Bad keys are throttled like failed logins.

```sh
curl -H "X-Api-Key: kst_..." http://localhost:7676/api/v2/system/status
```

Behind a reverse proxy, or with `KESTREL_BASE_URL` set, the API root moves with the base: `https://example.com/kestrel/api/v2/system/status`. See [KESTREL_BASE_URL](configuration.md#kestrel_base_url).
