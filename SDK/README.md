# Workflow worker SDKs

The SDKs are in `Nodejs/` and `PHP8/`. Each worker is configured for one workflow type and version. It only polls and executes existing workflow instances; it never creates instances.

## Workflow definition format

Definitions use a directed Mermaid flowchart with one node or edge per line. A node ID is its task ID; `END` is required, must be a sink, and is not a task. Every task node must have a path to `END`, and cycles are rejected. Diamond decision nodes select labeled branches using their `conditionResult`; a node with multiple active predecessors waits until they have all finished.

Node labels are only for display; the SDK starts tasks with an empty payload. The simple-order definition is maintained in [`examples/simpleOrder/simpleOrder.mmd`](../examples/simpleOrder/simpleOrder.mmd) and registered with the workflow-definition API:

```mermaid
---
title: Auftrag anlegen (Beispiel 2)
---
graph TD
    logStart --> logFinished
    loadData --> createOrder
    createOrder --> determineDocType{determineDocType}
    determineDocType -->|pdf| createOrderPdf
    determineDocType -->|xml| createOrderXml
    determineDocType -->|txt| createOrderTxt
    createOrderPdf --> logFinished
    createOrderXml --> logFinished
    createOrderTxt --> logFinished
    logFinished --> END([END])
```

The current parser supports `flowchart`/`graph` directions, common node shapes, and `-->`, `---`, `==>`, and `-.->` edges (optionally labeled with `|text|`). A diamond node (`{...}`) is treated as a decision: successful results must include a string `conditionResult`, matched exactly to outgoing labels. Unlabeled outgoing edges are always active. Put each edge on its own line.

## Public SDK methods

| Method | Node.js | PHP 8 | Purpose |
| --- | --- | --- | --- |
| Construct | `new WorkflowWorker(options)` | `new WorkflowWorker(apiUrl, token, pollIntervalMs = 1000, onError = null)` | Configure API access and poll interval. Node.js options are `apiUrl`, `token`, and `pollIntervalMs`. |
| `initializeFromApi(typeName, typeVersion)` | async; must be awaited | direct | Load and validate the type's Mermaid definition from the API. |
| `assignMethod(taskId, functionOrCallable, maxRunningSeconds)` | direct | direct | Assign an implementation and its maximum running time to a non-`END` task node. |
| `isComplete()` | direct | direct | Return whether every task node has an assigned implementation. |
| `run(maxLoops)` | async; accepts optional non-negative integer | blocking; accepts `?int $maxLoops = null` | Start polling and executing workflows. `maxLoops` limits task method invocations for that call; omit it for unlimited polling. |
| `stop()` | direct | direct | Request the polling loop to stop after its current operation. |

Initialization and assignment return the worker instance for chaining. Node.js exports `WorkflowApiError` with a `status` property and `MustRetryError`; PHP exposes `WorkflowApiException` with `statusCode` and `MustRetryException`.
Since `initializeFromApi()` performs an HTTP request, await its promise before calling `assignMethod()`.

## Task callback signature

`assignMethod(taskId, callback)` binds one function/callable to a Mermaid task. The SDK calls it after the task has been marked `running`, passing the complete workflow state as a native value:

```text
Node.js: (workflowState: object) => string | Promise<string>
PHP 8:   callable(array $workflowState): string
```

The top-level workflow state has this shape (PHP 8 receives it as an associative array):

```ts
type WorkflowState = {
  id: number;
  typeName: string;
  typeVersion: number;
  createDate: number;
  updateDate: number;
  state: "idle" | "running" | "finished" | "error";
  filterValue1?: string | null;
  filterValue2?: string | null;
  filterValue3?: string | null;
  filterValue4?: string | null;
  payload: Record<string, unknown>;
  taskStates: Record<string, {
    state: "assigned" | "running" | "finished" | "error" | "retry" | "skipped" | "waiting";
    createdAt: number;
    updateDate: number;
    retryAfterSeconds?: number;
    payload: Record<string, unknown>;
    conditionResult?: string;
  }>;
};
```

The `taskStates` property maps task IDs to their snapshots. Waiting entries also include `retryAfterSeconds`; decision tasks may include `conditionResult`.

`maxRunningSeconds` defaults to 600 seconds in Node.js and 60 seconds in PHP 8, and can be overridden per task. The SDK compares the current time with the task's persisted `createdAt` while polling and after the callback returns; if the limit is exceeded, it stores an `error` state with `{"errorMessage":"Task exceeded max. run time (<limit> seconds)."}`. No timer is used, so an in-progress callback is not interrupted.

