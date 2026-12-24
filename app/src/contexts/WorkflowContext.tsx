import {
  createContext,
  useContext,
  useReducer,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from "react";
import { usePalette } from "./PaletteContext";
import { isWorkflowBoundaryNode } from "@shared/graph/boundaries";
import type { JsonValue } from "@shared/types/JsonValue";
import type { CanvasLayout } from "@shared/types/CanvasLayout";
import type { WorkflowBrowserSettings } from "@shared/types/WorkflowBrowserSettings";
import type {
  WorkflowAction,
  WorkflowContextValue,
  WorkflowProviderProps,
  WorkflowState,
  WorkflowVariables,
} from "../types";

const WorkflowContext = createContext<WorkflowContextValue | null>(null);

export const useWorkflow = (): WorkflowContextValue => {
  const context = useContext(WorkflowContext);
  if (!context) {
    throw new Error("useWorkflow must be used within a WorkflowProvider");
  }
  return context;
};

const shallowEqual = (
  left: Record<string, unknown>,
  right: Record<string, unknown>,
): boolean => {
  if (left === right) return true;
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  if (leftKeys.length !== rightKeys.length) return false;
  for (const key of leftKeys) {
    if (left[key] !== right[key]) return false;
  }
  return true;
};

const resolveSetStateAction = <T,>(
  currentValue: T,
  nextValue: React.SetStateAction<T>,
): T =>
  typeof nextValue === "function"
    ? (nextValue as (previousValue: T) => T)(currentValue)
    : nextValue;

function workflowReducer(
  current: WorkflowState,
  action: WorkflowAction,
): WorkflowState {
  switch (action.type) {
    case "set-variables":
      return {
        ...current,
        variables: resolveSetStateAction(current.variables, action.value),
      };
    case "update-variable":
      return {
        ...current,
        variables: {
          ...current.variables,
          [action.varName]: action.varValue,
        },
      };
    case "delete-variable": {
      const updated = { ...current.variables };
      delete updated[action.varName];
      return { ...current, variables: updated };
    }
    case "delete-variables": {
      const updated = { ...current.variables };
      action.varNames.forEach((name) => delete updated[name]);
      return { ...current, variables: updated };
    }
    case "update-variables":
      return { ...current, variables: action.value };
    case "register-extractors":
      // Never touches `variables`: an extractor's name is derived from the
      // graph, and writing it into the persisted map made the canvas differ
      // from every snapshot that did not seed it, so autosave bumped `rev`.
      return shallowEqual(current.extractorVariables, action.value)
        ? current
        : { ...current, extractorVariables: action.value };
    case "set-browser":
      return { ...current, browser: action.value };
    case "set-canvas-layout":
      return { ...current, canvasLayout: action.value };
    default:
      return current;
  }
}

export const WorkflowProvider = ({
  children,
  workflowId,
  initialWorkflow,
}: WorkflowProviderProps) => {
  const wf = initialWorkflow as
    | {
        variables?: WorkflowVariables;
        browser?: WorkflowBrowserSettings;
        canvasLayout?: CanvasLayout | null;
        nodeTemplates?: {
          type?: string;
          label?: string;
          config?: {
            url?: string;
            method?: string;
            headers?: string;
            body?: string;
            queryParams?: string;
            pathVariables?: string;
            cookies?: string;
            timeout?: number;
            openapiMeta?: unknown;
            responseSchemas?: Record<string, JsonValue>;
          };
        }[];
      }
    | undefined;

  const onVariablesDeletedRef = useRef<((varNames: string[]) => void) | null>(
    null,
  );

  const [state, dispatch] = useReducer(workflowReducer, {
    variables: wf?.variables ?? {},
    browser: wf?.browser ?? {},
    extractorVariables: {},
    canvasLayout: wf?.canvasLayout ?? null,
  });

  const { addImportedGroup, removeImportedGroup } = usePalette();

  useEffect(() => {
    const templateGroupId = `workflow-templates-${workflowId}`;
    const openApiGroupId = `openapi-${workflowId}`;
    const harGroupId = `har-${workflowId}`;
    const curlGroupId = `curl-${workflowId}`;

    return () => {
      removeImportedGroup(templateGroupId);
      removeImportedGroup(openApiGroupId);
      removeImportedGroup(harGroupId);
      removeImportedGroup(curlGroupId);
    };
  }, [workflowId, removeImportedGroup]);

  useEffect(() => {
    // A template is an imported request. Start/End nodes a previous import
    // stored as templates are not: they would return as a GET "Start". A
    // template without a `type` stays — the palette can still drop it.
    const templateNodes = (wf?.nodeTemplates ?? []).filter(
      (node) => !isWorkflowBoundaryNode(node),
    );
    if (templateNodes.length === 0) {
      return;
    }

    const templateItems = templateNodes.map((node) => ({
      label: node.label ?? node.config?.url ?? "Request",
      url: node.config?.url ?? "",
      method: node.config?.method ?? "GET",
      headers: node.config?.headers ?? "",
      body: node.config?.body ?? "",
      queryParams: node.config?.queryParams ?? "",
      pathVariables: node.config?.pathVariables ?? "",
      cookies: node.config?.cookies ?? "",
      timeout: node.config?.timeout ?? 30,
      openapiMeta: node.config?.openapiMeta ?? null,
      ...(node.config?.responseSchemas
        ? { responseSchemas: node.config.responseSchemas }
        : {}),
    }));

    addImportedGroup({
      title: "Workflow templates",
      id: `workflow-templates-${workflowId}`,
      items: templateItems,
    });
  }, [workflowId, wf, addImportedGroup]);

  const updateVariable = useCallback((varName: string, varValue: JsonValue) => {
    dispatch({ type: "update-variable", varName, varValue });
  }, []);

  const deleteVariable = useCallback((varName: string) => {
    dispatch({ type: "delete-variable", varName });
  }, []);

  const deleteVariablesWithCleanup = useCallback((varNames: string[]) => {
    dispatch({ type: "delete-variables", varNames });
    if (onVariablesDeletedRef.current) {
      onVariablesDeletedRef.current(varNames);
    }
  }, []);

  const updateVariables = useCallback((newVariables: WorkflowVariables) => {
    dispatch({ type: "update-variables", value: newVariables });
  }, []);

  const setCanvasLayout = useCallback((value: CanvasLayout | null) => {
    dispatch({ type: "set-canvas-layout", value });
  }, []);

  const registerExtractors = useCallback((extractors: WorkflowVariables) => {
    dispatch({ type: "register-extractors", value: extractors });
  }, []);

  const setVariables = useCallback(
    (value: React.SetStateAction<WorkflowVariables>) =>
      dispatch({ type: "set-variables", value }),
    [],
  );

  const setBrowser = useCallback((value: WorkflowBrowserSettings) => {
    dispatch({ type: "set-browser", value });
  }, []);

  // Memoized so a provider re-render that changes nothing here does not
  // re-render every consumer — the canvas and each HTTP node among them.
  const availableVariables = useMemo<WorkflowVariables>(
    () => ({ ...state.variables, ...state.extractorVariables }),
    [state.variables, state.extractorVariables],
  );

  const contextValue = useMemo<WorkflowContextValue>(
    () => ({
      workflowId,
      variables: state.variables,
      browser: state.browser,
      setBrowser,
      availableVariables,
      setVariables,
      updateVariable,
      deleteVariable,
      deleteVariablesWithCleanup,
      updateVariables,
      canvasLayout: state.canvasLayout,
      setCanvasLayout,
      registerExtractors,
      onVariablesDeletedRef,
    }),
    [
      workflowId,
      state.variables,
      state.browser,
      setBrowser,
      availableVariables,
      setVariables,
      updateVariable,
      deleteVariable,
      deleteVariablesWithCleanup,
      updateVariables,
      state.canvasLayout,
      setCanvasLayout,
      registerExtractors,
    ],
  );

  return (
    <WorkflowContext.Provider value={contextValue}>
      {children}
    </WorkflowContext.Provider>
  );
};

export default WorkflowContext;
