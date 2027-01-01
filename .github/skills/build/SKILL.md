---
name: build-app
description: build workflow engine
---

Main tasks:
  - Build a nodejs based workflow engine
  - Describe the engine behaviour in README.md

# Workflow engine

## Infrastructure stack
- Linux docker stack; Services:
  - http API service
  - MariaDB service
    - configuration and data directories are external volumes
  - service implementing mutex with configurable lifetime

## Features
- Workflows are represented by a unique name and version.
- Workflow business logics are implemented in workers.
- Workers are NOT PART OF THIS SERVICE!
- Workflows are defined in templates.
- The initial engine contains no templates.
- Templates are maintained via a CRUD API. 
- Workflow template structure:
  ```json
    "typeName": <string>, // type of workflow
    "typeVersion": <integer>, // version of workflow type
    "definition": <string>
  ```
- Workflow instances contain a worker defined arbitrary list of tasks.
- A Workflow instance starts with an empty task list; Workers fill the list using the API.
- Each workflow instance is persisted permanently.
- A workflow instance has unlimited lifetime.
- A workflow task has unlimited lifetime.
- The service does not control workers.
- Workflow state can be monitored via SSE.
- API and SSE services supply at least 50 simultaneous connections.
- A Workflow instance is represented by this structure:
  ```jsonc
  {
    "id": <integer>, // instance ID
    "typeName": <string>, // type of workflow
    "typeVersion": <integer>, // version of workflow type
    "createDate": <integer>, // utc unix timestamp
    "updateDate": <integer>, // utc unix timestamp
    "state": <string>, // "idle", "running", "finished", "error"
    "filterValue1":, <string> // optional, for additional filtering
    "filterValue2":, <string> // optional, for additional filtering
    "filterValue3":, <string> // optional, for additional filtering
    "filterValue4":, <string> // optional, for additional filtering
    "payload": {}  // JSON supplied during creation; defaults to {} if omitted
    "workflowState": {
      <string>: { // unique task id, entirely defined by workers, not in this service
        "state": <string>, // "assigned", "running", "finished", "error", "retry", "skipped", "waiting"
        "conditionResult": <string>, // present for finished diamond decision nodes
        "updateDate": <integer>, // utc unix timestamp
        "retryAfterSeconds": <integer>, // present for waiting tasks
        "payload": {}  // optional values defined by workers
      }
    }
  }
  ```
- Adding a task to the list is locked with a Mutex:
  - Mutex key consists of:
    - Workflow instance ID (integer)
    - Task id (string)
  - The Mutex has a configurable lifetime. Config key: TASK_MUTEX_LIFETIME_SECONDS. Preset to 15s.
    The lifetime covers eventual consistency race conditions from parallel worker processes.
  - The mutex is held after finishing the "create task" api call an automatically removed after TASK_MUTEX_LIFETIME_SECONDS.
- An existing task id cannot be added a second time.
- Adding a task sets its state to "assigned".

## API
- access per unencrypted http, no TLS
- JSON requests and responses
- Bearer Token access control.
  - SSE is not secured by Bearer Token
  - Token stored in .env file
- Endpoints:
  - GET /meta
    Returns the API specs as OpenApi / Swagger
  - GET /workflowDefinition/$typeName/$typeVersion
  - GET /workflowDefinition/html/$typeName/$typeVersion
    Returns an unauthenticated HTML document with the rendered Mermaid workflow definition.
    Returns the Mermaid code.
  - GET /workflowDefinition/html/$typeName/$typeVersion
    Returns a html document with rendered Mermaid code.
  - GET /workflow/$id
  - GET /workflow/html/$id
    Returns an unauthenticated HTML document with the rendered Mermaid definition for the workflow; finished tasks use a check icon and error tasks an alert icon.
  - GET /workflowList/maxDays/$maxDays
    Newest instance first.
  - GET /workflowList/maxEntries/$maxEntries
    Newest instance first.
  - POST /workflow/$typeName/$typeVersion
    Creates a new instance.
    Sets the instance state to "idle".
    Returns the full workflow state on success.
    Optional JSON body can set filterValue1 to filterValue4 and an optional payload.
  - PATCH /workflow/state/$workflowId
    Modify instance parameters.
    JSON body can set filterValue1 to filterValue4.
  - PATCH /workflow/state/$workflowId/$state
    Sets the workflow instance state.
    Allowed states: "running", "finished", "error".
    Returns 204 with no body on success.
  - POST /workflow/tasks/$workflowId/$taskName
    Body:
    ```jsonc
      {
        "payload": {} // may be empty or contain arbitrary data
      }
    ```
    Creates a task (with mutex around typeName and taskName, read from instance via $workflowId, mutex is held after api call)
    Fails with 409 if the mutex can't be created immediately (already exists on this taskName)
    Fails with 409 if task already exists.
    If client aborts connection and no data changed yet: Abort without changing data.
    Sets the state of the new task to "assigned".
    Always returns the full workflow state JSON.
  - PATCH /workflow/tasks/$workflowId/$taskName/$state
    Body:
    ```json
      {
        "payload": {}, // may be empty or contain arbitrary data
        "conditionResult": <string>, // optional; required for finished diamond decision tasks
        "filterValue1": <string|null>, // optional; update workflow filter values
        "filterValue2": <string|null>,
        "filterValue3": <string|null>,
        "filterValue4": <string|null>,
        "retryAfterSeconds": <integer> // required when setting state to "waiting"
      }
    ```
    Sets the state string of a task and atomically updates its payload, optional conditionResult, and any supplied workflow filter values.
    Fails with 404 if workflow or task don't exist.
    Fails with 428 if state is not "running", "finished", "error", "retry", "skipped" or "waiting".
    Fails with 422 if one of the prerequisites fail:
      - "running" needs state "assigned", "running", "retry", or "waiting" after its retry interval elapses.
      - "finished" and "error" need state "running" or the current state.
      - "retry" needs state "error" or "retry" and reactivates the workflow.
      - "skipped" needs state "assigned", "retry" or "skipped".
      - "waiting" needs state "running" and a non-negative integer "retryAfterSeconds".
    A finished diamond decision task includes a string "conditionResult" matching the selected Mermaid edge label.
    The SDK marks unselected branch tasks as "skipped".
    Always returns the full workflow state JSON.
  - GET /events/workflow/$workflowId
    SSE endpoint; Gets the full workflow state on any task data change.
- Endpoint URL parameters:
  - All workflowList Endpoints support oData-like filters targeting typeName, typeVersion, state and filterValue1 to filterValue4.
  - Filters implement numerical operators.

## Implementation
- dev and prod modes:
  - dev: source code is shared with host system; service auto-updates on change
  - prod: all code is fully contained in image
- API and MariaDB ports are defined in .env file
- The mutex service has no published port.

