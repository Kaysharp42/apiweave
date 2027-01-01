# Assertion Node

*The Assertion node: where a rule reads its value, the operators it can apply, snapshot baselines, failure modes, and how a failed rule appears.*

## Prerequisites

- [The Canvas](../canvas.md) for connecting nodes and routing branches.
- [HTTP Request Node](http.md) for the response a rule usually reads.

## Table of Contents

- [Sources and Paths](#sources-and-paths)
- [Rules](#rules)
- [Validation Operators](#validation-operators)
- [Snapshots](#snapshots)
- [Failure Mode and Handles](#failure-mode-and-handles)
- [How Failures Show](#how-failures-show)
- [Troubleshooting](#troubleshooting)
- [Related](#related)

## Sources and Paths

A rule's **Source** decides where its value comes from. The **Rules** tab offers:

| Source label | What it reads | Path |
| --- | --- | --- |
| **Previous result** | The upstream node's response object | `response.body.<field>`, `response.headers.<name>`, `response.statusCode`, `response.duration` |
| **Workflow variables** | A workflow variable | Just the name (`token`), without `{{variables. }}` |
| **Status code** | The response status | Empty; compare the code with **Expected value** |
| **Cookies** | A response cookie | Just the cookie name (`session`) |
| **Headers** | A response header | Just the header name (`content-type`) |

A bare field name is not a path: the value at the top of a JSON body is `response.body.id`, not `id`. Array indexes use `[0]`. A path starting with `$` is [JSONPath](../variables-and-extractors.md), and one starting with `xpath:` reads an XML body.

The same rule editor is used by the HTTP node's **Retry** card, where the source labelled **This response** means the request's own attempt.

## Rules

Each rule has a **Source**, a **Path**, an **Operator**, an **Expected value** where the operator takes one, and **Ignore paths** only for a snapshot. All rules must pass for the node to pass.

**Quick add** inserts a prepared rule: **Status is 200**, **Status is 2xx**, **Response time < 1000ms**, **Body contains field**, **Body field equals** or **Body matches JSON Schema**. For example, **Status is 2xx** adds two rules, `status` ≥ 200 and `status` < 300.

The **Expected value** field accepts strings, numbers, booleans and template variables. `count` takes a non-negative integer and compares the length of an array or string; `status` accepts only the numeric comparison operators.

## Validation Operators

| Operator | Expected value | Passes when |
| --- | --- | --- |
| `equals` | A string, number, boolean or template | The value equals it. Two numbers compare as numbers |
| `notEquals` | Same | The value differs |
| `contains` | Text | The text occurs in the value |
| `notContains` | Text | The text does not occur |
| `gt`, `gte`, `lt`, `lte` | A number | The numeric comparison holds |
| `count` | A non-negative integer | The array or string has that length |
| `exists` | None | The path resolves to a value |
| `notExists` | None | The path does not resolve |
| `matches` | A regular expression: bare (`^ord_[0-9a-f]{8}$`) or a literal with flags (`/^ok$/i`) | The value matches it. A number or boolean is tested as its text, an object or array as its JSON |
| `notMatches` | Same | The value does not match it |
| `type` | `string`, `number`, `integer`, `boolean`, `object`, `array` or `null` | The value has that JSON type; `integer` is a number with no fraction, and also a `number` |
| `matchesSchema` | A JSON Schema | The value is valid against it. Point **Path** at `response.body` to check the whole body |
| `matchesSnapshot` | None | The value equals the recorded baseline; see [Snapshots](#snapshots) |

A missing value fails every operator, including `notMatches`. A string that starts and ends with `/` is read as a literal: `/api/v1/` is the pattern `api/v1`, which still matches any text containing it; write `^/api/v1/` to anchor a leading slash. The pattern syntax is JavaScript's.

**Runaway patterns.** A pattern like `^(a+)+$` backtracks exponentially on some inputs, and V8, the engine the app runs on, has no time limit for a regular expression: one such match would freeze the whole app. A match therefore runs in the [script sandbox](../scripting.md)'s engine, QuickJS, whose regex engine can be interrupted, and is stopped after 100 ms. The rule then fails with "Regular expression timed out after 100 ms". A value longer than 100,000 characters fails the rule too, rather than being tested in part.

**JSON Schema.** Draft 2020-12 by default; a schema whose `$schema` names draft-07 (or 06), 2019-09 or draft-04 is validated by that draft. Formats such as `email`, `date-time` and `uuid` are checked; unknown keywords and formats are ignored. `$ref` resolves within the schema (`#/$defs/...`), not to other files. The schema is interpreted as data by [@cfworker/json-schema](https://github.com/cfworker/cfworker/tree/main/packages/json-schema): nothing is generated or evaluated from it. A failed rule lists its first 10 violations, each with a JSON Pointer to the value (`/items/0/qty`, empty for the value itself) and the reason, in the node's result, the reports and the CLI console, masked like everything else in a run.

A value of the wrong shape, such as an unknown type name, a pattern that does not compile or a `matchesSchema` value that is not a schema object, is flagged before the run (`assertion_expected_invalid`), and at run time fails the rule with `comparison-error` and the reason.

A rule set that checks the status and the item count:

```json
[
  { "source": "status", "path": "", "operator": "equals", "expectedValue": 200 },
  { "source": "prev", "path": "response.body.items", "operator": "count", "expectedValue": 3 }
]
```

The Retry **Until** rules and a stream node's finish conditions take the same operators.

## Snapshots

`matchesSnapshot` records the value at **Path** on the first run that has no baseline yet, and passes. Later runs compare against that baseline and fail with the differing locations when it changed. Values that change every run (timestamps, ids, etags) go in **Ignore paths** as JSONPath expressions, separated by commas, for example `$..updatedAt` and `$..requestId`; a location one selects is equal on both sides, whatever it holds.

The baseline belongs to the rule, so a node can snapshot several values separately. In the app, the node's response view offers **Accept snapshot #N** for each snapshot rule, which records the response just received as the new baseline; after accepting, the button reads **Snapshot accepted**. In the CLI, `--update-snapshots` records every baseline again instead of comparing, and `--snapshots <file>` (default `.apiweave-snapshots.json`) names the file the baselines live in, so committing that file lets CI compare against what was accepted locally. The app keeps its baselines in its local database. Secrets are stored in a baseline as `<SECRET>`, so a snapshot does not notice one secret replacing another; use an `equals` rule to check which secret came back.

![A snapshot rule failing, Accept snapshot #2 recording the new baseline, and the rerun passing](https://apiweave.app/media/docs/checks-snapshot-accept.webp)

## Failure Mode and Handles

The **Settings** tab holds two controls:

- **Continue on failure** records failed assertions but lets the workflow continue to downstream nodes. The run is still marked failed.
- **Failure mode** chooses **Stop on first failure**, which reports only the first failed rule, or **Run all, report failures**, which reports every failed rule.

**Handles:** one input, two outputs. **Pass** fires when every rule passes; **Fail** fires when at least one rule fails. Leaving **Fail** unwired is normal: the run records the failed assertion and ends that branch.

## How Failures Show

On the canvas and in the node editor, a failed rule turns the node red and says what it expected and what came, for example `body.name: expected Rose, received Ivy`. The expected value is the one the run compared, not a later edit; when the run's saved configuration is not known, the sentence leaves it out. A secret name, a cookie or a credential-shaped value hides both sides: a failed `equals` rule reads `the values differ. They are hidden because they can be secret.` and another operator reads `the check failed. The values are hidden because they can be secret.` A missing value reads `expected a hidden value, received nothing` under a secret name and `expected …, received nothing` otherwise. A failed `exists` rule reads `expected a value, received nothing`, and a failed `notExists` rule `expected nothing, received …`. An object, a list or a response not stored in full reads `does not match. Open the answer to compare`. When a failed `equals` or `type` rule compares two different types, the sentence ends with `(expected integer, found string)`. The collapsed node names the first failure, the opened node names each one, and **Show in answer** beside a failed rule in the editor, underlined and naming the step it opens, opens the checked step with its response. The raw evaluation is under **Details**.

Only the recorded types and reason code are read for a report, never the compared values, so a secret never reaches an HTML or JUnit report. The run view names the failing node and carries the same detail; **Runs** and the run view are described in [Runs and Run History](../runs.md#the-run-view). In an HTML or JUnit report, the failed rule is the test's failure message.

A template that does not resolve in **Expected value** fails with a `template-unresolved` reason code rather than a value mismatch.

## Troubleshooting

- **If an assertion path never matches**, confirm the source and the prefix. **Previous result** paths address the response object, array indexes are zero-based, and a bare field name is not a path.
- **If the Fail branch never runs**, no edge leaves the **Fail** handle. Add a node and connect from **Fail**.
- **If a snapshot fails on every run**, a field such as a timestamp or an id changes every time. Add its JSONPath to **Ignore paths**.
- **If a snapshot's Accept snapshot button is disabled**, the rule has no value to record from the last run, or the node has not run since the rule was added. Run the workflow, then accept.
- **If a template in the expected value fails oddly**, an unresolved placeholder fails with a `template-unresolved` reason code, not a value mismatch. Resolve the variable first.
- **If a regex rule fails with "Regular expression timed out after 100 ms"**, the pattern backtracks too heavily for the input. Simplify the pattern or assert a narrower part of the value.

## Related

- [HTTP Request Node](http.md)
- [Variables and Extractors](../variables-and-extractors.md)
- [Runs and Run History](../runs.md)
- [Scripting](../scripting.md)
- [The Canvas](../canvas.md)
