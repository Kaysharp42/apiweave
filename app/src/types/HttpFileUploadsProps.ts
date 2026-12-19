import type { FileUpload } from "./FileUpload";

export interface HttpFileUploadsProps {
  readonly fileUploads: FileUpload[];
  readonly onUpdate: (files: FileUpload[]) => void;
}
