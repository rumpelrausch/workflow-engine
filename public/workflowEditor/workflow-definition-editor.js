"use strict";

/**
 * @type {{ run: (arg0: { nodes: (HTMLElement | null)[]; }) => any; initialize: (arg0: { startOnLoad: boolean; securityLevel: string; }) => void; } | null | undefined}
 */
let mermaid;

const workflowList = document.getElementById("workflow-list");
const editorView = document.getElementById("editor-view");
const editor = /** @type {HTMLInputElement} */ (document.getElementById("definition"));
const diagram = document.getElementById("diagram");
const validationStatus = document.getElementById("status");
const saveButton = /** @type {HTMLInputElement} */ (document.getElementById("save-definition"));
const deleteButton = /** @type {HTMLInputElement} */ (document.getElementById("delete-definition"));
const saveModal = /** @type {HTMLDialogElement} */ (document.getElementById("save-modal"));
const saveForm = /** @type {HTMLFormElement} */ (document.getElementById("save-form"));
const saveWarning = /** @type {HTMLParagraphElement} */ (document.getElementById("save-warning"));
const typeNameInput = /** @type {HTMLInputElement} */ (document.getElementById("save-type-name"));
const typeVersionInput = /** @type {HTMLInputElement} */ (document.getElementById("save-type-version"));
const confirmSaveButton = /** @type {HTMLInputElement} */ (document.getElementById("confirm-save"));
const deleteModal = /** @type {HTMLDialogElement} */ (document.getElementById("delete-modal"));
const deleteForm = /** @type {HTMLFormElement} */ (document.getElementById("delete-form"));
const confirmDeleteButton = /** @type {HTMLInputElement} */ (document.getElementById("confirm-delete"));
const definitionList = document.getElementById("definition-list");
const emptyList = document.getElementById("empty-list");
const toast = document.getElementById("toast");
const backButton = /** @type {HTMLInputElement} */ (document.getElementById("back-to-list"));
const selectedDefinitionTitle = /** @type {HTMLHeadElement} */ (document.getElementById("selected-definition"));
const usageNote = /** @type {HTMLParagraphElement} */ (document.getElementById("usage-note"));
const apiTokenInput = /** @type {HTMLInputElement} */ (document.getElementById("api-token"));
const cancelSaveButton = /** @type {HTMLInputElement} */ (document.getElementById("cancel-save"));
const cancelDeleteButton = /** @type {HTMLInputElement} */ (document.getElementById("cancel-delete"));
const deleteConfirmation = /** @type {HTMLInputElement} */ (document.getElementById("delete-confirmation"));

const requiredElements = [
  workflowList, editorView, editor, diagram, validationStatus, saveButton,
  deleteButton, saveModal, saveForm, saveWarning, typeNameInput, typeVersionInput,
  confirmSaveButton, deleteModal, deleteForm, confirmDeleteButton, definitionList,
  emptyList, toast, backButton, selectedDefinitionTitle, usageNote, apiTokenInput,
  cancelSaveButton, cancelDeleteButton, deleteConfirmation
];

/**
 * @type {{ typeName: any; typeVersion: number; definition: any; hasInstances: boolean; }[]}
 */
let definitions = [];
let editVersion = 0;
/**
 * @type {number | null}
 */
let selectedDefinitionIndex = null;
/**
 * @type {string | null}
 */
let validatedDefinition = null;
/**
 * @type {string | number | NodeJS.Timeout | undefined}
 */
let validationTimer;
/**
 * @type {string | number | NodeJS.Timeout | undefined}
 */
let toastTimer;
let renderQueue = Promise.resolve();

/**
 * @param {string | null | undefined} message
 * @param {string | null | undefined} kind
 */
function showToast(message, kind) {
  if (toast === null || message == null || kind == null) {
    return;
  }
  toast.textContent = message;
  toast.dataset.kind = kind;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 5000);
}

/**
 * @param {string | null | undefined} message
 * @param {string | null | undefined} kind
 */
function setStatus(message, kind) {
  if (validationStatus === null || message == null || kind == null) {
    return;
  }
  validationStatus.textContent = message;
  validationStatus.dataset.kind = kind;
}

