"use strict";

const { parseMermaidFlowchart } = require("../SDK/Nodejs/mermaid-flowchart");

function validateWorkflowDefinition(definition) {
  if (typeof definition !== "string") {
    return { valid: false, error: "definition must be a string" };
  }
  try {
    parseMermaidFlowchart(definition);
    return { valid: true };
  } catch (error) {
    return { valid: false, error: error.message };
  }
}

function renderWorkflowDefinitionEditorHtml(definitions = []) {
  const serializedDefinitions = JSON.stringify(definitions)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="icon" type="image/svg+xml" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect x='2' y='2' width='28' height='28' rx='6' fill='%23e8f0fe'/%3E%3Cg fill='none' stroke='%231a73e8' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect x='6' y='4' width='9' height='6' rx='1.5'/%3E%3Crect x='17' y='13' width='9' height='6' rx='1.5'/%3E%3Crect x='6' y='22' width='9' height='6' rx='1.5'/%3E%3Cpath d='M15 7h3a2 2 0 0 1 2 2v4M17 16h-3a2 2 0 0 0-2 2v4'/%3E%3C/g%3E%3C/svg%3E">
  <title>Workflow definition editor</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; color: #202124; font: 16px/1.5 sans-serif; }
    main { max-width: 90rem; margin: 0 auto; padding: 1.5rem; }
    h1 { margin: 0 0 .4rem; font-size: 1.6rem; }
    p { margin: .25rem 0 1rem; }
    .hint { color: #5f6368; font-size: .9rem; }
    #definition-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(16rem, 1fr)); gap: .75rem; padding: 0; list-style: none; }
    #definition-list button { width: 100%; padding: .8rem 1rem; border: 1px solid #c4c7c5; border-radius: .35rem; background: #fff; color: #174ea6; text-align: left; font: inherit; cursor: pointer; }
    #definition-list button:hover, #definition-list button:focus-visible { border-color: #1a73e8; background: #f8faff; }
    #back-to-list { margin: 0 0 1rem; padding: .45rem .7rem; border: 1px solid #c4c7c5; border-radius: .35rem; background: #fff; font: inherit; cursor: pointer; }
    .save-controls { display: flex; flex-wrap: wrap; align-items: end; gap: .6rem; margin: .5rem 0 1rem; }
    .save-controls label { margin: 0; font-size: .85rem; }
    .save-controls input { min-width: 14rem; padding: .45rem .6rem; border: 1px solid #c4c7c5; border-radius: .35rem; font: inherit; }
    .save-controls button { padding: .45rem .7rem; border: 1px solid #1a73e8; border-radius: .35rem; background: #1a73e8; color: #fff; font: inherit; cursor: pointer; }
    .save-controls button:disabled { border-color: #c4c7c5; background: #f1f3f4; color: #5f6368; cursor: not-allowed; }
    [hidden] { display: none !important; }
    .panes { display: grid; grid-template-columns: minmax(20rem, 1fr) minmax(20rem, 1fr); gap: 1rem; align-items: start; }
    .pane { min-width: 0; }
    label, h2 { display: block; margin: 0 0 .5rem; font-size: 1rem; font-weight: 600; }
    .preview-heading { display: flex; align-items: center; justify-content: space-between; gap: .75rem; margin-bottom: .5rem; }
    .preview-heading h2 { margin: 0; }
    textarea, #diagram { width: 100%; min-height: 65vh; margin: 0; padding: 1rem; border: 1px solid #c4c7c5; border-radius: .35rem; background: #fff; }
    textarea { resize: vertical; color: #202124; font: 14px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace; tab-size: 2; }
    #diagram { overflow: auto; }
    #status { min-height: 1.5rem; margin: 0; color: #137333; font-size: .85rem; text-align: right; }
    #status[data-kind="checking"] { color: #5f6368; }
    #status[data-kind="error"] { color: #b3261e; }
    @media (max-width: 52rem) {
      main { padding: 1rem; }
      .panes { grid-template-columns: minmax(0, 1fr); }
      textarea, #diagram { min-height: 42vh; }
    }
  </style>
</head>
<body>
  <main>
    <h1>Workflow definition editor</h1>
    <p class="hint">Choose a saved workflow definition to edit and preview. The editor validates only flowchart features supported by the workflow engine. Saving requires a bearer token and valid syntax.</p>
    <section id="workflow-list" aria-labelledby="list-heading">
      <h2 id="list-heading">Open a workflow definition</h2>
      <ul id="definition-list"></ul>
      <p id="empty-list" hidden>No workflow definitions are available.</p>
    </section>
    <section id="editor-view" hidden>
      <button id="back-to-list" type="button">Back to workflow list</button>
      <h2 id="selected-definition"></h2>
      <p class="hint">Each node must lead to <code>END</code>; cycles and outgoing edges from <code>END</code> are not allowed. Connection labels are only allowed from decision nodes.</p>
      <div class="save-controls">
        <label for="api-token">Bearer token required to save
          <input id="api-token" type="password" autocomplete="current-password">
        </label>
        <button id="save-definition" type="button" disabled>Save definition</button>
      </div>
      <div class="panes">
        <section class="pane" aria-labelledby="source-heading">
          <label id="source-heading" for="definition">Mermaid definition</label>
          <textarea id="definition" spellcheck="false" autocapitalize="off" autocomplete="off"></textarea>
        </section>
        <section class="pane" aria-labelledby="preview-heading">
          <div class="preview-heading">
            <h2 id="preview-heading">Live preview</h2>
            <p id="status" role="status" aria-live="polite"></p>
          </div>
          <pre id="diagram" class="mermaid"></pre>
        </section>
      </div>
    </section>
  </main>
  <script type="module">
    import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
    const definitions = ${serializedDefinitions};
    const workflowList = document.getElementById("workflow-list");
    const editorView = document.getElementById("editor-view");
    const editor = document.getElementById("definition");
    const diagram = document.getElementById("diagram");
    const status = document.getElementById("status");
    const saveButton = document.getElementById("save-definition");
    const definitionList = document.getElementById("definition-list");
    const emptyList = document.getElementById("empty-list");
    let editVersion = 0;
    let selectedDefinitionIndex = null;
    let validatedDefinition = null;
    let validationTimer;
    let renderQueue = Promise.resolve();
    definitions.forEach((definition, index) => {
      const item = document.createElement("li");
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = definition.typeName + " v" + definition.typeVersion;
      button.addEventListener("click", () => openDefinition(index));
      item.append(button);
      definitionList.append(item);
    });
    emptyList.hidden = definitions.length > 0;
    function openDefinition(index) {
      const definition = definitions[index];
      if (!definition) return;
      selectedDefinitionIndex = index;
      workflowList.hidden = true;
      editorView.hidden = false;
      document.getElementById("selected-definition").textContent =
        definition.typeName + " v" + definition.typeVersion;
      editor.value = definition.definition;
      editor.dispatchEvent(new Event("input"));
    }
    document.getElementById("back-to-list").addEventListener("click", () => {
      ++editVersion;
      clearTimeout(validationTimer);
      editorView.hidden = true;
      workflowList.hidden = false;
    });
    function setStatus(message, kind) {
      status.textContent = message;
      status.dataset.kind = kind;
    }
    function queuePreview(version, update) {
      renderQueue = renderQueue.then(async () => {
        if (version !== editVersion) return;
        await update();
      }).catch(error => {
        if (version === editVersion) setStatus(String(error), "error");
      });
    }
    async function validate(version) {
      const definition = editor.value;
      try {
        const response = await fetch("/workflowDefinitionEditor/validate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ definition })
        });
        const result = await response.json();
        if (version !== editVersion) return;
        if (!response.ok) {
          queuePreview(version, () => {
            diagram.replaceChildren();
            diagram.removeAttribute("data-processed");
            setStatus(result.error || "Unsupported workflow definition.", "error");
          });
          return;
        }
        queuePreview(version, async () => {
          diagram.textContent = definition;
          diagram.removeAttribute("data-processed");
          try {
            await mermaid.run({ nodes: [diagram] });
            if (version === editVersion) {
              validatedDefinition = definition;
              saveButton.disabled = false;
              setStatus("Valid workflow definition.", "valid");
            }
          } catch (error) {
            diagram.replaceChildren();
            diagram.removeAttribute("data-processed");
            if (version === editVersion) {
              validatedDefinition = null;
              saveButton.disabled = true;
              setStatus(String(error), "error");
            }
          }
        });
      } catch (error) {
        if (version === editVersion) setStatus("Syntax check failed: " + String(error), "error");
      }
    }
    editor.addEventListener("input", () => {
      const version = ++editVersion;
      validatedDefinition = null;
      saveButton.disabled = true;
      clearTimeout(validationTimer);
      setStatus("Checking supported Mermaid syntax...", "checking");
      validationTimer = setTimeout(() => { void validate(version); }, 250);
    });
    saveButton.addEventListener("click", async () => {
      if (selectedDefinitionIndex === null || validatedDefinition !== editor.value) return;
      const token = document.getElementById("api-token").value.trim();
      if (!token) {
        setStatus("Enter a bearer token to save this definition.", "error");
        return;
      }
      const definition = editor.value;
      const selected = definitions[selectedDefinitionIndex];
      saveButton.disabled = true;
      try {
        const response = await fetch(
          "/workflowDefinition/" + encodeURIComponent(selected.typeName) + "/" +
            encodeURIComponent(selected.typeVersion),
          {
            method: "PATCH",
            headers: {
              "Content-Type": "application/json",
              "Authorization": "Bearer " + token
            },
            body: JSON.stringify({ definition })
          }
        );
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Save failed with HTTP " + response.status);
        selected.definition = definition;
        if (validatedDefinition === editor.value) setStatus("Saved workflow definition.", "valid");
      } catch (error) {
        if (validatedDefinition === editor.value) setStatus("Save failed: " + String(error), "error");
      } finally {
        saveButton.disabled = validatedDefinition !== editor.value;
      }
    });
  </script>
</body>
</html>`;
}

module.exports = { renderWorkflowDefinitionEditorHtml, validateWorkflowDefinition };
