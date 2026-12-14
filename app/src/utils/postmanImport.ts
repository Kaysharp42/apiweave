import type { LoadedJsonFile } from "../types";

export const errorText = (error: unknown, fallback: string): string =>
  error instanceof Error && error.message ? error.message : fallback;

function readText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(reader.error ?? new Error(`Cannot read ${file.name}`));
    reader.readAsText(file);
  });
}

/** Reads a picked JSON file, or throws an error that explains why it is not one. */
export async function loadJsonFile(file: File): Promise<LoadedJsonFile> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readText(file));
  } catch (readError: unknown) {
    throw new Error(
      readError instanceof SyntaxError
        ? `${file.name} is not valid JSON`
        : errorText(readError, `Cannot read ${file.name}`),
    );
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${file.name} is not a JSON object`);
  }
  return { name: file.name, json: parsed as Record<string, unknown> };
}

/** A new project is named only when one is being created and a name was typed. */
export function newProjectName(createNew: boolean, name: string): { projectName?: string } {
  const trimmed = name.trim();
  return createNew && trimmed ? { projectName: trimmed } : {};
}

/** An existing project is targeted only when not creating a new one. */
export function existingProjectTarget(
  createNew: boolean,
  targetProjectId: string,
): { targetProjectId?: string } {
  return createNew ? {} : { targetProjectId };
}

/** Importing needs a chosen project when the target is an existing one. */
export function importBlocked(
  waiting: boolean,
  createNew: boolean,
  targetProjectId: string,
): boolean {
  return waiting || (!createNew && !targetProjectId);
}

export function importLabel(busy: boolean, createNew: boolean): string {
  if (busy) return "Working…";
  return createNew ? "Import as new project" : "Import to project";
}

export function importedSummary(
  toExisting: boolean,
  workflowCount: number,
  environmentCount: number,
): string {
  const lead = toExisting
    ? `Added ${workflowCount} workflow(s) to the project`
    : `Created a project with ${workflowCount} workflow(s)`;
  return `${lead}${environmentCount > 0 ? " and its environment" : ""}.`;
}
