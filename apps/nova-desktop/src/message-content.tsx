import ReactMarkdown from "react-markdown"
import remarkGfm from "remark-gfm"

import "./message-content.css"

export function MessageContent({ content }: { content: string }) {
  const cleaned = content.replace(/\n?<!-- nova_file_proposals[\s\S]*?-->\s*$/m, "").trimEnd()

  return (
    <div className="message-content nova-markdown">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        skipHtml
        components={{
          a: ({ href, children }) => href ? (
            <a href={href} target="_blank" rel="noopener noreferrer">{children}</a>
          ) : <span>{children}</span>,
          img: ({ src, alt, title }) => src ? <img src={src} alt={alt} title={title} /> : <span>{alt}</span>,
          table: ({ children }) => (
            <div className="nova-markdown-table">
              <table>{children}</table>
            </div>
          ),
        }}
      >
        {cleaned}
      </ReactMarkdown>
    </div>
  )
}
