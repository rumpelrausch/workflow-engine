"use strict";

const EDGE_OPERATORS = ["-.->", "==>", "-->", "---"];

/**
 * @typedef {{ id: string; payload: object; isDecision: boolean; }} WorkflowNode
 * @typedef {WorkflowNode & { hasShape: boolean; }} MermaidNode
 * @typedef {{ from: string; to: string; label: string | null; }} MermaidEdge
 * @typedef {{
 *   nodes: WorkflowNode[];
 *   tasks: WorkflowNode[];
 *   edges: MermaidEdge[];
 *   predecessors: Map<string, string[]>;
 *   incomingEdges: Map<string, MermaidEdge[]>;
 * }} ParsedFlowchart
 */

/**
 * @param {string} source
 * @param {number} lineNumber
 * @returns {MermaidNode}
 */
function parseNode(source, lineNumber) {
  const match = /^([A-Za-z0-9_][A-Za-z0-9_-]*)(.*)$/.exec(source.trim());
  if (!match) throw new Error(`Invalid node declaration on line ${lineNumber}`);

  const id = match[1];
  const rest = match[2].trim();
  if (!rest) return { id, payload: {}, isDecision: false, hasShape: false };

  const specialShape =
    (rest.startsWith("((") && rest.endsWith("))")) ||
    (rest.startsWith("{{") && rest.endsWith("}}")) ||
    ((rest.startsWith("([") && rest.endsWith("])")) ||
      (rest.startsWith("[(") && rest.endsWith(")]"))) ||
    ((rest.startsWith("[/") && rest.endsWith("/]")) ||
      (rest.startsWith("[\\") && rest.endsWith("\\]"))) ||
    (rest.startsWith(">") && rest.endsWith("]"));
  /** @type {Record<string, string>} */
  const wrappers = { "[": "]", "(": ")", "{": "}" };
  const close = wrappers[rest[0]];
  const simpleShape = close && rest.endsWith(close);
  if (!specialShape && !simpleShape) {
    throw new Error(`Unsupported Mermaid node shape on line ${lineNumber}`);
  }
  const isDecision = !specialShape && rest[0] === "{";
  return { id, payload: {}, isDecision, hasShape: true };
}

/**
 * @param {string} line
 * @param {number} lineNumber
 * @returns {[string, string, string | null] | null}
 */
function splitEdge(line, lineNumber) {
  const stack = [];
  /** @type {Record<string, string>} */
  const openers = { "[": "]", "(": ")", "{": "}" };
  let quote = null;
  /** @type {{ start: number; end: number; } | null} */
  let found = null;

  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (quote) {
      if (char === "\\") i++;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === "\"") {
      quote = char;
      continue;
    }
    if (openers[char]) {
      stack.push(openers[char]);
      continue;
    }
    if (stack.length && char === stack[stack.length - 1]) {
      stack.pop();
      continue;
    }
    if (stack.length) continue;

    const operator = EDGE_OPERATORS.find(candidate => line.startsWith(candidate, i));
    if (operator) {
      if (found) throw new Error(`Use one Mermaid edge per line (line ${lineNumber})`);
      found = { start: i, end: i + operator.length };
      i += operator.length - 1;
    }
  }

  if (!found) return null;
  const left = line.slice(0, found.start).trim();
  let right = line.slice(found.end).trim();
  let label = null;
  if (right.startsWith("|")) {
    const labelEnd = right.indexOf("|", 1);
    if (labelEnd < 0) throw new Error(`Unterminated edge label on line ${lineNumber}`);
    label = right.slice(1, labelEnd).trim();
    right = right.slice(labelEnd + 1).trim();
  }
  if (!left || !right) throw new Error(`Missing node at edge on line ${lineNumber}`);
  return [left, right, label];
}

/**
 * @param {string} text
 * @returns {ParsedFlowchart}
 */