function renderDefinitionList() {
  if (definitionList === null || emptyList === null || !Array.isArray(definitions)) return;
  definitionList.replaceChildren();
  definitions.forEach(definition => {
    if (definition == null || definition.typeName == null || definition.typeVersion == null) return;
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.href = hashForDefinition(definition);
    link.textContent = definition.typeName + " - V" + definition.typeVersion +
      (definition.hasInstances ? " (in use)" : "");
    item.append(link);
    definitionList.append(item);
  });
  emptyList.hidden = definitionList.childElementCount > 0;
}

/**
 * @param {{ typeName: any; typeVersion: any; definition?: any; hasInstances?: boolean; } | null | undefined} definition
 */
function hashForDefinition(definition) {
  if (definition == null || definition.typeName == null || definition.typeVersion == null) return "";
  return "#workflow/" + encodeURIComponent(definition.typeName) + "/" +
    encodeURIComponent(definition.typeVersion);
}

function showRouteFromHash() {
  if (workflowList === null || editorView === null || !Array.isArray(definitions)) return;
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
    definition != null && definition.typeName === typeName &&
      Number(definition.typeVersion) === typeVersion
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

/**
 * @param {{ typeName: any; typeVersion: number; definition: any; hasInstances: boolean; } | null | undefined} definition
 */
function markDefinitionInUse(definition) {
  if (definition == null || !Array.isArray(definitions)) return;
  definition.hasInstances = true;
  renderDefinitionList();
  if (selectedDefinitionIndex == null || definitions[selectedDefinitionIndex] !== definition ||
      editor === null || deleteButton === null || usageNote === null) return;
  editor.readOnly = true;
  deleteButton.disabled = true;
  usageNote.hidden = false;
  usageNote.textContent =
    "This definition has workflow instances and is read-only. It can only be saved under a different Name and Version.";
}

/**
 * @param {number | null} index
 */
function openDefinitionView(index) {
  if (index == null || !Array.isArray(definitions) || workflowList === null ||
      editorView === null || selectedDefinitionTitle === null || editor === null ||
      saveButton === null || deleteButton === null || usageNote === null) return;
  const definition = definitions[index];
  if (definition == null || definition.typeName == null || definition.typeVersion == null ||
      definition.definition == null) return;
  selectedDefinitionIndex = index;
  workflowList.hidden = true;
  editorView.hidden = false;
  selectedDefinitionTitle.textContent =
    definition.typeName + " - V" + definition.typeVersion;
  editor.readOnly = Boolean(definition.hasInstances);
  saveButton.disabled = true;
  deleteButton.disabled = Boolean(definition.hasInstances);
  usageNote.hidden = !definition.hasInstances;
  usageNote.textContent = definition.hasInstances
    ? "This definition has workflow instances and is read-only. It can only be saved under a different name/version."
    : "";
  editor.value = definition.definition;
  editor.dispatchEvent(new Event("input"));
}

/**
 * @param {number} version
 * @param {{ (): void; (): Promise<void>; (): any; }} update
 */
function queuePreview(version, update) {
  if (version == null || update == null) return;
  renderQueue = renderQueue.then(async () => {
    if (version !== editVersion) return;
    await update();
  }).catch(error => {
    if (version === editVersion) setStatus(String(error), "error");
  });
}

/**
 * @param {number} version
 */
async function validate(version) {
  if (version == null || editor === null || diagram === null || saveButton === null) return;
  const definition = editor.value;
  if (definition == null) return;
  try {
    const response = await fetch("/workflowDefinitionEditor/validate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ definition })
    });
    if (response == null) {
      setStatus("Syntax check failed: the server returned no response.", "error");
      return;
    }
    const result = await response.json();
    if (result == null) {
      setStatus("Syntax check failed: the server returned an empty response.", "error");
      return;
    }
    if (version !== editVersion) return;
    if (!response.ok) {
      queuePreview(version, async () => {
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
        if (mermaid == null) throw new Error("Local Mermaid runtime is unavailable.");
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

function initializeEditor() {
  if (requiredElements.some(element => element === null)) {
    console.error("Workflow editor initialization failed: a required page element is missing.");
    return;
  }

  backButton.addEventListener("click", () => {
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
    if(saveWarning === null || saveModal === null) {
      return;
    }
    if (selectedDefinitionIndex === null || validatedDefinition !== editor.value) return;
    const selected = definitions[selectedDefinitionIndex];
    if (selected == null) return;
    const token = apiTokenInput.value.trim();
    if (!token) {
      showToast("Enter a bearer token to save this definition.", "error");
      return;
    }
    typeNameInput.value = selected.typeName;
    typeVersionInput.value = selected.typeVersion.toString();
    saveWarning.hidden = !selected.hasInstances;
    saveWarning.textContent = selected.hasInstances
      ? "This version is in use and cannot be overwritten. Choose a different Name and Version to save a copy."
      : "";
    saveModal.showModal();
  });

  cancelSaveButton.addEventListener("click", () => saveModal.close());
  saveForm.addEventListener("submit", async event => {
    if (event == null || selectedDefinitionIndex === null) return;
    event.preventDefault();
    if (validatedDefinition !== editor.value) return;
    const typeName = typeNameInput.value.trim();
    const typeVersion = Number(typeVersionInput.value);
    if (!typeName || !Number.isInteger(typeVersion)) return;
    const token = apiTokenInput.value.trim();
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
      if (response == null) {
        showToast("Save failed: the server returned no response.", "error");
        return;
      }
      const result = await response.json();
      if (result == null) {
        showToast("Save failed: the server returned an empty response.", "error");
        return;
      }
      if (!response.ok) {
        if (response.status === 409) {
          markDefinitionInUse(definitions.find(item =>
            item != null && item.typeName === typeName &&
              Number(item.typeVersion) === typeVersion
          ));
        }
        throw new Error(result.error || "Save failed with HTTP " + response.status);
      }
      let savedIndex = definitions.findIndex(item =>
        item != null && item.typeName === typeName &&
          Number(item.typeVersion) === typeVersion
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
      selectedDefinitionTitle.textContent = typeName + " - V" + typeVersion;
      editor.readOnly = false;
      deleteButton.disabled = false;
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
    if (selected == null || selected.hasInstances) return;
    const token = apiTokenInput.value.trim();
    if (!token) {
      showToast("Enter a bearer token to delete this definition.", "error");
      return;
    }
    deleteConfirmation.textContent =
      "Delete " + selected.typeName + " - V" + selected.typeVersion + "?";
    deleteModal.showModal();
  });

  cancelDeleteButton.addEventListener("click", () => deleteModal.close());
  deleteForm.addEventListener("submit", async event => {
    if (event == null || selectedDefinitionIndex === null) return;
    event.preventDefault();
    const selected = definitions[selectedDefinitionIndex];
    if (selected == null || selected.hasInstances) return;
    const token = apiTokenInput.value.trim();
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
      if (response == null) {
        showToast("Delete failed: the server returned no response.", "error");
        return;
      }
      if (!response.ok) {
        const result = await response.json();
        if (result == null) {
          showToast("Delete failed: the server returned an empty response.", "error");
          return;
        }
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
}

async function loadDefinitions() {
  if (!Array.isArray(definitions)) return;
  try {
    const response = await fetch("/workflowDefinitionEditor/definitions");
    if (response == null) throw new Error("The server returned no response.");
    const result = await response.json();
    if (result == null) throw new Error("The server returned an empty response.");
    if (!response.ok) throw new Error(result.error || "HTTP " + response.status);
    if (!Array.isArray(result) || result.some(definition =>
      definition == null || definition.typeName == null || definition.typeVersion == null ||
      definition.definition == null
    )) {
      throw new Error("The server returned an invalid definitions list.");
    }
    definitions = result;
    renderDefinitionList();
    showRouteFromHash();
  } catch (error) {
    showToast("Could not load workflow definitions: " + String(error), "error");
  }
}

const mermaidUrl = new URL("/vendor/mermaid/mermaid.esm.min.mjs", window.location.origin);
import(mermaidUrl.href).then(mermaidModule => {
  if (mermaidModule == null || mermaidModule.default == null) {
    showToast("Could not load local Mermaid runtime.", "error");
    return;
  }
  mermaid = mermaidModule.default;
  if(!mermaid) {
    return;
  }
  mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
  initializeEditor();
  void loadDefinitions();
}).catch(error => {
  if (toast === null) {
    console.error("Could not load local Mermaid runtime:", error);
    return;
  }
  toast.textContent = "Could not load local Mermaid runtime: " + String(error);
  toast.dataset.kind = "error";
  toast.hidden = false;
});
