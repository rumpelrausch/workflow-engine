"use strict";

const { parseMermaidFlowchart } = require("./mermaid-flowchart");

/**
 * @typedef {{ id: string; payload: object; isDecision: boolean; }} WorkflowTask
 * @typedef {{ from: string; to: string; label: string | null; }} WorkflowEdge
 * @typedef {{
 *   tasks: WorkflowTask[];
 *   nodes: WorkflowTask[];
 *   edges: WorkflowEdge[];
 *   incomingEdges: Map<string, WorkflowEdge[]>;
 * }} WorkflowGraph
 * @typedef {{
 *   state: string;
 *   createdAt?: number;
 *   updateDate?: number;
 *   retryAfterSeconds?: number;
 *   payload?: Record<string, unknown>;
 *   conditionResult?: string;
 * }} WorkflowTaskState
 * @typedef {{
 *   id: number | string;
 *   state: string;
 *   workflowState?: Record<string, WorkflowTaskState>;
 *   [key: string]: unknown;
 * }} WorkflowRecord
 * @typedef {{
 *   taskStates: Record<string, WorkflowTaskState>;
 *   [key: string]: unknown;
 * }} WorkflowStateForMethod
 * @typedef {(workflowState: WorkflowStateForMethod) => string | Promise<string>} TaskMethod
 * @typedef {{ method: TaskMethod; maxRunningSeconds: number; }} TaskAssignment
 * @typedef {{
 *   state: "finished" | "error" | "waiting";
 *   payload?: unknown;
 *   conditionResult?: unknown;
 *   retryAfterSeconds?: unknown;
 *   filterValue1?: unknown;
 *   filterValue2?: unknown;
 *   filterValue3?: unknown;
 *   filterValue4?: unknown;
 *   [key: string]: unknown;
 * }} WorkerTaskResult
 * @typedef {{ method?: string; body?: unknown; }} WorkflowRequestOptions
 */

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * @param {unknown} value
 * @returns {value is WorkflowTaskState}
 */
function isWorkflowTaskState(value) {
  return isRecord(value) && typeof value.state === "string";
}

/**
 * @param {unknown} value
 * @returns {value is WorkflowRecord}
 */
function isWorkflowRecord(value) {
  if (!isRecord(value) ||
      (typeof value.id !== "number" && typeof value.id !== "string") ||
      typeof value.state !== "string") return false;
  return value.workflowState == null ||
    (isRecord(value.workflowState) && Object.values(value.workflowState).every(isWorkflowTaskState));
}

/**
 * @param {unknown} value
 * @returns {value is WorkerTaskResult}
 */
function isWorkerTaskResult(value) {
  return isRecord(value) && (value.state === "finished" || value.state === "error");
}

class WorkflowApiError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message);
    this.name = "WorkflowApiError";
    this.status = status;
  }
}

class MustRetryError extends Error {
  /**
   * @param {number} retryAfterSeconds
   * @param {string} [message]
   */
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

  /**
   * @param {{ apiUrl: string; token: string; pollIntervalMs?: number; }} options
   */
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

