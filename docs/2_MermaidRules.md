# How to define Mermaid workflow templates

## Header
The mermaid file must start with a yaml header defining
its title. Example:

```
---
title: My workflow
---
```

## Rules
- Each workflow MUST contain a node named "END".
- The workflow MUST be closed: All nodes apart from the
  "END" node MUST point to at least one other node.
- Node names MUST be simple ASCII without spaces and
  special characters. Use camelCase if possible to match
  with function names in worker code.
- Circular and self-pointing connections are not allowed.
- Connection comments are mandatory when going out from
  "diamond" nodes (representing a choice / decision).
  They represent the chosen path; Not chosen tasks will not
  be executed.
- There is no mandatory "START" node. You may introduce one
  for better readability.
- Parallel tasks are fully supported.
- No styling or comments (apart from the choice connections)
  is allowed; It would break live workflow rendering.
- Keep it as simple as possible. Each node must be
  implemented in worker code.

## Example
```text
---
title: Create order
---
graph TD
    logStart --> logFinished
    loadData --> createOrder
    createOrder --> determineDocType{determineDocType}
    determineDocType -->|pdf| createOrderPdf
    determineDocType -->|xml| createOrderXml
    determineDocType -->|txt| createOrderTxt
    createOrderPdf --> logFinished
    createOrderXml --> logFinished
    createOrderTxt --> logFinished
    logFinished --> END([END])

```
...which renders as:
```mermaid
---
title: Create order
---
graph TD
    logStart --> logFinished
    loadData --> createOrder
    createOrder --> determineDocType{determineDocType}
    determineDocType -->|pdf| createOrderPdf
    determineDocType -->|xml| createOrderXml
    determineDocType -->|txt| createOrderTxt
    createOrderPdf --> logFinished
    createOrderXml --> logFinished
    createOrderTxt --> logFinished
    logFinished --> END([END])

```
