import { create } from "zustand";

interface MapViewState {
  /** The open chapters of each workflow's map, until the app closes. */
  openByWorkflow: Readonly<Record<string, ReadonlySet<string>>>;
  setOpen: (workflowId: string, openIds: ReadonlySet<string>) => void;
}

const useMapViewStore = create<MapViewState>((set) => ({
  openByWorkflow: {},
  setOpen: (workflowId, openIds) =>
    set((state) => ({ openByWorkflow: { ...state.openByWorkflow, [workflowId]: openIds } })),
}));

export default useMapViewStore;
