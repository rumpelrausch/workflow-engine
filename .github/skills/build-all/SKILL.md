---
name: build-all
description: Build and maintain the workflow engine, APIs, worker SDKs, Docker examples, tests, and documentation
---

# Workflow Engine Project

Maintain the complete workflow engine repository: the Node.js HTTP/SSE service, MariaDB persistence, mutex service, workflow worker SDKs, Dockerized examples and tests, and their documentation.

## Project layout

- `src/`: Node.js API, MariaDB access, workflow state handling, Mermaid validation/rendering, and mutex service.
- `SDK/Nodejs/` and `SDK/PHP8/`: worker SDKs. Workers run outside the engine and are not managed by the API.
- `examples/simpleOrder/`: shared Mermaid definition and Dockerized Node.js and PHP 8 workers.
- `test/`: Node.js tests; `test/php8/` contains PHP SDK tests and a fake API, runnable in Docker.
- `docker-compose.yml`: development engine stack (API, MariaDB, mutex); `docker-compose.prod.yml`: production stack.
- `README.md` and `SDK/README.md`: engine API/operations and worker SDK documentation.

## Architecture and infrastructure

- The engine is a Node.js HTTP and SSE service backed by MariaDB.
- The internal mutex service coordinates task creation; do not publish its port.
- Workflow instances and tasks are persisted indefinitely. The engine does not execute worker code.
- Use `.env.example` as the environment-variable reference. Do not commit `.env` files, credentials, or database files.
- Development Compose mounts source code into the API container; production uses an immutable image.
- Example worker Compose files are self-contained worker-only stacks. They build from repository root context and connect to a separately running API using `WORKFLOW_API_URL`; do not require merging the root engine Compose file.

## Workflow model

- A workflow definition is Mermaid flowchart text stored as a template identified by `typeName` and integer `typeVersion`.
- Definitions must start with `flowchart` or `graph` plus a direction, contain a sink node named `END`, have no cycles, and provide every task node a path to `END`. `END` is not a worker task.
- Keep supported syntax consistent between both SDK parsers and tests. Current syntax includes common node shapes, one edge per line, and supported directed/undirected/dotted edge forms.
- A diamond node is a decision. A successful decision task returns a string `conditionResult`; labeled outgoing edges match it exactly. Unlabeled edges remain active. SDKs persist unselected branch tasks as `skipped`; downstream tasks wait until all active predecessors finish.
- Workflow instance state is `idle`, `running`, `finished`, or `error`.
- Task state includes `assigned`, `running`, `finished`, `error`, `retry`, and `skipped`. Preserve API transition validation and corresponding SDK behavior. Retrying an errored task reactivates its workflow.
- New task creation uses a mutex keyed by workflow ID and task ID, with lifetime configured by `TASK_MUTEX_LIFETIME_SECONDS`; duplicate tasks and mutex conflicts return 409.
- Workflow instances support optional `filterValue1` through `filterValue4` (string/null, max 255 characters) and arbitrary JSON payloads. Task-result updates may atomically persist payload, decision result, and supplied workflow filters.

## HTTP API and rendering

- Keep JSON response/error conventions, bearer-token authentication, OpenAPI metadata, and API route documentation synchronized.
- Workflow-list endpoints support filters for `typeName`, `typeVersion`, `state`, and `filterValue1` through `filterValue4`; keep filtering parameterized and validate field/operator/type combinations.
- SSE at `GET /events/workflow/{workflowId}` and rendered HTML endpoints are unauthenticated as documented.
- `GET /workflowDefinition/html/{typeName}/{typeVersion}` renders a stored Mermaid definition.
- `GET /workflow/html/{id}` renders the workflow's Mermaid definition and task states, the Mermaid-defined title, workflow number and overall state. Finished/error/skipped tasks have their corresponding status indicators; the `END` node reflects an overall finished/error workflow.
- Escape user/template data correctly when embedding it into HTML or scripts. Keep API behavior, generated HTML, tests, and README descriptions aligned.

## Worker SDK contract

Implement and maintain equivalent behavior in Node.js and PHP 8:

- Configure one worker for one workflow `typeName` and `typeVersion`.
- Load the Mermaid definition from `GET /workflowDefinition/{typeName}/{typeVersion}` using `initializeFromApi`; local Mermaid initialization is not supported.
- Require method assignments for all task nodes before running; reject assignment to `END`.
- Poll existing `idle` and `running` workflows, preferring running workflows; never create workflow instances.
- Evaluate graph prerequisites and decision branches, coordinate task creation through the API, transition tasks to running, invoke callbacks with the complete workflow JSON string, and persist callback results.
- Callback result JSON has `state` (`finished` or `error`), optional `payload`, optional `conditionResult` (required as a string for successful decision tasks), and optional workflow filter values.
- Convert callback exceptions or invalid results to task errors with an `errorMessage` payload; report API failures rather than silently treating them as success.
- Honor configurable poll interval and max entries, one-shot operation, and stop behavior. Maintain public SDK methods and error types documented in `SDK/README.md`.

## Examples

- Keep Node.js and PHP 8 simple-order workers behaviorally aligned with `examples/simpleOrder/simpleOrder.mmd`, including `logStart`, `loadData`, order creation, random PDF/XML/TXT decision routing, all three document branches, and `logFinished`.
- Worker task methods should produce corresponding payloads and filter/condition results, and simulate the documented two-second task duration.
- Keep worker Compose stacks independently runnable against a reachable configured API; provide `host.docker.internal` host access where needed and avoid a fixed `container_name` so replicas can scale.
- Keep Docker build contexts and Dockerfiles limited to required project files. Preserve `.dockerignore` protections, especially exclusions for MariaDB data, `.env`, and `node_modules`.

## Testing and verification

- Run the Node.js suite after engine, SDK, renderer, or example changes:

  ```sh
  npm test
  ```

- Run PHP SDK tests in the provided isolated fake-API Docker stack:

  ```sh
  ./test/php8/run-tests.sh
  ```

  The script must remove its test containers, network, and volume, including on failure or interruption.
- For Docker/Compose changes, validate the affected Compose file(s), build the affected image(s), and run the relevant container checks. Example worker Compose validation:

  ```sh
  cd examples/simpleOrder/nodejs && docker compose config
  cd examples/simpleOrder/php8 && docker compose config
  ```

- Run focused tests for the changed behavior and the relevant complete suite. Do not hide failures caused by stale expectations; update tests when repository behavior or definitions intentionally change.
- Run `git diff --check`; do not revert unrelated worktree changes.

## Documentation and change discipline

- Update the relevant root/API or SDK/example README whenever public behavior, endpoints, configuration, commands, or supported syntax change.
- Keep API/OpenAPI definitions, Node.js/PHP SDKs, examples, tests, and docs consistent for cross-cutting features.
- Prefer existing helpers and patterns; make minimal focused changes. Do not add dependencies unless a required test/build cannot be implemented with existing tooling.
- Never commit secrets, generated database files, or local `.env` configuration.
