import Markdown, { defaultUrlTransform, type Components } from "react-markdown";
import { Notice } from "./Notice";

/** The changelog's relative links point into the repository it lives in. */
const REPOSITORY = "https://github.com/Kaysharp42/apiweave/blob/main/";

const resolveUrl = (url: string): string =>
  defaultUrlTransform(new URL(url, REPOSITORY).href);

const COMPONENTS: Components = {
  p: ({ children }) => <p className="not-last:mb-2">{children}</p>,
  ul: ({ children }) => (
    <ul className="my-1 list-disc space-y-1 pl-5">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="my-1 list-decimal space-y-1 pl-5">{children}</ol>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold">{children}</strong>
  ),
  code: ({ children }) => (
    <code className="rounded-(--aw-radius-sm) bg-well px-1 font-mono text-xs">
      {children}
    </code>
  ),
  pre: ({ children }) => <pre className="my-2 overflow-x-auto">{children}</pre>,
  // The changelog quotes only upgrade notes: what a release does that cannot be
  // taken back.
  blockquote: ({ children }) => <Notice tone="warning">{children}</Notice>,
  a: ({ children, href }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-(--aw-primary) underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-(--aw-primary) focus-visible:outline-offset-(--aw-focus-ring-offset)"
    >
      {children}
    </a>
  ),
};

/** Release prose from CHANGELOG.md. Embedded HTML is dropped, never rendered. */
export function ReleaseMarkdown({ children }: { readonly children: string }) {
  return (
    <div className="min-w-0 text-body break-words text-text-primary">
      <Markdown skipHtml urlTransform={resolveUrl} components={COMPONENTS}>
        {children}
      </Markdown>
    </div>
  );
}
