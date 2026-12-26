"use strict";

const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, ".env") });

const { WorkflowWorker } = require("../../../SDK/Nodejs/workflow-worker");
const setTimeout = require("node:timers/promises").setTimeout;

/**
 * @param {string} workflowStateJson
 */
function readWorkflow(workflowStateJson) {
  return JSON.parse(workflowStateJson);
}

function completed(payload = {}, additionalParams = {}) {
  return JSON.stringify({ state: "finished", payload, ...additionalParams });
}

async function createWorker(config = {}) {
  const typeName = config.typeName || process.env.WORKFLOW_TYPE_NAME;
  const typeVersion = Number(config.typeVersion ?? process.env.WORKFLOW_TYPE_VERSION);
  const worker = new WorkflowWorker({
    apiUrl: config.apiUrl || process.env.WORKFLOW_API_URL,
    token: config.token || process.env.BEARER_TOKEN,
    pollIntervalMs: Number(config.pollIntervalMs ?? process.env.WORKFLOW_POLL_INTERVAL_MS),
    maxEntries: Number(config.maxEntries ?? process.env.WORKFLOW_MAX_ENTRIES),
    fetchImpl: config.fetchImpl
  });

  await worker.initializeFromApi(typeName, typeVersion);
  // worker.setOneShot(true);
  worker.assignMethod("loadData", async (/** @type {any} */ workflowStateJson) => {
    console.log("loadData", workflowStateJson);
    const workflow = readWorkflow(workflowStateJson);
    const order = {
      customer: "Example Customer",
      items: [{ sku: "BOOK-001", quantity: 2 }]
    };
    console.log(`Loaded example order for workflow ${workflow.id}`);
    await setTimeout(2000);
    return completed({ order });
  });
  worker.assignMethod("logStart", async (/** @type {any} */ workflowStateJson) => {
    console.log("logStart", workflowStateJson);
    const workflow = readWorkflow(workflowStateJson);
    console.log(`Started logging for workflow ${workflow.id}`);
    await setTimeout(2000);
    return completed();
  });
  worker.assignMethod("createOrder", async (/** @type {any} */ workflowStateJson) => {
    console.log("createOrder", workflowStateJson);
    const workflow = readWorkflow(workflowStateJson);
    const input = workflow.workflowState.loadData.payload.order;
    const orderId = `SO-${workflow.id}`;
    console.log(`Created order ${orderId} for ${input.customer}`);
    await setTimeout(2000);
    return completed({ orderId, order: input }, {filterValue2: orderId});
  });
  worker.assignMethod("determineDocType", async (/** @type {any} */ workflowStateJson) => {
    console.log("determineDocType", workflowStateJson);
    const workflow = readWorkflow(workflowStateJson);
    const orderId = workflow.workflowState.createOrder.payload.orderId;
    const docType = ['pdf','xml','txt'][Math.floor(Math.random() * 3)];
    console.log(`Selected ${docType} format for ${orderId}`);
    await setTimeout(2000);
    return completed({ documentType: docType }, { conditionResult: docType});
  });
  worker.assignMethod("createOrderPdf", async (/** @type {any} */ workflowStateJson) => {
    console.log("createOrderPdf", workflowStateJson);
    const workflow = readWorkflow(workflowStateJson);
    const orderId = workflow.workflowState.createOrder.payload.orderId;
    const pdfPath = `orders/${orderId}.pdf`;
    // throw new Error('failed to create pdf');
    console.log(`Generated example PDF reference ${pdfPath}`);
    await setTimeout(2000);
    return completed({ orderId, pdfPath });
  });
  worker.assignMethod("createOrderXml", async (/** @type {any} */ workflowStateJson) => {
    console.log("createOrderXml", workflowStateJson);
    const workflow = readWorkflow(workflowStateJson);
    const orderId = workflow.workflowState.createOrder.payload.orderId;
    const xmlPath = `orders/${orderId}.xml`;
    console.log(`Generated example XML reference ${xmlPath}`);
    await setTimeout(2000);
    return completed({ orderId, xmlPath });
  });
  worker.assignMethod("createOrderTxt", async (/** @type {any} */ workflowStateJson) => {
    console.log("createOrderTxt", workflowStateJson);
    const workflow = readWorkflow(workflowStateJson);
    const orderId = workflow.workflowState.createOrder.payload.orderId;
    const txtPath = `orders/${orderId}.txt`;
    console.log(`Generated example TXT reference ${txtPath}`);
    await setTimeout(2000);
    return completed({ orderId, txtPath });
  });
  worker.assignMethod("logFinished", async (/** @type {any} */ workflowStateJson) => {
    console.log("logFinished", workflowStateJson);
    const workflow = readWorkflow(workflowStateJson);
    const orderId = workflow.workflowState.createOrder.payload.orderId;
    const documentType = workflow.workflowState.determineDocType.conditionResult;
    let documentPath;
    switch (documentType) {
      case "pdf":
        documentPath = workflow.workflowState.createOrderPdf.payload.pdfPath;
        break;
      case "xml":
        documentPath = workflow.workflowState.createOrderXml.payload.xmlPath;
        break;
      case "txt":
        documentPath = workflow.workflowState.createOrderTxt.payload.txtPath;
        break;
      default:
        throw new Error(`Unsupported document type: ${documentType}`);
    }
    console.log(`Finished ${orderId}; ${documentType.toUpperCase()} reference: ${documentPath}`);
    await setTimeout(2000);
    return completed({ orderId, documentType, documentPath, logged: true });
  });

  if (!worker.isComplete()) {
    throw new Error("The simpleOrder workflow is missing task method assignments");
  }
  return worker;
}

async function main() {
  const worker = await createWorker();
  const controller = new AbortController();
  process.once("SIGINT", () => controller.abort());
  process.once("SIGTERM", () => controller.abort());
  console.log(`Polling for ${process.env.WORKFLOW_TYPE_NAME} workflows`);
  await worker.run({ signal: controller.signal });
}

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { createWorker };
