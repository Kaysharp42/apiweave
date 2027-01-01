// fallow-ignore-file code-duplication -- `apiweave` is the renderer half of the IPC registry that `core/ipc/handlers/**` (already ignored for the same reason) is the main-process half of. Every namespace on it is the same three lines by construction — name the channel, name the method, forward the arguments to `invoke` — so any namespace gained clones every other one. There is no behaviour to share: the repetition *is* the typed surface.
import { createApiweaveClient } from "@shared/contract/client";
import type { AgentAtWork } from "@shared/types/AgentAtWork";
import type { CodeFolder } from "@shared/types/CodeFolder";
import type { CodePullRequest } from "@shared/types/CodePullRequest";
import type { AgentBranchChange } from "@shared/types/AgentBranchChange";
import type {
  ContractErrorCode,
  ContractResult,
} from "@shared/contract/errors";
import type { RunProgressEvent } from "@shared/types/RunProgressEvent";
import type { AppInfo } from "@shared/types/AppInfo";
import type { OnboardingState } from "@shared/types/OnboardingState";
import type { RunHistoryPage } from "@shared/types/RunHistoryPage";
import type { RunFilm } from "@shared/types/RunFilm";
import type { RunFinishedEvent } from "@shared/types/RunFinishedEvent";
import type { RunStartedEvent } from "@shared/types/RunStartedEvent";
import type { RunInputCheck } from "@shared/types/RunInputCheck";
import type { RunInputsMissingEvent } from "@shared/types/RunInputsMissingEvent";
import type { RunIteration } from "@shared/types/RunIteration";
import type { RunResumeRequest } from "@shared/types/RunResumeRequest";
import type { WorkflowListItem } from "@shared/types/WorkflowListItem";
import type { WorkflowRevision } from "@shared/types/WorkflowRevision";
import type { WorkflowRevisionSummary } from "@shared/types/WorkflowRevisionSummary";
import type { WorkflowSearchPage } from "@shared/types/WorkflowSearchPage";
import type { NodeSearchPage } from "@shared/types/NodeSearchPage";
import type { LoadRun } from "@shared/types/LoadRun";
import type { IterationRow } from "@shared/iteration-data/iterationData";
import type { ProjectRun } from "@shared/types/ProjectRun";
import type { RunOperations } from "@shared/types/RunOperations";
import type { RunOverview } from "@shared/types/RunOverview";
import type { RunWorkflowDetail } from "@shared/types/RunWorkflowDetail";
import type { PostmanImportPreview } from "@shared/types/PostmanImportPreview";
import type { PostmanImportResult } from "@shared/types/PostmanImportResult";
import type { ReportFormat } from "@shared/types/ReportFormat";
import type { AgentWriteEvent } from "@shared/types/AgentWriteEvent";
import type { AgentDefinition } from "@shared/types/AgentDefinition";
import type { AgentScope } from "@shared/types/AgentScope";
import type { AgentSession } from "@shared/types/AgentSession";
import type { AgentSessionEvent } from "@shared/types/AgentSessionEvent";
import type { AgentOutputEvent } from "@shared/types/AgentOutputEvent";
import type { WorkflowChangedEvent } from "@shared/types/WorkflowChangedEvent";
import { AGENT_OUTPUT_PORT_MESSAGE_KEY } from "@shared/types/AgentOutputEvent";
import type {
  AgentEmbeddedLaunchRequest,
  AgentLaunchRequest,
  AgentPathResolution,
  AgentRosterEntry,
  AgentsBridge,
} from "@shared/types/AgentsBridge";
import type { McpBridge } from "@shared/types/McpBridge";
import type { McpStatus } from "@shared/types/McpStatus";
import type { WebAgentsBridge } from "@shared/types/WebAgentsBridge";
import type { AgentMcpConnections, FirefoxInstallStatus } from "@shared/types";
import type { AgentRunApproval } from "@shared/types/AgentRunApproval";
import type { OAuthBridge } from "@shared/types/OAuthBridge";
import type { OAuthTokenRequest } from "@shared/types/OAuthTokenRequest";
import type { OAuthTokenStatus } from "@shared/types/OAuthTokenStatus";
import type { NetworkBridge } from "@shared/types/NetworkBridge";
import type { NetworkSettingsState } from "@shared/types/NetworkSettingsState";
import type { NetworkSettingsUpdate } from "@shared/types/NetworkSettingsUpdate";
import type { StorageBridge } from "@shared/types/StorageBridge";
import type { ProjectSchedule } from "@shared/types/ProjectSchedule";
import type { ProjectScheduleSave } from "@shared/types/ProjectScheduleSave";
import type { ScheduleBridge } from "@shared/types/ScheduleBridge";
import type { ScheduleOpenEvent } from "@shared/types/ScheduleOpenEvent";
import type { ScheduleSecretUse } from "@shared/types/ScheduleSecretUse";
import type { StorageDataKind } from "@shared/types/StorageDataKind";
import type { StorageSettings } from "@shared/types/StorageSettings";
import type { StorageUsage } from "@shared/types/StorageUsage";
import type { WebInterfaceBridge } from "@shared/types/WebInterfaceBridge";
import type { WebInterfaceStatus } from "@shared/types/WebInterfaceStatus";
import type { BrowserBridge } from "@shared/types/BrowserBridge";
import type { BrowserChannel } from "@shared/types/BrowserChannel";
import type { BrowserSettings } from "@shared/types/BrowserSettings";
import type { CanvasSettings } from "@shared/types/CanvasSettings";
import type { BrowserRecordingAck } from "@shared/types/BrowserRecordingAck";
import type { BrowserRecordingDiscard } from "@shared/types/BrowserRecordingDiscard";
import type { BrowserRecordingEvent } from "@shared/types/BrowserRecordingEvent";
import type { BrowserRecordingRequest } from "@shared/types/BrowserRecordingRequest";
import type { BrowserRecordingResume } from "@shared/types/BrowserRecordingResume";
import type { BrowserRecordingStatus } from "@shared/types/BrowserRecordingStatus";
import type { BrowserReplayRequest } from "@shared/types/BrowserReplayRequest";
import type { GitAccountList } from "@shared/types/GitAccountList";
import type { GitBranchList } from "@shared/types/GitBranchList";
import type { GitAccountRef } from "@shared/types/GitAccountRef";
import type { GitCreatedRepository } from "@shared/types/GitCreatedRepository";
import type { GitCreateRepositoryRequest } from "@shared/types/GitCreateRepositoryRequest";
import type { GitProvider } from "@shared/types/GitProvider";
import type { GitRepositoryList } from "@shared/types/GitRepositoryList";
import type { GitRepositoryOwnerList } from "@shared/types/GitRepositoryOwnerList";
import type { GitSignInPrompt } from "@shared/types/GitSignInPrompt";
import type { GitUntrackLoss } from "@shared/types/GitUntrackLoss";
import type { GitBridge } from "@shared/types/GitBridge";
import type { GitMergePick } from "@shared/types/GitMergePick";
import type { GitMergeState } from "@shared/types/GitMergeState";
import type { MergeRecordCommits } from "@shared/types/MergeRecordCommits";
import type { OpenWorkspaceFromGitResult } from "@shared/types/OpenWorkspaceFromGitResult";
import type { WorkspaceGitCommitRequest } from "@shared/types/WorkspaceGitCommitRequest";
import type { WorkspaceGitMode } from "@shared/types/WorkspaceGitMode";
import type { WorkspaceBranch } from "@shared/types/WorkspaceBranch";
import type { BranchReviewResult } from "@shared/types/BranchReviewResult";
import type { BranchStatusResult } from "@shared/types/BranchStatusResult";
import type { MergeIntoBaseRequest } from "@shared/types/MergeIntoBaseRequest";
import type { MergeIntoBaseResult } from "@shared/types/MergeIntoBaseResult";
import type { PullRequestPageResult } from "@shared/types/PullRequestPageResult";
import type { WorkspaceGitStatus } from "@shared/types/WorkspaceGitStatus";
import type { WorkspacePendingChange } from "@shared/types/WorkspacePendingChange";
import type { BackgroundSettings } from "@shared/types/BackgroundSettings";
import type { WindowChromeRequest } from "@shared/types/WindowChromeState";
import type {
  UpdatePolicy,
  UpdatesBridge,
  UpdateStatus,
} from "@shared/types/UpdateStatus";
import { DEFAULT_UPDATE_POLICY } from "@shared/types/UpdateStatus";
import type { AssertionApplyResult } from "@shared/types/AssertionApplyResult";
import type { ResponseTimeCheckResult } from "@shared/types/ResponseTimeCheckResult";
import type { AssertionItem } from "@shared/types/AssertionItem";
import type { AssertionSuggestionResult } from "@shared/types/AssertionSuggestionResult";
import type { AssertionValidationResult } from "@shared/types/AssertionValidationResult";
import type { GrpcDiscoveryResult } from "@shared/types/GrpcDiscoveryResult";
import type { NodePreset } from "../types/NodePreset";
import type { NodePresetNodeType } from "../types/NodePresetNodeType";
import type { Project } from "../types/Project";
import type { DryRunResult } from "../types/DryRunResult";
import type { ProjectImportDryRunResult } from "../types/ProjectImportDryRunResult";
import type { ImportResult } from "../types/ImportResult";
import type { Run } from "../types/Run";
import type { RunArtifact } from "@shared/types/RunArtifact";
import type { ScopedEnvironment } from "../types/ScopedEnvironment";
import type { SecretMetadata } from "../types/SecretMetadata";
import type { SecretPublicKey } from "../types/SecretPublicKey";
import type { SecretScopeType } from "../types/SecretScopeType";
import type { Workflow } from "../types/Workflow";
import type { Workspace } from "../types/Workspace";
import { offers } from "./offers";
import { appName } from "@shared/utils/appName";

