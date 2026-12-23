import { useRef } from "react";
import type { KeyValuePair } from "@shared/types/KeyValuePair";
import { Button } from "../atoms/Button";
import { Input } from "../atoms/Input";
import { TextArea } from "../atoms/TextArea";
import { FormField } from "../molecules/FormField";
import { patchAt, removeAt } from "../../utils/listEdits";

/**
 * The .proto sources a gRPC node discovers its schema from, as ordered rows
 * (key: the path other files import it as, value: its contents) so a path can
 * be edited without losing its place.
 */
export function GrpcProtoFilesEditor({
  rows,
  onChange,
}: {
  rows: KeyValuePair[];
  onChange: (rows: KeyValuePair[]) => void;
}) {
  const filePickerRef = useRef<HTMLInputElement>(null);

  const importFiles = async (files: FileList | null) => {
    if (files === null || files.length === 0) return;
    const added = await Promise.all(
      Array.from(files).map(async (file) => ({
        key: file.name,
        value: await file.text(),
      })),
    );
    const kept = rows.filter(
      (row) => !added.some((file) => file.key === row.key),
    );
    onChange([...kept, ...added]);
  };

  return (
    <div className="space-y-3">
      {rows.map((row, index) => (
        <div
          key={index}
          className="space-y-2 rounded-(--aw-radius-md) bg-well p-3 shadow-inset"
        >
          <FormField
            label="Path"
            hint="What other files import it as, e.g. shop/common.proto."
          >
            <Input
              value={row.key}
              onChange={(event) =>
                onChange(patchAt(rows, index, { key: event.target.value }))
              }
              className="font-mono"
            />
          </FormField>
          <TextArea
            aria-label={`Contents of ${row.key || "the proto file"}`}
            rows={8}
            value={row.value}
            onChange={(event) =>
              onChange(patchAt(rows, index, { value: event.target.value }))
            }
            className="resize-y font-mono"
          />
          <Button
            variant="ghost"
            intent="error"
            size="xs"
            onClick={() => onChange(removeAt(rows, index))}
          >
            Remove file
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => filePickerRef.current?.click()}
        >
          Choose .proto files
        </Button>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => onChange([...rows, { key: "", value: "" }])}
        >
          Add empty file
        </Button>
      </div>
      <input
        ref={filePickerRef}
        type="file"
        accept=".proto"
        multiple
        hidden
        aria-label="Proto files"
        onChange={(event) => {
          void importFiles(event.target.files);
          event.target.value = "";
        }}
      />
    </div>
  );
}
