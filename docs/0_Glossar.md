# Glossar

<dl>
  <dt>Workflow definition:</dt>
  <dd>Mermaid flowchart text interpreted by worker SDK.</dd>
  <dt>Mermaid:</dt>
  <dd>An industry standard for text-based definition of charts.
  Workflows are defined as Mermaid flow charts.</dd>
  <dt>Workflow service:</dt>
  <dd>Implements persistence and state control of workflow instances.</dd>
  <dt>Workflow instance:</dt>
  <dd>With the workflow definition as template, an instance represents
  exactly one full run through the workflow. Creating an instance is
  identical to starting a workflow.<br>
  An instance persists forever (unless manually deleted from database).</dd>
  <dt>Worker:</dt>
  <dd>Implementation of all tasks for exactly one workflow.
  Uses the worker SDK for communication with the service API.
  </dd>
  <dt>Task:</dt>
  <dd>Each workflow consists of tasks which are implemented inside
  workers.<br>
  Each task corresponds to a Mermaid flow chart node.</dd>
  <dt>Worker SDK:</dt>
  <dd>Worker implementations shall only focus on task business logics.
  The SDK handles workflow logics and API communications.</dd>
  <dt>Application</dt>
  <dd>Applications _trigger_ start of workflows and restart
  of failed tasks. They may also show workflow state and list workflows.<br>
  An application _never_ runs task code by itself.
</dl>