type Environment = ScopedEnvironment;
type JsonValue = unknown;
type IpcRun = Run & {
  readonly waitingFor?: string;
  readonly workspaceId?: string;
  readonly selectedEnvironmentId?: string | null;
  readonly failedNodes?: readonly string[] | null;
  readonly nodeStatuses?: Record<string, JsonValue>;
  readonly variables?: Record<string, JsonValue>;
  readonly workflowRev?: number | null;
  readonly iteration?: RunIteration | null;
  readonly resolvedSecrets?: readonly {
    readonly name: string;
    readonly scopeType: "environment" | "workspace" | null;
    readonly resolved: boolean;
  }[];
};

type IpcBridge = {
  readonly invoke: (
    domain: string,
    action: string,
    payload: unknown,
  ) => Promise<ContractResult<unknown>>;
  readonly onRunProgress: (
    runId: string,
    callback: (event: RunProgressEvent) => void,
  ) => () => void;
  readonly onRunStarted?: (
    callback: (event: RunStartedEvent) => void,
  ) => () => void;
  readonly onRunFinished?: (
    callback: (event: RunFinishedEvent) => void,
  ) => () => void;
  readonly onRunInputsMissing?: (
    callback: (event: RunInputsMissingEvent) => void,
  ) => () => void;
  readonly onProjectRunChanged?: (
    callback: (projectRun: ProjectRun) => void,
  ) => () => void;
  readonly onAgentWrite?: (
    callback: (event: AgentWriteEvent) => void,
  ) => () => void;
  readonly onWorkflowChanged?: (
    callback: (event: WorkflowChangedEvent) => void,
  ) => () => void;
};

type DesktopBridge = {
  readonly platform?: string;
  readonly applyChrome?: (request: WindowChromeRequest) => Promise<void>;
  readonly onCloseRequested: (handler: () => Promise<boolean>) => () => void;
  readonly screenReader?: boolean;
  readonly getBackground?: () => Promise<BackgroundSettings>;
  readonly setBackground?: (
    settings: BackgroundSettings,
  ) => Promise<BackgroundSettings>;
};

declare global {
  interface Window {
    __APIWEAVE_IPC__?: IpcBridge;
    __APIWEAVE_DESKTOP__?: DesktopBridge;
    __APIWEAVE_MCP__?: McpBridge;
    __APIWEAVE_UPDATES__?: UpdatesBridge;
    __APIWEAVE_AGENTS__?: AgentsBridge | WebAgentsBridge;
    __APIWEAVE_OAUTH__?: OAuthBridge;
    __APIWEAVE_NETWORK__?: NetworkBridge;
    __APIWEAVE_BROWSER__?: BrowserBridge;
    __APIWEAVE_GIT__?: GitBridge;
    __APIWEAVE_STORAGE__?: StorageBridge;
    __APIWEAVE_SCHEDULE__?: ScheduleBridge;
    __APIWEAVE_WEB__?: WebInterfaceBridge;
    apiweave?: typeof apiweave;
  }

  interface ImportMetaEnv {
    readonly VITE_APP_VERSION?: string;
  }

  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }
}

type GlobalWithApiweave = typeof globalThis & {
  __APIWEAVE_IPC__?: IpcBridge;
  __APIWEAVE_DESKTOP__?: DesktopBridge;
  __APIWEAVE_MCP__?: McpBridge;
  __APIWEAVE_UPDATES__?: UpdatesBridge;
  __APIWEAVE_AGENTS__?: AgentsBridge | WebAgentsBridge;
  __APIWEAVE_OAUTH__?: OAuthBridge;
  __APIWEAVE_NETWORK__?: NetworkBridge;
  __APIWEAVE_BROWSER__?: BrowserBridge;
  __APIWEAVE_GIT__?: GitBridge;
  __APIWEAVE_STORAGE__?: StorageBridge;
  __APIWEAVE_SCHEDULE__?: ScheduleBridge;
  __APIWEAVE_WEB__?: WebInterfaceBridge;
};

type ListResult<T> = { readonly items: readonly T[]; readonly total: number };
type WorkflowPatch = Partial<
  Omit<
    Workflow,
    "workspaceId" | "workflowId" | "rev" | "createdAt" | "updatedAt"
  >
>;
type CollectionPatch = Partial<
  Omit<
    Project,
    "workspaceId" | "collectionId" | "rev" | "createdAt" | "updatedAt"
  >
>;
type EnvironmentPatch = Partial<
  Omit<
    Environment,
    | "workspaceId"
    | "environmentId"
    | "rev"
    | "createdAt"
    | "updatedAt"
    | "description"
    | "swaggerDocUrl"
  >
> & {
  /** null clears the field. */
  readonly description?: string | null;
  readonly swaggerDocUrl?: string | null;
};
type ProjectBundle = Record<
  string,
  JsonValue | readonly JsonValue[] | undefined
>;
type ResolvedSecret = {
  readonly metadata: SecretMetadata;
  readonly resolvedScope: SecretScopeType;
};
type SecretScopeTarget = {
  readonly workspaceId: string;
  readonly scopeType: SecretScopeType;
  readonly scopeId: string;
  readonly name?: string;
};

export class IpcError extends Error {
  readonly code: ContractErrorCode;
  readonly details?: unknown;

  constructor(code: ContractErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = "IpcError";
    this.code = code;
    this.details = details;
  }
}

const globalApiweave = globalThis as GlobalWithApiweave;

function getIpcBridge(): IpcBridge {
  const bridge =
    globalThis.window?.__APIWEAVE_IPC__ ?? globalApiweave.__APIWEAVE_IPC__;
  if (!bridge) {
    throw new IpcError("denied", `${appName()} IPC bridge is not available`);
  }
  return bridge;
}

export const ipcClient = createApiweaveClient((domain, action, payload) =>
  getIpcBridge().invoke(domain, action, payload),
);

export async function invoke<T>(
  domain: string,
  action: string,
  payload?: unknown,
): Promise<T> {
  const result = (await ipcClient[domain]?.[action]?.(payload)) as
    | ContractResult<T>
    | undefined;
  if (!result) {
    throw new IpcError(
      "not_found",
      `No IPC client method: ${domain}.${action}`,
    );
  }
  if (result.ok) return result.data;
  throw new IpcError(
    result.error.code,
    result.error.message,
    result.error.details,
  );
}

