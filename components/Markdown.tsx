import ReactMarkdown, { type Components } from "react-markdown";

const components: Components = {
  h1: ({ children }) => <h1 className="mb-2 mt-5 text-lg font-bold text-zinc-900 first:mt-0">{children}</h1>,
  h2: ({ children }) => (
    <h2 className="mb-2 mt-5 border-b border-zinc-100 pb-1 text-base font-bold text-zinc-900 first:mt-0">{children}</h2>
  ),
  h3: ({ children }) => <h3 className="mb-1 mt-4 text-sm font-semibold text-zinc-800">{children}</h3>,
  p: ({ children }) => <p className="mb-3 leading-relaxed text-zinc-700">{children}</p>,
  ul: ({ children }) => <ul className="mb-3 ml-4 list-disc space-y-1 marker:text-violet-400">{children}</ul>,
  ol: ({ children }) => <ol className="mb-3 ml-4 list-decimal space-y-1 marker:text-violet-400">{children}</ol>,
  li: ({ children }) => <li className="leading-relaxed text-zinc-700">{children}</li>,
  strong: ({ children }) => <strong className="font-semibold text-zinc-900">{children}</strong>,
  em: ({ children }) => <em className="italic text-zinc-600">{children}</em>,
  code: ({ children }) => (
    <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[11px] text-violet-700">{children}</code>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-3 border-l-4 border-violet-200 pl-3 italic text-zinc-500">{children}</blockquote>
  ),
  hr: () => <hr className="my-4 border-zinc-100" />,
};

/** Renders LLM output (Markdown) with the app's typography. */
export function Markdown({ children }: { children: string }) {
  return <ReactMarkdown components={components}>{children}</ReactMarkdown>;
}
