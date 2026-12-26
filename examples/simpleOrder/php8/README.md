# simpleOrder PHP 8 worker

This containerized PHP 8 worker mirrors the Node.js example: it loads the registered Mermaid definition through the API, processes existing `simpleOrder` workflows continuously, and randomly selects the PDF/XML/TXT decision branch. Register the definition from `../simpleOrder.mmd` before starting; each task takes about two seconds, matching the Node.js example.

Copy the example environment file and make its bearer token match the API's `BEARER_TOKEN`:

```sh
cp examples/simpleOrder/php8/.env.example examples/simpleOrder/php8/.env
```

This Compose file runs only the worker and is independent of the root Compose file. Start an API separately, configure `WORKFLOW_API_URL` in this example's `.env` to an address reachable from Docker (the provided example uses `http://host.docker.internal:3000`), and match `BEARER_TOKEN` with that API. From this directory, start the worker:

```sh
cd examples/simpleOrder/php8
docker compose up --build --scale simple-order-php=10
```

The worker polls only the configured type and version; it does not create workflow instances. Create a `simpleOrder` version `2` workflow instance using the API's reachable host URL and bearer token:

```sh
curl -X POST http://127.0.0.1:3000/workflow/simpleOrder/2 \
  -H 'Authorization: Bearer development-token'
```

Change the URL or token in the example `.env` if the API is configured differently.
