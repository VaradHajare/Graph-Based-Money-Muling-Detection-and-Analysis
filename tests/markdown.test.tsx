import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Markdown } from "@/components/Markdown";

const render = (md: string) => renderToStaticMarkup(<Markdown>{md}</Markdown>);

describe("Markdown", () => {
  it("renders tables from AI reports as real tables", () => {
    const html = render(
      [
        "| Ring ID | Type | Risk Score |",
        "|---------|------|------------|",
        "| RING_001 | Money Mule Cycle | 96.3 |",
        "| RING_004 | Smurfing | 55 |",
      ].join("\n"),
    );
    expect(html).toContain("<table");
    expect(html.match(/<th /g)).toHaveLength(3);
    expect(html).toContain(">RING_001</td>");
    expect(html).not.toContain("|---");
  });

  it("still renders headings and bold text", () => {
    const html = render("## Summary\n\nFreeze **ACC_00123** now.");
    expect(html).toMatch(/<h2[^>]*>Summary<\/h2>/);
    expect(html).toMatch(/<strong[^>]*>ACC_00123<\/strong>/);
  });
});
