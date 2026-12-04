import type { SoapBody } from "@shared/types/SoapBody";

export interface SoapBodyEditorProps {
  readonly soap: SoapBody | undefined;
  readonly onChange: (soap: SoapBody) => void;
}
