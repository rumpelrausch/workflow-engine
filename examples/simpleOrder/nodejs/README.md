# simpleOrder Node.js worker

This worker loads its Mermaid workflow definition through `GET /workflowDefinition/{typeName}/{typeVersion}` and assigns implementations for every task node except `END`. Register the definition from `../simpleOrder.mmd` with the API before starting the worker. API initialization is asynchronous and is awaited before methods are assigned. The sample task implementations log and pass example order data through the task payloads.

The included `.env` uses the local development API URL and development token. Update it for your environment; do not use the sample token outside a local development setup.

Start the API and install the repository dependencies. Register the `simpleOrder` version `2` definition, then create an instance (the sample `.env` values are shown):

```sh
curl -X POST http://127.0.0.1:3000/workflow/simpleOrder/2 \
  -H 'Authorization: Bearer development-token'
```

The worker only processes existing instances; it does not create them. Start it from the repository root:

```sh
node examples/simpleOrder/nodejs/worker.js
```

The worker polls only `simpleOrder` version `2` workflows in `idle` or `running` state. Press Ctrl+C to stop polling.

## Docker: 10 parallel workers

This Compose file runs only the workers and can be used independently of the root Compose file. Start an API separately, copy `.env.example` to `.env`, set `WORKFLOW_API_URL` to an address reachable from Docker (for an API on the host, use `http://host.docker.internal:3000`), and set `BEARER_TOKEN` to match that API. Ensure the configured workflow definition is registered. From this directory, run:

```sh
cd examples/simpleOrder/nodejs
cp .env.example .env
# Edit .env for your API URL and bearer token.
docker compose up --build --scale simple-order-node=10
```

Each container loads the definition from the configured API and continuously processes graph-ready tasks. Task-creation conflicts are handled by the SDK, allowing the ten workers to compete safely for available tasks. Press Ctrl+C to stop the workers.
