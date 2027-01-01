"use strict";

const MAX_PROCESSED_TASKS = 100;

const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, ".env") });

const { WorkflowWorker, MustRetryError } = require("../../../SDK/Nodejs/workflow-worker");
const setTimeout = require("node:timers/promises").setTimeout;

function completed(payload = {}, additionalParams = {}) {
  return JSON.stringify({ state: "finished", payload, ...additionalParams });
}

let retryCount = 0;

/**
 * @param {WorkflowWorker} worker
 */
async function assignMethods(worker) {
  worker.assignMethod("loadData", async workflowState => {
    console.log("loadData", workflowState);
    const order = {
      customer: "Example Customer",
      items: [{ sku: "BOOK-001", quantity: 2 }]
    };
    console.log(`Loaded example order for workflow ${workflowState.id}`);
    await setTimeout(2000);
    return completed({ order });
  });

  worker.assignMethod("logStart", async workflowState => {
    console.log("logStart", workflowState);
    console.log(`Started logging for workflow ${workflowState.id}`);
    await setTimeout(2000);
    return completed();
  });
  
  worker.assignMethod("createOrder", async workflowState => {
    console.log("createOrder", workflowState);
    const input = workflowState.taskStates.loadData.payload.order;
    const orderId = `SO-${workflowState.id}`;
    console.log(`Created order ${orderId} for ${input.customer}`);
    while(retryCount < 30) {
      console.log('Waiting for async order creation success');
      retryCount++;
      throw new MustRetryError(1);
    }
    // await setTimeout(2000);
    return completed({ orderId, order: input }, {filterValue2: orderId});
  });
  
  worker.assignMethod("determineDocType", async workflowState => {
    console.log("determineDocType", workflowState);
    const orderId = workflowState.taskStates.createOrder.payload.orderId;
    const docType = ['pdf','xml','txt'][Math.floor(Math.random() * 3)];
    console.log(`Selected ${docType} format for ${orderId}`);
    await setTimeout(2000);
    return completed({ documentType: docType }, { conditionResult: docType});
  });
  
  worker.assignMethod("createOrderPdf", async workflowState => {
    console.log("createOrderPdf", workflowState);
    const orderId = workflowState.taskStates.createOrder.payload.orderId;
    const pdfPath = `orders/${orderId}.pdf`;
    // throw new Error('failed to create pdf');
    console.log(`Generated example PDF reference ${pdfPath}`);
    await setTimeout(2000);
    return completed({ orderId, pdfPath });
  });
  
  worker.assignMethod("createOrderXml", async workflowState => {
    console.log("createOrderXml", workflowState);
    const orderId = workflowState.taskStates.createOrder.payload.orderId;
    const xmlPath = `orders/${orderId}.xml`;
    console.log(`Generated example XML reference ${xmlPath}`);
    await setTimeout(2000);
    return completed({ orderId, xmlPath });
  });
  
  worker.assignMethod("createOrderTxt", async workflowState => {
    console.log("createOrderTxt", workflowState);
    const orderId = workflowState.taskStates.createOrder.payload.orderId;
    const txtPath = `orders/${orderId}.txt`;
    console.log(`Generated example TXT reference ${txtPath}`);
    await setTimeout(2000);
    return completed({ orderId, txtPath });
  });
  
  worker.assignMethod("logFinished", async workflowState => {
    console.log("logFinished", workflowState);
    const orderId = workflowState.taskStates.createOrder.payload.orderId;
    const documentType = workflowState.taskStates.determineDocType.conditionResult;
    let documentPath;
    switch (documentType) {
      case "pdf":
        documentPath = workflowState.taskStates.createOrderPdf.payload.pdfPath;
        break;
      case "xml":
        documentPath = workflowState.taskStates.createOrderXml.payload.xmlPath;
        break;
      case "txt":
        documentPath = workflowState.taskStates.createOrderTxt.payload.txtPath;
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
}

async function main() {
  const worker = new WorkflowWorker({
    apiUrl: process.env.WORKFLOW_API_URL,
    token: process.env.BEARER_TOKEN,
    pollIntervalMs: Number(process.env.WORKFLOW_POLL_INTERVAL_MS)
  });
  await worker.initializeFromApi(process.env.WORKFLOW_TYPE_NAME, Number(process.env.WORKFLOW_TYPE_VERSION));
  await assignMethods(worker)
  process.once("SIGINT", () => worker.stop());
  process.once("SIGTERM", () => worker.stop());
  console.log(`Polling for ${process.env.WORKFLOW_TYPE_NAME} workflows`);
  await worker.run(MAX_PROCESSED_TASKS);
}

if (require.main === module) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = { assignMethods };
