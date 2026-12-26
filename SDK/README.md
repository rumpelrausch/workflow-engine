# Workflow worker SDKs

The SDKs are in `Nodejs/` and `PHP8/`. Each worker is configured for one workflow type and version. It only polls and executes existing workflow instances; it never creates instances.

## Workflow definition format

Definitions use a directed Mermaid flowchart with one node or edge per line. A node ID is its task ID; `END` is required, must be a sink, and is not a task. Every task node must have a path to `END`, and cycles are rejected. All branches are executed; a node with multiple predecessors waits until they have all finished.

Node labels are only for display; the SDK starts tasks with an empty payload. The simple-order workflow uses [`examples/simpleOrder/simpleOrder.mmd`](../examples/simpleOrder/simpleOrder.mmd) as its definition:

```mermaid
graph TD
    loadData --> createOrder
    loadData --> logInit
    createOrder --> createOrderPdf
    logInit --> logFinished
    createOrderPdf --> logFinished
    logFinished --> END
```

The current parser supports `flowchart`/`graph` directions, common node shapes, and `-->`, `---`, `==>`, and `-.->` edges (optionally labeled with `|text|`). Put each edge on its own line.

## Node.js

```js
const { WorkflowWorker } = require("./SDK/Nodejs/workflow-worker");

const worker = new WorkflowWorker({
  apiUrl: process.env.WORKFLOW_API_URL,
  token: process.env.BEARER_TOKEN,
  pollIntervalMs: 1000
});

await worker.initializeFromApi("document-review", 1);
worker.assignMethod("validate", async workflowStateJson => {
  const workflow = JSON.parse(workflowStateJson);
  return JSON.stringify({
    state: "finished",
    payload: { valid: true, workflowId: workflow.id }
  });
});
worker.assignMethod("save", async () => JSON.stringify({
  state: "finished",
  payload: { saved: true }
}));

if (!worker.isComplete()) throw new Error("Worker has missing task assignments");
await worker.run();
```

Use `initializeWithMermaid(typeName, typeVersion, text)` for an embedded definition. A task method receives the complete workflow JSON string and must return a JSON string containing `state` (`finished` or `error`) and optional `payload`. It may also return any of `filterValue1` through `filterValue4`; the SDK persists them atomically with the task result. Thrown errors are recorded as task errors with an `errorMessage`. Call `setOneShot(true)` to return from `run()` after one task result has been persisted. `run({ signal })` can also be stopped with an `AbortSignal` or by calling `stop()`.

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
$worker->assignMethod('validate', static function (string $workflowStateJson): string {
    $workflow = json_decode($workflowStateJson, true, 512, JSON_THROW_ON_ERROR);
    return json_encode([
        'state' => 'finished',
        'payload' => ['valid' => true]
    ], JSON_THROW_ON_ERROR);
});
$worker->assignMethod('save', static fn(string $workflowStateJson): string =>
    json_encode(['state' => 'finished', 'payload' => ['saved' => true]], JSON_THROW_ON_ERROR)
);

if (!$worker->isComplete()) {
    throw new RuntimeException('Worker has missing task assignments');
}
$worker->run();
```

Use `initializeWithMermaid(typeName, typeVersion, text)` for a local definition. Task callables may return `filterValue1` through `filterValue4` in their JSON result; the SDK saves those values atomically with the task result. Call `setOneShot(true)` to return after one task is processed, or `stop()` to end the polling loop.

## Duty cycle

Workers poll the workflow list for their configured `typeName` and `typeVersion`, limited to `idle` and `running` instances, prioritizing `running` workflows. They create only graph-ready tasks, use the task-creation endpoint to coordinate competing workers, mark tasks running, invoke the assigned method, and persist its returned state and payload. Workflow instances are marked `running`, `finished`, or `error` by the SDK as appropriate. `maxEntries` limits each poll (default 100); increase it in the constructor if the active workflows may be older than the newest entries.
