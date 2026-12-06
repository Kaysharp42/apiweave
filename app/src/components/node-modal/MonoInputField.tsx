import { Input } from "../atoms/Input";
import { FormField } from "../molecules/FormField";
import type { InputProps } from "../../types";

/** A labelled monospace text field, for identifiers, paths and other literal values. */
export function MonoInputField({
  label,
  hint,
  value,
  onChange,
  ...inputProps
}: {
  label: string;
  hint: string;
  value: string | number;
  onChange: (value: string) => void;
} & Pick<InputProps, "type" | "min" | "step" | "size" | "placeholder">) {
  return (
    <FormField label={label} hint={hint}>
      <Input
        {...inputProps}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="font-mono"
      />
    </FormField>
  );
}