export const apiweave = {
  /** Facts About reports, and opening the folder they name. */
  app: {
    info: () => invoke<AppInfo>("app", "info", {}),
    revealDataFolder: () => invoke<null>("app", "revealDataFolder", {}),
    /** Only a host that keeps what the page remembers answers this. */
    remember: (key: string, value: string | null) =>
      invoke<null>("app", "remember", { key, value }),
  },
  onboarding: {
    state: () => invoke<OnboardingState>("onboarding", "state", {}),
    finishSetup: () =>
      invoke<OnboardingState>("onboarding", "finishSetup", {}),
    dismissReleaseNotice: () =>
      invoke<OnboardingState>("onboarding", "dismissReleaseNotice", {}),
    saveSettingForLater: (settingId: string) =>
      invoke<OnboardingState>("onboarding", "saveSettingForLater", {
        settingId,
      }),
    clearSavedSetting: (settingId: string) =>
      invoke<OnboardingState>("onboarding", "clearSavedSetting", {
        settingId,
      }),
  },
  workspaces: {
    list: () => invoke<readonly Workspace[]>("workspaces", "list", {}),
    create: (
      input: Pick<Workspace, "name"> &
        Partial<Pick<Workspace, "slug" | "description" | "isPersonal">>,
    ) => invoke<Workspace>("workspaces", "create", input),
    get: (workspaceId: string) =>
      invoke<Workspace>("workspaces", "get", { workspaceId }),
    update: (
      workspaceId: string,
      patch: Partial<
        Pick<Workspace, "name" | "slug" | "description" | "isPersonal">
      >,
    ) => invoke<Workspace>("workspaces", "update", { workspaceId, ...patch }),
    delete: (workspaceId: string) =>
      invoke<null>("workspaces", "delete", { workspaceId }),
  },
  workflows: {
    create: (
      input: { readonly workspaceId: string } & WorkflowPatch &
        Pick<Workflow, "name">,
    ) => invoke<Workflow>("workflows", "create", input),
    get: (workspaceId: string, workflowId: string) =>
      invoke<Workflow>("workflows", "get", { workspaceId, workflowId }),
    list: (workspaceId: string, includeAttached?: boolean) =>
      invoke<ListResult<Workflow>>("workflows", "list", {
        workspaceId,
        includeAttached,
      }),
    /** The sidebar's rows — identity, project, revision, node count and move-warning references, no graph. In the saved order; with `includeAttached`, newest first. */
    listItems: (workspaceId: string, includeAttached?: boolean) =>
      invoke<ListResult<WorkflowListItem>>("workflows", "listItems", {
        workspaceId,
        includeAttached,
      }),
    /** The order the workspace's workflows outside a project are listed in. */
    reorder: (workspaceId: string, workflowIds: readonly string[]) =>
      invoke<{ readonly workflowIds: string[] }>("workflows", "reorder", {
        workspaceId,
        workflowIds,
      }),
    /** `expectedRevision` makes the save fail with `conflict` if someone else's edit landed first. */
    update: (
      workspaceId: string,
      workflowId: string,
      patch: WorkflowPatch & { readonly expectedRevision?: number },
    ) =>
      invoke<Workflow>("workflows", "update", {
        workspaceId,
        workflowId,
        ...patch,
      }),
    delete: (workspaceId: string, workflowId: string) =>
      invoke<null>("workflows", "delete", { workspaceId, workflowId }),
    /** Workflows whose name contains `query`, newest first, graph-free. */
    search: (workspaceId: string, query: string, limit: number) =>
      invoke<WorkflowSearchPage>("workflows", "search", {
        workspaceId,
        query,
        limit,
      }),
    /** Nodes in any workflow of the workspace, by label, method, URL path or extractor. */
    searchNodes: (workspaceId: string, query: string, limit: number) =>
      invoke<NodeSearchPage>("workflows", "searchNodes", {
        workspaceId,
        query,
        limit,
      }),
    /** Earlier versions, newest first, without their content. */
    listRevisions: (workspaceId: string, workflowId: string) =>
      invoke<WorkflowRevisionSummary[]>("workflows", "listRevisions", {
        workspaceId,
        workflowId,
      }),
    getRevision: (workspaceId: string, workflowId: string, revisionId: string) =>
      invoke<WorkflowRevision>("workflows", "getRevision", {
        workspaceId,
        workflowId,
        revisionId,
      }),
    /** Write a revision's content back; `conflict` when `expectedRevision` is stale. */
    restoreRevision: (input: {
      readonly workspaceId: string;
      readonly workflowId: string;
      readonly revisionId: string;
      readonly expectedRevision: number;
    }) => invoke<Workflow>("workflows", "restoreRevision", input),
    attachToCollection: (
      workspaceId: string,
      workflowId: string,
      collectionId: string | null,
    ) =>
      invoke<Workflow>("workflows", "attachToCollection", {
        workspaceId,
        workflowId,
        collectionId,
      }),
    setEnvironment: (
      workspaceId: string,
      workflowId: string,
      environmentId: string | null,
    ) =>
      invoke<Workflow>("workflows", "setEnvironment", {
        workspaceId,
        workflowId,
        environmentId,
      }),
    /** Copy a workflow in place as "<name> (copy)"; the copy keeps the source's project. */
    duplicate: (workspaceId: string, workflowId: string) =>
      invoke<Workflow>("workflows", "duplicate", { workspaceId, workflowId }),
    /**
     * Move a workflow to another workspace. `targetCollectionId` names a project
     * in the TARGET workspace (or null for unassigned); the selected environment
     * and any Call workflow targets left behind are cleared server-side, so show
     * the user what they lose before calling this.
     */
    moveToWorkspace: (
      workspaceId: string,
      workflowId: string,
      targetWorkspaceId: string,
      targetCollectionId: string | null,
    ) =>
      invoke<Workflow>("workflows", "moveToWorkspace", {
        workspaceId,
        workflowId,
        targetWorkspaceId,
        targetCollectionId,
      }),
    import: (input: {
      readonly workspaceId: string;
      readonly bundle: unknown;
      readonly createMissingEnvironments?: boolean;
      readonly sanitize?: boolean;
      readonly collectionId?: string;
    }) => invoke<ImportResult>("workflows", "import", input),
    dryRun: (workspaceId: string, bundle: unknown) =>
      invoke<DryRunResult>("workflows", "dryRun", { workspaceId, bundle }),
    /** An `.aweflow` bundle; secrets travel as references only. */
    export: (
      workspaceId: string,
      workflowId: string,
      includeEnvironment = true,
    ) =>
      invoke<unknown>("workflows", "export", {
        workspaceId,
        workflowId,
        includeEnvironment,
      }),
    // The parsers below answer a preview with `dryRun`, and parsed nodes
    // otherwise; both shapes belong to the importer UI that asked.
    importOpenapi: (input: {
      readonly workspaceId: string;
      readonly spec: string;
      readonly baseUrl?: string;
      readonly tagFilter?: readonly string[];
      readonly sanitize?: boolean;
      readonly schemaAssertions?: boolean;
      readonly dryRun?: boolean;
      readonly keep?: readonly string[];
    }) => invoke<unknown>("workflows", "importOpenapi", input),
    importOpenapiUrl: (input: {
      readonly workspaceId: string;
      readonly url: string;
      readonly baseUrl?: string;
      readonly tagFilter?: readonly string[];
      readonly sanitize?: boolean;
      readonly dryRun?: boolean;
    }) => invoke<unknown>("workflows", "importOpenapiUrl", input),
    importHar: (input: {
      readonly workspaceId: string;
      readonly data: Record<string, unknown>;
      readonly importMode?: "linear" | "grouped";
      readonly sanitize?: boolean;
      readonly dryRun?: boolean;
      readonly keep?: readonly string[];
    }) => invoke<unknown>("workflows", "importHar", input),
    importCurl: (input: {
      readonly workspaceId: string;
      readonly curlCommand: string;
      readonly sanitize?: boolean;
      readonly dryRun?: boolean;
      readonly parseOnly?: boolean;
      readonly workflowId?: string;
      readonly collectionId?: string;
    }) => invoke<unknown>("workflows", "importCurl", input),
    importWsdl: (input: {
      readonly workspaceId: string;
      readonly wsdlText: string;
      readonly endpointUrl?: string;
      readonly forceHttps?: boolean;
      readonly keep?: readonly string[];
    }) => invoke<unknown>("workflows", "importWsdl", input),
    saveTemplates: (
      workspaceId: string,
      workflowId: string,
      templates: readonly unknown[],
    ) =>
      invoke<Workflow>("workflows", "saveTemplates", {
        workspaceId,
        workflowId,
        templates,
      }),
  },
  /** Settings > Canvas, the part main owns. */
  canvasSettings: {
    get: () => invoke<CanvasSettings>("canvasSettings", "get"),
    set: (settings: CanvasSettings) =>
      invoke<CanvasSettings>("canvasSettings", "set", settings),
  },
  /** gRPC schema discovery for the gRPC node: reflection or inline .proto files in, services and methods out. */
  grpc: {
    discover: (input: {
      readonly schemaSource: "reflection" | "proto";
      readonly target?: string;
      readonly tls?: boolean;
      readonly sslVerify?: boolean;
      readonly protoFiles?: Readonly<Record<string, string>>;
    }) => invoke<GrpcDiscoveryResult>("grpc", "discover", input),
  },
  assertions: {
    suggest: (
      workspaceId: string,
      workflowId: string,
      runId: string,
      sourceNodeId: string,
    ) => invoke<AssertionSuggestionResult>("assertions", "suggest", {
      workspaceId,
      workflowId,
      runId,
      sourceNodeId,
    }),
    validate: (
      workspaceId: string,
      workflowId: string,
      sourceNodeId: string,
      rules: readonly AssertionItem[],
      runId?: string,
    ) => invoke<AssertionValidationResult>("assertions", "validate", {
      workspaceId,
      workflowId,
      sourceNodeId,
      rules,
      ...(runId !== undefined ? { runId } : {}),
    }),
    apply: (
      workspaceId: string,
      workflowId: string,
      expectedRevision: number,
      assertionNodeId: string,
      mode: "append" | "replace",
      rules: readonly AssertionItem[],
    ) => invoke<AssertionApplyResult>("assertions", "apply", {
      workspaceId,
      workflowId,
      expectedRevision,
      assertionNodeId,
      mode,
      rules,
    }),
    addResponseTimeCheck: (input: {
      readonly workspaceId: string;
      readonly workflowId: string;
      readonly method: string;
      readonly path: string;
      readonly maxMs: number;
    }) => invoke<ResponseTimeCheckResult>("assertions", "addResponseTimeCheck", input),
  },
  environments: {
    create: (
      input: { readonly workspaceId: string } & EnvironmentPatch &
        Pick<Environment, "name">,
    ) => invoke<Environment>("environments", "create", input),
    get: (workspaceId: string, environmentId: string) =>
      invoke<Environment>("environments", "get", {
        workspaceId,
        environmentId,
      }),
    list: (workspaceId: string) =>
      invoke<ListResult<Environment>>("environments", "list", { workspaceId }),
    update: (
      workspaceId: string,
      environmentId: string,
      patch: EnvironmentPatch,
    ) =>
      invoke<Environment>("environments", "update", {
        workspaceId,
        environmentId,
        ...patch,
      }),
    delete: (workspaceId: string, environmentId: string) =>
      invoke<null>("environments", "delete", { workspaceId, environmentId }),
    setDefault: (workspaceId: string, environmentId: string) =>
      invoke<Environment>("environments", "setDefault", {
        workspaceId,
        environmentId,
      }),
    duplicate: (
      workspaceId: string,
      environmentId: string,
      targetWorkspaceId?: string,
      name?: string,
    ) =>
      invoke<Environment>("environments", "duplicate", {
        workspaceId,
        environmentId,
        ...(targetWorkspaceId ? { targetWorkspaceId } : {}),
        ...(name ? { name } : {}),
      }),
    moveToWorkspace: (
      workspaceId: string,
      environmentId: string,
      targetWorkspaceId: string,
    ) =>
      invoke<Environment>("environments", "moveToWorkspace", {
        workspaceId,
        environmentId,
        targetWorkspaceId,
      }),
    setVariable: (
      workspaceId: string,
      environmentId: string,
      name: string,
      value: JsonValue,
    ) =>
      invoke<Environment>("environments", "setVariable", {
        workspaceId,
        environmentId,
        name,
        value,
      }),
    deleteVariable: (
      workspaceId: string,
      environmentId: string,
      name: string,
    ) =>
      invoke<Environment>("environments", "deleteVariable", {
        workspaceId,
        environmentId,
        name,
      }),
  },
  nodePresets: {
    create: (input: {
      readonly workspaceId: string;
      readonly name: string;
      readonly nodeType: NodePresetNodeType;
      readonly config?: Record<string, unknown>;
    }) => invoke<NodePreset>("nodePresets", "create", input),
    list: (workspaceId: string) =>
      invoke<ListResult<NodePreset>>("nodePresets", "list", { workspaceId }),
    update: (
      workspaceId: string,
      presetId: string,
      patch: {
        readonly name?: string;
        readonly nodeType?: NodePresetNodeType;
        readonly config?: Record<string, unknown>;
      },
    ) =>
      invoke<NodePreset>("nodePresets", "update", {
        workspaceId,
        presetId,
        ...patch,
      }),
    delete: (workspaceId: string, presetId: string) =>
      invoke<null>("nodePresets", "delete", { workspaceId, presetId }),
  },
  runs: {
    /** Records the response a run just produced as the baseline for a "matchesSnapshot" rule. */
    acceptSnapshot: (input: {
      readonly workspaceId: string;
      readonly workflowId: string;
      readonly nodeId: string;
      readonly ruleIndex: number;
      readonly value: JsonValue;
    }) => invoke<{ accepted: boolean; updatedAt: string }>("runs", "acceptSnapshot", input),
    /** What a run would read that is not set; omitting the environment uses the workflow's saved one. */
    checkInputs: (input: {
      readonly workspaceId: string;
      readonly workflowId: string;
      readonly selectedEnvironmentId?: string | null;
    }) => invoke<RunInputCheck>("runs", "checkInputs", input),
    create: (
      input: {
        readonly workspaceId: string;
        readonly workflowId: string;
        readonly waitMs?: number;
        readonly operationId?: string;
        /** Rerun part of the workflow, reusing an earlier run's upstream results. */
        readonly resume?: RunResumeRequest;
      } & Partial<IpcRun>,
    ) => invoke<IpcRun>("runs", "create", input),
    /** A data-driven run: the workflow once per row. Returns iteration 1's run. */
    createIterations: (input: {
      readonly workspaceId: string;
      readonly workflowId: string;
      readonly selectedEnvironmentId?: string | null;
      readonly rows: readonly IterationRow[];
    }) => invoke<IpcRun>("runs", "createIterations", input),
    /** A load run: the workflow in parallel. Returns iteration 1's run; its `iteration.groupId` names the load run. */
    createLoad: (input: {
      readonly workspaceId: string;
      readonly workflowId: string;
      readonly selectedEnvironmentId?: string | null;
      readonly rows?: readonly IterationRow[];
      readonly iterations: number;
      readonly concurrency: number;
      readonly durationMs?: number;
      readonly rampUpMs?: number;
      readonly thresholds?: readonly string[];
    }) => invoke<IpcRun>("runs", "createLoad", input),
    /** The finished load run of a group; null while it still runs. */
    loadResult: (workspaceId: string, groupId: string) =>
      invoke<LoadRun | null>("runs", "loadResult", { workspaceId, groupId }),
    loadReport: (workspaceId: string, groupId: string, format: ReportFormat) =>
      invoke<string>("runs", "loadReport", { workspaceId, groupId, format }),
    wait: (workspaceId: string, runId: string, waitMs?: number) =>
      invoke<IpcRun>("runs", "wait", waitMs === undefined ? { workspaceId, runId } : { workspaceId, runId, waitMs }),
    get: (workspaceId: string, runId: string) =>
      invoke<IpcRun>("runs", "get", { workspaceId, runId }),
    /** A finished run told step by step, for the Watch dialog. */
    film: (workspaceId: string, runId: string) =>
      invoke<RunFilm>("runs", "film", { workspaceId, runId }),
    /** A stored screenshot's bytes for the evidence tab, as base64. */
    getArtifact: (workspaceId: string, artifactId: string) =>
      invoke<RunArtifact>("runs", "getArtifact", {
        workspaceId,
        artifactId,
      }),
    listByWorkflow: (workspaceId: string, workflowId: string) =>
      invoke<ListResult<IpcRun>>("runs", "listByWorkflow", {
        workspaceId,
        workflowId,
      }),
    listByWorkspace: (workspaceId: string) =>
      invoke<ListResult<IpcRun>>("runs", "listByWorkspace", { workspaceId }),
    cancel: (workspaceId: string, runId: string) =>
      invoke<IpcRun>("runs", "cancel", { workspaceId, runId }),
    history: (input: {
      readonly workspaceId: string;
      readonly workflowId?: string;
      readonly status?: RunHistoryPage["items"][number]["status"];
      readonly limit?: number;
      readonly cursor?: string;
    }) => invoke<RunHistoryPage>("runs", "history", input),
    /**
     * Every project and workflow with its recent runs, latest run first: the
     * Home page. `environmentId` omitted uses the workspace's busiest
     * environment this week; null covers every environment. `workflowIds`
     * reads only those workflows (and their projects' run marks): the
     * refresh after a run, instead of the whole workspace.
     */
    overview: (input: {
      readonly workspaceId: string;
      readonly environmentId?: string | null;
      readonly workflowIds?: readonly string[];
    }) => invoke<RunOverview>("runs", "overview", input),
    /**
     * One workflow's on-demand detail for its expanded Home row: marks,
     * per-step timings for the displayed runs and edit markers.
     */
    workflowDetail: (input: {
      readonly workspaceId: string;
      readonly workflowId: string;
      readonly environmentId?: string | null;
      readonly runsPerWorkflow?: number;
    }) => invoke<RunWorkflowDetail>("runs", "workflowDetail", input),
    /**
     * Recent API operations by call activity: identity, callers, latency per
     * 3-hour slot over 7 days, usual/slower pace and call/failure counts.
     * `environmentId` omitted uses the workspace's busiest environment this
     * week; null covers every environment.
     */
    operations: (input: {
      readonly workspaceId: string;
      readonly environmentId?: string | null;
      readonly runsPerWorkflow?: number;
    }) => invoke<RunOperations>("runs", "operations", input),
    delete: (workspaceId: string, runId: string) =>
      invoke<null>("runs", "delete", { workspaceId, runId }),
    clearHistory: (workspaceId: string, workflowId: string) =>
      invoke<{ deleted: number }>("runs", "clearHistory", { workspaceId, workflowId }),
    report: (workspaceId: string, runId: string, format: ReportFormat) =>
      invoke<string>("runs", "report", { workspaceId, runId, format }),
  },
  secrets: {
    set: (input: {
      readonly workspaceId: string;
      readonly name: string;
      readonly scopeType: SecretScopeType;
      readonly scopeId: string;
      readonly keyId: string;
      readonly sealed: Uint8Array;
      readonly label?: string;
    }) => invoke<SecretMetadata>("secrets", "set", input),
    publicKey: (
      workspaceId: string,
      scopeType: SecretScopeType,
      scopeId: string,
    ) =>
      invoke<SecretPublicKey>("secrets", "publicKey", {
        workspaceId,
        scopeType,
        scopeId,
      }),
    list: (workspaceId: string, scopeType: SecretScopeType, scopeId: string) =>
      invoke<readonly SecretMetadata[]>("secrets", "list", {
        workspaceId,
        scopeType,
        scopeId,
      }),
    delete: (
      workspaceId: string,
      scopeType: SecretScopeType,
      scopeId: string,
      name: string,
    ) =>
      invoke<null>("secrets", "delete", {
        workspaceId,
        scopeType,
        scopeId,
        name,
      }),
    duplicate: (
      workspaceId: string,
      scopeType: SecretScopeType,
      scopeId: string,
      name: string,
      target: SecretScopeTarget,
    ) =>
      invoke<SecretMetadata>("secrets", "duplicate", {
        workspaceId,
        scopeType,
        scopeId,
        name,
        target,
      }),
    moveToScope: (
      workspaceId: string,
      scopeType: SecretScopeType,
      scopeId: string,
      name: string,
      target: SecretScopeTarget,
    ) =>
      invoke<SecretMetadata>("secrets", "moveToScope", {
        workspaceId,
        scopeType,
        scopeId,
        name,
        target,
      }),
    resolve: (
      workspaceId: string,
      chain: { readonly environmentId?: string; readonly workspaceId?: string },
      name: string,
    ) =>
      invoke<ResolvedSecret | null>("secrets", "resolve", {
        workspaceId,
        chain,
        name,
      }),
  },
  projects: {
    create: (
      input: { readonly workspaceId: string } & Partial<Project> &
        Pick<Project, "name">,
    ) => invoke<Project>("projects", "create", input),
    get: (workspaceId: string, collectionId: string) =>
      invoke<Project>("projects", "get", { workspaceId, collectionId }),
    list: (workspaceId: string) =>
      invoke<ListResult<Project>>("projects", "list", { workspaceId }),
    update: (
      workspaceId: string,
      collectionId: string,
      patch: CollectionPatch,
    ) =>
      invoke<Project>("projects", "update", {
        workspaceId,
        collectionId,
        ...patch,
      }),
    delete: (workspaceId: string, collectionId: string) =>
      invoke<null>("projects", "delete", { workspaceId, collectionId }),
    /** The order the workspace's projects are listed in. */
    reorder: (workspaceId: string, collectionIds: readonly string[]) =>
      invoke<{ readonly collectionIds: string[] }>("projects", "reorder", {
        workspaceId,
        collectionIds,
      }),
    /** The order a project runs its workflows in; each keeps its settings. */
    reorderWorkflows: (
      workspaceId: string,
      collectionId: string,
      workflowIds: readonly string[],
    ) =>
      invoke<Project>("projects", "reorderWorkflows", {
        workspaceId,
        collectionId,
        workflows: workflowIds.map((workflowId) => ({ workflowId })),
      }),
    /** Move a project and every workflow in it to another workspace. */
    moveToWorkspace: (
      workspaceId: string,
      collectionId: string,
      targetWorkspaceId: string,
    ) =>
      invoke<Project>("projects", "moveToWorkspace", {
        workspaceId,
        collectionId,
        targetWorkspaceId,
      }),
    addWorkflow: (
      workspaceId: string,
      collectionId: string,
      workflowId: string,
    ) =>
      invoke<Workflow>("projects", "addWorkflow", {
        workspaceId,
        collectionId,
        workflowId,
      }),
    listWorkflows: (workspaceId: string, collectionId: string) =>
      invoke<readonly Workflow[]>("projects", "listWorkflows", {
        workspaceId,
        collectionId,
      }),
    /** Run the project's enabled workflows in order against one environment (null for none). */
    run: (workspaceId: string, projectId: string, environmentId: string | null) =>
      invoke<ProjectRun>("projects", "run", {
        workspaceId,
        projectId,
        environmentId,
      }),
    getRun: (workspaceId: string, projectRunId: string) =>
      invoke<ProjectRun>("projects", "getRun", { workspaceId, projectRunId }),
    listRuns: (workspaceId: string, projectId: string) =>
      invoke<ListResult<ProjectRun>>("projects", "listRuns", {
        workspaceId,
        projectId,
      }),
    runReport: (
      workspaceId: string,
      projectRunId: string,
      format: ReportFormat,
    ) =>
      invoke<string>("projects", "runReport", {
        workspaceId,
        projectRunId,
        format,
      }),
    runFilm: (workspaceId: string, projectRunId: string) =>
      invoke<RunFilm>("projects", "runFilm", { workspaceId, projectRunId }),
    cancelRun: (workspaceId: string, projectRunId: string) =>
      invoke<ProjectRun>("projects", "cancelRun", {
        workspaceId,
        projectRunId,
      }),
    export: (
      workspaceId: string,
      projectId: string,
      includeEnvironments = true,
    ) =>
      invoke<ProjectBundle>("projects", "export", {
        workspaceId,
        projectId,
        includeEnvironments,
      }),
    import: (
      workspaceId: string,
      bundle: ProjectBundle,
      options: { readonly targetProjectId?: string; readonly projectName?: string } = {},
    ) =>
      invoke<unknown>("projects", "import", { workspaceId, bundle, ...options }),
    dryRun: (workspaceId: string, bundle: ProjectBundle) =>
      invoke<ProjectImportDryRunResult>("projects", "dryRun", {
        workspaceId,
        bundle,
      }),
    // A Postman Collection v2.1 (and optional Postman environment), as parsed JSON.
    previewPostman: (input: {
      readonly workspaceId: string;
      readonly collection: Record<string, unknown>;
      readonly environment?: Record<string, unknown>;
      readonly mode?: "folder" | "request";
      readonly projectName?: string;
      readonly keep?: readonly string[];
    }) => invoke<PostmanImportPreview>("projects", "previewPostman", input),
    importPostman: (input: {
      readonly workspaceId: string;
      readonly collection: Record<string, unknown>;
      readonly environment?: Record<string, unknown>;
      readonly mode?: "folder" | "request";
      readonly projectName?: string;
      readonly targetProjectId?: string;
      readonly keep?: readonly string[];
    }) => invoke<PostmanImportResult>("projects", "importPostman", input),
  },
} as const;

