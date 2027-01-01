const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { listMarkdownDocuments, renderMarkdownPage } = require("../src/home-page");
const homePage = fs.readFileSync("public/index.html", "utf8");
const apiSource = fs.readFileSync("src/api.js", "utf8");

test("serves the public homepage with the API link before dynamically loaded markdown links", () => {
  assert.match(homePage, /<title>Workflow engine<\/title>/);
  assert.match(homePage, /<h1>Workflow engine<\/h1>/);
  assert.match(homePage, /<li><a href="\/docs\/api">API-docs<\/a><\/li>/);
  assert.match(homePage, /fetch\("\/docs"\)/);
  assert.match(homePage, /link\.textContent = item\.title/);
  assert.match(homePage, /link\.href = "\/docs\/" \+ encodeURIComponent\(item\.fileName\)/);
  assert.match(apiSource, /app\.use\(express\.static\(path\.join\(__dirname, "\.\.\/public"\)\)\)/);
  assert.match(apiSource, /app\.get\("\/docs"/);
  assert.doesNotMatch(apiSource, /app\.get\("\/"/);
});

test("lists markdown documents titled from their first heading", () => {
  const docsDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-docs-"));
  try {
    fs.writeFileSync(path.join(docsDirectory, "Guide.md"), "# Guide title\n\nText");
    fs.writeFileSync(path.join(docsDirectory, "Other.md"), "## Other title\n\nText");
    fs.writeFileSync(path.join(docsDirectory, "ignored.txt"), "not markdown");

    assert.deepEqual(listMarkdownDocuments(docsDirectory).map(({ fileName, title }) => [fileName, title]), [
      ["Guide.md", "Guide title"],
      ["Other.md", "Other title"]
    ]);
  } finally {
    fs.rmSync(docsDirectory, { recursive: true, force: true });
  }
});

test("preserves markdown heading text for safe text-node rendering in the homepage", () => {
  const docsDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "workflow-docs-"));
  try {
    fs.writeFileSync(path.join(docsDirectory, "Unsafe.md"), "# <script>alert(1)</script>\n");

    assert.equal(listMarkdownDocuments(docsDirectory)[0].title, "<script>alert(1)</script>");
    assert.match(homePage, /link\.textContent = item\.title/);
  } finally {
    fs.rmSync(docsDirectory, { recursive: true, force: true });
  }
});

test("renders markdown as HTML while sanitizing embedded markup", () => {
  const html = renderMarkdownPage({
    title: "Guide",
    content: "# Guide\n\n**Bold text** and *italic text* with `inline code`\n\nA list:\n\n- first\n- second\n\n```js\nconst value = 1;\n```\n\n```php\n<?php\nfunction greet($name) { return \"Hello \" . $name; }\n```\n\n<dl><dt>Term</dt><dd>Definition _italic_ and **bold**</dd></dl>\n\n```mermaid\ngraph TD\n  A --> B\n```\n\n<script>alert(1)</script><img src=x onerror=alert(1)>"
  });

  assert.match(html, /<h1>Guide<\/h1>/);
  assert.match(html, /font-family: sans-serif/);
  assert.match(html, /class="container markdown-content"/);
  assert.match(html, /\.markdown-content \{ font-size: 1rem; \}/);
  assert.match(html, /max-width: 50rem; margin: 0 auto/);
  assert.match(html, /\.markdown-content ul, \.markdown-content ol \{ padding-inline-start: 0; list-style-position: inside; \}/);
  assert.match(html, /\.markdown-content li \{ padding-inline-start: 1\.5em; text-indent: -1\.5em; \}/);
  assert.match(html, /\.markdown-content li > ul, \.markdown-content li > ol \{ margin-inline-start: 0; \}/);
  assert.match(html, /\.markdown-content pre:not\(\.mermaid\) \{ background-color: #f7f7f7; padding: 1em; overflow-x: scroll; \}/);
  assert.match(html, /\.markdown-content :not\(pre\) > code \{ font-size: 120%; color: #900000; \}/);
  assert.match(html, /\.hljs-keyword, \.hljs-selector-tag, \.hljs-literal, \.hljs-section \{ color: #d73a49; \}/);
  assert.match(html, /\.mermaid \{ border: 1px solid #ccc; padding: 16px; \}/);
  assert.match(html, /dd \{ margin-bottom: 1\.5em; \}/);
  assert.match(html, /dt \{ font-weight: bold; \}/);
  assert.match(html, /<strong>Bold text<\/strong>/);
  assert.match(html, /<em>italic text<\/em>/);
  assert.match(html, /<code>inline code<\/code>/);
  assert.match(html, /<ul>\n<li>first<\/li>\n<li>second<\/li>\n<\/ul>/);
  assert.match(html, /<pre><code class="hljs language-js">/);
  assert.match(html, /<code class="hljs language-js">/);
  assert.match(html, /<code class="hljs language-php">/);
  assert.match(html, /<span class="hljs-keyword">const<\/span>/);
  assert.match(html, /<dl><dt>Term<\/dt><dd>Definition <em>italic<\/em> and <strong>bold<\/strong><\/dd><\/dl>/);
  assert.match(html, /<pre class="mermaid">graph TD\n  A --&gt; B\n<\/pre>/);
  assert.match(html, /mermaid\.initialize\(\{ startOnLoad: false, securityLevel: "strict" \}\)/);
  assert.match(html, /from "\/vendor\/mermaid\/mermaid\.esm\.min\.mjs"/);
  assert.doesNotMatch(html, /<script>alert|onerror=/i);
});
