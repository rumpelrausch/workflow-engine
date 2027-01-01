# Workflow Engine

A Node.js workflow coordination service backed by MariaDB. Workers are external; this service stores workflow instances and tasks but does not execute or control worker processes.

## Start

Development mode shares the source directory with the API container and restarts on source changes:

```bash
docker compose up --build
```

Production mode uses immutable images:

```bash
docker compose -f docker-compose.prod.yml up --build -d
```

API and database ports, database credentials, bearer token, mutex lifetime, and internal mutex URL are read from `.env`. Copy `.env.example` to `.env` and change `BEARER_TOKEN` for a real deployment.

## Infrastructure

- `api`: HTTP API and SSE service
- `mariadb`: persistent workflow and template storage
- `mutex`: in-memory, internal-only task mutex service; no host port is published

MariaDB configuration is stored in `mariadb/config`, and database files are stored in `mariadb/data`. These directories are mounted outside the containers. Both compose files publish the API and MariaDB ports from `.env`.

## Authentication

All API requests except the interactive documentation, SSE endpoint, and rendered workflow HTML endpoints require:

```http
Authorization: Bearer <BEARER_TOKEN>
```

`GET /events/workflow/{workflowId}` is public and does not require a bearer token.
`GET /docs/api` is public and provides searchable, interactive API documentation without an endpoint execution panel.
`GET /workflowDefinitionEditor` is public and initially lists saved workflow definitions; selecting one opens it in a live Mermaid editor. The selected definition is tracked in the URL hash, so browser back/forward and direct links navigate between the list and definitions. Its HTML, CSS, JavaScript, and Mermaid runtime are served by this service, with no external browser resources. Saving opens a dialog with `Name` and `Version` fields, requires a bearer token, and is enabled only after validation; the API validates the same worker-SDK flowchart syntax before persisting a definition.
Definitions with associated workflow instances are read-only and cannot be overwritten or deleted. You can save a copy under a different, unused name/version; the API enforces the instance check and returns 409 for conflicts.
`GET /workflowDefinition/html/{typeName}/{typeVersion}` is also public and returns an HTML page that renders the stored Mermaid definition.
`GET /workflow/html/{id}` renders the stored Mermaid definition for that workflow instance, with the workflow ID and overall state below the Mermaid title. Finished tasks and a finished workflow's `END` node get check icons; errored tasks and an errored workflow's `END` node get alert icons. Click a non-idle task to toggle its details to the right of the node: state, error message if present, then the remaining payload. Click `END` to toggle the workflow state and `workflow_payload`. The page subscribes to the workflow SSE endpoint and redraws only when task states, payloads, or the overall state change, while preserving scroll position and any open details panel. It returns 404 if the workflow or its matching type/version definition is missing.

## Templates

Templates are the initial empty definition registry. They are identified by `typeName` and integer `typeVersion`.

- `GET /workflowDefinition/{typeName}/{typeVersion}`
- `GET /workflowDefinitions`
- `POST /workflowDefinition`
- `POST /workflowDefinition/{typeName}/{typeVersion}` to create or replace a workflow definition
- `PATCH /workflowDefinition/{typeName}/{typeVersion}` to update a workflow definition
- `DELETE /workflowDefinition/{typeName}/{typeVersion}`

Updating or deleting a workflow definition is rejected with 409 while any workflow instance references its type and version.

The template `definition` is Mermaid flowchart text. The simple-order example is defined in [`examples/simpleOrder/simpleOrder.mmd`](examples/simpleOrder/simpleOrder.mmd):

```mermaid
---
title: Auftrag anlegen (Beispiel 2)
---
graph TD
    loadData --> createOrder
    createOrder --> determineDocType{determineDocType}
    determineDocType -->|pdf| createOrderPdf
    determineDocType -->|xml| createOrderXml
    createOrderPdf --> logFinished
    createOrderXml --> logFinished
    logFinished --> END([END])
```

Creating a workflow instance does not require a template to exist.

## Workflows and tasks

Workflow instances are permanent. A new instance starts in `idle` with an empty `workflowState` and a `payload` member. `POST /workflow/{typeName}/{typeVersion}` may include a JSON `payload`; when omitted, it is `{}`. Each instance also has four optional string fields, `filterValue1` through `filterValue4`, which are stored in MariaDB and returned in workflow JSON (unset values are `null`). Supply any of them when creating an instance:

```json
{
  "payload": { "source": "checkout", "items": [1, 2] },
  "filterValue1": "customer-123",
  "filterValue2": "region-west"
}
```

