function parseWorkflowFilter(filter) {
  if (filter === undefined) return { sql: "", values: [] };
  if (typeof filter !== "string" || filter.trim() === "") {
    throw new Error("filter must be a non-empty OData-like expression");
  }

  const tokens = [];
  for (let i = 0; i < filter.length;) {
    if (/\s/.test(filter[i])) {
      i++;
    } else if (filter[i] === "(" || filter[i] === ")") {
      tokens.push({ type: filter[i++] });
    } else if (filter[i] === "'") {
      i++;
      let value = "";
      let closed = false;
      while (i < filter.length) {
        if (filter[i] === "'" && filter[i + 1] === "'") {
          value += "'";
          i += 2;
        } else if (filter[i] === "'") {
          i++;
          closed = true;
          break;
        } else {
          value += filter[i++];
        }
      }
      if (!closed) throw new Error("unterminated string literal");
      tokens.push({ type: "literal", value });
    } else if (filter[i] === "-" || /\d/.test(filter[i])) {
      const match = /^-?\d+(?:\.\d+)?/.exec(filter.slice(i));
      if (!match) throw new Error("invalid numeric literal");
      tokens.push({ type: "number", value: match[0] });
      i += match[0].length;
    } else {
      const match = /^[A-Za-z][A-Za-z0-9_]*/.exec(filter.slice(i));
      if (!match) throw new Error("invalid filter token");
      tokens.push({ type: "word", value: match[0] });
      i += match[0].length;
    }
  }

  let position = 0;
  const values = [];
  const peekWord = word => tokens[position]?.type === "word" &&
    tokens[position].value.toLowerCase() === word;
  const parsePrimary = () => {
    if (tokens[position]?.type === "(") {
      position++;
      const expression = parseOr();
      if (tokens[position]?.type !== ")") throw new Error("expected closing parenthesis");
      position++;
      return `(${expression})`;
    }
    if (tokens[position]?.type !== "word") throw new Error("expected a filter field");
    const field = tokens[position++].value;
    const columnMatch = /^filterValue([1-4])$/i.exec(field);
    const column = columnMatch
      ? `filter_value${columnMatch[1]}`
      : ({
          state: "state",
          typename: "type_name",
          typeversion: "type_version"
        })[field.toLowerCase()] || null;
    if (!column) throw new Error("only state, typeName, typeVersion, and filterValue1 through filterValue4 can be filtered");
    const operator = tokens[position++]?.value?.toLowerCase();
    const operators = { eq: "=", ne: "<>", gt: ">", ge: ">=", lt: "<", le: "<=" };
    if (!operators[operator]) throw new Error("unsupported comparison operator");

    const literal = tokens[position++];
    if (!literal || (literal.type !== "literal" && literal.type !== "number" &&
        !(literal.type === "word" && literal.value.toLowerCase() === "null"))) {
      throw new Error("expected a quoted string, integer, or null");
    }
    if (literal.type === "word") {
      if (operator === "eq") return `${column} IS NULL`;
      if (operator === "ne") return `${column} IS NOT NULL`;
      throw new Error("null supports only eq and ne");
    }

    const numericOperator = ["gt", "ge", "lt", "le"].includes(operator);
    if (column === "type_version") {
      if (literal.type !== "number" || !/^-?\d+$/.test(literal.value) ||
          !Number.isSafeInteger(Number(literal.value))) {
        throw new Error("typeVersion comparisons require a safe integer");
      }
    } else if (column.startsWith("filter_value") && numericOperator) {
      if (literal.type !== "number") throw new Error("numeric filterValue comparisons require a number");
      values.push(literal.value);
      return `(${column} REGEXP '^-?[0-9]+([.][0-9]+)?$' AND CAST(${column} AS DECIMAL(65, 30)) ${operators[operator]} ?)`;
    } else if (literal.type !== "literal") {
      throw new Error("string field comparisons require a quoted string");
    }
    values.push(literal.value);
    return `${column} ${operators[operator]} ?`;
  };
  const parseNot = () => {
    if (peekWord("not")) {
      position++;
      return `(NOT ${parseNot()})`;
    }
    return parsePrimary();
  };
  const parseAnd = () => {
    let expression = parseNot();
    while (peekWord("and")) {
      position++;
      expression = `(${expression} AND ${parseNot()})`;
    }
    return expression;
  };
  const parseOr = () => {
    let expression = parseAnd();
    while (peekWord("or")) {
      position++;
      expression = `(${expression} OR ${parseAnd()})`;
    }
    return expression;
  };

  const sql = parseOr();
  if (position !== tokens.length) throw new Error("unexpected filter token");
  return { sql, values };
}

module.exports = { parseWorkflowFilter };
