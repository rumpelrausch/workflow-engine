require("dotenv").config();
const express = require("express");
const fs = require("node:fs");
const path = require("node:path");
const { pool, initialize } = require("./db");
const { parseWorkflowFilter } = require("./workflow-filter");
const { renderWorkflowHtml } = require("./workflow-html");
const {
  validateWorkflowDefinition
} = require("./workflow-definition-editor");
const { renderApiDocsHtml } = require("./api-docs");
const { listMarkdownDocuments, renderHomePage, renderMarkdownPage } = require("./home-page");

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "10mb" }));

const port = Number(process.env.API_PORT || 3000);
const token = process.env.BEARER_TOKEN || "development-token";
const mutexUrl = process.env.MUTEX_URL || "http://mutex:3001";
const mutexLifetime = Number(process.env.TASK_MUTEX_LIFETIME_SECONDS || 15);

function pathParameter(name, schema) {
  return { name, in: "path", required: true, schema };
}

app.use((req, res, next) => {
  if (req.method === "GET" && (req.path === "/" || /^\/docs\/[^/]+\.md$/.test(req.path))) {
    return next();
  }
  if (req.method === "GET" && req.path === "/docs/api") {
    return next();
  }
  if (req.method === "GET" && req.path === "/workflowDefinitionEditor") {
    return next();
  }
  if (req.method === "GET" && [
    "/workflowDefinitionEditor.css",
    "/workflowDefinitionEditor.js",
    "/workflowDefinitionEditor/definitions"
  ].includes(req.path)) {
    return next();
  }
  if ((req.method === "GET" || req.method === "HEAD") &&
      req.path.startsWith("/vendor/mermaid/")) {
    return next();
  }
  if (req.method === "POST" && req.path === "/workflowDefinitionEditor/validate") {
    return next();
  }
  if (req.method === "GET" && /^\/events\/workflow\/[^/]+$/.test(req.path)) {
    return next();
  }
  if (req.method === "GET" && /^\/workflowDefinition\/html\/[^/]+\/[^/]+$/.test(req.path)) {
    return next();
  }
  if (req.method === "GET" && /^\/workflow\/html\/[^/]+$/.test(req.path)) {
    return next();
  }
  if (!req.headers.authorization || req.headers.authorization !== `Bearer ${token}`) {
    return res.status(401).json({ error: "unauthorized" });
  }
  next();
});

app.use("/vendor/mermaid", express.static(
  path.join(__dirname, "../node_modules/mermaid/dist"),
  { fallthrough: false, maxAge: "1d" }
));

app.get("/", (req, res) => {
  res.type("html").send(renderHomePage(path.join(__dirname, "../docs")));
});

app.get(/^\/docs\/([^/]+\.md)$/, (req, res) => {
  const [document] = listMarkdownDocuments(path.join(__dirname, "../docs"))
    .filter(item => item.fileName === req.params[0]);
  if (!document) return res.sendStatus(404);
  res.type("html").send(renderMarkdownPage(document));
});

function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

function parsePayload(value) {
  if (value == null) return {};
  if (typeof value === "string") {
    try { return JSON.parse(value); } catch { return {}; }
  }
  return value;
}

function parseStoredJson(value) {
  return JSON.parse(value);
}

async function getWorkflow(id) {
  const [rows] = await pool.execute(
    `SELECT id, type_name, type_version, create_date, update_date, state,
            CAST(workflow_payload AS CHAR) AS workflow_payload_json,
            filter_value1, filter_value2, filter_value3, filter_value4
     FROM workflow_instances WHERE id = ?`,
    [id]
  );
  if (!rows.length) return null;
  const workflow = rows[0];
  const [taskRows] = await pool.execute(
    "SELECT task_name, state, created_at, update_date, retry_after_seconds, payload, condition_result FROM workflow_tasks WHERE workflow_id = ?",
    [id]
  );
  const workflowState = {};
  for (const task of taskRows) {
    workflowState[task.task_name] = {
      state: task.state,
      createdAt: Number(task.created_at),
      updateDate: Number(task.update_date),
      payload: parsePayload(task.payload)
    };
    if (task.retry_after_seconds !== null) {
      workflowState[task.task_name].retryAfterSeconds = Number(task.retry_after_seconds);
    }
    if (task.condition_result !== null) {
      workflowState[task.task_name].conditionResult = task.condition_result;
    }
  }
  return {
    id: Number(workflow.id),
    typeName: workflow.type_name,
    typeVersion: Number(workflow.type_version),
    createDate: Number(workflow.create_date),
    updateDate: Number(workflow.update_date),
    state: workflow.state,
    payload: parseStoredJson(workflow.workflow_payload_json),
    filterValue1: workflow.filter_value1,
    filterValue2: workflow.filter_value2,
    filterValue3: workflow.filter_value3,
    filterValue4: workflow.filter_value4,
    workflowState
  };
}

const sseClients = new Map();

