import { describe, expect, it } from "vitest";
import { appleDocsDataUrl, renderAppleDocs } from "./tinyfish-apple-docs.js";

describe("Apple developer docs", () => {
  it.each([
    [
      "https://developer.apple.com/design/human-interface-guidelines/alerts",
      "https://developer.apple.com/tutorials/data/design/human-interface-guidelines/alerts.json",
    ],
    [
      "https://developer.apple.com/documentation/SwiftUI/View/",
      "https://developer.apple.com/tutorials/data/documentation/swiftui/view.json",
    ],
  ])("maps %s to its data file", (page, data) => {
    expect(appleDocsDataUrl(page)).toBe(data);
  });

  it.each([
    "https://developer.apple.com/news/",
    "https://developer.apple.com/documentationx/foo",
    "http://developer.apple.com/documentation/swiftui",
    "https://evil.example/documentation/swiftui",
    "https://developer.apple.com/tutorials/data/documentation/swiftui.json",
    "not a url",
  ])("leaves %s alone", (page) => {
    expect(appleDocsDataUrl(page)).toBeUndefined();
  });

  it("renders an article with headings, emphasis, references, lists, tables and code", () => {
    const rendered = renderAppleDocs(
      JSON.stringify({
        metadata: { title: "Alerts" },
        abstract: [{ type: "text", text: "An alert gives people critical information." }],
        references: {
          "doc://sheets": { title: "Sheets", url: "/design/human-interface-guidelines/sheets" },
        },
        primaryContentSections: [
          {
            kind: "content",
            content: [
              { type: "paragraph", inlineContent: [{ type: "image", identifier: "intro.png" }] },
              { type: "heading", level: 2, text: "Best practices" },
              {
                type: "paragraph",
                inlineContent: [
                  { type: "strong", inlineContent: [{ type: "text", text: "Use alerts sparingly." }] },
                  { type: "text", text: " See " },
                  { type: "reference", identifier: "doc://sheets" },
                  { type: "text", text: " and " },
                  { type: "codeVoice", code: "UIAlertController" },
                  { type: "text", text: "." },
                ],
              },
              {
                type: "unorderedList",
                items: [
                  { content: [{ type: "paragraph", inlineContent: [{ type: "text", text: "One" }] }] },
                  { content: [{ type: "paragraph", inlineContent: [{ type: "text", text: "Two" }] }] },
                ],
              },
              {
                type: "table",
                rows: [
                  [
                    [{ type: "paragraph", inlineContent: [{ type: "text", text: "Platform" }] }],
                    [{ type: "paragraph", inlineContent: [{ type: "text", text: "Buttons" }] }],
                  ],
                  [
                    [{ type: "paragraph", inlineContent: [{ type: "text", text: "iOS" }] }],
                    [{ type: "paragraph", inlineContent: [{ type: "text", text: "Up to 3 | more" }] }],
                  ],
                ],
              },
              { type: "codeListing", syntax: "swift", code: ["let a = 1", "print(a)"] },
              { type: "aside", style: "note", name: "Note", content: [{ type: "paragraph", inlineContent: [{ type: "text", text: "Be brief." }] }] },
            ],
          },
        ],
        topicSections: [{ title: "Related", identifiers: ["doc://sheets"] }],
      }),
    );
    expect(rendered?.title).toBe("Alerts");
    expect(rendered?.markdown).toBe(
      [
        "# Alerts",
        "An alert gives people critical information.",
        "## Best practices",
        "**Use alerts sparingly.** See [Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets) and `UIAlertController`.",
        "- One\n- Two",
        "| Platform | Buttons |\n| --- | --- |\n| iOS | Up to 3 \\| more |",
        "```swift\nlet a = 1\nprint(a)\n```",
        "> **Note:** Be brief.",
        "### Related",
        "- [Sheets](https://developer.apple.com/design/human-interface-guidelines/sheets)",
      ].join("\n\n"),
    );
  });

  it("renders declarations and parameters for API reference pages", () => {
    const rendered = renderAppleDocs(
      JSON.stringify({
        metadata: { title: "body" },
        primaryContentSections: [
          { kind: "declarations", declarations: [{ tokens: [{ text: "var " }, { text: "body" }, { text: ": Self.Body" }] }] },
          { kind: "parameters", parameters: [{ name: "content", content: [{ type: "paragraph", inlineContent: [{ type: "text", text: "The view." }] }] }] },
        ],
      }),
    );
    expect(rendered?.markdown).toContain("```\nvar body: Self.Body\n```");
    expect(rendered?.markdown).toContain("- `content`: The view.");
  });

  it.each(["<html>not json</html>", "{}", JSON.stringify({ metadata: { title: "Empty" } })])(
    "gives up on %s so the normal fetch runs",
    (raw) => {
      expect(renderAppleDocs(raw)).toBeUndefined();
    },
  );
});
