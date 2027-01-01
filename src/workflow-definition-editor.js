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
    .save-controls button.danger { border-color: #b3261e; background: #b3261e; }
    #usage-note { color: #b06000; }
    #save-modal { width: min(28rem, calc(100vw - 2rem)); border: 0; border-radius: .5rem; padding: 1.25rem; box-shadow: 0 8px 32px #0004; }
    #save-modal::backdrop { background: #20212480; }
    #save-form { display: grid; gap: .75rem; }
    #save-form h2 { margin: 0 0 .25rem; }
    #save-form label { margin: 0; }
    #save-form input { display: block; width: 100%; margin-top: .25rem; padding: .5rem; border: 1px solid #c4c7c5; border-radius: .3rem; font: inherit; }
    .modal-actions { display: flex; justify-content: flex-end; gap: .5rem; margin-top: .5rem; }
    .modal-actions button { padding: .45rem .75rem; border: 1px solid #c4c7c5; border-radius: .3rem; background: #fff; font: inherit; cursor: pointer; }
    .modal-actions button[type="submit"] { border-color: #1a73e8; background: #1a73e8; color: #fff; }
    .modal-actions button.danger { border-color: #b3261e; background: #b3261e; color: #fff; }
    .modal-actions button:disabled { opacity: .6; cursor: wait; }
    .modal-warning { color: #b06000; }
    .toast { position: fixed; z-index: 20; top: 1rem; right: 1rem; max-width: min(32rem, calc(100vw - 2rem)); padding: .75rem 1rem; border-radius: .4rem; background: oklch(0.53 0.08 153.08); color: #fff; box-shadow: 0 3px 12px #0004; }
    .toast[data-kind="error"] { background: hsl(4, 36%, 41%); }
    [hidden] { display: none !important; }
    .panes { display: grid; grid-template-columns: minmax(20rem, 1fr) minmax(20rem, 1fr); gap: 1rem; align-items: start; }
    .pane { min-width: 0; }
    label, h2 { display: block; margin: 0 0 .5rem; font-size: 1rem; font-weight: 600; }
    .preview-heading { display: flex; align-items: center; justify-content: space-between; gap: .75rem; margin-bottom: .5rem; }
    .preview-heading h2 { margin: 0; }
    textarea, #diagram { width: 100%; min-height: 65vh; margin: 0; padding: 1rem; border: 1px solid #c4c7c5; border-radius: .35rem; background: #fff; }
    textarea { resize: vertical; color: #202124; font: 14px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace; tab-size: 2; }
    textarea:read-only { background: #f1f3f4; color: #5f6368; }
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
      <p id="usage-note" hidden></p>
      <div class="save-controls">
        <label for="api-token">Bearer token required to save
          <input id="api-token" type="password" autocomplete="current-password">
        </label>
        <button id="save-definition" type="button" disabled>Save definition</button>
        <button id="delete-definition" class="danger" type="button">Delete definition</button>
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
  <dialog id="save-modal" aria-labelledby="save-modal-title">
    <form id="save-form">
      <h2 id="save-modal-title">Save workflow definition</h2>
      <label for="save-type-name">Name
        <input id="save-type-name" name="typeName" type="text" required>
      </label>
      <label for="save-type-version">Version
        <input id="save-type-version" name="typeVersion" type="number" step="1" required>
      </label>
      <p id="save-warning" class="modal-warning" hidden></p>
      <div class="modal-actions">
        <button id="cancel-save" type="button">Cancel</button>
        <button id="confirm-save" type="submit">Save</button>
      </div>
    </form>
  </dialog>
  <dialog id="delete-modal" aria-labelledby="delete-modal-title">
    <form id="delete-form">
      <h2 id="delete-modal-title">Delete workflow definition</h2>
      <p id="delete-confirmation"></p>
      <div class="modal-actions">
        <button id="cancel-delete" type="button">Cancel</button>
        <button id="confirm-delete" class="danger" type="submit">Delete</button>
      </div>
    </form>
  </dialog>
  <div id="toast" class="toast" role="status" aria-live="polite" aria-atomic="true" hidden></div>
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
    const deleteButton = document.getElementById("delete-definition");
    const saveModal = document.getElementById("save-modal");
    const saveForm = document.getElementById("save-form");
    const saveWarning = document.getElementById("save-warning");
    const typeNameInput = document.getElementById("save-type-name");
    const typeVersionInput = document.getElementById("save-type-version");
    const confirmSaveButton = document.getElementById("confirm-save");
    const deleteModal = document.getElementById("delete-modal");
    const deleteForm = document.getElementById("delete-form");
    const confirmDeleteButton = document.getElementById("confirm-delete");
    const definitionList = document.getElementById("definition-list");
    const emptyList = document.getElementById("empty-list");
    const toast = document.getElementById("toast");
    let editVersion = 0;
    let selectedDefinitionIndex = null;
    let validatedDefinition = null;
    let validationTimer;
    let toastTimer;
    let renderQueue = Promise.resolve();
    function showToast(message, kind) {
      toast.textContent = message;
      toast.dataset.kind = kind;
      toast.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { toast.hidden = true; }, 5000);
    }
    function renderDefinitionList() {
      definitionList.replaceChildren();
      definitions.forEach((definition, index) => {
        const item = document.createElement("li");
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = definition.typeName + " - V" + definition.typeVersion +
          (definition.hasInstances ? " (in use)" : "");
        button.addEventListener("click", () => openDefinition(index));
        item.append(button);
        definitionList.append(item);
      });
      emptyList.hidden = definitions.length > 0;
    }
    renderDefinitionList();
    function markDefinitionInUse(definition) {
      if (!definition) return;
      definition.hasInstances = true;
      renderDefinitionList();
      if (definitions[selectedDefinitionIndex] !== definition) return;
      editor.readOnly = true;
      deleteButton.disabled = true;
      const usageNote = document.getElementById("usage-note");
      usageNote.hidden = false;
      usageNote.textContent =
        "This definition has workflow instances and is read-only. It can only be saved under a different Name and Version.";
    }
    function openDefinition(index) {
      const definition = definitions[index];
      if (!definition) return;
      selectedDefinitionIndex = index;
      workflowList.hidden = true;
      editorView.hidden = false;
      document.getElementById("selected-definition").textContent =
        definition.typeName + " - V" + definition.typeVersion;
      editor.readOnly = Boolean(definition.hasInstances);
      saveButton.disabled = true;
      deleteButton.disabled = Boolean(definition.hasInstances);
      const usageNote = document.getElementById("usage-note");
      usageNote.hidden = !definition.hasInstances;
      usageNote.textContent = definition.hasInstances
        ? "This definition has workflow instances and is read-only. It can only be saved under a different name/version."
        : "";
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
    saveButton.addEventListener("click", () => {
      if (selectedDefinitionIndex === null || validatedDefinition !== editor.value) return;
      const token = document.getElementById("api-token").value.trim();
      if (!token) {
        showToast("Enter a bearer token to save this definition.", "error");
        return;
      }
      const selected = definitions[selectedDefinitionIndex];
      typeNameInput.value = selected.typeName;
      typeVersionInput.value = selected.typeVersion;
      saveWarning.hidden = !selected.hasInstances;
      saveWarning.textContent = selected.hasInstances
        ? "This version is in use and cannot be overwritten. Choose a different Name and Version to save a copy."
        : "";
      saveModal.showModal();
    });
    document.getElementById("cancel-save").addEventListener("click", () => saveModal.close());
    saveForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (selectedDefinitionIndex === null || validatedDefinition !== editor.value) return;
      const typeName = typeNameInput.value.trim();
      const typeVersion = Number(typeVersionInput.value);
      if (!typeName || !Number.isInteger(typeVersion)) return;
      const token = document.getElementById("api-token").value.trim();
      if (!token) {
        showToast("Enter a bearer token to save this definition.", "error");
        saveModal.close();
        return;
      }
      const definition = editor.value;
      confirmSaveButton.disabled = true;
      try {
        const response = await fetch(
          "/workflowDefinition/" + encodeURIComponent(typeName) + "/" +
            encodeURIComponent(typeVersion),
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
        if (!response.ok) {
          if (response.status === 409) {
            markDefinitionInUse(definitions.find(item =>
              item.typeName === typeName && Number(item.typeVersion) === typeVersion
            ));
          }
          throw new Error(result.error || "Save failed with HTTP " + response.status);
        }
        let savedIndex = definitions.findIndex(item =>
          item.typeName === typeName && Number(item.typeVersion) === typeVersion
        );
        const savedDefinition = { typeName, typeVersion, definition, hasInstances: false };
        if (savedIndex < 0) {
          savedIndex = definitions.length;
          definitions.push(savedDefinition);
        } else {
          definitions[savedIndex] = savedDefinition;
        }
        renderDefinitionList();
        selectedDefinitionIndex = savedIndex;
        document.getElementById("selected-definition").textContent = typeName + " - V" + typeVersion;
        editor.readOnly = false;
        deleteButton.disabled = false;
        const usageNote = document.getElementById("usage-note");
        usageNote.hidden = true;
        usageNote.textContent = "";
        saveWarning.hidden = true;
        saveModal.close();
        showToast("Saved workflow definition " + typeName + " - V" + typeVersion + ".", "success");
      } catch (error) {
        saveModal.close();
        showToast("Save failed: " + String(error), "error");
      } finally {
        confirmSaveButton.disabled = false;
      }
    });
    deleteButton.addEventListener("click", () => {
      if (selectedDefinitionIndex === null) return;
      const selected = definitions[selectedDefinitionIndex];
      if (selected.hasInstances) return;
      const token = document.getElementById("api-token").value.trim();
      if (!token) {
        showToast("Enter a bearer token to delete this definition.", "error");
        return;
      }
      document.getElementById("delete-confirmation").textContent =
        "Delete " + selected.typeName + " - V" + selected.typeVersion + "?";
      deleteModal.showModal();
    });
    document.getElementById("cancel-delete").addEventListener("click", () => deleteModal.close());
    deleteForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (selectedDefinitionIndex === null) return;
      const selected = definitions[selectedDefinitionIndex];
      if (selected.hasInstances) return;
      const token = document.getElementById("api-token").value.trim();
      if (!token) {
        showToast("Enter a bearer token to delete this definition.", "error");
        deleteModal.close();
        return;
      }
      confirmDeleteButton.disabled = true;
      try {
        const response = await fetch(
          "/workflowDefinition/" + encodeURIComponent(selected.typeName) + "/" +
            encodeURIComponent(selected.typeVersion),
          { method: "DELETE", headers: { "Authorization": "Bearer " + token } }
        );
        if (!response.ok) {
          const result = await response.json();
          if (response.status === 409) markDefinitionInUse(selected);
          throw new Error(result.error || "Delete failed with HTTP " + response.status);
        }
        const deletedName = selected.typeName;
        const deletedVersion = selected.typeVersion;
        definitions.splice(selectedDefinitionIndex, 1);
        selectedDefinitionIndex = null;
        validatedDefinition = null;
        renderDefinitionList();
        deleteModal.close();
        editorView.hidden = true;
        workflowList.hidden = false;
        showToast("Deleted workflow definition " + deletedName + " - V" + deletedVersion + ".", "success");
      } catch (error) {
        deleteModal.close();
        showToast("Delete failed: " + String(error), "error");
      } finally {
        confirmDeleteButton.disabled = false;
      }
    });
  </script>
</body>
</html>`;
}

module.exports = { renderWorkflowDefinitionEditorHtml, validateWorkflowDefinition };