function publishWorkflow(workflowId, workflow) {
  const clients = sseClients.get(String(workflowId));
  if (!clients) return;
  const frame = `event: workflow\ndata: ${JSON.stringify(workflow)}\n\n`;
  for (const res of clients) res.write(frame);
}

async function acquireMutex(key) {
  const response = await fetch(`${mutexUrl}/mutex/acquire`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ key, lifetimeSeconds: mutexLifetime })
  });
  if (response.status === 409) return false;
  if (!response.ok) throw new Error(`mutex service returned ${response.status}`);
  return true;
}

const openapiSpec = {
  openapi: "3.0.3",
  info: { title: "Workflow Engine API", version: "1.0.0" },
  servers: [{ url: "/" }],
  components: {
    securitySchemes: {
      bearerAuth: { type: "http", scheme: "bearer" }
    },
    schemas: {
      WorkflowInstance: {
        type: "object",
        required: ["payload"],
        properties: {
          id: { type: "integer" },
          typeName: { type: "string" },
          typeVersion: { type: "integer" },
          createDate: { type: "integer" },
          updateDate: { type: "integer" },
          state: { type: "string", enum: ["idle", "running", "finished", "error"] },
          payload: {},
          filterValue1: { type: "string", nullable: true },
          filterValue2: { type: "string", nullable: true },
          filterValue3: { type: "string", nullable: true },
          filterValue4: { type: "string", nullable: true },
          workflowState: {
            type: "object",
            additionalProperties: {
              type: "object",
              properties: {
                state: { type: "string", enum: ["assigned", "running", "finished", "error", "retry", "skipped", "waiting"] },
                createdAt: { type: "integer" },
                updateDate: { type: "integer" },
                retryAfterSeconds: { type: "integer", minimum: 0 },
                payload: {},
                conditionResult: { type: "string" }
              }
            }
          }
        }
      }
    }
  },
  security: [{ bearerAuth: [] }],
  paths: {
    "/docs/api": {
      get: {
        summary: "Interactive API documentation",
        description: "Browse the API description and endpoint schemas.",
        security: [],
        responses: {
          "200": { description: "Interactive API documentation", content: { "text/html": { schema: { type: "string" } } } }
        }
      }
    },
    "/workflowDefinitionEditor": {
      get: {
        summary: "Edit and preview workflow definitions",
        description: "Public Mermaid flowchart editor. The live preview accepts only syntax supported by the workflow engine.",
        security: [],
        responses: {
          "200": { description: "Workflow definition editor", content: { "text/html": { schema: { type: "string" } } } }
        }
      }
    },
    "/workflowDefinitionEditor/definitions": {
      get: {
        summary: "List definitions for the public editor",
        security: [],
        responses: { "200": { description: "Workflow definitions with instance usage flags" } }
      }
    },
    "/workflowDefinitionEditor/validate": {
      post: {
        summary: "Validate editor workflow definition syntax",
        description: "Checks a definition using the same Mermaid flowchart subset supported by workflow workers.",
        security: [],
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["definition"],
                properties: { definition: { type: "string", description: "Mermaid workflow flowchart text." } }
              }
            }
          }
        },
        responses: {
          "200": { description: "Definition uses supported syntax" },
          "422": { description: "Invalid or unsupported definition syntax" }
        }
      }
    },
    "/workflowDefinition": {
      post: {
        summary: "Create a workflow definition",
        requestBody: {
          required: true,
          description: "Provide the workflow type, integer version, and Mermaid definition.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["typeName", "typeVersion", "definition"],
                properties: {
                  typeName: { type: "string", description: "Name of the workflow type." },
                  typeVersion: { type: "integer", description: "Version of the workflow type." },
                  definition: { type: "string", description: "Mermaid flowchart definition." }
                }
              }
            }
          }
        },
        responses: {
          "200": { description: "Created workflow definition" },
          "409": { description: "A workflow instance already uses this type and version" },
          "422": { description: "Invalid definition data or unsupported Mermaid syntax" }
        }
      }
    },
    "/workflowDefinition/{typeName}/{typeVersion}": {
      parameters: [
        pathParameter("typeName", { type: "string" }),
        pathParameter("typeVersion", { type: "integer" })
      ],
      get: { summary: "Get a workflow definition", responses: { "200": { description: "Definition" }, "404": { description: "Not found" } } },
      post: {
        summary: "Create or replace a workflow definition",
        requestBody: {
          required: true,
          description: "Provide the Mermaid definition for the workflow type and version in the path.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["definition"],
                properties: {
                  definition: { type: "string", description: "Mermaid flowchart definition." }
                }
              }
            }
          }
        },
        responses: {
          "200": { description: "Updated definition" },
          "409": { description: "A workflow instance already uses this type and version" },
          "422": { description: "Invalid definition data or unsupported Mermaid syntax" }
        }
      },
      patch: {
        summary: "Update a workflow definition",
        requestBody: {
          required: true,
          description: "Provide the Mermaid definition for the workflow type and version in the path.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["definition"],
                properties: {
                  definition: { type: "string", description: "Mermaid flowchart definition." }
                }
              }
            }
          }
        },
        responses: {
          "200": { description: "Updated definition" },
          "409": { description: "A workflow instance already uses this type and version" },
          "422": { description: "Invalid definition data or unsupported Mermaid syntax" }
        }
      },
      delete: {
        summary: "Delete a workflow definition",
        responses: {
          "204": { description: "Deleted" },
          "404": { description: "Workflow definition not found" },
          "409": { description: "A workflow instance already uses this type and version" }
        }
      }
    },
    "/workflowDefinition/html/{typeName}/{typeVersion}": {
      parameters: [
        pathParameter("typeName", { type: "string" }),
        pathParameter("typeVersion", { type: "integer" })
      ],
      get: {
        summary: "Render a workflow definition as Mermaid HTML",
        security: [],
        responses: {
          "200": { description: "Rendered workflow diagram", content: { "text/html": { schema: { type: "string" } } } },
          "404": { description: "Workflow definition not found" }
        }
      }
    },
    "/workflow/html/{id}": {
      parameters: [pathParameter("id", { type: "integer" })],
      get: {
        summary: "Render a workflow instance's Mermaid definition as HTML",
        security: [],
        responses: {
          "200": { description: "Rendered workflow diagram", content: { "text/html": { schema: { type: "string" } } } },
          "404": { description: "Workflow or definition not found" }
        }
      }
    },
    "/workflow/{typeName}/{typeVersion}": {
      parameters: [
        pathParameter("typeName", { type: "string" }),
        pathParameter("typeVersion", { type: "integer" })
      ],
      post: {
        summary: "Create a workflow instance",
        requestBody: {
          description: "Optional initial workflow payload and filter values.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  payload: { description: "Optional arbitrary JSON workflow payload; defaults to an empty object when omitted." },
                  filterValue1: { type: "string", nullable: true, maxLength: 255, description: "Optional workflow filter value." },
                  filterValue2: { type: "string", nullable: true, maxLength: 255, description: "Optional workflow filter value." },
                  filterValue3: { type: "string", nullable: true, maxLength: 255, description: "Optional workflow filter value." },
                  filterValue4: { type: "string", nullable: true, maxLength: 255, description: "Optional workflow filter value." }
                }
              }
            }
          }
        },
        responses: {
          "200": { description: "Workflow instance", content: { "application/json": { schema: { $ref: "#/components/schemas/WorkflowInstance" } } } },
          "404": { description: "Workflow definition not found" }
        }
      }
    },
    "/workflow/{id}": {
      parameters: [pathParameter("id", { type: "integer" })],
      get: { summary: "Get a workflow instance", responses: { "200": { description: "Workflow" }, "404": { description: "Not found" } } }
    },
    "/workflowList/maxDays/{maxDays}": {
      parameters: [pathParameter("maxDays", { type: "number", minimum: 0 })],
      get: {
        summary: "List recent workflows",
        parameters: [
          { name: "$filter", in: "query", required: false, schema: { type: "string" }, description: "OData-like filter for state, typeName, typeVersion, and filterValue1 through filterValue4" }
        ],
        responses: { "200": { description: "Workflow list" }, "422": { description: "Invalid filter" } }
      }
    },
    "/workflowList/maxEntries/{maxEntries}": {
      parameters: [pathParameter("maxEntries", { type: "integer", minimum: 0 })],
      get: {
        summary: "List the newest workflows",
        parameters: [
          { name: "$filter", in: "query", required: false, schema: { type: "string" }, description: "OData-like filter for state, typeName, typeVersion, and filterValue1 through filterValue4" }
        ],
        responses: { "200": { description: "Workflow list" }, "422": { description: "Invalid filter" } }
      }
    },
    "/workflow/state/{workflowId}": {
      parameters: [pathParameter("workflowId", { type: "integer" })],
      patch: {
        summary: "Update workflow filter values",
        requestBody: {
          required: true,
          description: "Partially update workflow filter values. Omitted values remain unchanged; null clears a value.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                minProperties: 1,
                properties: {
                  filterValue1: { type: "string", nullable: true, maxLength: 255, description: "Optional workflow filter value; null clears it." },
                  filterValue2: { type: "string", nullable: true, maxLength: 255, description: "Optional workflow filter value; null clears it." },
                  filterValue3: { type: "string", nullable: true, maxLength: 255, description: "Optional workflow filter value; null clears it." },
                  filterValue4: { type: "string", nullable: true, maxLength: 255, description: "Optional workflow filter value; null clears it." }
                }
              }
            }
          }
        },
        responses: { "204": { description: "Filter values updated" }, "404": { description: "Workflow not found" }, "422": { description: "Invalid filter values" } }
      }
    },
    "/workflow/state/{workflowId}/{state}": {
      parameters: [
        pathParameter("workflowId", { type: "integer" }),
        pathParameter("state", { type: "string", enum: ["running", "finished", "error"] })
      ],
      patch: {
        summary: "Update workflow state",
        description: "No request body is required or processed.",
        responses: {
          "204": { description: "Workflow state updated" },
          "404": { description: "Workflow not found" },
          "428": { description: "Invalid workflow state" }
        }
      }
    },
    "/workflow/tasks/{workflowId}/{taskName}": {
      parameters: [
        pathParameter("workflowId", { type: "integer" }),
        pathParameter("taskName", { type: "string" })
      ],
      post: {
        summary: "Add a task",
        requestBody: {
          description: "Optional initial task payload.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  payload: { description: "Optional arbitrary JSON task payload; defaults to an empty object when omitted." }
                }
              }
            }
          }
        },
        responses: { "200": { description: "Workflow" }, "404": { description: "Workflow not found" }, "409": { description: "Mutex or task conflict" } }
      }
    },
    "/workflow/tasks/{workflowId}/{taskName}/{state}": {
      parameters: [
        pathParameter("workflowId", { type: "integer" }),
        pathParameter("taskName", { type: "string" }),
        pathParameter("state", { type: "string", enum: ["running", "finished", "error", "retry", "skipped", "waiting"] })
      ],
      patch: {
        summary: "Update a task",
        description: "Task states are running, finished, error, retry, skipped, or waiting. conditionResult is an optional string stored on the task. Retry is allowed from error and reactivates the workflow; running is allowed from assigned, retry, running, or an expired waiting period; skipped is set for unselected decision branches. Waiting is set from running with retryAfterSeconds, updates the task timestamp, and can be resumed once that interval has elapsed.",
        requestBody: {
          description: "Optionally update the task payload, decision result, and workflow filter values with the state.",
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  payload: { description: "Optional arbitrary JSON task payload; if omitted, the current payload is preserved." },
                  conditionResult: { type: "string", description: "Decision result matching an outgoing Mermaid edge label." },
                  retryAfterSeconds: { type: "integer", minimum: 0, description: "Required when setting state to waiting; the worker retries after this many seconds from the task updateDate." },
                  filterValue1: { type: "string", nullable: true, maxLength: 255, description: "Optional workflow filter value; null clears it." },
                  filterValue2: { type: "string", nullable: true, maxLength: 255, description: "Optional workflow filter value; null clears it." },
                  filterValue3: { type: "string", nullable: true, maxLength: 255, description: "Optional workflow filter value; null clears it." },
                  filterValue4: { type: "string", nullable: true, maxLength: 255, description: "Optional workflow filter value; null clears it." }
                }
              }
            }
          }
        },
        responses: { "200": { description: "Workflow" }, "422": { description: "Prerequisite failed or invalid filter values" }, "428": { description: "Invalid state" } }
      }
    },
    "/events/workflow/{workflowId}": {
      parameters: [pathParameter("workflowId", { type: "integer" })],
      get: { summary: "Watch workflow task changes", security: [], responses: { "200": { description: "Server-sent events" } } }
    }
  }
};

