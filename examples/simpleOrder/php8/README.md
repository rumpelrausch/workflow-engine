# simpleOrder PHP 8 worker

This containerized PHP 8 worker mirrors the Node.js example: it processes existing `simpleOrder` workflows, uses `../simpleOrder.mmd` by default (or loads the definition from the API), and implements the PDF/XML decision branch. Each PHP worker run exits after one task result; the container starts another run after a short delay so it can process the next available task.

Copy the example environment file and make its bearer token match `BEARER_TOKEN` in the repository root `.env`:

```sh
cp examples/simpleOrder/php8/.env.example examples/simpleOrder/php8/.env
```

Start the workflow engine and worker together from the repository root:

```sh
docker compose \
  -f docker-compose.yml \
  -f examples/simpleOrder/php8/docker-compose.yml \
  up --build
```

The default `WORKFLOW_DEFINITION_SOURCE=file` loads the shared Mermaid file into the worker. Set it to `api` to load the registered workflow definition instead. The worker polls only the configured type and version; it does not create workflow instances.

Create a `simpleOrder` version `2` workflow instance using the repository API port and bearer token:

```sh
curl -X POST http://127.0.0.1:3000/workflow/simpleOrder/2 \
  -H 'Authorization: Bearer development-token'
```

Change the URL or token in the example `.env` if the API is configured differently. The compose worker joins the engine's default network and addresses the API as `http://api:3000`.