Values may be up to 255 characters. The API supports:

- `POST /workflow/{typeName}/{typeVersion}`
- `GET /workflow/{id}`
- `GET /workflowList/maxDays/{maxDays}`
- `GET /workflowList/maxEntries/{maxEntries}`
- `PATCH /workflow/state/{workflowId}/{state}`
- `PATCH /workflow/state/{workflowId}` to update one or more filter values

The filter-value PATCH accepts a partial JSON object containing any of `filterValue1` through `filterValue4`. Omitted values remain unchanged; a value of `null` clears that field. It returns 204 on success and broadcasts the updated workflow state to connected SSE clients.

Both workflow-list endpoints accept an optional OData-like `$filter` query parameter. Expressions can compare `state`, `typeName`, `typeVersion`, or any of `filterValue1` through `filterValue4` using `eq`, `ne`, `gt`, `ge`, `lt`, or `le`; use quoted string values for `state` and `typeName`, integer values for `typeVersion`, and `null` where appropriate. Numerical operators on filter values compare their numeric contents (for example, `filterValue1 gt 10`); rows with non-numeric values do not match. Combine comparisons using `and`, `or`, `not`, and parentheses. For example:

```text
GET /workflowList/maxEntries/100?$filter=filterValue1%20eq%20'customer-123'%20and%20filterValue2%20ne%20null
```

Only these seven fields can be referenced. Invalid filter expressions return 422.

Workflow state transitions accepted by the API are `running`, `finished`, and `error`.

A task is created with:

```http
POST /workflow/tasks/{workflowId}/{taskName}
Content-Type: application/json

{"payload":{"document":"invoice.pdf"}}
```

New tasks are `assigned`. Duplicate task names return 409, and a task mutex conflict also returns 409. Mutexes are held for `TASK_MUTEX_LIFETIME_SECONDS` (15 seconds by default) and use the key `{workflowId}:{taskName}`.

Update task state with:

```http
PATCH /workflow/tasks/{workflowId}/{taskName}/{state}
Content-Type: application/json

{"payload":{"workerResult":"complete"}}
```

The body may also include a string `conditionResult`, any of `filterValue1` through `filterValue4` (string or `null`), and `retryAfterSeconds` when setting the state to `waiting`. The condition result is returned on the task entry in `workflowState`; workflow filter values are updated atomically with the task state and payload.

Only `running`, `finished`, `error`, `retry`, `skipped`, and `waiting` are accepted. `running` is allowed from `assigned`, `retry`, or `running`, and from `waiting` once the wait interval has elapsed. `waiting` is allowed from `running`, requires a non-negative integer `retryAfterSeconds`, and updates the task timestamp. `finished` is allowed from `running` or `finished`; `error` is allowed from `running` or `error`; `retry` is allowed from `error` or `retry`. `skipped` is used by SDKs for tasks excluded by a decision branch. Setting a task to `retry` reactivates its workflow, and workers re-run the task once its predecessors are finished. Invalid prerequisites or filter values return 422. An invalid state returns 428, while unknown workflows or tasks return 404.

Tasks in `waiting` remain part of a running workflow. SDK workers re-invoke them only when `now - updateDate >= retryAfterSeconds`; setting `waiting` itself does not fail the task or workflow.

Mermaid diamond nodes (for example, `check{Check}`) are decision tasks. Their task method must return a string `conditionResult`; it is persisted at `workflowState[taskName].conditionResult`. Labeled outgoing edges such as `check -->|approved| accept` are selected when their label exactly matches the result. Unselected tasks are recorded with state `skipped`, and downstream tasks become eligible when all active predecessors finish.

If a create-task request disconnects before the database transaction is committed, the request is aborted and no task data is retained.

## Monitoring

Open an SSE stream:

```text
GET /events/workflow/{workflowId}
Accept: text/event-stream
```

The stream immediately sends the complete workflow state and sends it again after workflow-state changes or task additions/state changes. SSE and HTTP use the same Express process, designed to support at least 50 simultaneous connections.

## API specification

`GET /docs/api` serves the interactive API documentation, and `GET /meta` returns the OpenAPI JSON document. The JSON endpoint requires bearer authentication.

## Worker SDKs

Node.js and PHP 8 worker SDKs, usage examples, and supported Mermaid flowchart syntax are documented in [`SDK/README.md`](SDK/README.md).
The [PHP 8 simple-order example](examples/simpleOrder/php8/README.md) includes a Dockerized worker.
The [Node.js simple-order example](examples/simpleOrder/nodejs/README.md) documents running ten Docker worker replicas.