function parseMermaidFlowchart(text) {
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("Workflow definition must be non-empty Mermaid flowchart text");
  }

  const lines = text.split(/\r?\n/);
  const firstContentLine = lines.findIndex(line => line.trim() !== "");
  if (firstContentLine >= 0 && lines[firstContentLine].trim() === "---") {
    const frontmatterEnd = lines.findIndex(
      (line, index) => index > firstContentLine && line.trim() === "---"
    );
    if (frontmatterEnd < 0) {
      throw new Error("Mermaid frontmatter is missing its closing '---'");
    }
    lines.splice(0, frontmatterEnd + 1);
  }
  /** @type {Map<string, MermaidNode>} */
  const nodesById = new Map();
  /** @type {MermaidEdge[]} */
  const edges = [];
  /** @type {Map<string, MermaidEdge[]>} */
  const incomingEdges = new Map();
  let headerSeen = false;

  /**
   * @param {string} source
   * @param {number} lineNumber
   * @returns {string}
   */
  const registerNode = (source, lineNumber) => {
    const node = parseNode(source, lineNumber);
    const existing = nodesById.get(node.id);
    if (!existing) {
      nodesById.set(node.id, node);
      incomingEdges.set(node.id, []);
    } else if (node.hasShape) {
      existing.isDecision = node.isDecision;
      existing.hasShape = true;
    }
    return node.id;
  };

  for (let index = 0; index < lines.length; index++) {
    let line = lines[index].trim().replace(/;\s*$/, "");
    if (!line || line.startsWith("%%")) continue;
    if (!headerSeen) {
      if (!/^(?:flowchart|graph)\s+(?:TB|TD|BT|RL|LR)$/i.test(line)) {
        throw new Error("Mermaid definition must start with 'flowchart' or 'graph' and a direction");
      }
      headerSeen = true;
      continue;
    }

    const lineNumber = index + 1;
    const edge = splitEdge(line, lineNumber);
    if (edge) {
      const [source, target, label] = edge;
      const from = registerNode(source, lineNumber);
      const to = registerNode(target, lineNumber);
      const parsedEdge = { from, to, label };
      edges.push(parsedEdge);
      const targetEdges = incomingEdges.get(to);
      if (targetEdges == null) throw new Error(`Missing incoming-edge list for node "${to}"`);
      targetEdges.push(parsedEdge);
    } else {
      registerNode(line, lineNumber);
    }
  }

  if (!headerSeen) throw new Error("Mermaid definition is missing a flowchart header");
  if (!nodesById.has("END")) throw new Error('Workflow definition must contain a node named "END"');
  const labeledNonDecision = edges.find(edge =>
    edge.label !== null && !nodesById.get(edge.from)?.isDecision
  );
  if (labeledNonDecision) {
    throw new Error(`Labeled edges are only allowed from decision nodes ("${labeledNonDecision.from}")`);
  }

  const ids = [...nodesById.keys()];
  /** @type {Map<string, string[]>} */
  const predecessors = new Map(ids.map(id => [id, []]));
  /** @type {Map<string, string[]>} */
  const successors = new Map(ids.map(id => [id, []]));
  for (const { from, to } of edges) {
    const targetPredecessors = predecessors.get(to);
    const sourceSuccessors = successors.get(from);
    if (targetPredecessors == null || sourceSuccessors == null) {
      throw new Error("Workflow graph contains an edge for an unknown node");
    }
    targetPredecessors.push(from);
    sourceSuccessors.push(to);
  }
  const endSuccessors = successors.get("END");
  if (endSuccessors == null) throw new Error('The "END" node is missing from the workflow graph');
  if (endSuccessors.length) throw new Error('The "END" node cannot have outgoing edges');

  const indegree = new Map(ids.map(id => {
    const nodePredecessors = predecessors.get(id);
    if (nodePredecessors == null) throw new Error(`Missing predecessor list for node "${id}"`);
    return [id, nodePredecessors.length];
  }));
  const queue = ids.filter(id => indegree.get(id) === 0);
  const topologicalOrder = [];
  while (queue.length) {
    const id = queue.shift();
    if (id == null) break;
    topologicalOrder.push(id);
    const nextNodes = successors.get(id);
    if (nextNodes == null) throw new Error(`Missing successor list for node "${id}"`);
    for (const next of nextNodes) {
      const degree = indegree.get(next);
      if (degree == null) throw new Error(`Missing indegree for node "${next}"`);
      indegree.set(next, degree - 1);
      if (degree - 1 === 0) queue.push(next);
    }
  }
  if (topologicalOrder.length !== ids.length) throw new Error("Workflow Mermaid graph must not contain cycles");

  const reachesEnd = new Set(["END"]);
  const reverseQueue = ["END"];
  while (reverseQueue.length) {
    const current = reverseQueue.shift();
    if (current == null) break;
    const previousNodes = predecessors.get(current);
    if (previousNodes == null) throw new Error(`Missing predecessor list for node "${current}"`);
    for (const previous of previousNodes) {
      if (!reachesEnd.has(previous)) {
        reachesEnd.add(previous);
        reverseQueue.push(previous);
      }
    }
  }
  const missingEndPath = ids.find(id => !reachesEnd.has(id));
  if (missingEndPath) throw new Error(`Mermaid node "${missingEndPath}" has no path to END`);

  const nodes = topologicalOrder.map(id => {
    const node = nodesById.get(id);
    if (node == null) throw new Error(`Missing parsed definition for node "${id}"`);
    return { id, payload: node.payload, isDecision: node.isDecision };
  });
  return {
    nodes,
    tasks: nodes.filter(node => node.id !== "END"),
    edges,
    predecessors,
    incomingEdges
  };
}

module.exports = { parseMermaidFlowchart };