if (typeof window !== "undefined") {
  window.apiweave = apiweave;
}

export function onRunProgress(
  runId: string,
  callback: (event: RunProgressEvent) => void,
): () => void {
  return getIpcBridge().onRunProgress(runId, callback);
}

/**
 * Subscribe to every run that starts, whoever started it — including a run an
 * agent triggered over MCP, which no renderer call returned a runId for. Unkeyed
 * by design; see `RUN_STARTED_CHANNEL`.
 */
export function onRunStarted(
  callback: (event: RunStartedEvent) => void,
): () => void {
  return getIpcBridge().onRunStarted?.(callback) ?? (() => undefined);
}

/**
 * Subscribe to every run that reaches a terminal status, whoever started it and
 * whether or not this renderer saw it start. Unkeyed by design; see
 * `RUN_FINISHED_CHANNEL`.
 */
export function onRunFinished(
  callback: (event: RunFinishedEvent) => void,
): () => void {
  return getIpcBridge().onRunFinished?.(callback) ?? (() => undefined);
}

/**
 * Subscribe to every agent run refused for values that are not set. Unkeyed:
 * no renderer call asked for those runs; see `RUN_INPUTS_MISSING_CHANNEL`.
 */
export function onRunInputsMissing(
  callback: (event: RunInputsMissingEvent) => void,
): () => void {
  return getIpcBridge().onRunInputsMissing?.(callback) ?? (() => undefined);
}

