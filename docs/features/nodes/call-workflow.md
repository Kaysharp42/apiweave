# Call Workflow Node

*Run another workflow as a single step: target selection, input and output mappings, For each, and how environment, secrets and missing inputs work across the call.*

## Prerequisites

- [The Canvas](../canvas.md) for placing and connecting the node.
- At least two workflows in the same workspace.
- [Variables and Extractors](../variables-and-extractors.md) for the placeholders an input mapping resolves.

## Table of Contents

- [The Target](#the-target)
- [Input and Output Mappings](#input-and-output-mappings)
- [Environment, Secrets and Missing Inputs](#environment-secrets-and-missing-inputs)
- [For Each](#for-each)
- [Results and Failure](#results-and-failure)
- [Cycle Guards](#cycle-guards)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## The Target

The **Workflow** picker lists every workflow in the current workspace except the one being edited. Running the target is a single step of the caller, executed in-process.

A login flow reused by a checkout flow:

```text
[ Start ] -> [ Call workflow: Authenticate ] -> [ HTTP request: POST /cart ] -> [ End ]
                       |
                       +-- input mapping:  tenant = {{variables.tenantId}}
                       +-- output mapping: authToken = accessToken
```

The checkout flow then uses `{{variables.authToken}}` in its own request headers.

![The Call workflow editor with its target picker, For each and explicit input and output mappings](https://apiweave.app/media/screens/node-call-for-each.webp)

## Input and Output Mappings

**Input mapping** is `target variable = caller expression`. Each entry names a variable the sub-workflow reads as `{{variables.NAME}}`, set from an expression resolved in the caller's context.

- A value that is exactly one placeholder (`{{variables.record}}`) passes the value with its type, so an object stays an object and the sub-workflow reads `{{variables.record.title}}`.
- A template mixing text and placeholders becomes text.
- A placeholder in an input mapping that is not set in the caller fails the calling node with `inputMapping.<name>: {{…}} is not set in the caller`, instead of handing the sub-workflow the placeholder as text.
- A `{{secrets.NAME}}` on the right-hand side fails the node rather than copying a secret value into a plain child variable. Let the sub-workflow read the secret directly.

**Output mapping** is `caller variable = sub-workflow variable`. Each entry copies one of the sub-workflow's final variables back into the caller's scope. An entry is applied when the sub-workflow actually produced that variable; anything you did not map stays inside the sub-workflow.

## Environment, Secrets and Missing Inputs

The sub-workflow shares the run's environment and secrets. It resolves `{{env.*}}` and `{{secrets.*}}` on its own, so those need no mapping. Only workflow variables (`{{variables.*}}`) have to be passed, because each execution keeps its own variable map: the sub-workflow sees its own variables plus the mapped inputs, nothing else of the caller's.

The pre-run check reads the called workflows too. Before anything is sent, APIWeave walks the caller and every workflow its Call workflow nodes reach, and refuses the whole run when an `{{env.*}}` or `{{secrets.*}}` in any of them has no usable value. The **Missing environment variables and secrets** dialog names the workflow and node that reads each one. See [Before a run: missing variables and secrets](../environments-and-secrets.md#before-a-run-missing-variables-and-secrets).

## For Each

**For each** adds **Run once per item** and the fields below. The target runs once per item.

| Field | What it does |
| --- | --- |
| **Items** | A single placeholder that holds an array (`{{variables.userIds}}`, `{{list.response.body.items}}`), a JSON array literal, or a `$` JSONPath that selects an array, rooted at `{ variables, env, data, <nodeId>: result }` (`$.variables.users[?@.active==true].id`) |
| **Item variable** | The child variable that receives the current item |
| **Index variable** | Optional; the item's zero-based position |
| **Concurrency** | How many iterations run at once, from 1 to 16. Default 1 |
| **Stop on failure** | On by default: no new iteration starts after the first failure |

![Running a For each over a list, each iteration completing, and the caller receiving an output array](https://apiweave.app/media/docs/node-call-for-each-loop.webp)

Each iteration gets the current item and, if set, its index, on top of the input mapping.

- **Output mapping becomes arrays.** Each mapped caller variable holds one entry per item, in item order whatever the concurrency; an iteration that did not run or did not produce the variable leaves `null`.
- **Pass and fail.** The node passes only if every iteration passes. With **Stop on failure** on, no new iteration starts after the first failure; with it off every item runs and the node fails reporting how many iterations failed. The run stops on that path: this node has no **Continue on failure** setting.
- **At most 1000 items run**; further items are ignored. Nesting still stops at 8 levels.
- **Each iteration is its own run** of the target, so its **Runs** tab has one entry per item. The node lists the iterations, each with a link to its run.
- **Cancel.** Cancelling stops starting iterations, cancels the ones in flight, and shows the node as skipped.
- **Browser steps force a concurrency of 1.** A target that reaches a browser step cannot run its iterations concurrently; the call fails and asks you to set **Concurrency** to 1.

## Results and Failure

Each call is its own run of the target, listed in the target's **Runs** tab. The calling node's result carries a summary: the target, its status, the child run, how many nodes it had, how many failed, and which output variables were mapped back. When steps inside the target passed with a warning (a [missing extractor value](../variables-and-extractors.md#when-a-value-is-missing) or a contract violation), the calling step says how many, in the app, in run reports and in `runs_get`; nested calls add up. Open the node to see it, and **Open this run in the target workflow** lands on that run.

A failed sub-workflow fails the calling node, and the run stops on that path. The node has no **Continue on failure** setting. The failure names the first failed step inside the target and its cause, for example `Sub-workflow Authenticate failed at "POST /login": Status 401`.

**Handles:** one input, one output.

## Cycle Guards

Saving a node whose target is in another workspace, or whose target is the calling workflow itself, is rejected. An indirect cycle (A calls B, B calls A) is not rejected at save time: you can create one by editing B after saving A, which no save-time check could catch. Instead the runner caps nesting at 8 levels and fails the node with "Call workflow recursion depth exceeded", so a cycle ends the run cleanly instead of hanging it.

## Troubleshooting

- **If the node fails with "no target workflow configured"**, the node was dropped but never pointed at a workflow. Open it and pick a target from the picker.
- **If the node fails with "Called workflow … not found"**, its target workflow was deleted. Open the node and pick another target.
- **If the node fails with "recursion depth exceeded"**, the call graph loops (A calls B, B calls A) or nests deeper than 8 levels. Open the target chain and break the loop.
- **If an input mapping fails with "is not set in the caller"**, the placeholder on the right-hand side did not resolve in the caller. Check the variable name and the upstream node that produces it.
- **If an output variable is missing in the caller**, it was not in the output mapping, or the right-hand name does not match the variable the sub-workflow actually ends with. Run the sub-workflow on its own and check its final variables.
- **If a For each node fails with "items did not resolve to an array"**, **Items** holds one placeholder and that placeholder must resolve to a list. Check the upstream response and the JSONPath.
- **If a For each call to a browser workflow fails about concurrency**, set **Concurrency** to 1. Iterations of a target with browser steps share one page.

## Related

- [Control Flow Nodes](control-flow.md)
- [Variables and Extractors](../variables-and-extractors.md)
- [Environments and Secrets](../environments-and-secrets.md)
- [Runs and Run History](../runs.md)
- [The Canvas](../canvas.md)