app.get("/docs/api", (req, res) => {
  res.type("html").send(renderApiDocsHtml(openapiSpec));
});

app.get("/workflowDefinitionEditor", (req, res, next) => {
  try {
    res.type("html").send(fs.readFileSync(path.join(__dirname, "workflow-definition-editor.html"), "utf8"));
  } catch (error) { next(error); }
});

app.get("/workflowDefinitionEditor.css", (req, res, next) => {
  try {
    res.type("css").send(fs.readFileSync(path.join(__dirname, "workflow-definition-editor.css"), "utf8"));
  } catch (error) { next(error); }
});

app.get("/workflowDefinitionEditor.js", (req, res, next) => {
  try {
    res.type("application/javascript").send(fs.readFileSync(path.join(__dirname, "workflow-definition-editor-client.js"), "utf8"));
  } catch (error) { next(error); }
});

app.get("/workflowDefinitionEditor/definitions", async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      `SELECT template.type_name, template.type_version, template.definition,
              EXISTS(
                SELECT 1 FROM workflow_instances AS instance
                WHERE instance.type_name = template.type_name
                  AND instance.type_version = template.type_version
              ) AS has_instances
       FROM workflow_templates AS template
       ORDER BY template.type_name, template.type_version`
    );
    res.json(rows.map(row => ({
      typeName: row.type_name,
      typeVersion: Number(row.type_version),
      definition: row.definition,
      hasInstances: Boolean(row.has_instances)
    })));
  } catch (error) { next(error); }
});

