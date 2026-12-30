import { useId } from "react";
import { KeyRound } from "lucide-react";
import type { ImportReference } from "@shared/types/ImportReference";
import { appName } from "@shared/utils/appName";
import type { useOwnValues } from "../../hooks/useOwnValues";

const KINDS: Readonly<Record<string, string>> = {
  secrets: "Secret",
  env: "Environment value",
  variables: "Variable",
  data: "Data value",
};

/** A file can ask for thousands, which would freeze the dialog; nobody reads that far. */
const LISTED = 300;

function nameOf(reference: string): string {
  const scoped = /^(secrets|env|variables|data)\.(.*)$/s.exec(reference);
  return scoped
    ? `${KINDS[scoped[1]!]} ${scoped[2]}`
    : `Earlier result ${reference}`;
}

/** "headers and body of 3 requests to api.example.com; server unknown for 1" */
function useOf({
  places,
  requests,
  hosts,
  unknownServer,
}: ImportReference): string {
  const where =
    places.length > 1
      ? `${places.slice(0, -1).join(", ")} and ${places.at(-1)}`
      : places.join();
  const to = hosts.length > 0 ? ` to ${hosts.join(", ")}` : "";
  const some = unknownServer < requests ? ` for ${unknownServer} of them` : "";
  const unknown = unknownServer > 0 ? `; server unknown${some}` : "";
  return `${where} of ${requests} ${requests === 1 ? "request" : "requests"}${to}${unknown}`;
}

/** The part of an import dialog that asks before a file takes over the person's own values. */
export function ImportOwnValues({
  values,
}: {
  readonly values: ReturnType<typeof useOwnValues>;
}) {
  const titleId = useId();
  const count = values.references.length;
  // Present before the list is, so that a screen reader hears it arrive.
  const announcement = (
    <p role="status" className="sr-only">
      {count > 0
        ? `This file asks for ${count} of your own values.`
        : ""}
    </p>
  );
  if (count === 0) return announcement;
  const unlisted = count - LISTED;

  return (
    <>
      {announcement}
      <div
        role="group"
        aria-labelledby={titleId}
        className="space-y-2 rounded-(--aw-radius-md) bg-status-warning/10 px-3 py-2 text-body text-text-primary"
      >
        <p id={titleId} className="flex items-center gap-2 font-semibold">
          <KeyRound
            className="h-4 w-4 shrink-0 text-status-warning"
            aria-hidden="true"
          />
          This file asks for your own values
        </p>
        <p>
          When a request runs, {appName()} puts your value in its place and
          sends it to that request's server. Tick only what you expect this file
          to use.
        </p>
        <ul className="max-h-48 space-y-1 overflow-y-auto">
          {values.references.slice(0, LISTED).map((item) => (
            <li key={item.reference}>
              <label className="flex cursor-pointer items-start gap-2">
                <input
                  type="checkbox"
                  checked={values.keep?.includes(item.reference) === true}
                  onChange={() => values.toggle(item.reference)}
                  className="mt-1 h-4 w-4 shrink-0 cursor-pointer rounded-(--aw-radius-sm) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--aw-primary)"
                />
                <span className="min-w-0 wrap-anywhere">
                  <span className="font-medium">{nameOf(item.reference)}</span>:{" "}
                  {useOf(item)}
                </span>
              </label>
            </li>
          ))}
        </ul>
        {unlisted > 0 && (
          <p>Not listed here, and not taken over: {unlisted} more.</p>
        )}
        <p className="text-text-secondary">
          What you leave unticked is written as [not imported: name] and is not
          filled in.
        </p>
      </div>
    </>
  );
}