/**
 * Subscribe to every change to any project run, whoever started it. Each event
 * carries the whole record; see `PROJECT_RUN_CHANGED_CHANNEL`.
 */
export function onProjectRunChanged(
  callback: (projectRun: ProjectRun) => void,
): () => void {
  return getIpcBridge().onProjectRunChanged?.(callback) ?? (() => undefined);
}

/**
 * Subscribe to every write an agent makes over MCP. Coarse — the domain and
 * action only; see `AGENT_WRITE_CHANNEL` for why the renderer needs it and why
 * it refetches rather than patches.
 */
export function onAgentWrite(
  callback: (event: AgentWriteEvent) => void,
): () => void {
  return getIpcBridge().onAgentWrite?.(callback) ?? (() => undefined);
}

/**
 * Subscribe to the return of a lost connection. What was sent in that time is
 * gone, so what follows events reads again. The browser's bridge says it once
 * for every list it has read again (`webBridge.ts`); one of them is enough.
 */
export function onReconnect(callback: () => void): () => void {
  return onAgentWrite((event) => {
    if (event.action === "reconnect" && event.domain === "workflows") callback();
  });
}

/** Subscribe to authoritative workflow writes made by another process or tab. */
export function onWorkflowChanged(callback: (event: WorkflowChangedEvent) => void): () => void {
  return getIpcBridge().onWorkflowChanged?.(callback) ?? (() => undefined);
}

function getDesktopBridge(): DesktopBridge | undefined {
  return (
    globalThis.window?.__APIWEAVE_DESKTOP__ ??
    globalApiweave.__APIWEAVE_DESKTOP__
  );
}

export const desktop = {
  /** `process.platform` in the desktop shell; null in a browser. */
  platform: (): string | null => getDesktopBridge()?.platform ?? null,
  /**
   * Repaint the window background and native controls for a theme, dimmed
   * while a dialog's backdrop dims the page, and hand main the preference it
   * remembers for the next launch. Resolves immediately outside Electron,
   * where there is no window to repaint.
   */
  applyChrome: (request: WindowChromeRequest): Promise<void> =>
    getDesktopBridge()?.applyChrome?.(request).catch(unwrapRemoteError) ??
    Promise.resolve(),
  /** Main's quit handshake: the handler resolves whether the window may close. */
  onCloseRequested: (handler: () => Promise<boolean>) =>
    getDesktopBridge()?.onCloseRequested(handler) ?? (() => undefined),
  /**
   * Whether the OS reports a screen reader, as main saw it at window creation.
   * False in a browser, which does not say whether a screen reader is there.
   */
  hasScreenReader: (): boolean => getDesktopBridge()?.screenReader === true,
  /** Undefined outside Electron: there is no tray or login item to manage. */
  getBackground: (): Promise<BackgroundSettings> | undefined =>
    getDesktopBridge()?.getBackground?.().catch(unwrapRemoteError),
  setBackground: (settings: BackgroundSettings): Promise<BackgroundSettings> =>
    getDesktopBridge()?.setBackground?.(settings).catch(unwrapRemoteError) ??
    Promise.reject(new Error("Background settings need the desktop app")),
} as const;

function getMcpBridge(): McpBridge | undefined {
  return globalThis.window?.__APIWEAVE_MCP__ ?? globalApiweave.__APIWEAVE_MCP__;
}

const MCP_UNAVAILABLE: McpStatus = {
  running: false,
  config: null,
  launcherPath: null,
  autoApproveAgentRuns: false,
};

const NO_AGENT_CONNECTIONS: AgentMcpConnections = {
  clients: [],
  nodePath: null,
  nodeProblem: null,
};

/** Controls for the opt-in loopback MCP server (Setup-MCP dialog). Returns null
 * status when the bridge is absent (e.g. web preview outside Electron). */
export const mcp = {
  isAvailable: (): boolean => getMcpBridge() !== undefined,
  getStatus: (): Promise<McpStatus> =>
    getMcpBridge()?.getStatus().catch(unwrapRemoteError) ??
    Promise.resolve(MCP_UNAVAILABLE),
  enable: (): Promise<McpStatus> =>
    getMcpBridge()?.enable().catch(unwrapRemoteError) ??
    Promise.resolve(MCP_UNAVAILABLE),
  disable: (): Promise<McpStatus> =>
    getMcpBridge()?.disable().catch(unwrapRemoteError) ??
    Promise.resolve(MCP_UNAVAILABLE),
  regenerateToken: (): Promise<McpStatus> =>
    getMcpBridge()?.regenerateToken().catch(unwrapRemoteError) ??
    Promise.resolve(MCP_UNAVAILABLE),
  listAgentApprovals: (): Promise<readonly AgentRunApproval[]> =>
    getMcpBridge()?.listAgentApprovals().catch(unwrapRemoteError) ??
    Promise.resolve([]),
  revokeAgentApproval: (approvalId: string): Promise<boolean> =>
    getMcpBridge()?.revokeAgentApproval(approvalId).catch(unwrapRemoteError) ??
    Promise.resolve(false),
  setAutoApproveAgentRuns: (enabled: boolean): Promise<McpStatus> =>
    getMcpBridge()?.setAutoApproveAgentRuns(enabled).catch(unwrapRemoteError) ??
    Promise.resolve(MCP_UNAVAILABLE),
  listAgentConnections: (): Promise<AgentMcpConnections> =>
    getMcpBridge()?.listAgentConnections().catch(unwrapRemoteError) ??
    Promise.resolve(NO_AGENT_CONNECTIONS),
  connectAgent: (clientId: string): Promise<AgentMcpConnections> =>
    getMcpBridge()?.connectAgent(clientId).catch(unwrapRemoteError) ??
    Promise.resolve(NO_AGENT_CONNECTIONS),
  disconnectAgent: (clientId: string): Promise<AgentMcpConnections> =>
    getMcpBridge()?.disconnectAgent(clientId).catch(unwrapRemoteError) ??
    Promise.resolve(NO_AGENT_CONNECTIONS),
} as const;

function getUpdatesBridge(): UpdatesBridge | undefined {
  return (
    globalThis.window?.__APIWEAVE_UPDATES__ ??
    globalApiweave.__APIWEAVE_UPDATES__
  );
}

const idleUpdateStatus: UpdateStatus = {
  state: "idle",
  currentVersion: "0.0.0",
  latestVersion: null,
  releaseUrl: null,
  downloadProgressPercent: null,
  supportsAutoInstall: false,
  policy: DEFAULT_UPDATE_POLICY,
  lastCheckedAt: null,
  error: null,
};

/** Controls for the Settings > Updates panel. Resolves to an idle status
 * when the bridge is absent. */