app.post("/workflowDefinitionEditor/validate", (req, res) => {
  const result = validateWorkflowDefinition(req.body?.definition);
  res.status(result.valid ? 200 : 422).json(result);
});

app.get("/meta", (req, res) => {
  res.type("application/json").send(openapiSpec);
});

app.get("/workflowDefinition/:typeName/:typeVersion", async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      "SELECT type_name, type_version, definition FROM workflow_templates WHERE type_name = ? AND type_version = ?",
      [req.params.typeName, Number(req.params.typeVersion)]
    );
    if (!rows.length) return res.status(404).json({ error: "workflow definition not found" });
    res.json({
      typeName: rows[0].type_name,
      typeVersion: Number(rows[0].type_version),
      definition: rows[0].definition
    });
  } catch (error) { next(error); }
});

app.get("/workflowDefinition/html/:typeName/:typeVersion", async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      "SELECT definition FROM workflow_templates WHERE type_name = ? AND type_version = ?",
      [req.params.typeName, Number(req.params.typeVersion)]
    );
    if (!rows.length) return res.status(404).json({ error: "workflow definition not found" });
    res.type("html").send(renderWorkflowHtml(rows[0].definition));
  } catch (error) { next(error); }
});

async function saveTemplate(req, res, next) {
  const typeName = req.params.typeName || req.body.typeName;
  const typeVersion = req.params.typeVersion == null ? req.body.typeVersion : req.params.typeVersion;
  const definition = req.body.definition;
  if (typeof typeName !== "string" || typeName.length === 0 ||
      !Number.isInteger(Number(typeVersion)) || typeof definition !== "string") {
    return res.status(422).json({ error: "typeName, integer typeVersion, and string definition are required" });
  }
  const validation = validateWorkflowDefinition(definition);
  if (!validation.valid) return res.status(422).json({ error: validation.error });
  try {
    const connection = await pool.getConnection();
    let transactionStarted = false;
    try {
      await connection.beginTransaction();
      transactionStarted = true;
      await connection.execute(
        "SELECT type_name FROM workflow_templates WHERE type_name = ? AND type_version = ? FOR UPDATE",
        [typeName, Number(typeVersion)]
      );
      const [instances] = await connection.execute(
        "SELECT id FROM workflow_instances WHERE type_name = ? AND type_version = ? LIMIT 1 FOR UPDATE",
        [typeName, Number(typeVersion)]
      );
      if (instances.length) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(409).json({
          error: "workflow definition cannot be saved while workflow instances use it"
        });
      }
      await connection.execute(
        `INSERT INTO workflow_templates (type_name, type_version, definition)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE definition = VALUES(definition)`,
        [typeName, Number(typeVersion), definition]
      );
      await connection.commit();
      transactionStarted = false;
    } catch (error) {
      if (transactionStarted) await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    res.status(200).json({
      typeName,
      typeVersion: Number(typeVersion),
      definition
    });
  } catch (error) { next(error); }
}