The callback must return a JSON string representing an object with this shape:

```jsonc
{
  "state": "finished", // successful completion, or "error"
  "payload": {}, // optional; defaults to {}
  "conditionResult": "pdf", // optional except for successful diamond decision tasks
  "filterValue1": "customer-123", // optional; each value may be a string or null
  "filterValue2": null,
  "filterValue3": null,
  "filterValue4": null
}
```

`conditionResult` is a top-level result property, not part of `payload`. For a successful diamond decision task, it is required and must exactly match an outgoing labeled edge; unlabeled outgoing edges remain active. Tasks on unselected branches are saved as `skipped`. Filter values are persisted on the workflow instance and are limited to 255 characters. A thrown exception or invalid result is recorded as an `error` task with an `errorMessage` in its payload; returning `"error"` also marks the workflow as errored.

Throw `MustRetryError` in Node.js or `MustRetryException` in PHP 8 to defer a task without failing it:

```js
throw new MustRetryError(30);
```

```php
throw new MustRetryException(30);
```

The integer argument is `retryAfterSeconds`. The SDK stores the task as `waiting` and updates its persisted `updateDate`; it invokes the callback again only after `now - updateDate >= retryAfterSeconds`.

## Node.js

```js
const { WorkflowWorker } = require("./SDK/Nodejs/workflow-worker");

const worker = new WorkflowWorker({
  apiUrl: process.env.WORKFLOW_API_URL,
  token: process.env.BEARER_TOKEN,
  pollIntervalMs: 1000
});

await worker.initializeFromApi("document-review", 1);
worker.assignMethod("validate", async workflowState => {
  return JSON.stringify({
    state: "finished",
    payload: { valid: true, workflowId: workflowState.id }
  });
});
worker.assignMethod("save", async () => JSON.stringify({
  state: "finished",
  payload: { saved: true }
}));

if (!worker.isComplete()) throw new Error("Worker has missing task assignments");
await worker.run(10);
```

Workers load and validate their Mermaid definition from the workflow-definition API. See [Task callback signature](#task-callback-signature) for callback input, return fields, and decision behavior. Node.js `run(10)` and PHP `$worker->run(10)` return normally after ten task method invocations; zero returns without invoking a method. Omitting `maxLoops` keeps polling until stopped. Call `stop()` to end polling.

## PHP 8

```php
<?php
require_once __DIR__ . '/SDK/PHP8/WorkflowWorker.php';

$worker = new WorkflowWorker(
    getenv('WORKFLOW_API_URL'),
    getenv('BEARER_TOKEN'),
    pollIntervalMs: 1000
);

$worker->initializeFromApi('document-review', 1);
$worker->assignMethod('validate', static function (array $workflowState): string {
    return json_encode([
        'state' => 'finished',
        'payload' => ['valid' => true, 'workflowId' => $workflowState['id']]
    ], JSON_THROW_ON_ERROR);
});
$worker->assignMethod('save', static fn(array $workflowState): string =>
    json_encode(['state' => 'finished', 'payload' => ['saved' => true]], JSON_THROW_ON_ERROR)
);

if (!$worker->isComplete()) {
    throw new RuntimeException('Worker has missing task assignments');
}
$worker->run();
```

Workers load and validate their Mermaid definition from the workflow-definition API. See [Task callback signature](#task-callback-signature) for callback input, return fields, and decision behavior. Pass a non-negative `maxLoops` to `run()` to return after that many task method invocations. Omit it to keep polling until `stop()` is called.

### Run PHP 8 tests in Docker

From the repository root, run the PHP SDK tests with a fake workflow API; this does not require the engine, MariaDB, or a local PHP installation. The script removes the test containers, network, and volume afterward:

```sh
./test/php8/run-tests.sh
```

## Duty cycle

Workers poll up to 100 workflow-list entries for their configured `typeName` and `typeVersion`, limited to `idle` and `running` instances, prioritizing `running` workflows. They create only graph-ready tasks, use the task-creation endpoint to coordinate competing workers, mark tasks running, invoke the assigned method, and persist its returned state and payload. Tasks marked `retry` are re-run when graph-ready; waiting tasks are re-run only after their persisted retry interval expires. Setting a task to `retry` from `error` reactivates its workflow. Workflow instances are marked `running`, `finished`, or `error` by the SDK as appropriate.
