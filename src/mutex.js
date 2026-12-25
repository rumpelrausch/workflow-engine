const http = require("http");

const lifetime = new Map();
const port = 3001;

function clearKey(key) {
  const timer = lifetime.get(key);
  if (timer) clearTimeout(timer.timer);
  lifetime.delete(key);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  res.setHeader("content-type", "application/json");

  if (req.method === "POST" && url.pathname === "/mutex/acquire") {
    let body = "";
    for await (const chunk of req) body += chunk;
    let input;
    try { input = JSON.parse(body); } catch {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: "invalid json" }));
    }
    const key = String(input.key || "");
    const seconds = Number(input.lifetimeSeconds);
    if (!key || !Number.isFinite(seconds) || seconds < 1) {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: "key and positive lifetimeSeconds required" }));
    }
    if (lifetime.has(key)) {
      res.statusCode = 409;
      return res.end(JSON.stringify({ error: "mutex already held" }));
    }
    const timer = setTimeout(() => lifetime.delete(key), seconds * 1000);
    lifetime.set(key, { timer });
    res.statusCode = 201;
    return res.end(JSON.stringify({ key, lifetimeSeconds: seconds }));
  }

  if (req.method === "DELETE" && url.pathname.startsWith("/mutex/")) {
    clearKey(decodeURIComponent(url.pathname.slice("/mutex/".length)));
    res.statusCode = 204;
    return res.end();
  }

  res.statusCode = 404;
  res.end(JSON.stringify({ error: "not found" }));
});

server.listen(port, "0.0.0.0", () => {
  console.log(`Mutex service listening on ${port}`);
});
