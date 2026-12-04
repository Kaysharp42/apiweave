import { readFileSync } from "node:fs";
import { join } from "node:path";
import assert from "node:assert/strict";
import { test } from "vitest";
import { normalizeExtractorPath } from "./molecules/ExtractorForm";

// The editor is split across the files below; they read as one source.
const nodeModalSource = [
  "src/components/NodeModal.tsx",
  "src/components/node-modal/NodeConfigPanel.tsx",
  "src/components/node-modal/NodeResponsePane.tsx",
  "src/components/node-modal/HttpRequestBar.tsx",
  "src/components/node-modal/nodeEditorTabs.ts",
  "src/components/node-modal/useNodeDraft.ts",
]
  .map((path) => readFileSync(join(process.cwd(), path), "utf8"))
  .join("\n");
const httpRequestConfigSource = readFileSync(
  join(process.cwd(), "src/components/node-modal/HTTPRequestConfigPanel.tsx"),
  "utf8",
);
const httpRequestOutputSource = readFileSync(
  join(process.cwd(), "src/components/node-modal/HttpRequestOutputPanel.tsx"),
  "utf8",
);
// The SSE tabs are the panel's own fields plus the stream tabs it shares with WebSocket.
const sseConfigSource = [
  "src/components/node-modal/SseConfigPanel.tsx",
  "src/components/node-modal/StreamPanelCards.tsx",
]
  .map((path) => readFileSync(join(process.cwd(), path), "utf8"))
  .join("\n");
const nodeModalShellSource = readFileSync(
  join(process.cwd(), "src/components/node-modal/NodeModalShell.tsx"),
  "utf8",
);
const nodeModalTitleBarSource = readFileSync(
  join(process.cwd(), "src/components/node-modal/NodeModalTitleBar.tsx"),
  "utf8",
);
const nodeOutputSource = readFileSync(
  join(process.cwd(), "src/components/node-modal/NodeOutputPanel.tsx"),
  "utf8",
);
const badgeSource = readFileSync(
  join(process.cwd(), "src/components/atoms/Badge.tsx"),
  "utf8",
);

