/** Names and values, as the response headers are listed. */
export function NameValueTable({
  rows,
  empty,
}: {
  rows: readonly (readonly [string, string])[];
  /** What to say when there are no rows. */
  empty?: string;
}) {
  return (
    <div className="overflow-auto rounded-(--aw-radius-md)">
      <table className="min-w-full divide-y divide-border text-body">
        <thead className="bg-surface-overlay text-left text-xs text-text-secondary">
          <tr>
            <th className="px-3 py-2 font-semibold">Name</th>
            <th className="px-3 py-2 font-semibold">Value</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border text-text-primary">
          {rows.map(([name, value], index) => (
            <tr key={`${index}:${name}`}>
              <td className="max-w-50 truncate px-3 py-2 align-top font-mono text-xs font-semibold text-text-primary">
                {name}
              </td>
              <td className="px-3 py-2 align-top font-mono text-xs break-all">
                {value}
              </td>
            </tr>
          ))}
          {rows.length === 0 && empty && (
            <tr>
              <td
                colSpan={2}
                className="px-3 py-6 text-center text-body text-text-secondary"
              >
                {empty}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
