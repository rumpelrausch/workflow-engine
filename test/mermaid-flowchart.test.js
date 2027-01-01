const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { parseMermaidFlowchart } = require("../SDK/Nodejs/mermaid-flowchart");
const { WorkflowWorker, MustRetryError } = require("../SDK/Nodejs/workflow-worker");
const { renderWorkflowHtml } = require("../src/workflow-html");
const { assignMethods } = require("../examples/simpleOrder/nodejs/worker");

function withWorkflowDefinition(fetchImpl, definition = "flowchart TD\n  first --> END") {
  return async (url, options) => {
    if (new URL(url).pathname.startsWith("/workflowDefinition/")) {
      return new Response(JSON.stringify({ definition }), { status: 200 });
    }
    return fetchImpl(url, options);
  };
}

function mockFetch(testContext, fetchImpl) {
  testContext.mock.method(globalThis, "fetch", fetchImpl);
}

test("parses task nodes and dependencies, and excludes END", () => {
  const flowchart = parseMermaidFlowchart(`
    flowchart TD
    validate --> save
    save --> END
  `);

  assert.deepEqual(flowchart.tasks.map(task => task.id), ["validate", "save"]);
  assert.deepEqual(flowchart.tasks[0].payload, {});
  assert.deepEqual(flowchart.tasks[1].payload, {});
  assert.deepEqual(flowchart.predecessors.get("save"), ["validate"]);
});

test("accepts parallel branches and validates their join prerequisites", () => {
  const flowchart = parseMermaidFlowchart(`
    graph LR
    start --> left
    start --> right
    left --> END
    right --> END
  `);

  assert.deepEqual(flowchart.predecessors.get("END"), ["left", "right"]);
  assert.deepEqual(flowchart.tasks.map(task => task.id), ["start", "left", "right"]);
});

test("parses the documented simple-order Mermaid source", () => {
  const definition = fs.readFileSync("examples/simpleOrder/simpleOrder.mmd", "utf8");
  const flowchart = parseMermaidFlowchart(definition);

  assert.deepEqual(flowchart.tasks.map(task => task.id), [
    "logStart",
    "loadData",
    "createOrder",
    "determineDocType",
    "createOrderPdf",
    "createOrderXml",
    "createOrderTxt",
    "logFinished"
  ]);
  assert.deepEqual(flowchart.predecessors.get("logFinished"), [
    "logStart",
    "createOrderPdf",
    "createOrderXml",
    "createOrderTxt"
  ]);
});

test("identifies diamond decisions and preserves outgoing edge labels", () => {
  const flowchart = parseMermaidFlowchart(`
    flowchart TD
    start --> choose
    choose{Choose result} -->|approved| approve
    choose -->|rejected| reject
    approve --> END
    reject --> END
  `);

  assert.equal(flowchart.tasks.find(task => task.id === "choose").isDecision, true);
  assert.deepEqual(
    flowchart.edges.filter(edge => edge.from === "choose").map(edge => edge.label),
    ["approved", "rejected"]
  );
  assert.equal(flowchart.tasks.find(task => task.id === "start").isDecision, false);
});

test("rejects connection labels from non-decision nodes", () => {
  assert.throws(
    () => parseMermaidFlowchart("flowchart TD\n  start -->|next| END"),
    /Labeled edges are only allowed from decision nodes/
  );
});

test("simpleOrder example loads its definition from the API and assigns every task", async t => {
  mockFetch(t, async (url, options) => {
    assert.equal(new URL(url).pathname, "/workflowDefinition/simpleOrder/2");
    assert.equal(options.headers.Authorization, "Bearer test-token");
    return new Response(JSON.stringify({
      definition: fs.readFileSync("examples/simpleOrder/simpleOrder.mmd", "utf8")
    }), { status: 200 });
  });
  const worker = new WorkflowWorker({
    apiUrl: "http://workflow.test",
    token: "test-token"
  });
  await worker.initializeFromApi("simpleOrder", 2);
  await assignMethods(worker);

  assert.equal(worker.typeName, "simpleOrder");
  assert.equal(worker.typeVersion, 2);
  assert.equal(worker.isComplete(), true);
});

test("simpleOrder example assigns methods after initialization", async t => {
  mockFetch(t, async () => new Response(JSON.stringify({
    definition: fs.readFileSync("examples/simpleOrder/simpleOrder.mmd", "utf8")
  }), { status: 200 }));
  const worker = new WorkflowWorker({
    apiUrl: "http://workflow.test",
    token: "test-token"
  });
  await assert.rejects(assignMethods(worker), /Initialize a workflow before assigning methods/);
  await worker.initializeFromApi("simpleOrder", 2);
  await assignMethods(worker);
  assert.equal(worker.isComplete(), true);
});

