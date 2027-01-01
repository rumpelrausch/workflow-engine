---
name: build-sdks
description: build sdks
---

Main tasks:
- Create worker SDKs implementing workflows.
- Create the SDKs in sub-directory "SDK"

# Workflow SDK platforms
- Nodejs
- PHP 8

## Features

### Workflow definition
- A workflow is defined by a single Mermaid flowchart text.
- Each node id equates to a task id.
- A workflow definition MUST contain a last node named "END".
  - The "END" node does not translate into a task.

### Workers
- Workers use the SDK to implement a workflow.
- Each worker implements exactly one typName / typeVersion.
- A worker initializes from the API endpoint "GET /workflowDefinition/$typeName/$typeVersion".
- The returned Mermaid flowchart text is checked for errors during initialization.
- Each flowchart node must be assigned to an implementation function/method.
  - The SDK provides an assignment method.
- The SDK handles all workflow logics.
- The worker code implements task functions/methods.
- Workers never create or start workflows, they perform tasks only.

### SDK methods
- The SDKs publish these initialization methods:
  - initializeFromApi(typeName, typeVersion)
    Loads Mermaid text from API via "GET /workflowDefinition/$typeName/$typeVersion"
  - After initialization the worker is not fully configured; It needs task method assignments.
- Methods to be called after initialization:
  - assignMethod(taskId, function/callable)
  - isComplete()
    Checks whether all Mermaid nodes are assigned to functions/methods.
  - run(maxLoops)
    Starts worker duty cycle; optionally returns after maxLoops task method invocations.

### Worker duty cycle
1. Get  alist of workflows with states "idle" or "running".
2. Pick the next workflow; "running" has precedence over "idle".
3. Evaluate the workflow task list and find the next task to be executed.
  - Diamond nodes use the task's string "conditionResult" to select the matching labeled outgoing edge; tasks on unselected branches are marked "skipped".
  - If no task is available for execution:
    - Pick the next open workflow from the list; Go to 3.
    - If no workflow with available tasks is found: Sleep for a configurable time. 
4. Try to add the task via "POST /workflow/tasks/$workflowId/$taskName".
  - If the API responds with 409 (task already exists): Go to 3.
5. Change the task state to "running" via "PATCH /workflow/tasks/$workflowId/$taskName/$state".
6. Perform task method/function.
  - Function returns JSON which is handled by SDK:
    "state", "payload", optional "conditionResult", and "filterValue1" to "filterValue4" are stored via "PATCH /workflow/tasks/$workflowId/$taskName/$state"
    - Exceptions are caught by SDK.
      - Sets "state" to "error" and "payload" to `{"errorMessage": <string>}`
      - A `MustRetryError` in Node.js or `MustRetryException` in PHP 8 sets "state" to "waiting" with "retryAfterSeconds"; the task is called again only after that interval from its persisted update date.
7. Go to 1.

- A task in state "retry" is eligible to run again when its predecessors are finished. Setting a task to "retry" from "error" reactivates its workflow.

### Signature of task functions/methods
```
/**
* @param object workflowState complete workflow state (object in Node.js, associative array in PHP 8)
* @return string JSON
* @throws
*/
```
The callback's top-level `taskStates` map contains the task entries from the API's `workflowState` field.

Returned JSON:
```jsonc
{
  "state": <string>, // "finished", "error"
  "payload": {}, // arbitrary payload JSON
  "conditionResult": <string>, // mandatory for successful diamond decision nodes
  "filterValue1": <string|null>, // optional workflow filter values
  "filterValue2": <string|null>,
  "filterValue3": <string|null>,
  "filterValue4": <string|null>
}
```

Decision node `conditionResult` values match outgoing Mermaid edge labels exactly. Unselected branch tasks are persisted with state "skipped"; downstream tasks wait until all active predecessors finish.
