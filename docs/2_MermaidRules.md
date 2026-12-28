# How to define Mermaid workflow templates

## DAG - Directed Acyclic Graph
A workflow is composed as [DAG](https://en.wikipedia.org/wiki/Directed_acyclic_graph).
- Flow runs strictly in one direction.
- No cycles / back-paths.
- Each node must be run at most once.

This is not allowed:
  ```mermaid
  ---
  title: NOT ALLOWED
  ---
  flowchart TD
    doSomething --> decide{decide}
    decide -->|again| doSomething
    decide -->|why| decide
    decide -->|no| END([END])
  ```

## Further rules
- Each workflow MUST contain a node named `END`.
- The workflow MUST be closed: All nodes apart from the
  `END` node MUST point to at least one other node.
- Node names MUST be simple ASCII without spaces and
  special characters. Use camelCase if possible to match
  with function names in worker code.
- Connection comments are mandatory when going out from
  "diamond" nodes (representing a choice / decision).
  They represent the chosen path; Not chosen tasks will not
  be executed.
- There is no mandatory `START` node. You may introduce one
  for better readability.
- Parallel tasks are supported.
- Styling or comments (apart from the choice connections)
  are not allowed; They would break live workflow rendering.
- Keep it as simple as possible. Each node (apart from `END`) must be
  implemented in worker code.

## Header
The mermaid file must start with a yaml header defining
its title. Example:

```
---
title: My workflow
---
```

## Example
```text
---
title: Print order
---
graph TD
    START([START]) --> logStart
    START([START]) --> loadParameters
    logStart --> logFinished
    loadParameters --> getOrderDetails
    getOrderDetails --> determineOutputType{determineOutputType}
    determineOutputType -->|pdf| createOrderPdf
    determineOutputType -->|xml| createOrderXml
    determineOutputType -->|txt| createOrderTxt
    createOrderPdf --> logFinished
    createOrderXml --> logFinished
    createOrderTxt --> logFinished
    logFinished --> END([END])
```
...which renders as:
```mermaid
---
title: Print order
---
graph TD
    START([START]) --> logStart
    START([START]) --> loadParameters
    logStart --> logFinished
    loadParameters --> getOrderDetails
    getOrderDetails --> determineOutputType{determineOutputType}
    determineOutputType -->|pdf| createOrderPdf
    determineOutputType -->|xml| createOrderXml
    determineOutputType -->|txt| createOrderTxt
    createOrderPdf --> logFinished
    createOrderXml --> logFinished
    createOrderTxt --> logFinished
    logFinished --> END([END])
```
- `START` node is not necessary but improves human readability.
- `logStart` and `loadParameters` may run in parallel (if more than one
  worker is running).
- `logFinished` is only triggered if both parallel paths have successfully
  finished.
- Only one task of `createOrderPdf`, `createOrderXml` or `createOrderTxt`
  is executed.
- `END` node is necessary.
