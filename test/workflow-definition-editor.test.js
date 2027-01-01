const test = require("node:test");
const assert = require("node:assert/strict");
const {
  renderWorkflowDefinitionEditorHtml,
  validateWorkflowDefinition
} = require("../src/workflow-definition-editor");

test("renders an editor with a live Mermaid preview and syntax feedback", () => {
  const html = renderWorkflowDefinitionEditorHtml();

  assert.match(html, /<title>Workflow definition editor<\/title>/);
  assert.match(html, /id="workflow-list"/);
  assert.match(html, /id="editor-view" hidden/);
  assert.match(html, /<textarea id="definition"/);
  assert.match(html, /<input id="api-token" type="password"/);
  assert.match(html, /id="toast" class="toast" role="status"/);
  assert.match(html, /\.toast \{ position: fixed; z-index: 20; top: 1rem; right: 1rem;/);
  assert.match(html, /background: oklch\(0\.53 0\.08 153\.08\)/);
  assert.match(html, /\.toast\[data-kind="error"\] \{ background: hsl\(4, 36%, 41%\); \}/);
  assert.match(html, /<button id="save-definition" type="button" disabled>/);
  assert.match(html, /<dialog id="save-modal"/);
  assert.match(html, /<label for="save-type-name">Name/);
  assert.match(html, /<input id="save-type-name" name="typeName" type="text" required>/);
  assert.match(html, /<label for="save-type-version">Version/);
  assert.match(html, /<input id="save-type-version" name="typeVersion" type="number" step="1" required>/);
  assert.match(html, /<pre id="diagram" class="mermaid"><\/pre>/);
  assert.match(html, /<div class="preview-heading">[\s\S]*<h2 id="preview-heading">Live preview<\/h2>\s*<p id="status"/);
  assert.match(html, /fetch\("\/workflowDefinitionEditor\/validate"/);
  assert.match(html, /mermaid\.run\(\{ nodes: \[diagram\] \}\)/);
  assert.match(html, /validates only flowchart features supported by the workflow engine/);
  assert.match(html, /definitions\.forEach/);
  assert.match(html, /editor\.dispatchEvent\(new Event\("input"\)\)/);
  assert.match(html, /validatedDefinition = definition/);
  assert.match(html, /saveButton\.disabled = false/);
  assert.match(html, /method: "PATCH"/);
  assert.match(html, /"Authorization": "Bearer " \+ token/);
  assert.match(html, /saveModal\.showModal\(\)/);
  assert.match(html, /saveForm\.addEventListener\("submit"/);
  assert.match(html, /id="delete-definition"/);
  assert.match(html, /method: "DELETE"/);
  assert.match(html, /showToast\("Saved workflow definition "/);
  assert.match(html, /showToast\("Deleted workflow definition "/);
  assert.match(html, /showToast\("Save failed: "/);
  assert.match(html, /showToast\("Delete failed: "/);
  assert.match(html, /deleteButton\.disabled = Boolean\(definition\.hasInstances\)/);
  assert.match(html, /editor\.readOnly = Boolean\(definition\.hasInstances\)/);
  assert.match(html, /This definition has workflow instances and is read-only/);
  assert.match(html, /Choose a different Name and Version to save a copy/);
  assert.match(html, /saveButton\.disabled = false/);
  assert.match(html, /definition\.typeName \+ " - V" \+ definition\.typeVersion/);
});

test("the editor opens on a workflow list without selecting a default definition", () => {
  const html = renderWorkflowDefinitionEditorHtml([{
    typeName: "order",
    typeVersion: 3,
    definition: "flowchart TD\n  task --> END"
  }]);

  assert.match(html, /"typeName":"order","typeVersion":3,"definition":"flowchart TD\\n  task --> END"/);
  assert.match(html, /button\.textContent = definition\.typeName \+ " - V" \+ definition\.typeVersion/);
  assert.match(html, /function openDefinition\(index\)/);
  assert.doesNotMatch(html, /editor\.value = "flowchart TD/);
});

test("the editor marks definitions that have workflow instances", () => {
  const html = renderWorkflowDefinitionEditorHtml([{
    typeName: "order",
    typeVersion: 3,
    definition: "flowchart TD\n  task --> END",
    hasInstances: true
  }]);

  assert.match(html, /"hasInstances":true/);
  assert.match(html, /\(definition\.hasInstances \? " \(in use\)" : ""\)/);
  assert.match(html, /editor\.readOnly = Boolean\(definition\.hasInstances\)/);
});

test("editor validation accepts the supported flowchart subset and rejects unsupported syntax", () => {
  assert.deepEqual(validateWorkflowDefinition(
    "flowchart TD\n  start([Start]) --> prepare{Ready?}\n  prepare -->|yes| complete[Complete]\n  prepare -->|no| retry[Retry]\n  complete --> END\n  retry --> END"
  ), { valid: true });

  const unsupportedDiagram = validateWorkflowDefinition("sequenceDiagram\n  Alice->>Bob: Hello");
  assert.equal(unsupportedDiagram.valid, false);
  assert.match(unsupportedDiagram.error, /flowchart|Mermaid/i);

  const unsupportedFeature = validateWorkflowDefinition(
    "flowchart TD\n  start --> END\n  subgraph group\n  end"
  );
  assert.equal(unsupportedFeature.valid, false);

  const invalidConnectionLabel = validateWorkflowDefinition("flowchart TD\n  start -->|next| END");
  assert.equal(invalidConnectionLabel.valid, false);
  assert.match(invalidConnectionLabel.error, /decision nodes/);
});

test("editor validation rejects missing or non-string definitions", () => {
  assert.deepEqual(validateWorkflowDefinition(undefined), {
    valid: false,
    error: "definition must be a string"
  });
  assert.equal(validateWorkflowDefinition("flowchart TD\n  start --> missing").valid, false);
});
