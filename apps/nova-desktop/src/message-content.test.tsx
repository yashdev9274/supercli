import { describe, expect, test } from "bun:test"
import { renderToStaticMarkup } from "react-dom/server"

import { MessageContent } from "./message-content"

function render(content: string) {
  return renderToStaticMarkup(<MessageContent content={content} />)
}

describe("desktop assistant markdown", () => {
  test("renders headings, lists, emphasis, quotes and rules", () => {
    const html = render("# Heading\n\n## Subheading\n\n**Bold** and *italic*\n\n- One\n- Two\n\n1. First\n\n> Quoted\n\n---")
    for (const tag of ["h1", "h2", "strong", "em", "ul", "ol", "li", "blockquote", "hr"]) {
      expect(html).toContain(`<${tag}`)
    }
  })

  test("renders inline code and fenced code with or without a language", () => {
    const html = render("Use `code`\n\n```ts\nconst x = '<div>'\n```\n\n```\n  plain\n    indented\n```")
    expect(html).toContain("<code>code</code>")
    expect(html).toContain('<pre><code class="language-ts">')
    expect(html).toContain("&#x27;&lt;div&gt;&#x27;")
    expect(html).toContain("<pre><code>  plain\n    indented\n</code></pre>")
  })

  test("renders streaming incomplete fences as code", () => {
    expect(render("```ts\nconst unfinished = 1")).toContain('<pre><code class="language-ts">const unfinished = 1\n</code></pre>')
  })

  test("renders GFM tables, task lists, strikethrough and automatic links", () => {
    const html = render("| Name | State |\n| :--- | ---: |\n| Nova | Ready |\n\n- [x] Done\n- [ ] Pending\n\n~~Removed~~\n\nhttps://example.com")
    expect(html).toContain('<div class="nova-markdown-table"><table>')
    expect(html).toContain('<th style="text-align:right">State</th>')
    expect(html).toContain('type="checkbox"')
    expect(html).toContain('disabled="" checked=""')
    expect(html).toContain("<del>Removed</del>")
    expect(html).toContain('href="https://example.com" target="_blank" rel="noopener noreferrer"')
  })

  test("keeps safe links and blocks unsafe URL schemes", () => {
    const html = render("[Web](https://example.com) [Email](mailto:nova@example.com) [Bad](javascript:alert%281%29) [File](file:///etc/passwd) ![Bad image](data:text/html,bad)")
    expect(html).toContain('href="https://example.com"')
    expect(html).toContain('href="mailto:nova@example.com"')
    expect(html).not.toContain("javascript:")
    expect(html).not.toContain("file://")
    expect(html).not.toContain("data:")
  })

  test("does not render raw HTML or execute event attributes", () => {
    const html = render('<script>alert(1)</script>\n\n<img src="x" onerror="alert(1)">\n\n<iframe src="https://example.com"></iframe>\n\nText <b onclick="alert(1)">remains</b>')
    expect(html).not.toContain("<script")
    expect(html).not.toContain("<img")
    expect(html).not.toContain("<iframe")
    expect(html).not.toContain("onclick")
    expect(html).not.toContain("onerror")
    expect(html).toContain("Text remains")
  })

  test("hides Nova Web proposal trailers and handles empty content", () => {
    const html = render('Done.\n<!-- nova_file_proposals\n[{"path":"secret.ts","content":"hidden"}]\n-->')
    expect(html).toContain("Done.")
    expect(html).not.toContain("hidden")
    expect(html).not.toContain("secret.ts")
    expect(render("")).toBe('<div class="message-content nova-markdown"></div>')
  })
})
