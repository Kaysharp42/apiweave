import { test } from "vitest";
import assert from "node:assert/strict";
import { buildSwaggerRefreshSummary } from "./swaggerRefreshSummary.ts";

test("buildSwaggerRefreshSummary keeps the bare count for a single definition", () => {
  const summary = buildSwaggerRefreshSummary({
    totalEndpoints: 1,
    definitionCount: 1,
    failedDefinitionCount: 0,
  });

  assert.equal(summary.successMessage, "Swagger refreshed: 1 endpoint.");
  assert.equal(summary.warningMessage, null);
});

test("buildSwaggerRefreshSummary names the source count for several definitions", () => {
  const summary = buildSwaggerRefreshSummary({
    totalEndpoints: 124,
    definitionCount: 3,
    failedDefinitionCount: 0,
  });

  assert.equal(
    summary.successMessage,
    "Swagger refreshed: 124 endpoints from 3 definitions.",
  );
  assert.equal(summary.warningMessage, null);
});

test("buildSwaggerRefreshSummary includes warning for partial failures", () => {
  const summary = buildSwaggerRefreshSummary({
    totalEndpoints: 88,
    definitionCount: 4,
    failedDefinitionCount: 1,
  });

  assert.equal(
    summary.successMessage,
    "Swagger refreshed: 88 endpoints from 4 definitions.",
  );
  assert.equal(
    summary.warningMessage,
    "Swagger refresh partial: 1 definition failed to import.",
  );
});

test("buildSwaggerRefreshSummary pluralizes the failed definition count", () => {
  const summary = buildSwaggerRefreshSummary({
    totalEndpoints: 2,
    definitionCount: 1,
    failedDefinitionCount: 2,
  });

  assert.equal(
    summary.warningMessage,
    "Swagger refresh partial: 2 definitions failed to import.",
  );
});
