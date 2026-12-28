const fs = require("node:fs");
const path = require("node:path");
const MarkdownIt = require("markdown-it");
const hljs = require("highlight.js/lib/core");
const sanitizeHtml = require("sanitize-html");

hljs.registerLanguage("javascript", require("highlight.js/lib/languages/javascript"));
hljs.registerLanguage("php", require("highlight.js/lib/languages/php"));

const markdown = new MarkdownIt({ html: true });
const defaultFenceRenderer = markdown.renderer.rules.fence;
markdown.renderer.rules.fence = (tokens, index, options, env, self) => {
  const token = tokens[index];
  const language = token.info.trim().split(/\s+/, 1)[0].toLowerCase();
  if (language === "mermaid") {
    return `<pre class="mermaid">${escapeHtml(token.content)}</pre>\n`;
  }
  if (language === "php" || language === "js" || language === "javascript") {
    const highlighted = hljs.highlight(token.content, { language }).value;
    return `<pre><code class="hljs language-${language}">${highlighted}</code></pre>\n`;
  }
  return defaultFenceRenderer(tokens, index, options, env, self);
};
markdown.renderer.rules.html_block = (tokens, index, options, env) =>
  tokens[index].content.replace(/>([^<>]+)</g, (_, text) => `>${markdown.renderInline(text, options, env)}<`);

const pageStyles = `<style>
    body { font-family: sans-serif; }
    .container { max-width: 50rem; margin: 0 auto; }
    .markdown-content { font-size: 1rem; }
    dd { margin-bottom: 1.5em; }
    dt { font-weight: bold; }
    .mermaid { border: 1px solid #ccc; padding: 16px; }
    .markdown-content ul, .markdown-content ol { padding-inline-start: 0; list-style-position: inside; }
    .markdown-content li { padding-inline-start: 1.5em; text-indent: -1.5em; }
    .markdown-content li > ul, .markdown-content li > ol { margin-inline-start: 0; }
    .markdown-content pre:not(.mermaid) { background-color: #f7f7f7; padding: 1em; overflow-x: scroll; }
    .markdown-content :not(pre) > code { font-size: 120%; color: #900000; }
    .hljs-comment, .hljs-quote { color: #6a737d; }
    .hljs-keyword, .hljs-selector-tag, .hljs-literal, .hljs-section { color: #d73a49; }
    .hljs-string, .hljs-doctag { color: #032f62; }
    .hljs-number, .hljs-symbol, .hljs-bullet { color: #005cc5; }
    .hljs-title, .hljs-name { color: #6f42c1; }
    .hljs-variable, .hljs-attr { color: #e36209; }
  </style>`;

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
  ${pageStyles}
</head>
<body>
  <main class="container">
    <h1>Workflow engine</h1>
    <ul>
      <li><a href="/docs/api">API-docs</a></li>
${documentLinks}
    </ul>
  </main>
</body>
</html>`;
}

function renderMarkdownPage(document) {
  const allowedTags = [...sanitizeHtml.defaults.allowedTags, "dl", "dt", "dd", "span"];
  const renderedMarkdown = sanitizeHtml(markdown.render(document.content), {
    allowedTags,
    allowedAttributes: {
      ...sanitizeHtml.defaults.allowedAttributes,
      code: ["class"],
      pre: ["class"],
      span: ["class"]
    },
    allowedClasses: {
      code: ["hljs", /^language-(?:php|js|javascript)$/],
      pre: ["mermaid"],
      span: [/^hljs-/]
    }
  });
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(document.title)}</title>
  ${pageStyles}
</head>
<body>
  <main class="container markdown-content">
${renderedMarkdown}
  </main>
  <script type="module">
    import mermaid from "https://cdn.jsdelivr.net/npm/mermaid@11/dist/mermaid.esm.min.mjs";
    mermaid.initialize({ startOnLoad: false, securityLevel: "strict" });
    await mermaid.run({ nodes: document.querySelectorAll(".mermaid") });
  </script>
</body>
</html>`;
}

module.exports = { listMarkdownDocuments, renderHomePage, renderMarkdownPage };
