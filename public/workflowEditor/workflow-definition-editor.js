"use strict";

import mermaid from "/vendor/mermaid/mermaid.esm.min.mjs";

mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });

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

let definitions = [];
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

function setStatus(message, kind) {
  status.textContent = message;
  status.dataset.kind = kind;
}

function renderDefinitionList() {
  definitionList.replaceChildren();
  definitions.forEach(definition => {
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.href = hashForDefinition(definition);
    link.textContent = definition.typeName + " - V" + definition.typeVersion +
      (definition.hasInstances ? " (in use)" : "");
    item.append(link);
    definitionList.append(item);
  });
  emptyList.hidden = definitions.length > 0;
}

function hashForDefinition(definition) {
  return "#workflow/" + encodeURIComponent(definition.typeName) + "/" +
    encodeURIComponent(definition.typeVersion);
}

function showRouteFromHash() {
  const hash = location.hash.slice(1);
  if (!hash) {
    ++editVersion;
    clearTimeout(validationTimer);
    selectedDefinitionIndex = null;
    editorView.hidden = true;
    workflowList.hidden = false;
    return;
  }
  const [route, encodedName, encodedVersion, ...extra] = hash.split("/");
  if (route !== "workflow" || !encodedName || !encodedVersion || extra.length) {
    showToast("Unknown workflow editor route.", "error");
    return;
  }
  let typeName;
  let typeVersion;
  try {
    typeName = decodeURIComponent(encodedName);
    typeVersion = Number(decodeURIComponent(encodedVersion));
  } catch {
    showToast("Invalid workflow editor route.", "error");
    return;
  }
  if (!Number.isInteger(typeVersion)) {
    showToast("Invalid workflow editor route.", "error");
    return;
  }
  const index = definitions.findIndex(definition =>
    definition.typeName === typeName && Number(definition.typeVersion) === typeVersion
  );
  if (index < 0) {
    selectedDefinitionIndex = null;
    editorView.hidden = true;
    workflowList.hidden = false;
    showToast("Workflow definition " + typeName + " - V" + typeVersion + " was not found.", "error");
    return;
  }
  if (selectedDefinitionIndex !== index || editorView.hidden) {
    openDefinitionView(index);
  }
}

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

function openDefinitionView(index) {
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

document.getElementById("back-to-list").addEventListener("click", () => {
  location.hash = "";
});
window.addEventListener("hashchange", showRouteFromHash);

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
    if (location.hash !== hashForDefinition(savedDefinition)) {
      location.hash = hashForDefinition(savedDefinition);
    }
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
    location.hash = "";
    showToast("Deleted workflow definition " + deletedName + " - V" + deletedVersion + ".", "success");
  } catch (error) {
    deleteModal.close();
    showToast("Delete failed: " + String(error), "error");
  } finally {
    confirmDeleteButton.disabled = false;
  }
});

async function loadDefinitions() {
  try {
    const response = await fetch("/workflowDefinitionEditor/definitions");
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "HTTP " + response.status);
    definitions = result;
    renderDefinitionList();
    showRouteFromHash();
  } catch (error) {
    showToast("Could not load workflow definitions: " + String(error), "error");
  }
}

void loadDefinitions();
