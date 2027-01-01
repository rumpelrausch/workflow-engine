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
    if (taskState.state === "running") taskClasses.push(`class ${taskId} workflowTaskStatusRunning`);
    if (taskState.state === "waiting") taskClasses.push(`class ${taskId} workflowTaskStatusWaiting`);
    if (taskState.state === "skipped") taskClasses.push(`class ${taskId} workflowTaskStatusSkipped`);
  }
  if (workflowOverallState === "finished") taskClasses.push("class END workflowTaskStatusFinished");
  if (workflowOverallState === "error") taskClasses.push("class END workflowTaskStatusError");
  const renderedDefinition = [
    definition,
    "classDef workflowTaskStatusFinished fill:#e6f4ea,stroke:#188038,stroke-width:2px",
    "classDef workflowTaskStatusError fill:#fce8e6,stroke:#b3261e,stroke-width:2px",
    "classDef workflowTaskStatusRunning fill:#e8f0fe,stroke:#1a73e8,stroke-width:2px",
    "classDef workflowTaskStatusWaiting fill:#e8f0fe,stroke:#1a73e8,stroke-width:2px",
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
      for (const node of diagram.querySelectorAll("g.workflowTaskStatusFinished, g.workflowTaskStatusError, g.workflowTaskStatusRunning, g.workflowTaskStatusWaiting, g.workflowTaskStatusSkipped")) {
        const state = node.classList.contains("workflowTaskStatusFinished")
          ? "finished"
          : node.classList.contains("workflowTaskStatusSkipped") ? "skipped"
            : node.classList.contains("workflowTaskStatusRunning") ? "running"
              : node.classList.contains("workflowTaskStatusWaiting") ? "waiting" : "error";
        const bounds = node.getBBox();
        const badge = document.createElementNS("http://www.w3.org/2000/svg", "g");
        badge.setAttribute("class", "workflow-task-status");
        badge.setAttribute("role", "img");
        const label = state === "finished" ? "check"
          : state === "error" ? "alert"
            : state === "skipped" ? "skipped" : state === "waiting" ? "waiting" : "running";
        badge.setAttribute("aria-label", label);
        const rightOffset = state === "running" ? 23 : 22;
        badge.setAttribute("transform", \`translate(\${bounds.x + bounds.width - rightOffset},\${bounds.y + 2})\`);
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
        } else if (state === "error") {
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
        } else if (state === "waiting") {
          const circle = document.createElementNS("http://www.w3.org/2000/svg", "circle");
          circle.setAttribute("cx", "11");
          circle.setAttribute("cy", "11");
          circle.setAttribute("r", "10");
          circle.setAttribute("fill", "#1a73e8");
          badge.append(circle);
          const hourglass = document.createElementNS("http://www.w3.org/2000/svg", "g");
          hourglass.setAttribute("class", "workflow-task-hourglass");
          const outline = document.createElementNS("http://www.w3.org/2000/svg", "path");
          outline.setAttribute("d", "M7 3h8M7 19h8M8 4c0 3 6 6 6 7s-6 4-6 7M14 4c0 3-6 6-6 7s6 4 6 7");
          outline.setAttribute("fill", "none");
          outline.setAttribute("stroke", "#ffffff");
          outline.setAttribute("stroke-width", "1.5");
          outline.setAttribute("stroke-linecap", "round");
          outline.setAttribute("stroke-linejoin", "round");
          hourglass.append(outline);
          const sand = document.createElementNS("http://www.w3.org/2000/svg", "path");
          sand.setAttribute("d", "M9 5l2 3 2-3M9 17l2-3 2 3");
          sand.setAttribute("fill", "none");
          sand.setAttribute("stroke", "#ffffff");
          sand.setAttribute("stroke-width", "1.5");
          sand.setAttribute("stroke-linecap", "round");
          sand.setAttribute("stroke-linejoin", "round");
          hourglass.append(sand);
          const rotation = document.createElementNS("http://www.w3.org/2000/svg", "animateTransform");
          rotation.setAttribute("attributeName", "transform");
          rotation.setAttribute("type", "rotate");
          rotation.setAttribute("from", "0 11 11");
          rotation.setAttribute("to", "360 11 11");
          rotation.setAttribute("dur", "3s");
          rotation.setAttribute("repeatCount", "indefinite");
          hourglass.append(rotation);
          badge.append(hourglass);
        } else {
          const cog = document.createElementNS("http://www.w3.org/2000/svg", "g");
          cog.setAttribute("class", "workflow-task-cog");
          const gear = document.createElementNS("http://www.w3.org/2000/svg", "path");
          gear.setAttribute("d", "M19.14 12.94c.04-.31.06-.63.06-.94s-.02-.63-.06-.94l2.03-1.58c.18-.14.23-.39.12-.59l-1.92-3.32c-.11-.2-.35-.28-.57-.2l-2.39.96c-.5-.38-1.03-.69-1.62-.94l-.36-2.54A.5.5 0 0 0 14 2.5h-4a.5.5 0 0 0-.43.34L9.21 5.38c-.59.25-1.12.56-1.62.94L5.2 5.36a.5.5 0 0 0-.57.2L2.71 8.88a.5.5 0 0 0 .12.59l2.03 1.58c-.04.31-.06.63-.06.94s.02.63.06.94l-2.03 1.58a.5.5 0 0 0-.12.59l1.92 3.32c.11.2.35.28.57.2l2.39-.96c.5.38 1.03.69 1.62.94l.36 2.54c.03.22.23.39.43.39h4c.2 0 .4-.17.43-.39l.36-2.54c.59-.25 1.12-.56 1.62-.94l2.39.96c.22.09.46 0 .57-.2l1.92-3.32a.5.5 0 0 0-.12-.59zM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7z");
          gear.setAttribute("transform", "translate(-1 -1)");
          gear.setAttribute("fill", "#1a73e8");
          cog.append(gear);
          const rotation = document.createElementNS("http://www.w3.org/2000/svg", "animateTransform");
          rotation.setAttribute("attributeName", "transform");
          rotation.setAttribute("type", "rotate");
          rotation.setAttribute("from", "0 11 11");
          rotation.setAttribute("to", "360 11 11");
          rotation.setAttribute("dur", "3s");
          rotation.setAttribute("repeatCount", "indefinite");
          cog.append(rotation);
          badge.append(cog);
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
