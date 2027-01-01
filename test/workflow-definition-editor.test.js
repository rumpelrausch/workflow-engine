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
  assert.match(html, /<button id="save-definition" type="button" disabled>/);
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
});

test("the editor opens on a workflow list without selecting a default definition", () => {
  const html = renderWorkflowDefinitionEditorHtml([{
    typeName: "order",
    typeVersion: 3,
    definition: "flowchart TD\n  task --> END"
  }]);

  assert.match(html, /"typeName":"order","typeVersion":3,"definition":"flowchart TD\\n  task --> END"/);
  assert.match(html, /button\.textContent = definition\.typeName \+ " v" \+ definition\.typeVersion/);
  assert.match(html, /function openDefinition\(index\)/);
  assert.doesNotMatch(html, /editor\.value = "flowchart TD/);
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