export const updates = {
  isAvailable: (): boolean => getUpdatesBridge() !== undefined,
  getStatus: (): Promise<UpdateStatus> =>
    getUpdatesBridge()?.getStatus().catch(unwrapRemoteError) ??
    Promise.resolve(idleUpdateStatus),
  check: (): Promise<UpdateStatus> =>
    getUpdatesBridge()?.check().catch(unwrapRemoteError) ??
    Promise.resolve(idleUpdateStatus),
  download: (): Promise<UpdateStatus> =>
    getUpdatesBridge()?.download().catch(unwrapRemoteError) ??
    Promise.resolve(idleUpdateStatus),
  setPolicy: (policy: UpdatePolicy): Promise<UpdateStatus> =>
    getUpdatesBridge()?.setPolicy(policy).catch(unwrapRemoteError) ??
    Promise.resolve(idleUpdateStatus),
  restartAndInstall: (): Promise<void> =>
    getUpdatesBridge()?.restartAndInstall().catch(unwrapRemoteError) ??
    Promise.resolve(),
  openReleasePage: (): Promise<void> =>
    getUpdatesBridge()?.openReleasePage().catch(unwrapRemoteError) ??
    Promise.resolve(),
  openLogFile: (): Promise<void> =>
    getUpdatesBridge()?.openLogFile().catch(unwrapRemoteError) ??
    Promise.resolve(),
  onStatusChanged: (callback: (status: UpdateStatus) => void): (() => void) =>
    getUpdatesBridge()?.onStatusChanged(callback) ?? (() => undefined),
} as const;

function getAgentsBridge(): AgentsBridge | WebAgentsBridge | undefined {
  return (
    globalThis.window?.__APIWEAVE_AGENTS__ ?? globalApiweave.__APIWEAVE_AGENTS__
  );
}

const agentsDesktopOnly = (): Promise<never> =>
  Promise.reject(new Error("Agents are only available in the desktop app"));

/**
 * Coding-agent roster, project paths and launching.
 *
 * Deliberately a sibling of `mcp` and `updates` rather than a domain on the
 * router facade: the router doubles as the MCP bridge's handler surface, and
 * process spawning does not belong there. See `AgentsBridge`.
 *
 * Every method degrades rather than throws when the bridge is absent, which is
 * the web preview outside Electron — there is no PATH to probe and nothing to
 * launch there, so an empty roster is the honest answer.
 */
export const agents = {
  isAvailable: (): boolean => getAgentsBridge() !== undefined,
  listRoster: (workspaceId: string): Promise<readonly AgentRosterEntry[]> =>
    getAgentsBridge()?.listRoster(workspaceId).catch(unwrapRemoteError) ??
    Promise.resolve([]),
  refreshAvailability: (
    workspaceId: string,
  ): Promise<readonly AgentRosterEntry[]> =>
    getAgentsBridge()
      ?.refreshAvailability(workspaceId)
      .catch(unwrapRemoteError) ?? Promise.resolve([]),
  saveCustomAgent: (
    workspaceId: string,
    definition: AgentDefinition,
  ): Promise<AgentRosterEntry> =>
    getAgentsBridge()
      ?.saveCustomAgent(workspaceId, definition)
      .catch(unwrapRemoteError) ?? agentsDesktopOnly(),
  deleteCustomAgent: (workspaceId: string, agentKey: string): Promise<void> =>
    getAgentsBridge()
      ?.deleteCustomAgent(workspaceId, agentKey)
      .catch(unwrapRemoteError) ?? Promise.resolve(),
  getDefaultAgentKey: (workspaceId: string): Promise<string> =>
    getAgentsBridge()
      ?.getDefaultAgentKey(workspaceId)
      .catch(unwrapRemoteError) ?? Promise.resolve(""),
  setDefaultAgentKey: (workspaceId: string, agentKey: string): Promise<void> =>
    getAgentsBridge()
      ?.setDefaultAgentKey(workspaceId, agentKey)
      .catch(unwrapRemoteError) ?? Promise.resolve(),
  resolveLocalPath: (
    workspaceId: string,
    scope: AgentScope,
  ): Promise<AgentPathResolution> =>
    getAgentsBridge()
      ?.resolveLocalPath(workspaceId, scope)
      .catch(unwrapRemoteError) ??
    Promise.resolve({ localPath: null, source: "none" as const }),
  chooseLocalPath: (
    workspaceId: string,
    scope: AgentScope,
  ): Promise<string | null> =>
    getAgentsBridge()
      ?.chooseLocalPath(workspaceId, scope)
      .catch(unwrapRemoteError) ?? Promise.resolve(null),
  clearLocalPath: (workspaceId: string, scope: AgentScope): Promise<void> =>
    getAgentsBridge()
      ?.clearLocalPath(workspaceId, scope)
      .catch(unwrapRemoteError) ?? Promise.resolve(),
  listSessions: (workspaceId: string): Promise<readonly AgentSession[]> =>
    getAgentsBridge()?.listSessions(workspaceId).catch(unwrapRemoteError) ??
    Promise.resolve([]),
  launchExternal: (request: AgentLaunchRequest): Promise<AgentSession> =>
    getAgentsBridge()?.launchExternal(request).catch(unwrapRemoteError) ??
    agentsDesktopOnly(),
  launchEmbedded: (request: AgentEmbeddedLaunchRequest): Promise<AgentSession> =>
    getAgentsBridge()?.launchEmbedded(request).catch(unwrapRemoteError) ??
    agentsDesktopOnly(),
  /**
   * Reopen a finished session's conversation. Rejects rather than resolving
   * without a bridge, as the launches do: there is a button behind this, and it
   * has to be able to say why nothing happened.
   */
  resumeSession: (
    sessionId: string,
    cols: number,
    rows: number,
  ): Promise<AgentSession> =>
    getAgentsBridge()
      ?.resumeSession(sessionId, cols, rows)
      .catch(unwrapRemoteError) ?? agentsDesktopOnly(),
  write: (sessionId: string, data: string): Promise<void> =>
    getAgentsBridge()?.write(sessionId, data).catch(unwrapRemoteError) ??
    Promise.resolve(),
  resize: (sessionId: string, cols: number, rows: number): Promise<void> =>
    getAgentsBridge()?.resize(sessionId, cols, rows).catch(unwrapRemoteError) ??
    Promise.resolve(),
  setPaused: (sessionId: string, paused: boolean): Promise<void> =>
    getAgentsBridge()?.setPaused(sessionId, paused).catch(unwrapRemoteError) ??
    Promise.resolve(),
  killSession: (sessionId: string): Promise<AgentSession> =>
    getAgentsBridge()?.killSession(sessionId).catch(unwrapRemoteError) ??
    agentsDesktopOnly(),
  /**
   * Forget a finished session's record. Resolves rather than rejects without a
   * bridge, matching `deleteCustomAgent`: outside the desktop shell there is no
   * session table, so there is nothing left to remove and nothing to report.
   */
  deleteSession: (sessionId: string): Promise<void> =>
    getAgentsBridge()?.deleteSession(sessionId).catch(unwrapRemoteError) ??
    Promise.resolve(),
  onSessionChanged: (
    callback: (event: AgentSessionEvent) => void,
  ): (() => void) =>
    getAgentsBridge()?.onSessionChanged(callback) ?? (() => undefined),
  /**
   * Attach to one session's live output.
   *
   * The listener goes on before the request, not after: the port is delivered by
   * a `window.postMessage` that main triggers while `attach` is still in flight,
   * so registering afterwards is a race this would lose about as often as it won.
   *
   * Resolves the unsubscribe when a live process was attached to, and `null`
   * when there was none — an ended session, or one from a previous run of the
   * app. The caller shows that as history rather than as a dead terminal.
   */
  attachOutput: async (
    sessionId: string,
    onEvent: (event: AgentOutputEvent) => void,
  ): Promise<(() => void) | null> => {
    const bridge = getAgentsBridge();
    if (bridge === undefined) return null;
    if ("attachOutput" in bridge) return bridge.attachOutput(sessionId, onEvent);

    let port: MessagePort | null = null;
    const onWindowMessage = (event: MessageEvent<unknown>): void => {
      const data = event.data;
      if (typeof data !== "object" || data === null) return;
      const announced = (data as Record<string, unknown>)[
        AGENT_OUTPUT_PORT_MESSAGE_KEY
      ];
      const delivered = event.ports[0];
      if (announced !== sessionId || delivered === undefined) return;
      port = delivered;
      delivered.onmessage = (message: MessageEvent<AgentOutputEvent>) => {
        onEvent(message.data);
      };
      // `onmessage` starts the port implicitly; `start()` here would be a
      // second, redundant claim.
    };
    window.addEventListener("message", onWindowMessage);

    const teardown = (): void => {
      window.removeEventListener("message", onWindowMessage);
      port?.close();
      port = null;
    };

    try {
      const attached = await bridge
        .attach(sessionId)
        .catch(unwrapRemoteError);
      if (!attached) {
        teardown();
        return null;
      }
      return teardown;
    } catch (error) {
      teardown();
      throw error;
    }
  },
} as const;

function getOAuthBridge(): OAuthBridge | undefined {
  return (
    globalThis.window?.__APIWEAVE_OAUTH__ ?? globalApiweave.__APIWEAVE_OAUTH__
  );
}

const oauthDesktopOnly = (): Promise<never> =>
  Promise.reject(new Error("OAuth sign-in is only available in the desktop app"));

/**
 * OAuth 2.0 sign-in for HTTP nodes (Get token, its status, Clear token). A
 * sibling of `agents`, off the router facade: see `OAuthBridge`.
 */
export const oauth = {
  authorize: (request: OAuthTokenRequest): Promise<OAuthTokenStatus> =>
    getOAuthBridge()?.authorize(request).catch(unwrapRemoteError) ??
    oauthDesktopOnly(),
  status: (request: OAuthTokenRequest): Promise<OAuthTokenStatus> =>
    getOAuthBridge()?.status(request).catch(unwrapRemoteError) ??
    oauthDesktopOnly(),
  clear: (request: OAuthTokenRequest): Promise<OAuthTokenStatus> =>
    getOAuthBridge()?.clear(request).catch(unwrapRemoteError) ??
    oauthDesktopOnly(),
} as const;

