/** The edits given up before a branch switch, waiting for its outcome. */
export interface SettledEdits {
  /** The switch happened: put their tabs on the new branch's copies. */
  discard: () => Promise<void>;
  /** The switch was refused: the edits stay as they were. */
  keep: () => void;
}
