# How applications use the workflow engine

## Glossar
<dl>
  <dt>Workflow definition:</dt>
  <dd>Mermaid flowchart text interpreted by worker SDK.</dd>
  <dt>Worker:</dt>
  <dd>Implementation of all tasks for exactly one workflow.
  Uses the worker SDK for communication with the service API.
  </dd>
  <dt>Workflow service:</dt>
  <dd>Implements persistence and state control of workflow instances.
  An instance persists forever (unless manually deleted from database).
  Instances may have pending tasks for an unlimited time.
  </dd>
  <dt>Workflow instance:</dt>
  <dd>With the workflow definition as template, an instance represents
  exactly one full run through the workflow. Creating an instance is
  identical to starting a workflow.</dd>
  <dt>Task:</dt>
  <dd>Each workflow consists of tasks which are implemented inside
  workers.</dd>
  <dt>Worker SDK:</dt>
  <dd>Code infrastructure supporting workers which only have to define
  the task business logics.</dd>
  <dt>:</dt>
  <dd></dd>
  <dt>:</dt>
  <dd></dd>
</dl>

## Application tasks
- Start a workflow
- Monitor workflow state
- Visualize workflow state
- Re-schedule failed workflow tasks
- Search for / list workflow instances
  - Filter by workflow-specific filter values

An application never defines a workflow. Workflow structures are stored
inside the API service (as mermain flowchart). Each workflow task is
implemented in worker code. Applications may visualize workflow structures,
definition is an administrative task.

## Workflow identity
Each workflow is identified by its name and a version number.
Though a workflow name corresponds to a functional domain, its implementation
may differ vastly between versions.

## Monitoring running workflows
After start of a workflow it can be real-time monitored:
- Subscription to an SSE endpoint receives immediate updates on state changes.
- The visualization endpoint visualizes the current state and can be
  refreshed at any time.

## Interaction with running workflows
- Workflows cannot be stopped.
- Workflows may contain failed tasks. These can be restarted by applications.
- A finished workflow cannot be changed.

## Application example
1. Application starts a workflow with a specific payload.<br>
   The API responds with a unique workflow instance ID.
2. ...embeds the state visualization of the workflow instance<br>
   (e.g. as iframe).
3. ...subscribes to workflow state updates; Whenever state is updated
   the state visualization is refreshed.
