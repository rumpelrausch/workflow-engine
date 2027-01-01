"use strict";

const { parseMermaidFlowchart } = require("./mermaid-flowchart");

class WorkflowApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "WorkflowApiError";
    this.status = status;
  }
}

class MustRetryError extends Error {
  constructor(retryAfterSeconds, message = "Task must retry") {
    super(message);
    if (!Number.isSafeInteger(retryAfterSeconds) || retryAfterSeconds < 0) {
      throw new TypeError("retryAfterSeconds must be a non-negative safe integer");
    }
    this.name = "MustRetryError";
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

class WorkflowWorker {
  static #DEFAULT_POLL_INTERVAL_MS = 1000;
  static #DEFAULT_MAX_RUNNING_TASK_SECONDS = 600;

  constructor({
    apiUrl,
    token,
    pollIntervalMs = WorkflowWorker.#DEFAULT_POLL_INTERVAL_MS
  }) {
    if (typeof apiUrl !== "string" || !apiUrl.trim()) throw new TypeError("apiUrl is required");
    if (typeof token !== "string" || !token) throw new TypeError("token is required");
    if (!Number.isInteger(pollIntervalMs) || pollIntervalMs < 1) {
      throw new TypeError("pollIntervalMs must be a positive integer");
    }
    if (typeof globalThis.fetch !== "function") throw new TypeError("A global fetch implementation is required");

    this.apiUrl = apiUrl.replace(/\/+$/, "");
    this.token = token;
    this.pollIntervalMs = pollIntervalMs;
    this.fetch = globalThis.fetch;
    this.onError = error => console.error(error);
    this.typeName = null;
    this.typeVersion = null;
    this.flowchart = null;
    this.methods = new Map();
    this.stopped = false;
    this.running = false;
    this.abortController = null;
    this.processedTasks = 0;
    this.taskMethodInvocations = 0;
  }

  async initializeFromApi(typeName, typeVersion) {
    this.#validateWorkflowType(typeName, typeVersion);
    const definition = await this.#request(
      `/workflowDefinition/${encodeURIComponent(typeName)}/${encodeURIComponent(typeVersion)}`
    );
    if (!definition || typeof definition.definition !== "string") {
      throw new Error("Workflow definition API response has no Mermaid definition string");
    }
    const flowchart = parseMermaidFlowchart(definition.definition);
    this.typeName = typeName;
    this.typeVersion = typeVersion;
    this.flowchart = flowchart;
    this.methods.clear();
    return this;
  }

  #validateWorkflowType(typeName, typeVersion) {
    if (typeof typeName !== "string" || !typeName) throw new TypeError("typeName must be a non-empty string");
    if (!Number.isInteger(typeVersion)) throw new TypeError("typeVersion must be an integer");
  }

  /**
   * @param {string} taskId
   * @param {(workflowState: {
   *   id: number,
   *   typeName: string,
   *   typeVersion: number,
   *   createDate: number,
   *   updateDate: number,
   *   state: "idle" | "running" | "finished" | "error",
   *   filterValue1?: string | null,
   *   filterValue2?: string | null,
   *   filterValue3?: string | null,
   *   filterValue4?: string | null,
   *   payload: Record<string, unknown>,
   *   taskStates: Record<string, {
   *     state: "assigned" | "running" | "finished" | "error" | "retry" | "skipped" | "waiting",
   *     createdAt: number,
   *     updateDate: number,
   *     retryAfterSeconds?: number,
   *     payload: Record<string, unknown>,
   *     conditionResult?: string
   *   }>
   * }) => string | Promise<string>} method
   * @param {number} maxRunningSeconds
   */
  assignMethod(taskId, method, maxRunningSeconds = WorkflowWorker.#DEFAULT_MAX_RUNNING_TASK_SECONDS) {
    if (!this.flowchart) {
      throw new Error("Initialize a workflow before assigning methods; await initializeFromApi() when loading from the API");
    }
    if (taskId === "END" || !this.flowchart.tasks.some(task => task.id === taskId)) {
      throw new Error(`Unknown workflow task "${taskId}"`);
    }
    if (typeof method !== "function") throw new TypeError("Task method must be a function");
    if (!Number.isInteger(maxRunningSeconds) || maxRunningSeconds < 0) {
      throw new TypeError("maxRunningSeconds must be a non-negative integer");
    }
    this.methods.set(taskId, { method, maxRunningSeconds });
    return this;
  }

