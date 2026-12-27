const test = require("node:test");
const assert = require("node:assert/strict");
const { renderApiDocsHtml } = require("../src/api-docs");

test("renders interactive API documentation without an execute panel", () => {
  const html = renderApiDocsHtml({
    info: { title: "Workflow Engine API", version: "1.0.0" },
    security: [{ bearerAuth: [] }],
    paths: {
      "/workflow/{id}": {
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "integer" } }],
        get: {
          summary: "Get workflow",
          responses: { "200": { description: "Workflow" } }
        }
      }
    }
  });

  assert.match(html, /id="endpoint-list"/);
  assert.match(html, /id="search"/);
  assert.match(html, /renderParameters\(documentation, item\.pathItem, operation\)/);
  assert.match(html, /renderResponses\(documentation, operation\.responses\)/);
  assert.match(html, /Bearer token required/);
  assert.doesNotMatch(html, /Try it out|Execute request|Send request/i);
  const clientScript = html.match(/<script>\s*([\s\S]*?)<\/script>/);
  assert.ok(clientScript);
  assert.doesNotThrow(() => new Function(clientScript[1]));
});

test("escapes OpenAPI content embedded in the documentation page", () => {
  const html = renderApiDocsHtml({
    info: { title: "</script><script>alert(1)</script>" },
    paths: {}
  });

  assert.doesNotMatch(html, /<\/script><script>alert/);
  assert.match(html, /\\u003c\/script>/);
});
