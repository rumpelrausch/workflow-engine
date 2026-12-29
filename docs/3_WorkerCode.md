# How to write workers

## SDK
To keep worker development simple and decoupled from workflo logics
an SDK is provided.

## No threading
The SDK focuses on single-threaded languages, EcmaScript (aka JavaScript)
and PHP. As a consequence, each worker instance can only run a single task
at a time.<br>
A task method may call asynchronous methods (e.g. database access), but
all control must return to the single worker task.

## Parallel tasks
Parallel task execution is implemented by running multiple workers, e.g.
as multiple docker Containers.

## Workflow association
Each worker implementation targets exactly one combination of `typeName`
and `typeVersion`.<br>
If a workflow for a certain functional domain changes,
its `typeName` should be unchanged and the `typeVersion` is to be
incremented.

The workflow template (Mermaid flowchart code) is stored at server side,
outside of the worker code. This is necessary for live workflow rendering
by the server.

## Task association
Each flowchart node (apart from `END`) must be assigned to an existing
function / method / callable. The association uses the node name as task
name.

## Max. task run time
Task association may define a maximum runtime for a task. The SDK will set
the task state to "error" if this time is exceeded.<br>
A possibly hanging process is _not_ terminated.

## Control flow
The SDK is responsible for flow control:<br>
Once the worker has associated all task methods it just calls the SDK
method `run()`.<br>
The SDK automatically picks the next task to be executed AND executes it,
using the node/task association.

The task invocation by the SDK is completely hidden from the
worker code; A single worker instance may execute tasks from different
workflow instances;

## The `END` node
Each workflow definition MUST contain an `END` node.<br>
It MUST NOT be associated to a worker method.<br>
The SDK uses the `END` node for final cleanup tasks which are not in the
domain of worker code.

## Example
Workflow template:
```mermaid
---
title: myWorkflow
---
flowchart TD
doSomething --> doAnotherThing
doAnotherThing --> END([END])
```

```php
<?php

/**
 * Load the SDK
 * Use an autoloader if appropriate for your project.
 */
require_once dirname(__DIR__, 3) . '/SDK/PHP8/WorkflowWorker.php';

// gets an instance from the SDK
$worker = new WorkflowWorker(
  'http://...', // API URL
  '....',       // secret API bearer token
  1000         // poll interval [ms]
);

// SDK gets workflow definition from API
$worker->initializeFromApi(
  'myWorkflow', // workflow typeName
  1,            // workflow typeNumber
);

$worker->assignMethod(
  'doSomething',
  static function(array $workflowState): string {
    // ... perform task business logics

    // 'payload' is stored as state JSON and is available to the next tasks
    return json_encode([
      'state' => 'finished',
      'payload' => [ 'blah' => 'blubb']
    ]);
  },
  10 // max. runtime for this task [s]
);

$worker->assignMethod(
  'doAnotherThing',
  static function(array $workflowState): string {
    // ... perform task business logics

    /**
     * Tasks must not return JSON on error but simply throw.
     * The SDK will handle the Exception and set the task state
     * to "failed".
     */
    if($hasError) {
      throw new \RuntimeException('something went wrong');
    }
  }
);

// SDK can check whether all nodes have been assigned.
if (!$worker->isComplete()) {
    throw new RuntimeException('The simpleOrder workflow is missing task method assignments');
}

// Loops for max. 10 task invocations, then exits cleanly with exit code 0.
$worker->run(10);
```