  isComplete() {
    return Boolean(this.flowchart) && this.flowchart.tasks.every(task => this.methods.has(task.id));
  }

  stop() {
    this.stopped = true;
    this.abortController?.abort();
  }

  async run(maxLoops) {
    if (maxLoops !== undefined && (!Number.isInteger(maxLoops) || maxLoops < 0)) {
      throw new TypeError("maxLoops must be a non-negative integer");
    }
    if (!this.flowchart) throw new Error("Initialize a workflow before running");
    if (!this.isComplete()) {
      const missing = this.flowchart.tasks
        .filter(task => !this.methods.has(task.id))
        .map(task => task.id);
      throw new Error(`Assign a method to every workflow task; missing: ${missing.join(", ")}`);
    }
    if (this.running) throw new Error("This worker is already running");

    this.stopped = false;
    this.running = true;
    this.abortController = new AbortController();
    const invocationsAtStart = this.taskMethodInvocations;
    try {
      while (
        !this.stopped &&
        !this.abortController.signal.aborted &&
        (maxLoops === undefined || this.taskMethodInvocations - invocationsAtStart < maxLoops)
      ) {
        let didWork = false;
        try {
          didWork = await this.#runCycle();
        } catch (error) {
          this.onError(error);
        }
        if (!didWork && !this.stopped && !this.abortController.signal.aborted) {
          await this.#sleep(this.abortController.signal);
        }
      }
    } finally {
      this.running = false;
      this.abortController = null;
    }
  }

  async #runCycle() {
    const escapedTypeName = this.typeName.replace(/'/g, "''");
    const filter = encodeURIComponent(
      `typeName eq '${escapedTypeName}' and typeVersion eq ${this.typeVersion} and (state eq 'idle' or state eq 'running')`
    );
    const url = `/workflowList/maxEntries/100?%24filter=${filter}`;
    const workflows = await this.#request(url);
    if (!Array.isArray(workflows)) throw new Error("Workflow list API response must be an array");

    workflows.sort((left, right) =>
      Number(right.state === "running") - Number(left.state === "running")
    );

    for (const workflow of workflows) {
      const taskStates = workflow.workflowState || {};
      for (const task of this.flowchart.tasks) {
        const taskState = taskStates[task.id];
        if (taskState?.state !== "running") continue;
        const timeoutMessage = this.#taskTimeoutMessage(task.id, taskState);
        if (timeoutMessage) {
          await this.#request(
            `/workflow/tasks/${encodeURIComponent(workflow.id)}/${encodeURIComponent(task.id)}/error`,
            { method: "PATCH", body: { payload: { errorMessage: timeoutMessage } } }
          );
          await this.#request(`/workflow/state/${encodeURIComponent(workflow.id)}/error`, { method: "PATCH" });
          return true;
        }
      }
      if (this.flowchart.tasks.some(task => taskStates[task.id]?.state === "error")) {
        await this.#request(`/workflow/state/${encodeURIComponent(workflow.id)}/error`, { method: "PATCH" });
        return true;
      }

      if (this.flowchart.tasks.every(task =>
        ["finished", "skipped"].includes(taskStates[task.id]?.state)
      ) && this.#taskAvailability("END", taskStates) === "ready") {
        await this.#request(`/workflow/state/${encodeURIComponent(workflow.id)}/finished`, { method: "PATCH" });
        return true;
      }

      for (const task of this.flowchart.tasks) {
        const taskState = taskStates[task.id];
        const isRetry = taskState?.state === "retry";
        const isAssigned = taskState?.state === "assigned";
        const isWaitingReady = taskState?.state === "waiting" && this.#isWaitingReady(taskState);
        if (taskState && !isRetry && !isAssigned && !isWaitingReady) continue;

        const availability = this.#taskAvailability(task.id, taskStates);
        if (availability === "blocked") continue;
        if (availability === "skipped") {
          if (!taskState) {
            try {
              await this.#request(
                `/workflow/tasks/${encodeURIComponent(workflow.id)}/${encodeURIComponent(task.id)}`,
                { method: "POST", body: { payload: task.payload } }
              );
            } catch (error) {
              if (error instanceof WorkflowApiError && error.status === 409) continue;
              throw error;
            }
          }
          await this.#request(
            `/workflow/tasks/${encodeURIComponent(workflow.id)}/${encodeURIComponent(task.id)}/skipped`,
            { method: "PATCH", body: {} }
          );
          return true;
        }

