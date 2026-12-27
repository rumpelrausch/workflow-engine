function renderApiDocsHtml(openapiSpec) {
  const serializedSpec = JSON.stringify(openapiSpec)
    .replace(/</g, "\\u003c")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Workflow Engine API - Documentation</title>
  <style>
    :root { color-scheme: light; font-family: Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #24292f; background: #f6f8fa; }
    * { box-sizing: border-box; }
    body { margin: 0; min-width: 320px; }
    header { height: 64px; display: flex; align-items: center; gap: 14px; padding: 0 24px; color: #fff; background: #202c3b; border-bottom: 1px solid #39485a; }
    header strong { font-size: 15px; letter-spacing: .01em; }
    header span { color: #bbc5d2; font-size: 13px; }
    .layout { display: grid; grid-template-columns: minmax(270px, 340px) minmax(0, 1fr); height: calc(100vh - 64px); }
    aside { overflow-y: auto; padding: 20px 14px; background: #fff; border-right: 1px solid #d8dee4; }
    .sidebar-title { margin: 0 8px 14px; color: #57606a; font-size: 11px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
    #search { width: 100%; margin-bottom: 16px; padding: 9px 10px; border: 1px solid #d0d7de; border-radius: 6px; font: inherit; outline: none; }
    #search:focus { border-color: #0969da; box-shadow: 0 0 0 2px #ddf4ff; }
    #endpoint-list { display: grid; gap: 4px; }
    .endpoint { width: 100%; display: grid; grid-template-columns: 48px minmax(0, 1fr); align-items: center; gap: 9px; padding: 8px; text-align: left; color: #24292f; background: transparent; border: 1px solid transparent; border-radius: 6px; cursor: pointer; }
    .endpoint:hover { background: #f6f8fa; }
    .endpoint[aria-current="true"] { background: #ddf4ff; border-color: #b6e3ff; }
    .method { display: inline-block; padding: 3px 4px; border-radius: 4px; font-size: 10px; font-weight: 800; text-align: center; }
    .method-get { color: #0969da; background: #ddf4ff; }
    .method-post { color: #1a7f37; background: #dafbe1; }
    .method-put { color: #9a6700; background: #fff8c5; }
    .method-patch { color: #8250df; background: #fbefff; }
    .method-delete { color: #cf222e; background: #ffebe9; }
    .endpoint-path { overflow-wrap: anywhere; font: 12px ui-monospace, SFMono-Regular, Menlo, monospace; }
    main { overflow-y: auto; padding: 34px clamp(20px, 5vw, 72px) 60px; }
    .content { width: min(100%, 980px); margin: 0 auto; }
    .eyebrow { margin: 0 0 8px; color: #57606a; font-size: 12px; font-weight: 700; letter-spacing: .08em; text-transform: uppercase; }
    h1 { margin: 0 0 12px; font-size: clamp(24px, 3vw, 34px); font-weight: 650; letter-spacing: -.025em; }
    .intro { margin: 0 0 26px; color: #57606a; line-height: 1.6; }
    .op-heading { display: flex; align-items: center; gap: 12px; margin: 30px 0 14px; }
    .op-heading code { overflow-wrap: anywhere; padding: 9px 12px; color: #24292f; background: #fff; border: 1px solid #d8dee4; border-radius: 6px; font: 13px ui-monospace, SFMono-Regular, Menlo, monospace; }
    .badge { display: inline-block; padding: 5px 9px; border: 1px solid #d8dee4; border-radius: 999px; color: #57606a; background: #fff; font-size: 11px; font-weight: 650; }
    .badge.public { color: #1a7f37; border-color: #a5d6a7; background: #dafbe1; }
    .summary { margin: 14px 0 8px; font-size: 19px; font-weight: 620; }
    .description { color: #57606a; line-height: 1.6; white-space: pre-wrap; }
    section { margin-top: 30px; }
    h2 { margin: 0 0 12px; padding-bottom: 9px; border-bottom: 1px solid #d8dee4; font-size: 16px; font-weight: 650; }
    .empty { color: #6e7781; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; background: #fff; border: 1px solid #d8dee4; border-radius: 6px; overflow: hidden; font-size: 13px; }
    th, td { padding: 10px 12px; border-bottom: 1px solid #d8dee4; vertical-align: top; text-align: left; }
    th { color: #57606a; background: #f6f8fa; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; }
    tr:last-child td { border-bottom: 0; }
    td code { overflow-wrap: anywhere; font: 12px ui-monospace, SFMono-Regular, Menlo, monospace; }
    .required { color: #cf222e; font-size: 11px; font-weight: 700; }
    .schema-card { margin-bottom: 10px; padding: 14px; background: #fff; border: 1px solid #d8dee4; border-radius: 6px; }
    .schema-type { margin-bottom: 8px; font: 12px ui-monospace, SFMono-Regular, Menlo, monospace; color: #8250df; }
    .schema-description, .schema-meta { margin: 5px 0; color: #57606a; font-size: 12px; line-height: 1.5; }
    details { margin-top: 8px; }
    summary { cursor: pointer; color: #24292f; font-size: 13px; }
    details table { margin-top: 8px; }
    .response-status { display: inline-block; min-width: 44px; padding: 3px 5px; border-radius: 4px; color: #1a7f37; background: #dafbe1; font: 11px ui-monospace, SFMono-Regular, Menlo, monospace; text-align: center; }
    @media (max-width: 760px) {
      header { height: 56px; padding: 0 14px; }
      .layout { grid-template-columns: 1fr; height: auto; min-height: calc(100vh - 56px); }
      aside { max-height: 34vh; border-right: 0; border-bottom: 1px solid #d8dee4; }
      main { overflow: visible; padding: 24px 16px 48px; }
      .op-heading { align-items: flex-start; flex-wrap: wrap; }
      table { display: block; overflow-x: auto; }
    }
  </style>
</head>
<body>
  <header>
    <strong id="api-title"></strong>
    <span id="api-version"></span>
  </header>
  <div class="layout">
    <aside aria-label="API endpoints">
      <p class="sidebar-title">Endpoints</p>
      <input id="search" type="search" placeholder="Search endpoints" aria-label="Search endpoints">
      <nav id="endpoint-list"></nav>
    </aside>
    <main>
      <article id="documentation" class="content" aria-live="polite"></article>
    </main>
  </div>
  <script id="openapi-data" type="application/json">${serializedSpec}</script>
  <script>
    const spec = JSON.parse(document.getElementById("openapi-data").textContent);
    const methods = ["get", "post", "put", "patch", "delete"];
    const operations = [];

    for (const [path, pathItem] of Object.entries(spec.paths || {})) {
      for (const method of methods) {
        if (pathItem[method]) operations.push({ path, method, pathItem, operation: pathItem[method] });
      }
    }

    document.getElementById("api-title").textContent = spec.info?.title || "API";
    document.getElementById("api-version").textContent = spec.info?.version ? "v" + spec.info.version : "";

    function element(tag, className, text) {
      const result = document.createElement(tag);
      if (className) result.className = className;
      if (text !== undefined) result.textContent = text;
      return result;
    }

    function schemaType(schema) {
      if (!schema) return "Any";
      if (schema.$ref) return schema.$ref.split("/").pop();
      if (schema.type) return schema.type;
      if (schema.properties) return "object";
      if (schema.enum) return "string";
      return "Any JSON value";
    }

    function resolveSchema(schema) {
      if (!schema?.$ref) return schema;
      const parts = schema.$ref.replace(/^#\\//, "").split("/");
      return parts.reduce((value, part) => value?.[part.replace(/~1/g, "/").replace(/~0/g, "~")], spec);
    }

    function renderSchema(schema, depth) {
      const resolved = resolveSchema(schema);
      const card = element("div", "schema-card");
      card.append(element("div", "schema-type", schemaType(schema)));
      if (resolved?.description || schema?.description) {
        card.append(element("p", "schema-description", resolved?.description || schema.description));
      }
      if (resolved?.enum) card.append(element("p", "schema-meta", "Allowed values: " + resolved.enum.join(", ")));
      if (resolved?.format) card.append(element("p", "schema-meta", "Format: " + resolved.format));
      if (resolved?.nullable) card.append(element("p", "schema-meta", "Nullable"));
      if (resolved?.properties && depth < 5) {
        const table = element("table");
        const head = document.createElement("thead");
        const headerRow = document.createElement("tr");
        ["Property", "Type", "Description"].forEach(label => headerRow.append(element("th", "", label)));
        head.append(headerRow);
        table.append(head);
        const body = document.createElement("tbody");
        for (const [name, propertySchema] of Object.entries(resolved.properties)) {
          const row = document.createElement("tr");
          const nameCell = document.createElement("td");
          nameCell.append(element("code", "", name));
          if (resolved.required?.includes(name)) nameCell.append(element("span", "required", " required"));
          const typeCell = element("td", "", schemaType(propertySchema));
          const descriptionCell = element("td", "", propertySchema.description || "");
          row.append(nameCell, typeCell, descriptionCell);
          body.append(row);
          const nested = resolveSchema(propertySchema);
          if (nested?.properties || nested?.items) {
            const nestedRow = document.createElement("tr");
            const nestedCell = document.createElement("td");
            nestedCell.colSpan = 3;
            const disclosure = document.createElement("details");
            disclosure.append(element("summary", "", "View " + name + " schema"));
            disclosure.append(renderSchema(propertySchema, depth + 1));
            nestedCell.append(disclosure);
            nestedRow.append(nestedCell);
            body.append(nestedRow);
          }
        }
        table.append(body);
        card.append(table);
      }
      if (resolved?.items && depth < 5) {
        card.append(element("p", "schema-meta", "Array items:"));
        card.append(renderSchema(resolved.items, depth + 1));
      }
      if (resolved?.additionalProperties) {
        card.append(element("p", "schema-meta", "Additional properties are allowed."));
      }
      return card;
    }

    function addSection(parent, title, content) {
      const section = element("section");
      section.append(element("h2", "", title));
      section.append(content);
      parent.append(section);
    }

    function renderParameters(parent, pathItem, operation) {
      const parameters = [...(pathItem.parameters || []), ...(operation.parameters || [])];
      if (!parameters.length) {
        addSection(parent, "Parameters", element("p", "empty", "No parameters."));
        return;
      }
      const table = element("table");
      const head = document.createElement("thead");
      const headerRow = document.createElement("tr");
      ["Name", "Location", "Type", "Description"].forEach(label => headerRow.append(element("th", "", label)));
      head.append(headerRow);
      table.append(head);
      const body = document.createElement("tbody");
      for (const parameter of parameters) {
        const row = document.createElement("tr");
        const name = document.createElement("td");
        name.append(element("code", "", parameter.name));
        if (parameter.required) name.append(element("span", "required", " required"));
        row.append(name);
        row.append(element("td", "", parameter.in));
        row.append(element("td", "", schemaType(parameter.schema)));
        row.append(element("td", "", parameter.description || parameter.schema?.description || ""));
        body.append(row);
      }
      table.append(body);
      addSection(parent, "Parameters", table);
    }

    function renderRequestBody(parent, requestBody) {
      if (!requestBody) {
        addSection(parent, "Request body", element("p", "empty", "No request body."));
        return;
      }
      const content = element("div");
      content.append(element("p", "schema-meta", (requestBody.required ? "Required" : "Optional") +
        (requestBody.description ? " - " + requestBody.description : "")));
      for (const [mediaType, media] of Object.entries(requestBody.content || {})) {
        content.append(element("p", "schema-type", mediaType));
        content.append(renderSchema(media.schema, 0));
      }
      addSection(parent, "Request body", content);
    }

    function renderResponses(parent, responses) {
      const table = element("table");
      const head = document.createElement("thead");
      const headerRow = document.createElement("tr");
      ["Status", "Description", "Content"].forEach(label => headerRow.append(element("th", "", label)));
      head.append(headerRow);
      table.append(head);
      const body = document.createElement("tbody");
      for (const [status, response] of Object.entries(responses || {})) {
        const row = document.createElement("tr");
        const statusCell = document.createElement("td");
        statusCell.append(element("span", "response-status", status));
        row.append(statusCell);
        row.append(element("td", "", response.description || ""));
        row.append(element("td", "", Object.keys(response.content || {}).join(", ")));
        body.append(row);
      }
      table.append(body);
      addSection(parent, "Responses", table);
    }

    function selectOperation(item) {
      const documentation = document.getElementById("documentation");
      documentation.replaceChildren();
      const operation = item.operation;
      const secured = operation.security ? operation.security.length > 0 : (spec.security || []).length > 0;
      documentation.append(element("p", "eyebrow", spec.info?.title || "API documentation"));
      const heading = element("div", "op-heading");
      heading.append(element("span", "method method-" + item.method, item.method.toUpperCase()));
      heading.append(element("code", "", item.path));
      heading.append(element("span", secured ? "badge" : "badge public", secured ? "Bearer token required" : "Public"));
      documentation.append(heading);
      documentation.append(element("h1", "summary", operation.summary || item.path));
      if (operation.description) documentation.append(element("p", "description", operation.description));
      renderParameters(documentation, item.pathItem, operation);
      renderRequestBody(documentation, operation.requestBody);
      renderResponses(documentation, operation.responses);
      for (const button of document.querySelectorAll(".endpoint")) {
        button.setAttribute("aria-current", button.dataset.key === item.method + " " + item.path ? "true" : "false");
      }
      const hash = encodeURIComponent(item.method + " " + item.path);
      if (location.hash !== "#" + hash) history.replaceState(null, "", "#" + hash);
    }

    function renderEndpointList(filter) {
      const list = document.getElementById("endpoint-list");
      list.replaceChildren();
      const matching = operations.filter(item => {
        const text = [item.method, item.path, item.operation.summary || "", item.operation.description || ""]
          .join(" ").toLowerCase();
        return text.includes(filter.toLowerCase());
      });
      for (const item of matching) {
        const key = item.method + " " + item.path;
        const button = element("button", "endpoint");
        button.type = "button";
        button.dataset.key = key;
        button.append(element("span", "method method-" + item.method, item.method.toUpperCase()));
        button.append(element("span", "endpoint-path", item.path));
        button.addEventListener("click", () => selectOperation(item));
        list.append(button);
      }
      if (!matching.length) list.append(element("p", "empty", "No endpoints match your search."));
    }

    document.getElementById("search").addEventListener("input", event => {
      renderEndpointList(event.target.value);
    });

    renderEndpointList("");
    const requestedOperation = decodeURIComponent(location.hash.slice(1));
    const initial = operations.find(item => item.method + " " + item.path === requestedOperation) || operations[0];
    if (initial) selectOperation(initial);
  </script>
</body>
</html>`;
}

module.exports = { renderApiDocsHtml };