app.post("/workflowDefinition", saveTemplate);
app.post("/workflowDefinition/:typeName/:typeVersion", saveTemplate);
app.patch("/workflowDefinition/:typeName/:typeVersion", saveTemplate);

app.get("/workflowDefinitions", async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      "SELECT type_name, type_version, definition FROM workflow_templates ORDER BY type_name, type_version"
    );
    res.json(rows.map(row => ({
      typeName: row.type_name,
      typeVersion: Number(row.type_version),
      definition: row.definition
    })));
  } catch (error) { next(error); }
});

app.delete("/workflowDefinition/:typeName/:typeVersion", async (req, res, next) => {
  try {
    const connection = await pool.getConnection();
    let transactionStarted = false;
    try {
      await connection.beginTransaction();
      transactionStarted = true;
      const [templates] = await connection.execute(
        "SELECT type_name FROM workflow_templates WHERE type_name = ? AND type_version = ? FOR UPDATE",
        [req.params.typeName, Number(req.params.typeVersion)]
      );
      if (!templates.length) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(404).json({ error: "workflow definition not found" });
      }
      const [instances] = await connection.execute(
        "SELECT id FROM workflow_instances WHERE type_name = ? AND type_version = ? LIMIT 1 FOR UPDATE",
        [req.params.typeName, Number(req.params.typeVersion)]
      );
      if (instances.length) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(409).json({
          error: "workflow definition cannot be deleted while workflow instances use it"
        });
      }
      await connection.execute(
        "DELETE FROM workflow_templates WHERE type_name = ? AND type_version = ?",
        [req.params.typeName, Number(req.params.typeVersion)]
      );
      await connection.commit();
      transactionStarted = false;
      res.status(204).end();
    } catch (error) {
      if (transactionStarted) await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
  } catch (error) { next(error); }
});

