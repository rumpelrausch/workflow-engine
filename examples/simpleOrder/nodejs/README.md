# simpleOrder Node.js worker

This worker reads `../simpleOrder.mmd` as its Mermaid workflow definition by default and assigns implementations for every task node except `END`. Set `WORKFLOW_DEFINITION_SOURCE=api` in `.env` to load the registered type/version definition through `initializeFromApi()` instead. API initialization is asynchronous and is awaited before methods are assigned. The sample task implementations log and pass example order data through the task payloads.

The included `.env` uses the local development API URL and development token. Update it for your environment; do not use the sample token outside a local development setup.

Start the API and install the repository dependencies. Create a `simpleOrder` version `1` instance (the sample `.env` values are shown):

```sh
curl -X POST http://127.0.0.1:3000/workflow/simpleOrder/1 \
  -H 'Authorization: Bearer development-token'
```

The worker only processes existing instances; it does not create them. Start it from the repository root:

```sh
node examples/simpleOrder/nodejs/worker.js
```

The worker polls only `simpleOrder` version `1` workflows in `idle` or `running` state. Press Ctrl+C to stop polling.