function getNetworkBridge(): NetworkBridge | undefined {
  return (
    globalThis.window?.__APIWEAVE_NETWORK__ ??
    globalApiweave.__APIWEAVE_NETWORK__
  );
}

const networkDesktopOnly = (): Promise<never> =>
  Promise.reject(
    new Error("Network settings are only available in the desktop app"),
  );

/** Electron wraps an error thrown in main as "Error invoking remote method 'x': Error: <message>". */
function unwrapRemoteError(error: unknown): never {
  const message = error instanceof Error ? error.message : String(error);
  throw new Error(
    message.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, ""),
  );
}

/** Settings > Network. A sibling of `oauth`, off the router facade: see `NetworkBridge`. */
export const network = {
  get: (): Promise<NetworkSettingsState> =>
    getNetworkBridge()?.get().catch(unwrapRemoteError) ?? networkDesktopOnly(),
  save: (update: NetworkSettingsUpdate): Promise<NetworkSettingsState> =>
    getNetworkBridge()?.save(update).catch(unwrapRemoteError) ??
    networkDesktopOnly(),
  chooseFile: (): Promise<string | null> =>
    getNetworkBridge()?.chooseFile().catch(unwrapRemoteError) ??
    networkDesktopOnly(),
} as const;

function getScheduleBridge(): ScheduleBridge | undefined {
  return globalThis.window?.__APIWEAVE_SCHEDULE__ ?? globalApiweave.__APIWEAVE_SCHEDULE__;
}

const scheduleDesktopOnly = (): Promise<never> =>
  Promise.reject(new Error("Schedules are only available in the desktop app"));

/** A project's schedule, off the router facade: see `ScheduleBridge`. */
export const schedule = {
  isAvailable: (): boolean => getScheduleBridge() !== undefined,
  get: (request: { workspaceId: string; projectId: string }): Promise<ProjectSchedule | null> =>
    getScheduleBridge()?.get(request).catch(unwrapRemoteError) ?? scheduleDesktopOnly(),
  preview: (request: {
    workspaceId: string;
    projectId: string;
    environmentId: string | null;
  }): Promise<readonly ScheduleSecretUse[]> =>
    getScheduleBridge()?.preview(request).catch(unwrapRemoteError) ?? scheduleDesktopOnly(),
  save: (request: ProjectScheduleSave): Promise<ProjectSchedule> =>
    getScheduleBridge()?.save(request).catch(unwrapRemoteError) ?? scheduleDesktopOnly(),
  remove: (request: { workspaceId: string; projectId: string }): Promise<void> =>
    getScheduleBridge()?.remove(request).catch(unwrapRemoteError) ?? scheduleDesktopOnly(),
} as const;

/** Subscribe to the click on a failed scheduled run's notification, which only the window is told of. */
export function onScheduleOpen(
  callback: (event: ScheduleOpenEvent) => void,
): () => void {
  return getScheduleBridge()?.onOpen(callback) ?? (() => undefined);
}

function getStorageBridge(): StorageBridge | undefined {
  return (
    globalThis.window?.__APIWEAVE_STORAGE__ ??
    globalApiweave.__APIWEAVE_STORAGE__
  );
}

const storageDesktopOnly = (): Promise<never> =>
  Promise.reject(
    new Error("Storage settings are only available in the desktop app"),
  );

/** Settings > Storage. A sibling of `network`, off the router facade: see `StorageBridge`. */
export const storage = {
  isAvailable: (): boolean => getStorageBridge() !== undefined,
  getSettings: (): Promise<StorageSettings> =>
    getStorageBridge()?.getSettings().catch(unwrapRemoteError) ??
    storageDesktopOnly(),
  saveSettings: (settings: StorageSettings): Promise<StorageSettings> =>
    getStorageBridge()?.saveSettings(settings).catch(unwrapRemoteError) ??
    storageDesktopOnly(),
  usage: (): Promise<StorageUsage> =>
    getStorageBridge()?.usage().catch(unwrapRemoteError) ?? storageDesktopOnly(),
  preview: (
    settings: StorageSettings,
  ): Promise<Readonly<Record<StorageDataKind, number>>> =>
    getStorageBridge()?.preview(settings).catch(unwrapRemoteError) ??
    storageDesktopOnly(),
  purge: (kind: StorageDataKind): Promise<{ readonly deleted: number }> =>
    getStorageBridge()?.purge(kind).catch(unwrapRemoteError) ??
    storageDesktopOnly(),
  compact: (): Promise<{ readonly freedBytes: number }> =>
    getStorageBridge()?.compact().catch(unwrapRemoteError) ??
    storageDesktopOnly(),
} as const;

function getWebInterfaceBridge(): WebInterfaceBridge | undefined {
  return (
    globalThis.window?.__APIWEAVE_WEB__ ?? globalApiweave.__APIWEAVE_WEB__
  );
}

const webInterfaceDesktopOnly = (): Promise<never> =>
  Promise.reject(
    new Error("The web interface is only controlled from the desktop app"),
  );

/** Settings > Web interface. A sibling of `storage`, off the router facade: see `WebInterfaceBridge`. */
export const webInterface = {
  isAvailable: (): boolean => getWebInterfaceBridge() !== undefined,
  getStatus: (): Promise<WebInterfaceStatus> =>
    getWebInterfaceBridge()?.getStatus().catch(unwrapRemoteError) ??
    webInterfaceDesktopOnly(),
  setEnabled: (enabled: boolean): Promise<WebInterfaceStatus> =>
    getWebInterfaceBridge()?.setEnabled(enabled).catch(unwrapRemoteError) ??
    webInterfaceDesktopOnly(),
  openInBrowser: (): Promise<void> =>
    getWebInterfaceBridge()?.openInBrowser().catch(unwrapRemoteError) ??
    webInterfaceDesktopOnly(),
  copySignInLink: (): Promise<void> =>
    getWebInterfaceBridge()?.copySignInLink().catch(unwrapRemoteError) ??
    webInterfaceDesktopOnly(),
  setSignInRequired: (required: boolean): Promise<WebInterfaceStatus> =>
    getWebInterfaceBridge()?.setSignInRequired(required).catch(unwrapRemoteError) ??
    webInterfaceDesktopOnly(),
} as const;

function getBrowserBridge(): BrowserBridge | undefined {
  return (
    globalThis.window?.__APIWEAVE_BROWSER__ ??
    globalApiweave.__APIWEAVE_BROWSER__
  );
}

const browserDesktopOnly = (): Promise<never> =>
  Promise.reject(
    new Error("Browsers are only available in the desktop app"),
  );

/** Settings > Browser and recording. A sibling of `network`, off the router facade: see `BrowserBridge`. */
export const browser = {
  getSettings: (): Promise<BrowserSettings> =>
    getBrowserBridge()?.getSettings().catch(unwrapRemoteError) ??
    browserDesktopOnly(),
  setSettings: (settings: BrowserSettings): Promise<BrowserSettings> =>
    getBrowserBridge()?.setSettings(settings).catch(unwrapRemoteError) ??
    browserDesktopOnly(),
  listInstalled: (force?: boolean): Promise<readonly BrowserChannel[]> =>
    getBrowserBridge()?.listInstalled(force).catch(unwrapRemoteError) ??
    browserDesktopOnly(),
  installFirefox: (): Promise<FirefoxInstallStatus> =>
    getBrowserBridge()?.installFirefox().catch(unwrapRemoteError) ??
    browserDesktopOnly(),
  cancelFirefoxInstall: (): Promise<void> =>
    getBrowserBridge()?.cancelFirefoxInstall().catch(unwrapRemoteError) ??
    browserDesktopOnly(),
  firefoxInstallStatus: (): Promise<FirefoxInstallStatus> => {
    if (!offers("browser-install")) return Promise.resolve({ state: "idle" });
    return (
      getBrowserBridge()?.firefoxInstallStatus().catch(unwrapRemoteError) ??
      browserDesktopOnly()
    );
  },
  onFirefoxInstallStatus: (
    callback: (status: FirefoxInstallStatus) => void,
  ): (() => void) =>
    getBrowserBridge()?.onFirefoxInstallStatus(callback) ?? (() => undefined),
  startRecording: (request: BrowserRecordingRequest): Promise<BrowserRecordingStatus> =>
    getBrowserBridge()?.startRecording(request).catch(unwrapRemoteError) ??
    browserDesktopOnly(),
  stopRecording: (): Promise<void> =>
    getBrowserBridge()?.stopRecording().catch(unwrapRemoteError) ??
    browserDesktopOnly(),
  recordingStatus: (): Promise<BrowserRecordingResume | null> =>
    getBrowserBridge()?.recordingStatus().catch(unwrapRemoteError) ??
    Promise.resolve(null),
  ackRecording: (ack: BrowserRecordingAck): Promise<void> =>
    getBrowserBridge()?.ackRecording(ack).catch(unwrapRemoteError) ??
    browserDesktopOnly(),
  discardRecording: (discard: BrowserRecordingDiscard): Promise<void> =>
    getBrowserBridge()?.discardRecording(discard).catch(unwrapRemoteError) ??
    browserDesktopOnly(),
  repickElement: (request: BrowserReplayRequest): Promise<void> =>
    getBrowserBridge()?.repickElement(request).catch(unwrapRemoteError) ??
    browserDesktopOnly(),
  rerecordFrom: (request: BrowserReplayRequest): Promise<BrowserRecordingStatus | null> =>
    getBrowserBridge()?.rerecordFrom(request).catch(unwrapRemoteError) ??
    browserDesktopOnly(),
  recordAfter: (request: BrowserReplayRequest): Promise<BrowserRecordingStatus | null> =>
    getBrowserBridge()?.recordAfter(request).catch(unwrapRemoteError) ??
    browserDesktopOnly(),
  /** Recording events; a no-op outside the desktop app, where nothing can record. */
  onRecording: (callback: (event: BrowserRecordingEvent) => void): (() => void) =>
    getBrowserBridge()?.onRecording(callback) ?? (() => undefined),
} as const;