app.post("/workflow/:typeName/:typeVersion", async (req, res, next) => {
  try {
    if (req.body != null && (typeof req.body !== "object" || Array.isArray(req.body))) {
      return res.status(422).json({ error: "request body must be a JSON object" });
    }
    const body = req.body || {};
    const payload = Object.prototype.hasOwnProperty.call(body, "payload") ? body.payload : {};
    const serializedPayload = JSON.stringify(payload);
    const filterValues = [1, 2, 3, 4].map(index => body[`filterValue${index}`] ?? null);
    if (filterValues.some(value => value !== null && (typeof value !== "string" || value.length > 255))) {
      return res.status(422).json({ error: "filterValue1 through filterValue4 must be strings of at most 255 characters or null" });
    }
    const createDate = nowSeconds();
    const connection = await pool.getConnection();
    let transactionStarted = false;
    let insertId;
    try {
      await connection.beginTransaction();
      transactionStarted = true;
      const [templates] = await connection.execute(
        "SELECT type_name FROM workflow_templates WHERE type_name = ? AND type_version = ? LOCK IN SHARE MODE",
        [req.params.typeName, Number(req.params.typeVersion)]
      );
      if (!templates.length) {
        await connection.rollback();
        transactionStarted = false;
        return res.status(404).json({ error: "workflow definition not found" });
      }
      const [result] = await connection.execute(
        `INSERT INTO workflow_instances
         (type_name, type_version, create_date, update_date, state, workflow_payload,
          filter_value1, filter_value2, filter_value3, filter_value4)
         VALUES (?, ?, ?, ?, 'idle', ?, ?, ?, ?, ?)`,
        [req.params.typeName, Number(req.params.typeVersion), createDate, createDate, serializedPayload, ...filterValues]
      );
      insertId = result.insertId;
      await connection.commit();
      transactionStarted = false;
    } catch (error) {
      if (transactionStarted) await connection.rollback();
      throw error;
    } finally {
      connection.release();
    }
    const workflow = await getWorkflow(insertId);
    res.status(200).json(workflow);
  } catch (error) { next(error); }
});

app.get("/workflow/:id", async (req, res, next) => {
  try {
    const workflow = await getWorkflow(req.params.id);
    if (!workflow) return res.status(404).json({ error: "workflow not found" });
    res.json(workflow);
  } catch (error) { next(error); }
});

app.get("/workflow/html/:id", async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      `SELECT template.definition, instance.state AS workflow_state,
              CAST(instance.workflow_payload AS CHAR) AS workflow_payload_json, task.task_name,
              task.state AS task_state, CAST(task.payload AS CHAR) AS task_payload_json
       FROM workflow_instances AS instance
       INNER JOIN workflow_templates AS template
         ON template.type_name = instance.type_name
        AND template.type_version = instance.type_version
       LEFT JOIN workflow_tasks AS task ON task.workflow_id = instance.id
       WHERE instance.id = ?`,
      [req.params.id]
    );
    if (!rows.length) return res.status(404).json({ error: "workflow or workflow definition not found" });
    const workflowState = {};
    for (const row of rows) {
      if (row.task_name !== null) {
        workflowState[row.task_name] = {
          state: row.task_state,
          payload: parsePayload(row.task_payload_json)
        };
      }
    }
    res.type("html").send(renderWorkflowHtml(
      rows[0].definition,
      workflowState,
      req.params.id,
      rows[0].workflow_state,
      parseStoredJson(rows[0].workflow_payload_json)
    ));
  } catch (error) { next(error); }
});

app.get("/workflowList/maxDays/:maxDays", async (req, res, next) => {
  try {
    const maxDays = Number(req.params.maxDays);
    if (!Number.isFinite(maxDays) || maxDays < 0) return res.status(422).json({ error: "maxDays must be non-negative" });
    let filter;
    try { filter = parseWorkflowFilter(req.query["$filter"]); }
    catch (error) { return res.status(422).json({ error: `invalid $filter: ${error.message}` }); }
    const cutoff = nowSeconds() - maxDays * 86400;
    const [rows] = await pool.execute(
      `SELECT id FROM workflow_instances
       WHERE create_date >= ?${filter.sql ? ` AND ${filter.sql}` : ""}
       ORDER BY create_date DESC, id DESC`,
      [cutoff, ...filter.values]
    );
    const workflows = await Promise.all(rows.map(row => getWorkflow(row.id)));
    res.json(workflows);
  } catch (error) { next(error); }
});

app.get("/workflowList/maxEntries/:maxEntries", async (req, res, next) => {
  try {
    const maxEntries = Number(req.params.maxEntries);
    if (!Number.isInteger(maxEntries) || maxEntries < 0) return res.status(422).json({ error: "maxEntries must be non-negative" });
    let filter;
    try { filter = parseWorkflowFilter(req.query["$filter"]); }
    catch (error) { return res.status(422).json({ error: `invalid $filter: ${error.message}` }); }
    const [rows] = await pool.execute(
      `SELECT id FROM workflow_instances${filter.sql ? ` WHERE ${filter.sql}` : ""}
       ORDER BY create_date DESC, id DESC LIMIT ?`,
      [...filter.values, maxEntries]
    );
    const workflows = await Promise.all(rows.map(row => getWorkflow(row.id)));
    res.json(workflows);
  } catch (error) { next(error); }
});

