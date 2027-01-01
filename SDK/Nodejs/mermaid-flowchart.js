"use strict";

const EDGE_OPERATORS = ["-.->", "==>", "-->", "---"];

function parseNode(source, lineNumber) {
  const match = /^([A-Za-z0-9_][A-Za-z0-9_-]*)(.*)$/.exec(source.trim());
  if (!match) throw new Error(`Invalid node declaration on line ${lineNumber}`);

  const id = match[1];
  const rest = match[2].trim();
  if (!rest) return { id, payload: {}, isDecision: false, hasShape: false };

  let content;
  let isDecision = false;
  if (rest.startsWith("((") && rest.endsWith("))")) {
    content = rest.slice(2, -2);
  } else if (rest.startsWith("{{") && rest.endsWith("}}")) {
    content = rest.slice(2, -2);
  } else if ((rest.startsWith("([") && rest.endsWith("])")) ||
      (rest.startsWith("[(") && rest.endsWith(")]"))) {
    content = rest.slice(2, -2);
  } else if ((rest.startsWith("[/") && rest.endsWith("/]")) ||
      (rest.startsWith("[\\") && rest.endsWith("\\]"))) {
    content = rest.slice(2, -2);
  } else if (rest.startsWith(">") && rest.endsWith("]")) {
    content = rest.slice(1, -1);
  } else {
    const wrappers = { "[": "]", "(": ")", "{": "}" };
    const close = wrappers[rest[0]];
    if (!close || !rest.endsWith(close)) {
      throw new Error(`Unsupported Mermaid node shape on line ${lineNumber}`);
    }
    content = rest.slice(1, -1);
    isDecision = rest[0] === "{";
  }
  return { id, payload: {}, isDecision, hasShape: true };
}

function splitEdge(line, lineNumber) {
  const stack = [];
  const openers = { "[": "]", "(": ")", "{": "}" };
  let quote = null;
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
  const nodesById = new Map();
  const edges = [];
  const incomingEdges = new Map();
  let headerSeen = false;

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
      incomingEdges.get(to).push(parsedEdge);
    } else {
      registerNode(line, lineNumber);
    }
  }

  if (!headerSeen) throw new Error("Mermaid definition is missing a flowchart header");
  if (!nodesById.has("END")) throw new Error('Workflow definition must contain a node named "END"');
  const labeledNonDecision = edges.find(edge =>
    edge.label !== null && !nodesById.get(edge.from).isDecision
  );
  if (labeledNonDecision) {
    throw new Error(`Labeled edges are only allowed from decision nodes ("${labeledNonDecision.from}")`);
  }

  const ids = [...nodesById.keys()];
  const predecessors = new Map(ids.map(id => [id, []]));
  const successors = new Map(ids.map(id => [id, []]));
  for (const { from, to } of edges) {
    predecessors.get(to).push(from);
    successors.get(from).push(to);
  }
  if (successors.get("END").length) throw new Error('The "END" node cannot have outgoing edges');

  const indegree = new Map(ids.map(id => [id, predecessors.get(id).length]));
  const queue = ids.filter(id => indegree.get(id) === 0);
  const topologicalOrder = [];
  while (queue.length) {
    const id = queue.shift();
    topologicalOrder.push(id);
    for (const next of successors.get(id)) {
      indegree.set(next, indegree.get(next) - 1);
      if (indegree.get(next) === 0) queue.push(next);
    }
  }
  if (topologicalOrder.length !== ids.length) throw new Error("Workflow Mermaid graph must not contain cycles");

  const reachesEnd = new Set(["END"]);
  const reverseQueue = ["END"];
  while (reverseQueue.length) {
    for (const previous of predecessors.get(reverseQueue.shift())) {
      if (!reachesEnd.has(previous)) {
        reachesEnd.add(previous);
        reverseQueue.push(previous);
      }
    }
  }
  const missingEndPath = ids.find(id => !reachesEnd.has(id));
  if (missingEndPath) throw new Error(`Mermaid node "${missingEndPath}" has no path to END`);

  const nodes = topologicalOrder.map(id => ({
    id,
    payload: nodesById.get(id).payload,
    isDecision: nodesById.get(id).isDecision
  }));
  return {
    nodes,
    tasks: nodes.filter(node => node.id !== "END"),
    edges,
    predecessors,
    incomingEdges
  };
}

module.exports = { parseMermaidFlowchart };