test("NodeModal uses the Modal molecule for focus trapping and Escape key handling", () => {
  assert.match(
    nodeModalSource,
    /import \{ Modal \} from ["']\.\/molecules\/Modal["']/,
  );
  assert.match(nodeModalSource, /<Modal/);
  assert.match(nodeModalSource, /isOpen=\{open\}/);
  assert.match(
    nodeModalSource,
    /onClose=\{\(\) => editorRef\.current\?\.close\(\)\}/,
  );
  assert.match(nodeModalSource, /<NodeModalShell/);
  assert.match(nodeModalSource, /onClose=\{handleClose\}/);
});

test("NodeModal delegates HTTP request config to HTTPRequestConfigPanel", () => {
  assert.match(nodeModalSource, /import \{[\s\S]*?HTTPRequestConfigPanel/);
  assert.match(nodeModalSource, /<HTTPRequestConfigPanel/);
});

test("NodeModal delegates SSE config to SseConfigPanel", () => {
  assert.match(nodeModalSource, /import \{[\s\S]*?SseConfigPanel/);
  assert.match(nodeModalSource, /<SseConfigPanel/);
  assert.match(nodeModalSource, /\{ key: "endpoint", label: "Endpoint"/);
  assert.match(nodeModalSource, /\{ key: "headers", label: "Headers"/);
  assert.match(nodeModalSource, /\{ key: "finish", label: "Finish"/);
  assert.match(sseConfigSource, /label="Events to collect"/);
  assert.match(sseConfigSource, /title="Finish trigger"/);
  assert.match(sseConfigSource, /label="Extract variables"/);
  assert.match(sseConfigSource, /response\.body\.events\[0\]\.data/);
});

test("NodeModal delegates HTTP output to HttpRequestOutputPanel", () => {
  assert.match(nodeModalSource, /import \{[\s\S]*?HttpRequestOutputPanel/);
  assert.match(nodeModalSource, /<HttpRequestOutputPanel/);
});

test("NodeModal delegates non-HTTP output to NodeOutputPanel", () => {
  assert.match(nodeModalSource, /import \{[\s\S]*?NodeOutputPanel/);
  assert.match(nodeModalSource, /<NodeOutputPanel/);
});

test("NodeModal delegates assertion config to AssertionConfigPanel", () => {
  assert.match(nodeModalSource, /import \{[\s\S]*?AssertionConfigPanel/);
  assert.match(nodeModalSource, /<AssertionConfigPanel/);
});

test("NodeModal delegates delay config to DelayConfigPanel", () => {
  assert.match(nodeModalSource, /import \{[\s\S]*?DelayConfigPanel/);
  assert.match(nodeModalSource, /<DelayConfigPanel/);
});

test("NodeModal delegates merge config to MergeConfigPanel", () => {
  assert.match(nodeModalSource, /import \{[\s\S]*?MergeConfigPanel/);
  assert.match(nodeModalSource, /<MergeConfigPanel/);
});

test("NodeModal exposes HTTP request sections and request bar controls", () => {
  assert.match(
    nodeModalSource,
    /\{ key: ["']params["'], label: ["']Params["']/,
  );
  assert.match(
    nodeModalSource,
    /\{ key: ["']settings["'], label: ["']Settings["']/,
  );
  assert.match(httpRequestConfigSource, /label: "Params"/);
  assert.match(nodeModalSource, /options=\{HTTP_METHOD_OPTIONS\}/);
  assert.match(nodeModalSource, /aria-label="Request URL"/);
});

test("HTTPRequestConfigPanel updates HTTP method selection through React state", () => {
  assert.match(nodeModalSource, /const \[httpConfig, setHttpConfig\]/);
  assert.match(nodeModalSource, /onPatch\(\{ method \}\)/);
  assert.match(
    nodeModalSource,
    /value=\{config\.method \?\? ["']GET["']\}/,
  );
});

test("NodeModal uses one horizontal tab pattern for every node type", () => {
  assert.match(
    nodeModalShellSource,
    /import \{ PanelTabs \} from ["']\.\.\/molecules\/PanelTabs["']/,
  );
  assert.match(nodeModalShellSource, /<PanelTabs/);
  assert.doesNotMatch(nodeModalShellSource, /max-xl:w-14/);
});

test("HTTPRequestConfigPanel uses the shared selector pattern for body type", () => {
  assert.match(httpRequestConfigSource, /label="Body type"/);
  assert.match(httpRequestConfigSource, /options=\{BODY_TYPES\}/);
  assert.doesNotMatch(httpRequestConfigSource, /className="min-h-\[34rem\]"/);
});

test("HTTPRequestConfigPanel keeps request parameter, header, cookie, and body editors", () => {
  assert.match(httpRequestConfigSource, /title="Query parameters"/);
  assert.match(httpRequestConfigSource, /title="Headers"/);
  assert.match(httpRequestConfigSource, /title="Cookies"/);
  assert.match(httpRequestConfigSource, /title="Request body"/);
  assert.match(httpRequestConfigSource, /label="JSON body"/);
});

test("HTTPRequestConfigPanel exposes response variables in settings", () => {
  assert.match(httpRequestConfigSource, /title="Store response as variables"/);
  assert.match(httpRequestConfigSource, /<ExtractorForm/);
  assert.match(httpRequestConfigSource, /updateConfig\(\{ extractors \}\)/);
  assert.doesNotMatch(httpRequestConfigSource, /title="File attachments"/);
});

test("response extractor paths use the runner response shape", () => {
  assert.equal(normalizeExtractorPath("token"), "response.body.token");
  assert.equal(
    normalizeExtractorPath("response.headers.content-type"),
    "response.headers.content-type",
  );
});

test("HTTPRequestConfigPanel uses the BeautifyButton request body editor", () => {
  assert.match(
    httpRequestConfigSource,
    /import \{ BeautifyButton \} from ["']\.\.\/molecules\/BeautifyButton["']/,
  );
  assert.match(httpRequestConfigSource, /<BeautifyButton/);
  assert.match(
    httpRequestConfigSource,
    /value=\{draftConfig\.body \|\| ["']["']\}/,
  );
  assert.match(
    httpRequestConfigSource,
    /onChange=\{\(body\) => updateConfig\(\{ body \}\)\}/,
  );
  assert.doesNotMatch(httpRequestConfigSource, /RequestBodyEditor/);
  assert.doesNotMatch(httpRequestConfigSource, /handleBodyConfigChange/);
});

test("NodeModal restores the compact node name section", () => {
  assert.match(nodeModalSource, /<NodeModalShell/);
  assert.match(nodeModalShellSource, /<NodeModalTitleBar/);
  assert.match(nodeModalTitleBarSource, /<Dialog\.Title/);
  assert.match(nodeModalTitleBarSource, /aria-label="Node name"/);
  assert.match(nodeModalTitleBarSource, /placeholder="Enter node name"/);
  assert.doesNotMatch(nodeModalTitleBarSource, /Node ID/);
  assert.doesNotMatch(nodeModalTitleBarSource, /Use a short action label/);
});

test("HttpRequestOutputPanel mounts ResponseInspector when output exists", () => {
  assert.match(
    httpRequestOutputSource,
    /if \(!output \|\| node\.type !== ["']http-request["']\) \{/,
  );
  assert.match(httpRequestOutputSource, /<ResponseInspector/);
  assert.match(httpRequestOutputSource, /response=\{response\}/);
  assert.match(
    httpRequestOutputSource,
    /\{\.\.\.\(metadata \? \{ metadata \} : \{\}\)\}/,
  );
  assert.match(
    httpRequestOutputSource,
    /\{\.\.\.\(rawBody !== undefined \? \{ rawBody \} : \{\}\)\}/,
  );
});

test("NodeModal keeps the output column shrinkable for scrollable inspectors", () => {
  assert.match(
    nodeModalShellSource,
    /<Allotment\.Pane minSize=\{340\} preferredSize="42%">/,
  );
  assert.match(nodeModalShellSource, /<NodeModalResponsePane/);
  assert.match(nodeModalShellSource, /min-h-0/);
});

test("Output panels preserve empty state contract when execution output is missing", () => {
  assert.match(
    httpRequestOutputSource,
    /if \(!output \|\| node\.type !== ["']http-request["']\) \{/,
  );
  assert.match(nodeOutputSource, /isEmptyOutput\(output\)\s*\?/);
  assert.match(httpRequestOutputSource, /Execute this node to view data/);
  assert.match(nodeOutputSource, /Run the workflow to see results here\./);
});

test("NodeModal types are barrel-exported from types/index.ts", () => {
  const typesIndex = readFileSync(
    join(process.cwd(), "src/types/index.ts"),
    "utf8",
  );
  assert.match(typesIndex, /NodeModalNodeType/);
  assert.match(typesIndex, /NodeModalNode/);
  assert.match(typesIndex, /NodeModalData/);
  assert.match(typesIndex, /NodeModalHTTPRequestConfig/);
  assert.match(typesIndex, /NodeModalMergeConfig/);
  assert.match(typesIndex, /MergeConditionType/);
  assert.match(typesIndex, /NodeModalProps/);
  assert.match(typesIndex, /HTTPRequestConfigPanelProps/);
  assert.match(typesIndex, /HttpRequestOutputPanelProps/);
  assert.match(typesIndex, /NodeOutputPanelProps/);
  assert.match(typesIndex, /AssertionConfigPanelProps/);
  assert.match(typesIndex, /DelayConfigPanelProps/);
  assert.match(typesIndex, /MergeConfigPanelProps/);
});

test("NodeModal uses Modal molecule with focus trapping", () => {
  assert.doesNotMatch(nodeModalShellSource, /<Modal/);
  assert.match(
    nodeModalSource,
    /const nameLabelRef = useRef<HTMLElement \| null>\(null\)/,
  );
  assert.match(nodeModalSource, /initialFocus=\{nameLabelRef\}/);
  // The editor outlives a step; only the shell's per-node parts are keyed.
  assert.doesNotMatch(nodeModalSource, /key=\{editor\.node\.id\}/);
  assert.match(nodeModalShellSource, /key=\{nodeId\}/);
});

test("NodeModal uses CSS variable tokens for colors", () => {
  assert.match(httpRequestOutputSource, /httpStatusVariant\(statusCode\)/);
  // Status hues come through the theme utilities, which read --aw-status-*.
  assert.match(badgeSource, /text-status-info/);
});