test("rejects missing END nodes, cycles, and task nodes without an END path", () => {
  assert.throws(() => parseMermaidFlowchart("flowchart TD\n  task --> next"));
  assert.throws(() => parseMermaidFlowchart("flowchart TD\n  task --> loop\n  loop --> task\n  loop --> END"));
  assert.throws(() => parseMermaidFlowchart("flowchart TD\n  task --> END\n  orphan"));
});

test("renders Mermaid source safely inside an HTML document", () => {
  const html = renderWorkflowHtml('flowchart TD\n A["</script><script>alert(1)</script>"] --> END');

  assert.match(html, /mermaid\.run/);
  assert.match(html, /securityLevel: "strict"/);
  assert.match(html, /from "\/vendor\/mermaid\/mermaid\.esm\.min\.mjs"/);
  assert.match(html, /rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,/);
  assert.match(html, /viewBox='0 0 32 32'/);
  assert.doesNotMatch(html, /iVBORw0KGgo=/);
  assert.doesNotMatch(html, /<\/script><script>alert/);
  assert.match(html, /\\u003c\/script>/);
});

test("renders status labels for finished and errored tasks", () => {
  const html = renderWorkflowHtml("flowchart TD\n first --> second\n second --> END", {
    first: { state: "finished" },
    second: { state: "error" }
  });

  assert.match(html, /class first workflowTaskStatusFinished/);
  assert.match(html, /class second workflowTaskStatusError/);
  assert.match(html, /state === "finished" \? "check"/);
  assert.match(html, /state === "error" \? "alert"/);
  assert.match(html, /M6 11l3 3 6-7/);
  assert.match(html, /M11 1L21 20H1Z/);
  assert.match(html, /state === "running" \? 23 : 22/);
  assert.match(html, /bounds\.y \+ 2/);
});

test("workflow task nodes toggle ordered state and payload details", () => {
  const html = renderWorkflowHtml("flowchart TD\n failedTask --> idleTask\n idleTask --> END", {
    failedTask: {
      state: "error",
      payload: { errorMessage: "Task failed", result: "not saved" }
    },
    idleTask: { state: "idle", payload: {} }
  }, 42, "error");

  assert.match(html, /class failedTask workflowTaskInteractive/);
  assert.match(html, /class failedTask workflowTaskId_failedTask/);
  assert.doesNotMatch(html, /class idleTask workflowTaskInteractive/);
  assert.match(html, /diagram\.querySelectorAll\("g\.node"\)/);
  assert.match(html, /node\.addEventListener\("click", toggleDetails\)/);
  assert.match(html, /if \(openDetailsKey === key\)/);
  assert.match(html, /stateLine\.textContent = `State: \$\{isEndNode \? workflowOverallState : taskState\.state\}`/);
  assert.match(html, /errorLine\.textContent = `Error: \$\{String\(payload\.errorMessage\)\}`/);
  assert.match(html, /payloadLine\.textContent = "Payload:"/);
  assert.match(html, /new EventSource\(`\/events\/workflow\/\$\{encodeURIComponent\(workflowId\)\}`\)/);
  assert.match(html, /workflowId !== null && workflowOverallState !== "finished"/);
  assert.match(html, /source\.addEventListener\("workflow", event =>/);
  assert.match(html, /const updatedTaskStates = updatedWorkflow\.workflowState \|\| \{\}/);
  assert.match(html, /const updatedPayload = Object\.prototype\.hasOwnProperty\.call\(updatedWorkflow, "payload"\)/);
  assert.match(html, /workflowTaskStates = updatedTaskStates/);
  assert.match(html, /workflowPayload = updatedPayload/);
  assert.match(html, /function getVisualState\(taskStates, overallState, payload\)/);
  assert.match(html, /map\(\(\[taskId, taskState\]\) => \[taskId, taskState\?\.state, taskState\?\.payload\]\)/);
  assert.match(html, /if \(updatedVisualState === renderedVisualState\) return/);
  assert.match(html, /if \(updatedWorkflow\.state === "finished"\) source\.close\(\)/);
  assert.match(html, /await renderDiagram\(\)/);
  assert.match(html, /diagram\.removeAttribute\("data-processed"\)/);
  assert.match(html, /window\.scrollTo\(scrollX, scrollY\)/);
  assert.match(html, /if \(openDetailsKey !== null\)/);
  assert.ok(
    html.indexOf("stateLine.textContent") < html.indexOf("errorLine.textContent") &&
    html.indexOf("errorLine.textContent") < html.indexOf('payloadLine.textContent = "Payload:"')
  );
  assert.match(html, /"errorMessage":"Task failed","result":"not saved"/);
});

test("the END node toggles workflow state and workflow payload details", () => {
  const html = renderWorkflowHtml(
    "flowchart TD\n first --> END",
    {},
    42,
    "finished",
    { orderId: "SO-42" }
  );

  assert.match(html, /class END workflowTaskInteractiveEnd/);
  assert.match(html, /workflowPayload = \{"orderId":"SO-42"\}/);
  assert.match(html, /State: \$\{isEndNode \? workflowOverallState : taskState\.state\}/);
  assert.match(html, /payloadLine\.textContent = "Workflow payload:"/);
  assert.ok(
    html.indexOf("stateLine.textContent") < html.indexOf('payloadLine.textContent = "Workflow payload:"')
  );
});

test("renders skipped tasks with a muted status indicator", () => {
  const html = renderWorkflowHtml("flowchart TD\n first --> END", {
    first: { state: "skipped" }
  });

  assert.match(html, /class first workflowTaskStatusSkipped/);
  assert.match(html, /workflowTaskStatusSkipped fill:#f1f3f4/);
  assert.match(html, /"workflowTaskStatusSkipped"\) \? "skipped"/);
  assert.match(html, /"workflowTaskStatusWaiting"\) \? "waiting" : "error"/);
  assert.match(html, /"finished" \? "check"/);
});