app.patch("/workflow/state/:workflowId", async (req, res, next) => {
  try {
    const body = req.body || {};
    const fields = [1, 2, 3, 4]
      .filter(index => Object.prototype.hasOwnProperty.call(body, `filterValue${index}`))
      .map(index => ({
        column: `filter_value${index}`,
        value: body[`filterValue${index}`]
      }));
    if (!fields.length || fields.some(({ value }) =>
      value !== null && (typeof value !== "string" || value.length > 255))) {
      return res.status(422).json({ error: "Provide at least one filterValue1 through filterValue4 as a string of at most 255 characters or null" });
    }

    const assignments = fields.map(({ column }) => `${column} = ?`);
    const values = fields.map(({ value }) => value);
    values.push(nowSeconds(), req.params.workflowId);
    const [result] = await pool.execute(
      `UPDATE workflow_instances SET ${assignments.join(", ")}, update_date = ? WHERE id = ?`,
      values
    );
    if (!result.affectedRows) {
      const [rows] = await pool.execute("SELECT id FROM workflow_instances WHERE id = ?", [req.params.workflowId]);
      if (!rows.length) return res.status(404).json({ error: "workflow not found" });
    }
    const workflow = await getWorkflow(req.params.workflowId);
    publishWorkflow(req.params.workflowId, workflow);
    res.status(204).end();
  } catch (error) { next(error); }
});

app.patch("/workflow/state/:workflowId/:state", async (req, res, next) => {
  try {
    if (!["running", "finished", "error"].includes(req.params.state)) {
      return res.status(428).json({ error: "state must be running, finished, or error" });
    }
    const [result] = await pool.execute(
      "UPDATE workflow_instances SET state = ?, update_date = ? WHERE id = ?",
      [req.params.state, nowSeconds(), req.params.workflowId]
    );
    if (!result.affectedRows) return res.status(404).json({ error: "workflow not found" });
    const workflow = await getWorkflow(req.params.workflowId);
    publishWorkflow(req.params.workflowId, workflow);
    res.status(204).end();
  } catch (error) { next(error); }
});

app.post("/workflow/tasks/:workflowId/:taskName", async (req, res, next) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [workflowRows] = await connection.execute(
      "SELECT id, type_name FROM workflow_instances WHERE id = ? FOR UPDATE",
      [req.params.workflowId]
    );
    if (!workflowRows.length) {
      await connection.rollback();
      return res.status(404).json({ error: "workflow not found" });
    }
    const [existing] = await connection.execute(
      "SELECT task_name FROM workflow_tasks WHERE workflow_id = ? AND task_name = ?",
      [req.params.workflowId, req.params.taskName]
    );
    if (existing.length) {
      await connection.rollback();
      return res.status(409).json({ error: "task already exists" });
    }

    const mutexKey = `${req.params.workflowId}:${req.params.taskName}`;
    const mutexCreated = await acquireMutex(mutexKey);
    if (!mutexCreated) {
      await connection.rollback();
      return res.status(409).json({ error: "task mutex already exists" });
    }

    if (req.aborted) {
      await connection.rollback();
      return;
    }
    const timestamp = nowSeconds();
    const payload = req.body && Object.prototype.hasOwnProperty.call(req.body, "payload")
      ? req.body.payload
      : {};
    await connection.execute(
      "INSERT INTO workflow_tasks (workflow_id, task_name, state, created_at, update_date, payload) VALUES (?, ?, 'assigned', ?, ?, ?)",
      [req.params.workflowId, req.params.taskName, timestamp, timestamp, JSON.stringify(payload)]
    );
    await connection.execute(
      "UPDATE workflow_instances SET update_date = ? WHERE id = ?",
      [timestamp, req.params.workflowId]
    );
    await connection.commit();

    if (req.aborted) return;
    const workflow = await getWorkflow(req.params.workflowId);
    publishWorkflow(req.params.workflowId, workflow);
    res.status(200).json(workflow);
  } catch (error) {
    await connection.rollback().catch(() => {});
    next(error);
  } finally {
    connection.release();
  }
});