    /** @type {string} */
    this.apiUrl = apiUrl.replace(/\/+$/, "");
    /** @type {string} */
    this.token = token;
    /** @type {number} */
    this.pollIntervalMs = pollIntervalMs;
    /** @type {typeof globalThis.fetch} */
    this.fetch = globalThis.fetch;
    /** @type {(error: unknown) => void} */
    this.onError = error => console.error(error);
    /** @type {string | null} */
    this.typeName = null;
    /** @type {number | null} */
    this.typeVersion = null;
    /** @type {WorkflowGraph | null} */
    this.flowchart = null;
    /** @type {Map<string, TaskAssignment>} */
    this.methods = new Map();
    /** @type {boolean} */
    this.stopped = false;
    /** @type {boolean} */
    this.running = false;
    /** @type {AbortController | null} */
    this.abortController = null;
    /** @type {number} */
    this.processedTasks = 0;
    /** @type {number} */
    this.taskMethodInvocations = 0;
  }

  /**
   * @param {string} typeName
   * @param {number} typeVersion
   */
  async initializeFromApi(typeName, typeVersion) {
    this.#validateWorkflowType(typeName, typeVersion);
    const definition = await this.#request(
      `/workflowDefinition/${encodeURIComponent(typeName)}/${encodeURIComponent(typeVersion)}`
    );
    if (!isRecord(definition) || typeof definition.definition !== "string") {
      throw new Error("Workflow definition API response has no Mermaid definition string");
    }
    const flowchart = parseMermaidFlowchart(definition.definition);
    this.typeName = typeName;
    this.typeVersion = typeVersion;
    this.flowchart = flowchart;
    this.methods.clear();
    return this;
  }

  /**
   * @param {string} typeName
   * @param {number} typeVersion
   */
  #validateWorkflowType(typeName, typeVersion) {
    if (typeof typeName !== "string" || !typeName) throw new TypeError("typeName must be a non-empty string");
    if (!Number.isInteger(typeVersion)) throw new TypeError("typeVersion must be an integer");
  }

  /**
   * @param {string} taskId
   * @param {TaskMethod} method
   * @param {number} maxRunningSeconds
   */
  assignMethod(taskId, method, maxRunningSeconds = WorkflowWorker.#DEFAULT_MAX_RUNNING_TASK_SECONDS) {
    const flowchart = this.flowchart;
    if (flowchart == null) {
      throw new Error("Initialize a workflow before assigning methods; await initializeFromApi() when loading from the API");
    }
    if (taskId === "END" || !flowchart.tasks.some(task => task.id === taskId)) {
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
    const flowchart = this.flowchart;
    return flowchart !== null && flowchart.tasks.every(task => this.methods.has(task.id));
  }

  stop() {
    this.stopped = true;
    this.abortController?.abort();
  }

  /**
   * @param {number} [maxLoops]
   */
  async run(maxLoops) {
    if (maxLoops !== undefined && (!Number.isInteger(maxLoops) || maxLoops < 0)) {
      throw new TypeError("maxLoops must be a non-negative integer");
    }
    const flowchart = this.flowchart;
    if (flowchart == null) throw new Error("Initialize a workflow before running");
    if (!this.isComplete()) {
      const missing = flowchart.tasks
        .filter(task => !this.methods.has(task.id))
        .map(task => task.id);
      throw new Error(`Assign a method to every workflow task; missing: ${missing.join(", ")}`);
    }
    if (this.running) throw new Error("This worker is already running");

    this.stopped = false;
    this.running = true;
    const abortController = new AbortController();
    this.abortController = abortController;
    const invocationsAtStart = this.taskMethodInvocations;
    try {
      while (
        !this.stopped &&
        !abortController.signal.aborted &&
        (maxLoops === undefined || this.taskMethodInvocations - invocationsAtStart < maxLoops)
      ) {
        let didWork = false;
        try {
          didWork = await this.#runCycle();
        } catch (error) {
          this.onError(error);
        }
        if (!didWork && !this.stopped && !abortController.signal.aborted) {
          await this.#sleep(abortController.signal);
        }
      }
    } finally {
      this.running = false;
      this.abortController = null;
    }
  }

  /** @returns {Promise<boolean>} */
  async #runCycle() {
    const typeName = this.typeName;
    const typeVersion = this.typeVersion;
    const flowchart = this.flowchart;
    if (typeName == null || typeVersion == null || flowchart == null) {
      throw new Error("Initialize a workflow before running");
    }
    const escapedTypeName = typeName.replace(/'/g, "''");
    const filter = encodeURIComponent(
      `typeName eq '${escapedTypeName}' and typeVersion eq ${typeVersion} and (state eq 'idle' or state eq 'running')`
    );
    const url = `/workflowList/maxEntries/100?%24filter=${filter}`;
    const workflows = await this.#request(url);
    if (!Array.isArray(workflows) || !workflows.every(isWorkflowRecord)) {
      throw new Error("Workflow list API response must be an array of workflow objects");
    }

    workflows.sort((left, right) =>
      Number(right.state === "running") - Number(left.state === "running")
    );

    for (const workflow of workflows) {
      const taskStates = workflow.workflowState || {};
      for (const task of flowchart.tasks) {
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
      if (flowchart.tasks.some(task => taskStates[task.id]?.state === "error")) {
        await this.#request(`/workflow/state/${encodeURIComponent(workflow.id)}/error`, { method: "PATCH" });
        return true;
      }

      if (flowchart.tasks.every(task =>
        ["finished", "skipped"].includes(taskStates[task.id]?.state)
      ) && this.#taskAvailability("END", taskStates) === "ready") {
        await this.#request(`/workflow/state/${encodeURIComponent(workflow.id)}/finished`, { method: "PATCH" });
        return true;
      }

      for (const task of flowchart.tasks) {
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
            const createdResult = await this.#request(
              `/workflow/tasks/${encodeURIComponent(workflow.id)}/${encodeURIComponent(task.id)}`,
              { method: "POST", body: { payload: task.payload } }
            );
            if (!isWorkflowRecord(createdResult)) {
              throw new Error("Task creation API response must be a workflow object");
            }
            created = createdResult;
          } catch (error) {
            if (error instanceof WorkflowApiError && error.status === 409) continue;
            throw error;
          }
        }

        if (workflow.state === "idle") {
          await this.#request(`/workflow/state/${encodeURIComponent(workflow.id)}/running`, { method: "PATCH" });
        }
        const runningResult = await this.#request(
          `/workflow/tasks/${encodeURIComponent(workflow.id)}/${encodeURIComponent(task.id)}/running`,
          { method: "PATCH", body: {} }
        );
        if (runningResult != null && !isWorkflowRecord(runningResult)) {
          throw new Error("Running task API response must be a workflow object");
        }
        const runningWorkflow = isWorkflowRecord(runningResult) ? runningResult : created;
        await this.#executeTask(workflow.id, task, runningWorkflow || created);
        return true;
      }
    }
    return false;
  }

  /**
   * @param {string} taskId
   * @param {Record<string, WorkflowTaskState>} taskStates
   * @returns {"blocked" | "ready" | "skipped"}
   */
  #taskAvailability(taskId, taskStates) {
    const flowchart = this.flowchart;
    if (flowchart == null) throw new Error("Initialize a workflow before checking task availability");
    const incomingEdges = flowchart.incomingEdges.get(taskId) || [];
    let activePredecessors = 0;
    for (const edge of incomingEdges) {
      const predecessor = taskStates[edge.from];
      if (predecessor?.state === "skipped") continue;
      if (predecessor?.state !== "finished") return "blocked";
      const sourceNode = flowchart.nodes.find(node => node.id === edge.from);
      if (sourceNode?.isDecision && edge.label !== null &&
          predecessor.conditionResult !== edge.label) continue;
      activePredecessors++;
    }
    return incomingEdges.length === 0 || activePredecessors > 0 ? "ready" : "skipped";
  }

  /**
   * @param {WorkflowTaskState | null | undefined} taskState
   * @returns {boolean}
   */
  #isWaitingReady(taskState) {
    if (taskState == null) throw new Error("Waiting task state is missing");
    const updateDate = taskState.updateDate;
    const retryAfterSeconds = taskState.retryAfterSeconds;
    if (typeof updateDate !== "number" || !Number.isSafeInteger(updateDate) ||
        typeof retryAfterSeconds !== "number" || !Number.isSafeInteger(retryAfterSeconds) ||
        retryAfterSeconds < 0) {
      throw new Error("Waiting task has an invalid updateDate or retryAfterSeconds");
    }
    return Math.floor(Date.now() / 1000) - updateDate >= retryAfterSeconds;
  }

  /**
   * @param {number | string} workflowId
   * @param {WorkflowTask} task
   * @param {WorkflowRecord} workflow
   */
  async #executeTask(workflowId, task, workflow) {
    const assignment = this.methods.get(task.id);
    if (assignment == null) throw new Error(`No method is assigned to workflow task "${task.id}"`);
    const flowchart = this.flowchart;
    if (flowchart == null) throw new Error("Initialize a workflow before executing tasks");
    const runningTaskState = workflow.workflowState?.[task.id];
    /** @type {WorkerTaskResult | null} */
    let result = null;
    try {
      if (!Number.isInteger(runningTaskState?.createdAt)) {
        throw new Error(`Running task "${task.id}" has no valid createdAt`);
      }
      this.taskMethodInvocations++;
      const { workflowState: taskStates = {}, ...workflowStateForMethod } = workflow;
      const methodWorkflowState = { ...workflowStateForMethod, taskStates };
      const returned = await assignment.method(methodWorkflowState);
      const timeoutMessage = this.#taskTimeoutMessage(task.id, runningTaskState);
      if (timeoutMessage) throw new Error(timeoutMessage);
      if (typeof returned !== "string") throw new TypeError("Task methods must return a JSON string");
      const parsedResult = JSON.parse(returned);
      if (!isWorkerTaskResult(parsedResult)) {
        throw new Error('Task result must include state "finished" or "error"');
      }
      const taskResult = parsedResult;
      result = taskResult;
      if (Object.prototype.hasOwnProperty.call(taskResult, "conditionResult") &&
          typeof taskResult.conditionResult !== "string") {
        throw new Error("conditionResult must be a string");
      }
      if (task.isDecision && taskResult.state === "finished" &&
          typeof taskResult.conditionResult !== "string") {
        throw new Error("Decision tasks must return a string conditionResult");
      }
      if (task.isDecision && taskResult.state === "finished") {
        const outgoingEdges = flowchart.edges.filter(edge => edge.from === task.id);
        const labeledEdges = outgoingEdges.filter(edge => edge.label !== null);
        if (labeledEdges.length > 0 &&
            !labeledEdges.some(edge => edge.label === taskResult.conditionResult) &&
            !outgoingEdges.some(edge => edge.label === null)) {
          throw new Error(`conditionResult "${taskResult.conditionResult}" does not match an outgoing decision label`);
        }
      }
      if (!Object.prototype.hasOwnProperty.call(taskResult, "payload")) taskResult.payload = {};
      JSON.stringify(taskResult.payload);
      for (const name of ["filterValue1", "filterValue2", "filterValue3", "filterValue4"]) {
        if (Object.prototype.hasOwnProperty.call(taskResult, name) &&
            taskResult[name] !== null &&
            (typeof taskResult[name] !== "string" || taskResult[name].length > 255)) {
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
          payload: { errorMessage: error instanceof Error ? error.message : String(error) }
        };
      }
    }

    if (result == null) throw new Error(`Task "${task.id}" did not produce a result`);
    if (result.state === "waiting") {
      const retryAfterSeconds = result.retryAfterSeconds;
      if (typeof retryAfterSeconds !== "number" || !Number.isSafeInteger(retryAfterSeconds) ||
          retryAfterSeconds < 0) {
        throw new Error("Waiting task result has an invalid retryAfterSeconds");
      }
      await this.#request(
        `/workflow/tasks/${encodeURIComponent(workflowId)}/${encodeURIComponent(task.id)}/waiting`,
        { method: "PATCH", body: { retryAfterSeconds } }
      );
      this.processedTasks++;
      return;
    }

    /** @type {Record<string, unknown>} */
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

    if (!isWorkflowRecord(taskResultWorkflow)) {
      throw new Error("Task result API response must be a workflow object");
    }
    const taskStates = taskResultWorkflow.workflowState || {};
    if (flowchart.tasks.every(candidate =>
      ["finished", "skipped"].includes(taskStates[candidate.id]?.state)
    ) && this.#taskAvailability("END", taskStates) === "ready") {
      await this.#request(`/workflow/state/${encodeURIComponent(workflowId)}/finished`, { method: "PATCH" });
    }
  }

  /**
   * @param {string} taskId
   * @param {WorkflowTaskState | null | undefined} taskState
   * @returns {string | null}
   */
  #taskTimeoutMessage(taskId, taskState) {
    const createdAt = taskState?.createdAt;
    if (typeof createdAt !== "number" || !Number.isInteger(createdAt)) {
      throw new Error(`Running task "${taskId}" has no valid createdAt`);
    }
    const assignment = this.methods.get(taskId);
    if (assignment == null) throw new Error(`No method is assigned to workflow task "${taskId}"`);
    const maxRunningSeconds = assignment.maxRunningSeconds;
    return Math.floor(Date.now() / 1000) - createdAt > maxRunningSeconds
      ? `Task exceeded max. run time (${maxRunningSeconds} seconds).`
      : null;
  }

  /**
   * @param {string} path
   * @param {WorkflowRequestOptions} [requestOptions]
   * @returns {Promise<unknown>}
   */
  async #request(path, { method = "GET", body } = {}) {
    /** @type {Record<string, string>} */
    const headers = { Authorization: `Bearer ${this.token}` };
    /** @type {RequestInit} */
    const options = { method, headers };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(body);
    }
    const response = await this.fetch(`${this.apiUrl}${path}`, options);
    if (response == null) throw new Error("Workflow API returned no response");
    const text = await response.text();
    /** @type {unknown} */
    let payload = null;
    if (text) {
      try { payload = JSON.parse(text); }
      catch { throw new Error(`Workflow API returned invalid JSON (${response.status})`); }
    }
    if (!response.ok) {
      const errorMessage = isRecord(payload) && typeof payload.error === "string"
        ? payload.error
        : `Workflow API request failed with HTTP ${response.status}`;
      throw new WorkflowApiError(
        response.status,
        errorMessage
      );
    }
    return payload;
  }

  /**
   * @param {AbortSignal | null} signal
   * @returns {Promise<void>}
   */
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