        let created = workflow;
        if (!isRetry && !isAssigned && !isWaitingReady) {
          try {
            created = await this.#request(
              `/workflow/tasks/${encodeURIComponent(workflow.id)}/${encodeURIComponent(task.id)}`,
              { method: "POST", body: { payload: task.payload } }
            );
          } catch (error) {
            if (error instanceof WorkflowApiError && error.status === 409) continue;
            throw error;
          }
        }

        if (workflow.state === "idle") {
          await this.#request(`/workflow/state/${encodeURIComponent(workflow.id)}/running`, { method: "PATCH" });
        }
        const runningWorkflow = await this.#request(
          `/workflow/tasks/${encodeURIComponent(workflow.id)}/${encodeURIComponent(task.id)}/running`,
          { method: "PATCH", body: {} }
        );
        await this.#executeTask(workflow.id, task, runningWorkflow || created);
        return true;
      }
    }
    return false;
  }

  #taskAvailability(taskId, taskStates) {
    const incomingEdges = this.flowchart.incomingEdges.get(taskId) || [];
    let activePredecessors = 0;
    for (const edge of incomingEdges) {
      const predecessor = taskStates[edge.from];
      if (predecessor?.state === "skipped") continue;
      if (predecessor?.state !== "finished") return "blocked";
      const sourceNode = this.flowchart.nodes.find(node => node.id === edge.from);
      if (sourceNode?.isDecision && edge.label !== null &&
          predecessor.conditionResult !== edge.label) continue;
      activePredecessors++;
    }
    return incomingEdges.length === 0 || activePredecessors > 0 ? "ready" : "skipped";
  }

  #isWaitingReady(taskState) {
    if (!Number.isSafeInteger(taskState.updateDate) ||
        !Number.isSafeInteger(taskState.retryAfterSeconds) ||
        taskState.retryAfterSeconds < 0) {
      throw new Error("Waiting task has an invalid updateDate or retryAfterSeconds");
    }
    return Math.floor(Date.now() / 1000) - taskState.updateDate >= taskState.retryAfterSeconds;
  }

  async #executeTask(workflowId, task, workflow) {
    const assignment = this.methods.get(task.id);
    const runningTaskState = workflow.workflowState?.[task.id];
    let result;
    try {
      if (!Number.isInteger(runningTaskState?.createdAt)) {
        throw new Error(`Running task "${task.id}" has no valid createdAt`);
      }
      this.taskMethodInvocations++;
      const { workflowState: taskStates = {}, ...workflowStateForMethod } = workflow;
      workflowStateForMethod.taskStates = taskStates;
      const returned = await assignment.method(workflowStateForMethod);
      const timeoutMessage = this.#taskTimeoutMessage(task.id, runningTaskState);
      if (timeoutMessage) throw new Error(timeoutMessage);
      if (typeof returned !== "string") throw new TypeError("Task methods must return a JSON string");
      result = JSON.parse(returned);
      if (!result || !["finished", "error"].includes(result.state)) {
        throw new Error('Task result must include state "finished" or "error"');
      }
      if (Object.prototype.hasOwnProperty.call(result, "conditionResult") &&
          typeof result.conditionResult !== "string") {
        throw new Error("conditionResult must be a string");
      }
      if (task.isDecision && result.state === "finished" &&
          typeof result.conditionResult !== "string") {
        throw new Error("Decision tasks must return a string conditionResult");
      }
      if (task.isDecision && result.state === "finished") {
        const outgoingEdges = this.flowchart.edges.filter(edge => edge.from === task.id);
        const labeledEdges = outgoingEdges.filter(edge => edge.label !== null);
        if (labeledEdges.length > 0 &&
            !labeledEdges.some(edge => edge.label === result.conditionResult) &&
            !outgoingEdges.some(edge => edge.label === null)) {
          throw new Error(`conditionResult "${result.conditionResult}" does not match an outgoing decision label`);
        }
      }
      if (!Object.prototype.hasOwnProperty.call(result, "payload")) result.payload = {};
      JSON.stringify(result.payload);
      for (const name of ["filterValue1", "filterValue2", "filterValue3", "filterValue4"]) {
        if (Object.prototype.hasOwnProperty.call(result, name) &&
            result[name] !== null &&
            (typeof result[name] !== "string" || result[name].length > 255)) {
          throw new Error(`${name} must be a string of at most 255 characters or null`);
        }
      }
    } catch (error) {
      const timeoutMessage = Number.isInteger(runningTaskState?.createdAt)
        ? this.#taskTimeoutMessage(task.id, runningTaskState)
        : null;
      if (timeoutMessage) {
        result = { state: "error", payload: { errorMessage: timeoutMessage } };
      } else if (error instanceof MustRetryError &&
          Number.isSafeInteger(error.retryAfterSeconds) &&
          error.retryAfterSeconds >= 0) {
        result = { state: "waiting", retryAfterSeconds: error.retryAfterSeconds };
      } else {
        result = {
          state: "error",
          payload: { errorMessage: String(error?.message || error) }
        };
      }
    }

    if (result.state === "waiting") {
      await this.#request(
        `/workflow/tasks/${encodeURIComponent(workflowId)}/${encodeURIComponent(task.id)}/waiting`,
        { method: "PATCH", body: { retryAfterSeconds: result.retryAfterSeconds } }
      );
      this.processedTasks++;
      return;
    }

    const taskResultBody = { payload: result.payload };
    if (Object.prototype.hasOwnProperty.call(result, "conditionResult")) {
      taskResultBody.conditionResult = result.conditionResult;
    }
    for (const name of ["filterValue1", "filterValue2", "filterValue3", "filterValue4"]) {
      if (Object.prototype.hasOwnProperty.call(result, name)) taskResultBody[name] = result[name];
    }
    const taskResultWorkflow = await this.#request(
      `/workflow/tasks/${encodeURIComponent(workflowId)}/${encodeURIComponent(task.id)}/${result.state}`,
      { method: "PATCH", body: taskResultBody }
    );
    this.processedTasks++;
    if (result.state === "error") {
      await this.#request(`/workflow/state/${encodeURIComponent(workflowId)}/error`, { method: "PATCH" });
      return;
    }

    const taskStates = taskResultWorkflow?.workflowState || {};
    if (this.flowchart.tasks.every(candidate =>
      ["finished", "skipped"].includes(taskStates[candidate.id]?.state)
    ) && this.#taskAvailability("END", taskStates) === "ready") {
      await this.#request(`/workflow/state/${encodeURIComponent(workflowId)}/finished`, { method: "PATCH" });
    }
  }

  #taskTimeoutMessage(taskId, taskState) {
    if (!Number.isInteger(taskState?.createdAt)) {
      throw new Error(`Running task "${taskId}" has no valid createdAt`);
    }
    const maxRunningSeconds = this.methods.get(taskId).maxRunningSeconds;
    return Math.floor(Date.now() / 1000) - taskState.createdAt > maxRunningSeconds
      ? `Task exceeded max. run time (${maxRunningSeconds} seconds).`
      : null;
  }

  async #request(path, { method = "GET", body } = {}) {
    const headers = { Authorization: `Bearer ${this.token}` };
    const options = { method, headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    const response = await this.fetch(`${this.apiUrl}${path}`, options);
    const text = await response.text();
    let payload = null;
    if (text) {
      try { payload = JSON.parse(text); }
      catch { throw new Error(`Workflow API returned invalid JSON (${response.status})`); }
    }
    if (!response.ok) {
      throw new WorkflowApiError(
        response.status,
        payload?.error || `Workflow API request failed with HTTP ${response.status}`
      );
    }
    return payload;
  }

  #sleep(signal) {
    return new Promise(resolve => {
      const finish = () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", finish);
        resolve();
      };
      const timer = setTimeout(finish, this.pollIntervalMs);
      signal?.addEventListener("abort", finish, { once: true });
    });
  }
}

module.exports = { WorkflowWorker, WorkflowApiError, MustRetryError };
