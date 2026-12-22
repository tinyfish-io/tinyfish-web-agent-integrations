const APPLE_DOCS_HOST = "developer.apple.com";
const APPLE_DOCS_PATHS = ["/design/human-interface-guidelines", "/documentation"];
const APPLE_DOCS_ORIGIN = `https://${APPLE_DOCS_HOST}`;

type Json = Record<string, unknown>;

function isJson(value: unknown): value is Json {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function list(value: unknown): Json[] {
  return Array.isArray(value) ? value.filter(isJson) : [];
}

function str(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function appleDocsDataUrl(pageUrl: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(pageUrl);
  } catch {
    return undefined;
  }
  const path = parsed.pathname.replace(/\/+$/, "");
  if (
    parsed.protocol !== "https:" ||
    parsed.hostname !== APPLE_DOCS_HOST ||
    !APPLE_DOCS_PATHS.some((prefix) => path === prefix || path.startsWith(`${prefix}/`)) ||
    path.endsWith(".json")
  ) {
    return undefined;
  }
  return `${APPLE_DOCS_ORIGIN}/tutorials/data${path.toLowerCase()}.json`;
}

function referenceLink(references: Json, identifier: unknown, fallback = ""): string {
  const reference = isJson(references[str(identifier)]) ? (references[str(identifier)] as Json) : {};
  const title = str(reference.title) || fallback;
  const url = str(reference.url);
  if (!title) {
    return "";
  }
  if (!url) {
    return title;
  }
  return `[${title}](${url.startsWith("/") ? `${APPLE_DOCS_ORIGIN}${url}` : url})`;
}

function inline(nodes: unknown, references: Json): string {
  return list(nodes)
    .map((node) => {
      switch (node.type) {
        case "text":
          return str(node.text);
        case "codeVoice":
          return `\`${str(node.code)}\``;
        case "strong":
          return `**${inline(node.inlineContent, references)}**`;
        case "emphasis":
        case "newTerm":
          return `*${inline(node.inlineContent, references)}*`;
        case "reference":
          return referenceLink(
            references,
            node.identifier,
            inline(node.overridingTitleInlineContent, references),
          );
        case "link":
          return str(node.destination)
            ? `[${str(node.title) || str(node.destination)}](${str(node.destination)})`
            : str(node.title);
        case "image":
        case "video":
          return "";
        default:
          return inline(node.inlineContent, references) || str(node.text);
      }
    })
    .join("");
}

function tableCell(cell: unknown, references: Json): string {
  return blocks(cell, references).join(" ").replace(/\s*\n+\s*/g, " ").replace(/\|/g, "\\|");
}

function blocks(nodes: unknown, references: Json): string[] {
  return list(nodes).flatMap((node): string[] => {
    switch (node.type) {
      case "paragraph":
      case "small": {
        const text = inline(node.inlineContent, references).trim();
        return text ? [text] : [];
      }
      case "heading":
        return [`${"#".repeat(Math.min(Math.max(Number(node.level) || 2, 1), 6))} ${str(node.text)}`];
      case "unorderedList":
      case "orderedList":
        return [
          list(node.items)
            .map((item, index) => {
              const body = blocks(item.content, references).join("\n  ");
              return `${node.type === "orderedList" ? `${index + 1}.` : "-"} ${body}`;
            })
            .join("\n"),
        ];
      case "aside":
        return [
          `> **${str(node.name) || str(node.style) || "Note"}:** ${blocks(node.content, references).join(" ")}`,
        ];
      case "codeListing":
        return [
          `\`\`\`${str(node.syntax)}\n${(Array.isArray(node.code) ? node.code : []).filter((line) => typeof line === "string").join("\n")}\n\`\`\``,
        ];
      case "table": {
        const rows = (Array.isArray(node.rows) ? node.rows : [])
          .filter(Array.isArray)
          .map((row) => (row as unknown[]).map((cell) => tableCell(cell, references)));
        const [head, ...body] = rows;
        if (!head) {
          return [];
        }
        return [
          [
            `| ${head.join(" | ")} |`,
            `| ${head.map(() => "---").join(" | ")} |`,
            ...body.map((row) => `| ${row.join(" | ")} |`),
          ].join("\n"),
        ];
      }
      case "row":
        return list(node.columns).flatMap((column) => blocks(column.content, references));
      case "tabNavigator":
        return list(node.tabs).flatMap((tab) => [
          ...(str(tab.title) ? [`**${str(tab.title)}**`] : []),
          ...blocks(tab.content, references),
        ]);
      case "termList":
        return list(node.items).map((item) => {
          const term = isJson(item.term) ? inline(item.term.inlineContent, references) : "";
          const definition = isJson(item.definition)
            ? blocks(item.definition.content, references).join(" ")
            : "";
          return `- **${term}**: ${definition}`;
        });
      case "links":
        return [
          (Array.isArray(node.items) ? node.items : [])
            .map((identifier) => referenceLink(references, identifier))
            .filter(Boolean)
            .map((link) => `- ${link}`)
            .join("\n"),
        ];
      default:
        return blocks(node.content, references);
    }
  });
}

function topicLists(sections: unknown, references: Json): string[] {
  return list(sections).flatMap((section) => {
    const items = (Array.isArray(section.identifiers) ? section.identifiers : [])
      .map((identifier) => {
        const link = referenceLink(references, identifier);
        const reference = references[str(identifier)];
        const summary = isJson(reference) ? inline(reference.abstract, references) : "";
        return link ? `- ${link}${summary ? `: ${summary}` : ""}` : "";
      })
      .filter(Boolean);
    return items.length ? [`### ${str(section.title) || "Topics"}`, items.join("\n")] : [];
  });
}

export function renderAppleDocs(raw: string): { title: string; markdown: string } | undefined {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (!isJson(data) || !isJson(data.metadata)) {
    return undefined;
  }
  const references = isJson(data.references) ? data.references : {};
  const title = str(data.metadata.title);
  const parts: string[] = [];
  if (title) {
    parts.push(`# ${title}`);
  }
  const abstract = inline(data.abstract, references).trim();
  if (abstract) {
    parts.push(abstract);
  }
  for (const section of list(data.primaryContentSections)) {
    if (section.kind === "declarations") {
      for (const declaration of list(section.declarations)) {
        const code = list(declaration.tokens)
          .map((token) => str(token.text))
          .join("");
        if (code) {
          parts.push(`\`\`\`\n${code}\n\`\`\``);
        }
      }
    } else if (section.kind === "parameters") {
      const items = list(section.parameters).map(
        (parameter) =>
          `- \`${str(parameter.name)}\`: ${blocks(parameter.content, references).join(" ")}`,
      );
      if (items.length) {
        parts.push("## Parameters", items.join("\n"));
      }
    } else {
      parts.push(...blocks(section.content, references));
    }
  }
  parts.push(...topicLists(data.topicSections, references));
  parts.push(...topicLists(data.seeAlsoSections, references));
  const markdown = parts.filter(Boolean).join("\n\n").trim();
  return markdown.length > title.length + 2 ? { title, markdown } : undefined;
}