test("renders waiting tasks with a blue animated hourglass badge", () => {
  const html = renderWorkflowHtml("flowchart TD\n waitingTask --> END", {
    waitingTask: { state: "waiting" }
  });

  assert.match(html, /class waitingTask workflowTaskStatusWaiting/);
  assert.match(html, /workflowTaskStatusWaiting fill:#e8f0fe,stroke:#1a73e8/);
  assert.match(html, /state === "waiting" \? "waiting"/);
  assert.match(html, /class", "workflow-task-hourglass"/);
  assert.match(html, /M7 3h8M7 19h8/);
  assert.match(html, /rotation\.setAttribute\("from", "0 11 11"\)/);
  assert.match(html, /rotation\.setAttribute\("to", "360 11 11"\)/);
  assert.match(html, /rotation\.setAttribute\("dur", "3s"\)/);
  assert.match(html, /rotation\.setAttribute\("repeatCount", "indefinite"\)/);
});

test("renders running tasks with a blue cog badge and rotation animation", () => {
  const html = renderWorkflowHtml("flowchart TD\n runningTask --> END", {
    runningTask: { state: "running" }
  });

  assert.match(html, /class runningTask workflowTaskStatusRunning/);
  assert.match(html, /workflowTaskStatusRunning fill:#e8f0fe,stroke:#1a73e8,stroke-width:2px/);
  assert.match(html, /workflowTaskStatusRunning, g\.workflowTaskStatusWaiting, g\.workflowTaskStatusSkipped/);
  assert.match(html, /class", "workflow-task-cog"/);
  assert.match(html, /state === "running" \? 23 : 22/);
  assert.match(html, /rotation\.setAttribute\("from", "0 11 11"\)/);
  assert.match(html, /rotation\.setAttribute\("to", "360 11 11"\)/);
  assert.match(html, /rotation\.setAttribute\("dur", "3s"\)/);
  assert.match(html, /rotation\.setAttribute\("repeatCount", "indefinite"\)/);
  assert.match(html, /gear\.setAttribute\("transform", "translate\(-1 -1\)"\)/);
  assert.match(html, /gear\.setAttribute\("fill", "#1a73e8"\)/);
});

test("uses only the title declared in Mermaid frontmatter", () => {
  const html = renderWorkflowHtml(`---
title: My simple workflow
---
flowchart TD
  start --> END`);

  assert.doesNotMatch(html, /<h1>/);
  assert.doesNotMatch(html, /<title>Workflow definition<\/title>/);
  assert.match(html, /document\.title = title\.replace/);
});

test("renders workflow ID and overall state beneath the Mermaid title on workflow HTML pages", () => {
  const html = renderWorkflowHtml(`---
title: My workflow
---
flowchart TD
  start --> END`, {}, 42, "running");

  assert.match(html, /const workflowId = 42;/);
  assert.match(html, /let workflowOverallState = "running";/);
  assert.match(html, /id="workflow-title"/);
  assert.match(html, /id="workflow-id"/);
  assert.match(html, /id="workflow-state"/);
  assert.match(html, /Workflow-Nr\.: \$\{workflowId\}/);
  assert.match(html, /stateElement\.textContent = workflowOverallState/);
  assert.match(html, /stateElement\.dataset\.state = workflowOverallState/);
  assert.match(html, /definition\.slice\(frontmatterMatch\[0\]\.length\)/);
});

test("decorates the END node using the overall finished or error state", () => {
  const definition = "flowchart TD\n  first --> END";

  const finishedHtml = renderWorkflowHtml(definition, {}, 42, "finished");
  assert.match(finishedHtml, /class END workflowTaskStatusFinished/);

  const errorHtml = renderWorkflowHtml(definition, {}, 42, "error");
  assert.match(errorHtml, /class END workflowTaskStatusError/);
});

test("worker creates, runs, and finishes an eligible task", async t => {
  const workflow = {
    id: 7,
    typeName: "sample",
    typeVersion: 1,
    state: "idle",
    workflowState: {}
  };
  const calls = [];
  const fetchImpl = async (url, options) => {
    const requestUrl = new URL(url);
    const path = requestUrl.pathname;
    calls.push({ path, method: options.method, authorization: options.headers.Authorization, body: options.body });

    if (path.startsWith("/workflowList/")) {
      assert.equal(
        requestUrl.searchParams.get("$filter"),
        "typeName eq 'sample' and typeVersion eq 1 and (state eq 'idle' or state eq 'running')"
      );
      return new Response(JSON.stringify([workflow]), { status: 200 });
    }
    if (path === "/workflow/tasks/7/first" && options.method === "POST") {
      workflow.workflowState.first = {
        state: "assigned",
        createdAt: Math.floor(Date.now() / 1000),
        updateDate: Math.floor(Date.now() / 1000),
        payload: {}
      };
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    if (path === "/workflow/tasks/7/first/running" && options.method === "PATCH") {
      workflow.workflowState.first.state = "running";
      workflow.workflowState.first.updateDate = Math.floor(Date.now() / 1000);
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    if (path === "/workflow/state/7/running") {
      workflow.state = "running";
      return new Response(null, { status: 204 });
    }
    if (path === "/workflow/tasks/7/first/finished" && options.method === "PATCH") {
      const result = JSON.parse(options.body);
      workflow.workflowState.first.state = "finished";
      workflow.workflowState.first.payload = result.payload;
      workflow.filterValue1 = result.filterValue1;
      workflow.filterValue4 = result.filterValue4;
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    if (path === "/workflow/state/7/finished") {
      workflow.state = "finished";
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request ${options.method} ${path}`);
  };

  mockFetch(t, withWorkflowDefinition(fetchImpl));
  const worker = new WorkflowWorker({
    apiUrl: "http://workflow.test",
    token: "test-token"
  });
  await worker.initializeFromApi("sample", 1);
  worker.assignMethod("first", workflowState => {
    assert.equal(workflowState.state, "running");
    assert.equal(workflowState.taskStates.first.state, "running");
    assert.deepEqual(workflowState.taskStates.first.payload, {});
    assert.equal("workflowState" in workflowState, false);
    return JSON.stringify({
      state: "finished",
      payload: { result: "ok" },
      filterValue1: "buyer-7",
      filterValue4: null
    });
  });

  assert.equal(worker.isComplete(), true);
  await worker.run(1);
  assert.equal(workflow.state, "finished");
  assert.equal(workflow.workflowState.first.state, "finished");
  assert.equal(workflow.filterValue1, "buyer-7");
  assert.equal(workflow.filterValue4, null);
  assert.equal(worker.processedTasks, 1);
  assert.equal(calls.filter(call => call.path.startsWith("/workflowList/")).length, 1);
  assert.ok(calls.every(call => call.authorization === "Bearer test-token"));
});

test("worker marks a running task that exceeds its assigned limit as an error", async t => {
  const originalNow = Date.now;
  Date.now = () => 161_000;
  const workflow = {
    id: 7,
    typeName: "sample",
    typeVersion: 1,
    state: "running",
    workflowState: {
      first: { state: "running", createdAt: 100, updateDate: 160, payload: {} }
    }
  };
  const calls = [];
  let worker;
  const fetchImpl = withWorkflowDefinition(async (url, options) => {
    const path = new URL(url).pathname;
    calls.push({ path, options });
    if (path.startsWith("/workflowList/")) {
      return new Response(JSON.stringify([workflow]), { status: 200 });
    }
    if (path === "/workflow/tasks/7/first/error") {
      workflow.workflowState.first.state = "error";
      workflow.workflowState.first.payload = JSON.parse(options.body).payload;
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    if (path === "/workflow/state/7/error") {
      workflow.state = "error";
      worker.stop();
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request ${options.method} ${path}`);
  }, "flowchart TD\n  first --> END");
  mockFetch(t, fetchImpl);
  worker = new WorkflowWorker({ apiUrl: "http://workflow.test", token: "test-token" });
  try {
    await worker.initializeFromApi("sample", 1);
    worker.assignMethod("first", () => {
      throw new Error("expired task should not execute");
    }, 60);

    await worker.run();
  } finally {
    Date.now = originalNow;
  }

  assert.equal(workflow.state, "error");
  assert.deepEqual(workflow.workflowState.first.payload, {
    errorMessage: "Task exceeded max. run time (60 seconds)."
  });
  assert.equal(calls.some(call => call.path === "/workflow/tasks/7/first/running"), false);
});

test("worker checks the override after a task method returns", async t => {
  const originalNow = Date.now;
  let nowMs = 100_000;
  Date.now = () => nowMs;
  const workflow = {
    id: 7,
    typeName: "sample",
    typeVersion: 1,
    state: "idle",
    workflowState: {}
  };
  const fetchImpl = withWorkflowDefinition(async (url, options) => {
    const path = new URL(url).pathname;
    if (path.startsWith("/workflowList/")) {
      return new Response(JSON.stringify([workflow]), { status: 200 });
    }
    if (path === "/workflow/state/7/running") {
      workflow.state = "running";
      return new Response(null, { status: 204 });
    }
    if (path === "/workflow/tasks/7/first") {
      workflow.workflowState.first = { state: "assigned", createdAt: 100, updateDate: 100, payload: {} };
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    if (path === "/workflow/tasks/7/first/running") {
      workflow.workflowState.first.state = "running";
      workflow.workflowState.first.updateDate = 100;
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    if (path === "/workflow/tasks/7/first/error") {
      workflow.workflowState.first.state = "error";
      workflow.workflowState.first.payload = JSON.parse(options.body).payload;
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    if (path === "/workflow/state/7/error") {
      workflow.state = "error";
      return new Response(null, { status: 204 });
    }
    throw new Error(`Unexpected request ${options.method} ${path}`);
  }, "flowchart TD\n  first --> END");
  mockFetch(t, fetchImpl);
  const worker = new WorkflowWorker({ apiUrl: "http://workflow.test", token: "test-token" });
  try {
    await worker.initializeFromApi("sample", 1);
    worker.assignMethod("first", () => {
      nowMs = 102_000;
      return JSON.stringify({ state: "finished" });
    }, 1);

    await worker.run(1);
  } finally {
    Date.now = originalNow;
  }

  assert.equal(workflow.state, "error");
  assert.deepEqual(workflow.workflowState.first.payload, {
    errorMessage: "Task exceeded max. run time (1 seconds)."
  });
});

test("must-retry errors persist waiting and defer the next invocation", async t => {
  assert.throws(() => new MustRetryError(-1), TypeError);
  const originalNow = Date.now;
  let nowMs = 200_000;
  Date.now = () => nowMs;
  const workflow = {
    id: 7,
    typeName: "sample",
    typeVersion: 1,
    state: "idle",
    workflowState: {}
  };
  let worker;
  let stopAfterList = false;
  let invocations = 0;
  const fetchImpl = withWorkflowDefinition(async (url, options) => {
    const path = new URL(url).pathname;
    if (path.startsWith("/workflowList/")) {
      if (stopAfterList) {
        stopAfterList = false;
        worker.stop();
      }
      return new Response(JSON.stringify([workflow]), { status: 200 });
    }
    if (path === "/workflow/state/7/running") {
      workflow.state = "running";
      return new Response(null, { status: 204 });
    }
    if (path === "/workflow/state/7/finished") {
      workflow.state = "finished";
      return new Response(null, { status: 204 });
    }
    if (path === "/workflow/tasks/7/first" && options.method === "POST") {
      workflow.workflowState.first = {
        state: "assigned",
        createdAt: Math.floor(Date.now() / 1000),
        updateDate: Math.floor(Date.now() / 1000),
        payload: {}
      };
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    if (path === "/workflow/tasks/7/first/running") {
      const taskState = workflow.workflowState.first;
      if (taskState.state === "waiting") {
        assert.ok(
          Math.floor(Date.now() / 1000) - taskState.updateDate >= taskState.retryAfterSeconds
        );
        delete taskState.retryAfterSeconds;
      }
      taskState.state = "running";
      taskState.updateDate = Math.floor(Date.now() / 1000);
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    if (path === "/workflow/tasks/7/first/waiting") {
      const body = JSON.parse(options.body);
      workflow.workflowState.first.state = "waiting";
      workflow.workflowState.first.updateDate = Math.floor(Date.now() / 1000);
      workflow.workflowState.first.retryAfterSeconds = body.retryAfterSeconds;
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    if (path === "/workflow/tasks/7/first/finished") {
      workflow.workflowState.first.state = "finished";
      workflow.workflowState.first.payload = JSON.parse(options.body).payload;
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    throw new Error(`Unexpected request ${options.method} ${path}`);
  });
  mockFetch(t, fetchImpl);
  worker = new WorkflowWorker({
    apiUrl: "http://workflow.test",
    token: "test-token",
    pollIntervalMs: 1
  });
  try {
    await worker.initializeFromApi("sample", 1);
    worker.assignMethod("first", () => {
      invocations++;
      if (invocations === 1) throw new MustRetryError(5);
      return JSON.stringify({ state: "finished", payload: { complete: true } });
    });

    await worker.run(1);
    assert.equal(workflow.workflowState.first.state, "waiting");
    assert.equal(workflow.workflowState.first.retryAfterSeconds, 5);
    assert.equal(workflow.state, "running");

    stopAfterList = true;
    await worker.run(1);
    assert.equal(invocations, 1);

    nowMs = 205_000;
    await worker.run(1);
  } finally {
    Date.now = originalNow;
  }

  assert.equal(invocations, 2);
  assert.equal(workflow.workflowState.first.state, "finished");
  assert.equal(workflow.state, "finished");
});

test("run maxLoops stops after the requested number of task method invocations", async t => {
  const definition = "flowchart TD\n  first --> second\n  second --> third\n  third --> END";
  const workflow = {
    id: 9,
    typeName: "sample",
    typeVersion: 1,
    state: "idle",
    workflowState: {}
  };
  const invocations = [];
  const fetchImpl = withWorkflowDefinition(async (url, options) => {
    const path = new URL(url).pathname;
    if (path.startsWith("/workflowList/")) {
      return new Response(JSON.stringify([workflow]), { status: 200 });
    }
    if (path === "/workflow/state/9/running") {
      workflow.state = "running";
      return new Response(null, { status: 204 });
    }
    const match = /^\/workflow\/tasks\/9\/([^/]+)(?:\/(running|finished))?$/.exec(path);
    if (!match) throw new Error(`Unexpected request ${options.method} ${path}`);
    const taskId = decodeURIComponent(match[1]);
    if (options.method === "POST") {
      workflow.workflowState[taskId] = {
        state: "assigned",
        createdAt: Math.floor(Date.now() / 1000),
        updateDate: Math.floor(Date.now() / 1000),
        payload: JSON.parse(options.body).payload
      };
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    workflow.workflowState[taskId].state = match[2];
    if (match[2] === "running") {
      workflow.workflowState[taskId].updateDate = Math.floor(Date.now() / 1000);
    }
    if (match[2] === "finished") {
      workflow.workflowState[taskId].payload = JSON.parse(options.body).payload;
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    return new Response(JSON.stringify(workflow), { status: 200 });
  }, definition);
  mockFetch(t, fetchImpl);
  const worker = new WorkflowWorker({
    apiUrl: "http://workflow.test",
    token: "test-token"
  });
  await worker.initializeFromApi("sample", 1);
  for (const taskId of ["first", "second", "third"]) {
    worker.assignMethod(taskId, () => {
      invocations.push(taskId);
      return JSON.stringify({ state: "finished" });
    });
  }

  await worker.run(2);

  assert.deepEqual(invocations, ["first", "second"]);
  assert.equal(worker.taskMethodInvocations, 2);
  assert.equal(workflow.workflowState.third, undefined);
  await worker.run(0);
  assert.deepEqual(invocations, ["first", "second"]);
  await assert.rejects(worker.run(-1), TypeError);
});

test("worker re-runs graph-ready tasks marked for retry without creating duplicates", async t => {
  const workflow = {
    id: 7,
    typeName: "sample",
    typeVersion: 1,
    state: "running",
    workflowState: {
      first: {
        state: "retry",
        createdAt: Math.floor(Date.now() / 1000),
        updateDate: 1,
        payload: { attempt: 1 }
      }
    }
  };
  const calls = [];
  const fetchImpl = withWorkflowDefinition(async (url, options) => {
      const path = new URL(url).pathname;
      calls.push({ path, method: options.method });
      if (path.startsWith("/workflowList/")) {
        return new Response(JSON.stringify([workflow]), { status: 200 });
      }
      if (path === "/workflow/tasks/7/first/running" && options.method === "PATCH") {
        workflow.workflowState.first.state = "running";
        workflow.workflowState.first.updateDate = Math.floor(Date.now() / 1000);
        return new Response(JSON.stringify(workflow), { status: 200 });
      }
      if (path === "/workflow/tasks/7/first/finished" && options.method === "PATCH") {
        workflow.workflowState.first.state = "finished";
        workflow.workflowState.first.payload = JSON.parse(options.body).payload;
        return new Response(JSON.stringify(workflow), { status: 200 });
      }
      if (path === "/workflow/state/7/finished") {
        workflow.state = "finished";
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected request ${options.method} ${path}`);
  });
  mockFetch(t, fetchImpl);
  const worker = new WorkflowWorker({
    apiUrl: "http://workflow.test",
    token: "test-token"
  });
  await worker.initializeFromApi("sample", 1);
  worker.assignMethod("first", workflowState => {
    assert.equal(workflowState.taskStates.first.state, "running");
    assert.deepEqual(workflowState.taskStates.first.payload, { attempt: 1 });
    return JSON.stringify({ state: "finished", payload: { attempt: 2 } });
  });
  await worker.run(1);

  assert.equal(workflow.workflowState.first.state, "finished");
  assert.deepEqual(workflow.workflowState.first.payload, { attempt: 2 });
  assert.equal(calls.some(call => call.method === "POST"), false);
});

test("decision conditionResult selects its branch and skips unselected tasks", async t => {
  const definition = `
    flowchart TD
    choose{Choose result} -->|approved| approve
    choose -->|rejected| reject
    approve --> END
    reject --> END
  `;
  const workflow = {
    id: 7,
    typeName: "sample",
    typeVersion: 1,
    state: "idle",
    workflowState: {}
  };
  const invocations = [];
  let worker;
  const fetchImpl = async (url, options) => {
    const path = new URL(url).pathname;
    if (path.startsWith("/workflowList/")) {
      return new Response(JSON.stringify(workflow.state === "finished" ? [] : [workflow]), { status: 200 });
    }
    if (path === "/workflow/state/7/running") {
      workflow.state = "running";
      return new Response(null, { status: 204 });
    }
    if (path === "/workflow/state/7/finished") {
      workflow.state = "finished";
      worker.stop();
      return new Response(null, { status: 204 });
    }
    const taskMatch = /^\/workflow\/tasks\/7\/([^/]+)(?:\/(running|finished|error|skipped))?$/.exec(path);
    if (!taskMatch) throw new Error(`Unexpected request ${options.method} ${path}`);
    const [, taskId, state] = taskMatch;
    if (options.method === "POST") {
      workflow.workflowState[taskId] = {
        state: "assigned",
        createdAt: Math.floor(Date.now() / 1000),
        updateDate: Math.floor(Date.now() / 1000),
        payload: {}
      };
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    if (state === "running") {
      workflow.workflowState[taskId].state = "running";
      workflow.workflowState[taskId].updateDate = Math.floor(Date.now() / 1000);
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    if (state === "finished") {
      const result = JSON.parse(options.body);
      if (taskId === "choose") assert.equal(result.conditionResult, "approved");
      workflow.workflowState[taskId].state = "finished";
      workflow.workflowState[taskId].payload = result.payload;
      if (result.conditionResult !== undefined) {
        workflow.workflowState[taskId].conditionResult = result.conditionResult;
      }
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    if (state === "skipped") {
      workflow.workflowState[taskId].state = "skipped";
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    throw new Error(`Unexpected request ${options.method} ${path}`);
  };

  mockFetch(t, withWorkflowDefinition(fetchImpl, definition));
  worker = new WorkflowWorker({
    apiUrl: "http://workflow.test",
    token: "test-token"
  });
  await worker.initializeFromApi("sample", 1);
  worker.assignMethod("choose", () => {
    invocations.push("choose");
    return JSON.stringify({ state: "finished", conditionResult: "approved" });
  });
  worker.assignMethod("approve", () => {
    invocations.push("approve");
    return JSON.stringify({ state: "finished" });
  });
  worker.assignMethod("reject", () => {
    invocations.push("reject");
    return JSON.stringify({ state: "finished" });
  });

  await worker.run();

  assert.deepEqual(invocations, ["choose", "approve"]);
  assert.equal(workflow.workflowState.choose.conditionResult, "approved");
  assert.equal(workflow.workflowState.approve.state, "finished");
  assert.equal(workflow.workflowState.reject.state, "skipped");
  assert.equal(workflow.state, "finished");
});

test("decision task results require a string conditionResult", async t => {
  const workflow = {
    id: 7,
    typeName: "sample",
    typeVersion: 1,
    state: "idle",
    workflowState: {}
  };
  let worker;
  const fetchImpl = withWorkflowDefinition(async (url, options) => {
    const path = new URL(url).pathname;
    if (path.startsWith("/workflowList/")) {
      return new Response(JSON.stringify(workflow.state === "error" ? [] : [workflow]), { status: 200 });
    }
    if (path === "/workflow/state/7/running") {
      workflow.state = "running";
      return new Response(null, { status: 204 });
    }
    if (path === "/workflow/state/7/error") {
      workflow.state = "error";
      worker.stop();
      return new Response(null, { status: 204 });
    }
    const match = /^\/workflow\/tasks\/7\/choose(?:\/(running|error))?$/.exec(path);
    if (!match) throw new Error(`Unexpected request ${options.method} ${path}`);
    if (options.method === "POST") {
      workflow.workflowState.choose = {
        state: "assigned",
        createdAt: Math.floor(Date.now() / 1000),
        payload: {}
      };
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    if (match[1] === "running") {
      workflow.workflowState.choose.state = "running";
      workflow.workflowState.choose.updateDate = Math.floor(Date.now() / 1000);
      return new Response(JSON.stringify(workflow), { status: 200 });
    }
    workflow.workflowState.choose.state = "error";
    workflow.workflowState.choose.payload = JSON.parse(options.body).payload;
    return new Response(JSON.stringify(workflow), { status: 200 });
  }, "flowchart TD\n  choose{Choose} --> END");
  mockFetch(t, fetchImpl);
  worker = new WorkflowWorker({ apiUrl: "http://workflow.test", token: "test-token" });
  await worker.initializeFromApi("sample", 1);
  worker.assignMethod("choose", () => JSON.stringify({ state: "finished" }));

  await worker.run();

  assert.equal(workflow.workflowState.choose.state, "error");
  assert.match(workflow.workflowState.choose.payload.errorMessage, /conditionResult/);
});

test("initializes a worker from the workflow-definition API", async t => {
  let requestedUrl;
  mockFetch(t, async (url, options) => {
    requestedUrl = new URL(url);
    assert.equal(options.headers.Authorization, "Bearer test-token");
    return new Response(JSON.stringify({
      typeName: "sample",
      typeVersion: 1,
      definition: "flowchart TD\n  first --> END"
    }), { status: 200 });
  });
  const worker = new WorkflowWorker({
    apiUrl: "http://workflow.test",
    token: "test-token"
  });

  await worker.initializeFromApi("sample", 1);
  assert.equal(requestedUrl.pathname, "/workflowDefinition/sample/1");
  assert.equal("initializeWithMermaid" in worker, false);
  assert.equal(worker.isComplete(), false);
  worker.assignMethod("first", () => JSON.stringify({ state: "finished" }));
  assert.equal(worker.isComplete(), true);
});

test("task method exceptions are persisted as task and workflow errors", async t => {
  const requests = [];
  const workflow = {
    id: 7,
    typeName: "sample",
    typeVersion: 1,
    state: "idle",
    workflowState: {}
  };
  const fetchImpl = withWorkflowDefinition(async (url, options) => {
      const path = new URL(url).pathname;
      requests.push({ path, options });
      if (path.startsWith("/workflowList/")) {
        return new Response(JSON.stringify([workflow]), { status: 200 });
      }
      if (path === "/workflow/tasks/7/first" && options.method === "POST") {
        workflow.workflowState.first = {
          state: "assigned",
          createdAt: Math.floor(Date.now() / 1000),
          updateDate: 1,
          payload: {}
        };
        return new Response(JSON.stringify(workflow), { status: 200 });
      }
      if (path === "/workflow/state/7/running") {
        workflow.state = "running";
        return new Response(null, { status: 204 });
      }
      if (path === "/workflow/tasks/7/first/running") {
        workflow.workflowState.first.state = "running";
        workflow.workflowState.first.updateDate = Math.floor(Date.now() / 1000);
        return new Response(JSON.stringify(workflow), { status: 200 });
      }
      if (path === "/workflow/tasks/7/first/error") {
        workflow.workflowState.first.state = "error";
        workflow.workflowState.first.payload = JSON.parse(options.body).payload;
        return new Response(JSON.stringify(workflow), { status: 200 });
      }
      if (path === "/workflow/state/7/error") {
        workflow.state = "error";
        return new Response(null, { status: 204 });
      }
      throw new Error(`Unexpected request ${options.method} ${path}`);
  });
  mockFetch(t, fetchImpl);
  const worker = new WorkflowWorker({
    apiUrl: "http://workflow.test",
    token: "test-token"
  });
  await worker.initializeFromApi("sample", 1);
  worker.assignMethod("first", () => {
    throw new Error("task failed");
  });

  await worker.run(1);

  const failedTaskRequest = requests.find(request => request.path === "/workflow/tasks/7/first/error");
  assert.ok(failedTaskRequest);
  assert.deepEqual(JSON.parse(failedTaskRequest.options.body), {
    payload: { errorMessage: "task failed" }
  });
  assert.equal(requests.at(-1).path, "/workflow/state/7/error");
});
