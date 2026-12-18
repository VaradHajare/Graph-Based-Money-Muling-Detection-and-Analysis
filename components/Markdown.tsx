import type { Element, Root, RootContent } from "hast";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/**
 * AI reports often break lines inside table cells with <br>. Raw HTML from the
 * model is shown as plain text for safety, so turn only <br> tags into real
 * line breaks and leave every other tag escaped.
 */
function rehypeLineBreaks() {
  const lineBreak = (): Element => ({ type: "element", tagName: "br", properties: {}, children: [] });
  const walk = (node: Root | Element) => {
    node.children = node.children.map((child: RootContent) => {
      if (child.type === "raw" && /^<br\s*\/?>$/i.test(child.value.trim())) return lineBreak();
      if (child.type === "element") walk(child);
      return child;
    }) as typeof node.children;
  };
  return (tree: Root) => walk(tree);
}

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
  // Tables need remark-gfm. Wide tables scroll sideways instead of squashing the page.
  table: ({ children }) => (
    <div className="mb-4 overflow-x-auto rounded-md border border-zinc-200">
      <table className="w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-zinc-50">{children}</thead>,
  tr: ({ children }) => <tr className="border-b border-zinc-100 last:border-0">{children}</tr>,
  th: ({ children }) => (
    <th className="whitespace-nowrap px-3 py-2 font-semibold text-zinc-900">{children}</th>
  ),
  td: ({ children }) => <td className="px-3 py-2 align-top leading-relaxed text-zinc-700">{children}</td>,
  a: ({ children, href }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-violet-700 underline">
      {children}
    </a>
  ),
};

/** Renders LLM output (Markdown) with the app's typography. */
export function Markdown({ children }: { children: string }) {
  return (
    <ReactMarkdown remarkPlugins={[remarkGfm]} rehypePlugins={[rehypeLineBreaks]} components={components}>
      {children}
    </ReactMarkdown>
  );
}
