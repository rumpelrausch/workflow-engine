function renderWorkflowHtml(definition, workflowState = {}, workflowId = null, workflowOverallState = null) {
  if (typeof definition !== "string") {
    throw new TypeError("Workflow definition must be a string");
  }

  const serializeForScript = value => JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
  const taskClasses = [];
  for (const [taskId, taskState] of Object.entries(workflowState)) {
    if (!/^[A-Za-z0-9_][A-Za-z0-9_-]*$/.test(taskId) || taskId === "END") continue;
    if (taskState.state === "finished") taskClasses.push(`class ${taskId} workflowTaskStatusFinished`);
    if (taskState.state === "error") taskClasses.push(`class ${taskId} workflowTaskStatusError`);
    if (taskState.state === "skipped") taskClasses.push(`class ${taskId} workflowTaskStatusSkipped`);
  }
  if (workflowOverallState === "finished") taskClasses.push("class END workflowTaskStatusFinished");
  if (workflowOverallState === "error") taskClasses.push("class END workflowTaskStatusError");
  const renderedDefinition = [
    definition,
    "classDef workflowTaskStatusFinished fill:#e6f4ea,stroke:#188038,stroke-width:2px",
    "classDef workflowTaskStatusError fill:#fce8e6,stroke:#b3261e,stroke-width:2px",
    "classDef workflowTaskStatusSkipped fill:#f1f3f4,stroke:#80868b,stroke-width:2px,stroke-dasharray: 5 5",
    ...taskClasses
  ].join("\n");
  const serializedDefinition = serializeForScript(renderedDefinition);
  const serializedWorkflowId = serializeForScript(workflowId);
  const serializedWorkflowOverallState = serializeForScript(workflowOverallState);
  const workflowHeading = workflowId === null
    ? ""
    : '<h1 id="workflow-title" hidden></h1><div id="workflow-meta" hidden><p id="workflow-id"></p><span id="workflow-state"></span></div>';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title></title>
  <style>
    #workflow-meta { display: flex; align-items: center; gap: 1rem; }
    #workflow-meta[hidden] { display: none; }
    #workflow-meta p { margin: 0; }
    #workflow-state { border-radius: 0.25rem; padding: 0.2rem 0.5rem; font-weight: 600; background: #f1f3f4; color: #3c4043; }
    #workflow-state[data-state="running"] { background: #e8f0fe; color: #174ea6; }
    #workflow-state[data-state="finished"] { background: #e6f4ea; color: #137333; }
    #workflow-state[data-state="error"] { background: #fce8e6; color: #b3261e; }
  </style>
  <script type="module">
    import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
    const definition = ${serializedDefinition};
    const workflowId = ${serializedWorkflowId};
    const workflowOverallState = ${serializedWorkflowOverallState};
    const frontmatterMatch = definition.match(/^---\\s*\\r?\\n([\\s\\S]*?)\\r?\\n---(?:\\r?\\n|$)/);
    const frontmatter = frontmatterMatch?.[1];
    const title = frontmatter?.match(/^title:\\s*(.*?)\\s*$/m)?.[1] || "";
    document.title = title.replace(/^(['"])(.*)\\1$/, "$2");
    if (workflowId !== null) {
      const titleElement = document.getElementById("workflow-title");
      titleElement.textContent = document.title;
      titleElement.hidden = !document.title;
      const workflowElement = document.getElementById("workflow-id");
      workflowElement.textContent = \`Workflow-Nr.: \${workflowId}\`;
      const stateElement = document.getElementById("workflow-state");
      stateElement.textContent = workflowOverallState;
      stateElement.dataset.state = workflowOverallState;
      document.getElementById("workflow-meta").hidden = false;
    }
    const diagram = document.getElementById("diagram");
    diagram.textContent = workflowId !== null && frontmatterMatch
      ? definition.slice(frontmatterMatch[0].length)
      : definition;
    try {
      await mermaid.run({ nodes: [diagram] });
      for (const node of diagram.querySelectorAll("g.workflowTaskStatusFinished, g.workflowTaskStatusError, g.workflowTaskStatusSkipped")) {
        const state = node.classList.contains("workflowTaskStatusFinished")
          ? "finished"
          : node.classList.contains("workflowTaskStatusSkipped") ? "skipped" : "error";
        const bounds = node.getBBox();
        const badge = document.createElementNS("http://www.w3.org/2000/svg", "g");
        badge.setAttribute("class", "workflow-task-status");
        badge.setAttribute("role", "img");
        const label = state === "finished" ? "check" : state === "error" ? "alert" : "skipped";
        badge.setAttribute("aria-label", label);
        badge.setAttribute("transform", \`translate(\${bounds.x + bounds.width - 22},\${bounds.y + 2})\`);
        if (state === "finished") {
          const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
          circle.setAttribute("cx", "11");
          circle.setAttribute("cy", "11");
          circle.setAttribute("r", "10");
          circle.setAttribute("fill", "#188038");
          badge.append(circle);
          const check = document.createElementNS("http://www.w3.org/2000/svg", "path");
          check.setAttribute("d", "M6 11l3 3 6-7");
          check.setAttribute("fill", "none");
          check.setAttribute("stroke", "#ffffff");
          check.setAttribute("stroke-width", "2");
          check.setAttribute("stroke-linecap", "round");
          check.setAttribute("stroke-linejoin", "round");
          badge.append(check);
        } else if (state === "skipped") {
          const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
          circle.setAttribute("cx", "11");
          circle.setAttribute("cy", "11");
          circle.setAttribute("r", "10");
          circle.setAttribute("fill", "#80868b");
          badge.append(circle);
          const line = document.createElementNS("http://www.w3.org/2000/svg", "path");
          line.setAttribute("d", "M6 11h10");
          line.setAttribute("stroke", "#ffffff");
          line.setAttribute("stroke-width", "2");
          line.setAttribute("stroke-linecap", "round");
          badge.append(line);
        } else {
          const triangle = document.createElementNS("http://www.w3.org/2000/svg", "path");
          triangle.setAttribute("d", "M11 1L21 20H1Z");
          triangle.setAttribute("fill", "#b3261e");
          badge.append(triangle);
          const alertMark = document.createElementNS("http://www.w3.org/2000/svg", "path");
          alertMark.setAttribute("d", "M11 7v6");
          alertMark.setAttribute("fill", "none");
          alertMark.setAttribute("stroke", "#ffffff");
          alertMark.setAttribute("stroke-width", "2");
          alertMark.setAttribute("stroke-linecap", "round");
          badge.append(alertMark);
          const alertDot = document.createElementNS("http://www.w3.org/2000/svg", "circle");
          alertDot.setAttribute("cx", "11");
          alertDot.setAttribute("cy", "16");
          alertDot.setAttribute("r", "1");
          alertDot.setAttribute("fill", "#ffffff");
          badge.append(alertDot);
        }
        const title = document.createElementNS("http://www.w3.org/2000/svg", "title");
        title.textContent = label;
        badge.append(title);
        node.append(badge);
      }
    } catch (error) {
      document.getElementById("render-error").textContent = String(error);
    }
  </script>
</head>
<body>
  <main>
    <p id="render-error" role="alert"></p>
    ${workflowHeading}
    <pre id="diagram" class="mermaid"></pre>
  </main>
</body>
</html>`;
}

module.exports = { renderWorkflowHtml };
