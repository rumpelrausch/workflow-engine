const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { renderHomePage, listMarkdownDocuments, renderMarkdownPage } = require("../src/home-page");

test("renders an API link followed by markdown links titled from their first heading", () => {
  const docsDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-docs-"));
  try {
    fs.writeFileSync(path.join(docsDirectory, "Guide.md"), "# Guide title\n\nText");
    fs.writeFileSync(path.join(docsDirectory, "Other.md"), "## Other title\n\nText");
    fs.writeFileSync(path.join(docsDirectory, "ignored.txt"), "not markdown");

    const html = renderHomePage(docsDirectory);

    assert.match(html, /<title>Workflow engine<\/title>/);
    assert.match(html, /<h1>Workflow engine<\/h1>/);
    assert.ok(html.indexOf('href="/docs/api">API-docs</a>') < html.indexOf('href="/docs/Guide.md">Guide title</a>'));
    assert.match(html, /href="\/docs\/Other\.md">Other title<\/a>/);
    assert.doesNotMatch(html, /ignored\.txt/);
    assert.deepEqual(listMarkdownDocuments(docsDirectory).map(document => document.fileName), ["Guide.md", "Other.md"]);
  } finally {
    fs.rmSync(docsDirectory, { recursive: true, force: true });
  }
});

test("escapes markdown heading text before adding it to the homepage", () => {
  const docsDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-docs-"));
  try {
    fs.writeFileSync(path.join(docsDirectory, "Unsafe.md"), "# <script>alert(1)</script>\n");

    const html = renderHomePage(docsDirectory);

    assert.doesNotMatch(html, /<script>alert/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  } finally {
    fs.rmSync(docsDirectory, { recursive: true, force: true });
  }
});

test("renders markdown as HTML while sanitizing embedded markup", () => {
  const html = renderMarkdownPage({
    title: "Guide",
    content: "# Guide\n\n**Rendered text**\n\n<dl><dt>Term</dt><dd>Definition</dd></dl>\n\n<script>alert(1)</script><img src=x onerror=alert(1)>"
  });

  assert.match(html, /<h1>Guide<\/h1>/);
  assert.match(html, /<strong>Rendered text<\/strong>/);
  assert.match(html, /<dl><dt>Term<\/dt><dd>Definition<\/dd><\/dl>/);
  assert.doesNotMatch(html, /<script>|onerror=/i);
});