app.patch("/workflow/tasks/:workflowId/:taskName/:state", async (req, res, next) => {
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();
    const [workflowRows] = await connection.execute(
      "SELECT id FROM workflow_instances WHERE id = ? FOR UPDATE",
      [req.params.workflowId]
    );
    if (!workflowRows.length) {
      await connection.rollback();
      return res.status(404).json({ error: "workflow not found" });
    }
    const [taskRows] = await connection.execute(
      "SELECT state, update_date, retry_after_seconds, payload FROM workflow_tasks WHERE workflow_id = ? AND task_name = ? FOR UPDATE",
      [req.params.workflowId, req.params.taskName]
    );
    if (!taskRows.length) {
      await connection.rollback();
      return res.status(404).json({ error: "task not found" });
    }
    const state = req.params.state;
    if (!["running", "finished", "error", "retry", "skipped", "waiting"].includes(state)) {
      await connection.rollback();
      return res.status(428).json({ error: "invalid task state" });
    }
    const body = req.body || {};
    const hasRetryAfterSeconds = Object.prototype.hasOwnProperty.call(body, "retryAfterSeconds");
    if ((state === "waiting" &&
         (!Number.isSafeInteger(body.retryAfterSeconds) || body.retryAfterSeconds < 0)) ||
        (state !== "waiting" && hasRetryAfterSeconds)) {
      await connection.rollback();
      return res.status(422).json({ error: "retryAfterSeconds must be a non-negative integer and is only accepted for waiting" });
    }

    const current = taskRows[0].state;
    const timestamp = nowSeconds();
    const waitingPeriodPassed = current === "waiting" &&
      taskRows[0].retry_after_seconds !== null &&
      Number.isSafeInteger(Number(taskRows[0].retry_after_seconds)) &&
      timestamp - Number(taskRows[0].update_date) >= Number(taskRows[0].retry_after_seconds);
    if ((state === "running" && !["assigned", "running", "retry"].includes(current) &&
         !(current === "waiting" && waitingPeriodPassed)) ||
        (state === "waiting" && current !== "running") ||
        (state === "retry" && !["error", "retry"].includes(current)) ||
        (state === "skipped" && !["assigned", "retry", "skipped"].includes(current)) ||
        (["finished", "error"].includes(state) && !["running", state].includes(current))) {
      await connection.rollback();
      return res.status(422).json({ error: "task state prerequisite failed" });
    }

    if (Object.prototype.hasOwnProperty.call(body, "conditionResult") &&
        typeof body.conditionResult !== "string") {
      await connection.rollback();
      return res.status(422).json({ error: "conditionResult must be a string" });
    }
    const filterFields = [1, 2, 3, 4]
      .filter(index => Object.prototype.hasOwnProperty.call(body, `filterValue${index}`))
      .map(index => ({
        column: `filter_value${index}`,
        value: body[`filterValue${index}`]
      }));
    if (filterFields.some(({ value }) =>
      value !== null && (typeof value !== "string" || value.length > 255))) {
      await connection.rollback();
      return res.status(422).json({ error: "filterValue1 through filterValue4 must be strings of at most 255 characters or null" });
    }

    const payload = Object.prototype.hasOwnProperty.call(body, "payload")
      ? body.payload
      : parsePayload(taskRows[0].payload);
    await connection.execute(
      "UPDATE workflow_tasks SET state = ?, update_date = ?, retry_after_seconds = ?, payload = ?, condition_result = ? WHERE workflow_id = ? AND task_name = ?",
      [
        state,
        timestamp,
        state === "waiting" ? body.retryAfterSeconds : null,
        JSON.stringify(payload),
        body.conditionResult ?? null,
        req.params.workflowId,
        req.params.taskName
      ]
    );
    const instanceAssignments = filterFields.map(({ column }) => `${column} = ?`);
    const instanceValues = filterFields.map(({ value }) => value);
    if (req.params.state === "retry") {
      instanceAssignments.push("state = 'running'");
    }
    instanceAssignments.push("update_date = ?");
    instanceValues.push(timestamp, req.params.workflowId);
    await connection.execute(
      `UPDATE workflow_instances SET ${instanceAssignments.join(", ")} WHERE id = ?`,
      instanceValues
    );
    await connection.commit();

    if (req.aborted) return;
    const workflow = await getWorkflow(req.params.workflowId);
    publishWorkflow(req.params.workflowId, workflow);
    res.json(workflow);
  } catch (error) {
    await connection.rollback().catch(() => {});
    next(error);
  } finally {
    connection.release();
  }
});

app.get("/events/workflow/:workflowId", async (req, res, next) => {
  try {
    const workflowId = req.params.workflowId;
    const workflow = await getWorkflow(workflowId);
    if (!workflow) return res.status(404).json({ error: "workflow not found" });
    res.status(200);
    res.setHeader("content-type", "text/event-stream");
    res.setHeader("cache-control", "no-cache");
    res.setHeader("connection", "keep-alive");
    res.flushHeaders();
    res.write(`event: workflow\ndata: ${JSON.stringify(workflow)}\n\n`);

    const key = String(workflowId);
    if (!sseClients.has(key)) sseClients.set(key, new Set());
    sseClients.get(key).add(res);
    req.on("close", () => {
      const clients = sseClients.get(key);
      if (!clients) return;
      clients.delete(res);
      if (!clients.size) sseClients.delete(key);
    });
  } catch (error) { next(error); }
});

app.use((error, req, res, next) => {
  console.error(error);
  if (res.headersSent) return next(error);
  res.status(500).json({ error: "internal server error" });
});

async function start() {
  let attempt = 0;
  while (attempt < 30) {
    try {
      await initialize();
      break;
    } catch (error) {
      attempt++;
      await new Promise(resolve => setTimeout(resolve, 1000));
      if (attempt === 30) throw error;
    }
  }
  app.listen(port, "0.0.0.0", () => {
    console.log(`Workflow API listening on ${port}`);
  });
}

start().catch(error => {
  console.error(error);
  process.exit(1);
});
