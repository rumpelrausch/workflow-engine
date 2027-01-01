const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const {
  validateWorkflowDefinition
} = require("../src/workflow-definition-editor");

const html = fs.readFileSync("public/workflowEditor/index.html", "utf8");
const css = fs.readFileSync("public/workflowEditor/workflow-definition-editor.css", "utf8");
const client = fs.readFileSync("public/workflowEditor/workflow-definition-editor.js", "utf8");

test("serves the editor as a standalone HTML document linked to external CSS and JavaScript", () => {
  assert.match(html, /<title>Workflow definition editor<\/title>/);
  assert.match(html, /href="\/workflowEditor\/workflow-definition-editor\.css\?v=hash-navigation"/);
  assert.match(html, /src="\/workflowEditor\/workflow-definition-editor\.js\?v=hash-navigation"/);
  assert.doesNotMatch(html, /<style[\s>]/);
  assert.doesNotMatch(html, /<script(?![^>]*src=)/);
  assert.match(html, /id="workflow-list"/);
  assert.match(html, /id="editor-view" hidden/);
  assert.match(html, /<textarea id="definition"/);
  assert.match(html, /<input id="api-token" type="password"/);
  assert.match(html, /id="toast" class="toast" role="status"/);
  assert.match(html, /<dialog id="save-modal"/);
  assert.match(html, /<label for="save-type-name">Name/);
  assert.match(html, /<input id="save-type-name" name="typeName" type="text" required>/);
  assert.match(html, /<label for="save-type-version">Version/);
  assert.match(html, /<input id="save-type-version" name="typeVersion" type="number" step="1" required>/);
  assert.match(html, /<pre id="diagram" class="mermaid"><\/pre>/);
  assert.match(html, /<div class="preview-heading">[\s\S]*<h2 id="preview-heading">Live preview<\/h2>\s*<p id="status"/);
  assert.match(html, /id="delete-definition"/);
});

test("the stylesheet and client script implement the live workflow editor", () => {
  assert.match(client, /const validationStatus = document\.getElementById\("status"\)/);
  assert.doesNotMatch(client, /const status =/);
  assert.match(css, /\.panes \{ display: grid/);
  assert.match(css, /\.toast \{ position: fixed; z-index: 20; top: 1rem; right: 1rem;/);
  assert.match(css, /background: oklch\(0\.53 0\.08 153\.08\)/);
  assert.match(css, /\.toast\[data-kind="error"\] \{ background: hsl\(4, 36%, 41%\); \}/);
  assert.match(client, /fetch\("\/workflowDefinitionEditor\/definitions"\)/);
  assert.match(client, /fetch\("\/workflowDefinitionEditor\/validate"/);
  assert.match(client, /new URL\("\/vendor\/mermaid\/mermaid\.esm\.min\.mjs", window\.location\.origin\)/);
  assert.match(client, /import\(mermaidUrl\.href\)\.then/);
  assert.match(client, /mermaid\.initialize\(\{ startOnLoad: false, securityLevel: "strict" \}\)/);
  assert.doesNotMatch(client, /https?:\/\//);
  assert.match(client, /mermaid\.run\(\{ nodes: \[diagram\] \}\)/);
  assert.match(client, /validatedDefinition = definition/);
  assert.match(client, /saveButton\.disabled = false/);
  assert.match(client, /method: "PATCH"/);
  assert.match(client, /"Authorization": "Bearer " \+ token/);
  assert.match(client, /saveModal\.showModal\(\)/);
  assert.match(client, /saveForm\.addEventListener\("submit"/);
  assert.match(client, /method: "DELETE"/);
  assert.match(client, /showToast\("Saved workflow definition "/);
  assert.match(client, /showToast\("Deleted workflow definition "/);
  assert.match(client, /showToast\("Save failed: "/);
  assert.match(client, /showToast\("Delete failed: "/);
  assert.match(client, /deleteButton\.disabled = Boolean\(definition\.hasInstances\)/);
  assert.match(client, /editor\.readOnly = Boolean\(definition\.hasInstances\)/);
  assert.match(client, /This definition has workflow instances and is read-only/);
  assert.match(client, /Choose a different Name and Version to save a copy/);
  assert.match(client, /definition\.typeName \+ " - V" \+ definition\.typeVersion/);
});

test("Mermaid browser runtime is installed locally for service hosting", () => {
  assert.ok(fs.existsSync("node_modules/mermaid/dist/mermaid.esm.min.mjs"));
  assert.ok(fs.existsSync("node_modules/mermaid/dist/chunks/mermaid.esm.min"));
  assert.match(fs.readFileSync("src/api.js", "utf8"), /app\.use\("\/vendor\/mermaid", express\.static/);
  assert.match(fs.readFileSync("src/api.js", "utf8"), /app\.use\("\/workflowEditor", express\.static/);
  assert.match(fs.readFileSync("Dockerfile", "utf8"), /COPY public \.\/public/);
});

test("the editor opens on a workflow list without selecting a default definition", () => {
  assert.match(client, /link\.href = hashForDefinition\(definition\)/);
  assert.doesNotMatch(client, /createElement\("button"\)/);
  assert.match(client, /link\.textContent = definition\.typeName \+ " - V" \+ definition\.typeVersion/);
  assert.match(client, /function showRouteFromHash\(\)/);
  assert.match(client, /window\.addEventListener\("hashchange", showRouteFromHash\)/);
  assert.match(client, /location\.hash = ""/);
  assert.match(client, /definitions = result/);
  assert.match(client, /const \[route, encodedName, encodedVersion, \.\.\.extra\] = hash\.split\("\/"\)/);
  assert.match(client, /function hashForDefinition\(definition\)/);
});

test("the editor marks definitions that have workflow instances", () => {
  assert.match(client, /\(definition\.hasInstances \? " \(in use\)" : ""\)/);
  assert.match(client, /editor\.readOnly = Boolean\(definition\.hasInstances\)/);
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
