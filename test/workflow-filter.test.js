const test = require("node:test");
const assert = require("node:assert/strict");
const { parseWorkflowFilter } = require("../src/workflow-filter");

test("omitted filter returns no SQL condition", () => {
  assert.deepEqual(parseWorkflowFilter(undefined), { sql: "", values: [] });
});

test("filters support state, type, and filter values with logical grouping", () => {
  const result = parseWorkflowFilter(
    "typeName eq 'invoice' and typeVersion ge 2 and (state ne 'error' or filterValue2 eq null)"
  );

  assert.match(result.sql, /type_name = \?/);
  assert.match(result.sql, /type_version >= \?/);
  assert.match(result.sql, /state <> \?/);
  assert.match(result.sql, /filter_value2 IS NULL/);
  assert.deepEqual(result.values, ["invoice", "2", "error"]);
});

test("numeric filterValue operators compare numeric contents", () => {
  const result = parseWorkflowFilter("filterValue1 gt 10.5");

  assert.match(result.sql, /CAST\(filter_value1 AS DECIMAL\(65, 30\)\) > \?/);
  assert.match(result.sql, /filter_value1 REGEXP/);
  assert.deepEqual(result.values, ["10.5"]);
});

test("filter literals remain parameterized", () => {
  const result = parseWorkflowFilter("typeName eq 'customer''s workflow'");

  assert.match(result.sql, /^type_name = \?$/);
  assert.deepEqual(result.values, ["customer's workflow"]);
});

test("invalid fields and type mismatches are rejected", () => {
  assert.throws(() => parseWorkflowFilter("unknown eq 'x'"));
  assert.throws(() => parseWorkflowFilter("typeVersion gt '2'"));
  assert.throws(() => parseWorkflowFilter("filterValue1 gt '2'"));
  assert.throws(() => parseWorkflowFilter("state eq 2"));
});