function getGitBridge(): GitBridge | undefined {
  return globalThis.window?.__APIWEAVE_GIT__ ?? globalApiweave.__APIWEAVE_GIT__;
}

const gitDesktopOnly = (): Promise<never> =>
  Promise.reject(
    new Error("Version history is only available in the desktop app"),
  );

/**
 * A workspace's version history in git. A sibling of `network`, off
 * the router facade: see `GitBridge`. Every call but `openFromGit` resolves to
 * the workspace's status after it.
 */
export const git = {
  isAvailable: (): boolean => getGitBridge() !== undefined,
  status: (workspaceId: string): Promise<WorkspaceGitStatus> =>
    getGitBridge()?.status(workspaceId).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  statusAll: (): Promise<readonly WorkspaceGitStatus[]> =>
    getGitBridge()?.statusAll().catch(unwrapRemoteError) ?? gitDesktopOnly(),
  track: (workspaceId: string): Promise<WorkspaceGitStatus> =>
    getGitBridge()?.track(workspaceId).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  untrackLoss: (workspaceId: string): Promise<GitUntrackLoss | null> =>
    getGitBridge()?.untrackLoss(workspaceId).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  untrack: (
    workspaceId: string,
    confirm?: string,
  ): Promise<WorkspaceGitStatus> =>
    getGitBridge()?.untrack(workspaceId, confirm).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  setMode: (
    workspaceId: string,
    mode: WorkspaceGitMode,
  ): Promise<WorkspaceGitStatus> =>
    getGitBridge()?.setMode(workspaceId, mode).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  syncNow: (
    workspaceId: string,
    request?: WorkspaceGitCommitRequest,
  ): Promise<WorkspaceGitStatus> =>
    getGitBridge()?.syncNow(workspaceId, request).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  pendingChanges: (
    workspaceId: string,
  ): Promise<readonly WorkspacePendingChange[]> =>
    getGitBridge()?.pendingChanges(workspaceId).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  mergeState: (
    workspaceId: string,
    picks?: readonly GitMergePick[],
  ): Promise<GitMergeState> =>
    getGitBridge()?.mergeState(workspaceId, picks).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  saveMergePicks: (
    workspaceId: string,
    picks: readonly GitMergePick[],
  ): Promise<GitMergeState> =>
    getGitBridge()?.saveMergePicks(workspaceId, picks).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  mergeRecordCommits: (
    workspaceId: string,
    recordIds: readonly string[],
  ): Promise<readonly MergeRecordCommits[]> =>
    getGitBridge()?.mergeRecordCommits(workspaceId, recordIds).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  resolveMerge: (
    workspaceId: string,
    picks: readonly GitMergePick[],
    request?: WorkspaceGitCommitRequest,
  ): Promise<WorkspaceGitStatus> =>
    getGitBridge()?.resolveMerge(workspaceId, picks, request).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  abandonMerge: (workspaceId: string): Promise<WorkspaceGitStatus> =>
    getGitBridge()?.abandonMerge(workspaceId).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  connectRemote: (
    workspaceId: string,
    url: string,
    account: GitAccountRef | null = null,
    branch?: string,
  ): Promise<WorkspaceGitStatus> => {
    const bridge = getGitBridge();
    if (bridge === undefined) return gitDesktopOnly();
    return (branch === undefined
      ? bridge.connectRemote(workspaceId, url, account)
      : bridge.connectRemote(workspaceId, url, account, branch)
    ).catch(unwrapRemoteError);
  },
  setAccount: (
    workspaceId: string,
    account: GitAccountRef | null,
  ): Promise<WorkspaceGitStatus> =>
    getGitBridge()?.setAccount(workspaceId, account).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  disconnectRemote: (workspaceId: string): Promise<WorkspaceGitStatus> =>
    getGitBridge()?.disconnectRemote(workspaceId).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  discardLocalChanges: (workspaceId: string): Promise<WorkspaceGitStatus> =>
    getGitBridge()?.discardLocalChanges(workspaceId).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  openFromGit: (
    url: string,
    account: GitAccountRef | null = null,
    branch?: string,
  ): Promise<OpenWorkspaceFromGitResult> => {
    const bridge = getGitBridge();
    if (bridge === undefined) return gitDesktopOnly();
    return (branch === undefined
      ? bridge.openFromGit(url, account)
      : bridge.openFromGit(url, account, branch)
    ).catch(unwrapRemoteError);
  },
  listRemoteBranches: (
    url: string,
    account: GitAccountRef | null = null,
  ): Promise<GitBranchList> =>
    getGitBridge()?.listRemoteBranches(url, account).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  listBranches: (
    workspaceId: string,
    refresh = false,
  ): Promise<readonly WorkspaceBranch[]> =>
    getGitBridge()?.listBranches(workspaceId, refresh).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  branchReview: (workspaceId: string, refresh = false): Promise<BranchReviewResult> =>
    getGitBridge()?.branchReview(workspaceId, refresh).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  updateFromBase: (
    workspaceId: string,
    request?: WorkspaceGitCommitRequest,
  ): Promise<BranchStatusResult> =>
    getGitBridge()
      ?.updateFromBase(workspaceId, request)
      .catch(unwrapRemoteError) ?? gitDesktopOnly(),
  mergeIntoBase: (
    workspaceId: string,
    request: MergeIntoBaseRequest,
  ): Promise<MergeIntoBaseResult> =>
    getGitBridge()
      ?.mergeIntoBase(workspaceId, request)
      .catch(unwrapRemoteError) ?? gitDesktopOnly(),
  deleteBranch: (
    workspaceId: string,
    name: string,
    options?: { readonly confirm?: string },
  ): Promise<BranchStatusResult> =>
    getGitBridge()
      ?.deleteBranch(workspaceId, name, options)
      .catch(unwrapRemoteError) ?? gitDesktopOnly(),
  pullRequestPage: (
    workspaceId: string,
    request?: WorkspaceGitCommitRequest,
  ): Promise<PullRequestPageResult> =>
    getGitBridge()
      ?.pullRequestPage(workspaceId, request)
      .catch(unwrapRemoteError) ?? gitDesktopOnly(),
  createBranch: (
    workspaceId: string,
    branch: string,
    from?: string,
  ): Promise<WorkspaceGitStatus> =>
    getGitBridge()
      ?.createBranch(workspaceId, branch, from)
      .catch(unwrapRemoteError) ?? gitDesktopOnly(),
  switchBranch: (
    workspaceId: string,
    branch: string,
  ): Promise<WorkspaceGitStatus> =>
    getGitBridge()?.switchBranch(workspaceId, branch).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  listAccounts: (): Promise<GitAccountList> => {
    if (!offers("accounts")) return Promise.resolve({ accounts: [], clis: [] });
    return (
      getGitBridge()?.listAccounts().catch(unwrapRemoteError) ??
      gitDesktopOnly()
    );
  },
  signIn: (provider: GitProvider, host: string): Promise<GitAccountRef> =>
    getGitBridge()?.signIn(provider, host).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  cancelSignIn: (): Promise<void> =>
    getGitBridge()?.cancelSignIn().catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  openSignInPage: (): Promise<void> =>
    getGitBridge()?.openSignInPage().catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  onSignInPrompt: (
    callback: (prompt: GitSignInPrompt) => void,
  ): (() => void) =>
    getGitBridge()?.onSignInPrompt(callback) ?? (() => undefined),
  listOwners: (account: GitAccountRef): Promise<GitRepositoryOwnerList> =>
    getGitBridge()?.listOwners(account).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  createRepository: (
    account: GitAccountRef,
    request: GitCreateRepositoryRequest,
  ): Promise<GitCreatedRepository> =>
    getGitBridge()?.createRepository(account, request).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  listRepositories: (account: GitAccountRef): Promise<GitRepositoryList> =>
    getGitBridge()?.listRepositories(account).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  listTaggedWorkspaces: (account: GitAccountRef): Promise<GitRepositoryList> =>
    getGitBridge()?.listTaggedWorkspaces(account).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  /** The folder of the user's code a workspace follows; null with none linked. */
  codeFolder: (workspaceId: string): Promise<CodeFolder | null> => {
    if (!offers("accounts")) return Promise.resolve(null);
    return (
      getGitBridge()?.codeFolder(workspaceId).catch(unwrapRemoteError) ??
      Promise.resolve(null)
    );
  },
  chooseCodeFolder: (workspaceId: string): Promise<CodeFolder | null> =>
    getGitBridge()?.chooseCodeFolder(workspaceId).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  clearCodeFolder: (workspaceId: string): Promise<void> =>
    getGitBridge()?.clearCodeFolder(workspaceId).catch(unwrapRemoteError) ??
    gitDesktopOnly(),
  codePullRequest: (workspaceId: string): Promise<CodePullRequest | null> => {
    if (!offers("accounts")) return Promise.resolve(null);
    return (
      getGitBridge()?.codePullRequest(workspaceId).catch(unwrapRemoteError) ??
      Promise.resolve(null)
    );
  },
  // Never holds up a switch: no bridge, a refusal or silence all read as nobody.
  agentAtWork: (workspaceId: string): Promise<AgentAtWork | null> => {
    if (!offers("agents")) return Promise.resolve(null);
    return getGitBridge()?.agentAtWork(workspaceId) ?? Promise.resolve(null);
  },
  onAgentBranch: (
    callback: (change: AgentBranchChange) => void,
  ): (() => void) =>
    getGitBridge()?.onAgentBranch(callback) ?? (() => undefined),
  onEditsSettleRequested: (
    handler: (workspaceId: string) => Promise<boolean>,
  ): (() => void) =>
    getGitBridge()?.onEditsSettleRequested(handler) ?? (() => undefined),
  onEditsSettleEnded: (callback: (workspaceId: string) => void): (() => void) =>
    getGitBridge()?.onEditsSettleEnded(callback) ?? (() => undefined),
  onStatusChanged: (
    callback: (status: WorkspaceGitStatus) => void,
  ): (() => void) =>
    getGitBridge()?.onStatusChanged(callback) ?? (() => undefined),
} as const;
