import { FormField } from "../molecules/FormField";
import { CodeField } from "./CodeField";
import { MonoInputField } from "./MonoInputField";
import { bodyPatcher } from "./bodyPatcher";
import ButtonSelect from "../ButtonSelect";
import type { SoapBody, SoapBodyEditorProps, SelectOption } from "../../types";

const VERSION_OPTIONS: SelectOption[] = [
  { label: "SOAP 1.1", value: "1.1" },
  { label: "SOAP 1.2", value: "1.2" },
];

/**
 * A SOAP request: the complete envelope as XML, plus the version and action
 * that decide the Content-Type and SOAPAction header it is sent with.
 */
export function SoapBodyEditor({ soap, onChange }: SoapBodyEditorProps) {
  const current: SoapBody = soap ?? { envelope: "" };
  const update = bodyPatcher(current, onChange);
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField
          label="SOAP version"
          hint="1.1 sends text/xml with a SOAPAction header; 1.2 sends application/soap+xml with the action in the Content-Type."
        >
          <ButtonSelect
            label="SOAP version"
            options={VERSION_OPTIONS}
            value={current.version ?? "1.1"}
            onChange={(version) => update({ version: version as "1.1" | "1.2" })}
          />
        </FormField>
        <MonoInputField
          label="Action"
          hint="The operation's SOAP action. A SOAP 1.2 envelope usually needs one."
          value={current.action ?? ""}
          onChange={(action) => update({ action })}
          placeholder="urn:example:GetOrder"
        />
      </div>
      <CodeField
        label="Envelope"
        hint="The complete SOAP envelope, sent as-is. Placeholders are substituted. A SOAP Fault fails the node unless the expected status allows it."
        language="xml"
        height={320}
        value={current.envelope}
        onChange={(envelope) => update({ envelope })}
      />
    </div>
  );
}
