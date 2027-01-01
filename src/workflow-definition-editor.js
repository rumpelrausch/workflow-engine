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

module.exports = { validateWorkflowDefinition };
