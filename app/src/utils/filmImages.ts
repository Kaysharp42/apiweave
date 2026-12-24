import { apiweave } from "./apiweaveClient";

/** A step's screenshot ready to draw; null when it is no longer kept or cannot be read. */
export async function loadFilmImage(workspaceId: string, artifactId: string): Promise<ImageBitmap | null> {
  try {
    const { mime, base64 } = await apiweave.runs.getArtifact(workspaceId, artifactId);
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    return await createImageBitmap(new Blob([bytes], { type: mime }));
  } catch {
    return null;
  }
}
