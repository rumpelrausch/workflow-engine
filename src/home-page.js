const fs = require("node:fs");
const path = require("node:path");
const MarkdownIt = require("markdown-it");
const sanitizeHtml = require("sanitize-html");

const markdown = new MarkdownIt({ html: true });

function escapeHtml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function listMarkdownDocuments(docsDirectory) {
  return fs.readdirSync(docsDirectory, { withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith(".md"))
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(entry => {
      const content = fs.readFileSync(path.join(docsDirectory, entry.name), "utf8");
      const heading = content.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/m);
      return {
        fileName: entry.name,
        title: heading ? heading[1].trim() : entry.name,
        content
      };
    });
}

function renderHomePage(docsDirectory) {
  const documentLinks = listMarkdownDocuments(docsDirectory)
    .map(({ fileName, title }) => `<li><a href="/docs/${encodeURIComponent(fileName)}">${escapeHtml(title)}</a></li>`)
    .join("\n");
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Workflow engine</title>
</head>
<body>
  <h1>Workflow engine</h1>
  <ul>
    <li><a href="/docs/api">API-docs</a></li>
${documentLinks}
  </ul>
</body>
</html>`;
}

function renderMarkdownPage(document) {
  const allowedTags = [...sanitizeHtml.defaults.allowedTags, "dl", "dt", "dd"];
  const renderedMarkdown = sanitizeHtml(markdown.render(document.content), { allowedTags });
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(document.title)}</title>
</head>
<body>
  <main>
${renderedMarkdown}
  </main>
</body>
</html>`;
}

module.exports = { listMarkdownDocuments, renderHomePage, renderMarkdownPage };
