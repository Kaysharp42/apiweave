# Control Flow Nodes

*Start, End, Delay and Merge: the nodes that mark a path's boundaries, pace it, and combine parallel branches.*

## Prerequisites

- [The Canvas](../canvas.md) for connecting nodes and routing branches.
- [Assertion Node](assertion.md) for the pass/fail branch that gives a workflow its condition.

## Table of Contents

- [Start and End](#start-and-end)
- [Delay](#delay)
- [Merge](#merge)
- [Branching](#branching)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## Start and End

**Start** marks the entry point. Every run begins there, it has an output handle and no input, and a valid workflow has exactly one.

**End** marks the terminal point of a path. It has an input handle and no output. A workflow needs at least one End and may have several. Converging your success and cleanup paths on a single End keeps a large graph easier to read; use separate End nodes when the outcomes are genuinely distinct and you want them distinguishable on the canvas. Either shape runs the same way: the runner marks each End it reaches as passed, on its own.

Both nodes carry no settings and execute nothing. They show a one-line identity in every state, and neither has a node menu or an editor. Their only configuration is their place in the graph.

```text
[ Start ] -> [ HTTP request: POST /login ] -> [ Assertion ] --Pass--> [ End ]
                                                          |
                                                          +--Fail--> [ End ]
```

## Delay

**Delay** pauses the path before continuing. Use it to pace rate-limited calls or give a system time to settle. To poll until something is ready, use the HTTP request's [Retries and Polling](http.md#retries-and-polling) instead: a Delay runs once, and a workflow cannot loop back through it.

The **Duration** tab holds:

| Field | What it does |
| --- | --- |
| **Delay (ms)** | How long to wait, in milliseconds. Default 1000. Presets offer 100 ms, 500 ms, 1 s, 5 s, 10 s and 30 s |
| **Random jitter** | When on, the wait becomes a random time between **Min (ms)** and **Max (ms)** instead of the fixed delay. The base delay is not added on top |

The **Settings** tab holds **Continue on failure**. A delay that is cancelled or interrupted can fail; this setting decides whether the run carries on past it.

**Handles:** one input, one output.

## Merge

**Merge** combines parallel branches into one downstream path. It has many input handles, one output, and a strategy on the **Strategy** tab:

| Strategy | What it does |
| --- | --- |
| **Wait for all** | Waits for every incoming branch to finish, then continues. A failed branch fails the merge |
| **Wait for any** | Continues as soon as at least one incoming branch has a result. If none has one when the merge runs, it fails |
| **First completes** | Also continues as soon as one incoming branch has a result, and uses that branch's result |
| **Conditional** | Waits for every incoming branch, then continues only if the configured branch conditions match |

**Wait for any** and **First completes** take the same path in the runner: both continue once at least one predecessor has produced a result, and both fail with "All N branches failed or timed out" when none has one. Neither cancels the branches still running. Pick **First completes** when the first branch result is the one downstream steps should read; the choice records that intent, and the result is the same.

**Wait for all** and **Conditional** wait for every predecessor, up to 30 seconds. A predecessor that failed fails the merge with "Cannot merge: N predecessor(s) failed"; if the wait runs out, the merge fails with "Timeout waiting for predecessors: <node>".

### Branch conditions

**Conditional** adds the **Conditions** tab:

| Field | What it does |
| --- | --- |
| **Branch index** | The zero-based position of the branch in the order its edge arrives at the merge |
| **Field path** | A path into that branch's result, for example `response.statusCode` or `response.body.id` |
| **Operator** | `equals`, `notEquals`, `contains`, `gt`, `lt` or `exists` |
| **Value** | The value to compare. Supports literals and template variables; hidden for `exists` |

**Evaluate with** chooses **AND**, where every condition must hold, or **OR**, where one is enough. A conditional merge that does not match fails with "Conditional merge gate not satisfied (AND): branch conditions did not match". Without any conditions, a **Conditional** merge passes its gate.

The **Settings** tab holds **Continue on failure**, which lets the run continue past a failed merge.

After a merge, reference a specific branch result by its index:

```text
users  = {{prev[0].response.body}}
orders = {{prev[1].response.body}}
```

The index follows the order of the edges arriving at the merge, the same order as **Branch index** in the Conditions tab.

**Handles:** many inputs, one output.

## Branching

There is no separate Condition node. Branching comes from:

- an **Assertion** node's **Pass** and **Fail** outputs, where **Fail** is an ordinary edge you can wire to cleanup, logging or a recovery request;
- a **Merge** in **Conditional** mode, which gates the single path after it;
- **Continue on failure** on a node, which keeps a path going after a failure while the run stays marked failed.

An unwired **Fail** handle is valid: the run records the failed assertion and ends that branch. See [Assertion Node](assertion.md#failure-mode-and-handles).

## Troubleshooting

- **If a merge never continues under Wait for all**, one branch has not completed or has failed. Open the run view and find the branch that stalled; a failed branch fails the merge.
- **If a merge fails with "Timeout waiting for predecessors"**, a branch did not finish within 30 seconds. Look for a stream or request still waiting, or a branch that was never reached.
- **If prev.* after a merge is empty**, the index does not match a completed branch. Branch indices start at 0 and follow the order of the edges arriving at the merge.
- **If Wait for any and First completes seem to behave the same**, they do: both continue on the first branch result. Use **Wait for all** when downstream steps need every branch.
- **If a conditional merge behaves unexpectedly**, check whether **Evaluate with** is **AND** or **OR**, and confirm the branch index points at the branch you mean.
- **If a Delay runs longer than expected**, **Random jitter** is on. The wait is chosen between **Min (ms)** and **Max (ms)**, and the fixed **Delay (ms)** value is not added.

## Related

- [Assertion Node](assertion.md)
- [Streaming Nodes](streaming.md)
- [Call Workflow Node](call-workflow.md)
- [The Canvas](../canvas.md)
- [Visualization and Debugging](../visualization-and-debugging.md)
