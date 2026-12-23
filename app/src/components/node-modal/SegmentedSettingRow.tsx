import type { ReactNode } from "react";
import { SettingRow } from "../molecules/SettingRow";
import { Segmented } from "../molecules/Segmented";
import type { SegmentedOption } from "../../types";

/** A settings row whose control is a Segmented, named by the row's title. */
export function SegmentedSettingRow<T extends string>({
  title,
  description,
  options,
  value,
  onChange,
}: {
  title: string;
  description: ReactNode;
  options: ReadonlyArray<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <SettingRow
      block
      title={title}
      description={description}
      control={
        <Segmented<T>
          ariaLabel={title}
          options={options}
          value={value}
          onChange={onChange}
        />
      }
    />
  );
}
