import { useEffect, useState } from "react"

import { graphqlRequest } from "./graphql"
import "./review-files.css"

type ReviewFile = {
  filename: string
  previousFilename: string | null
  status: string
  additions: number
  deletions: number
  changes: number
  patch: string | null
}
type ReviewFilesResult = { files: ReviewFile[]; limit: number; limitReached: boolean }

function FileDiff({ file }: { file: ReviewFile }) {
  const [open, setOpen] = useState(false)
  const lines = open ? file.patch?.split("\n") ?? [] : []
  return <details className="review-file" onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary><span className="review-file-name">{file.filename}</span><span className="small-pill">{file.status}</span><span className="review-file-stats">+{file.additions} −{file.deletions}</span></summary>
    {file.previousFilename && file.previousFilename !== file.filename && <p className="review-file-previous">Renamed from {file.previousFilename}</p>}
    {open && (file.patch ? <>
      <pre className="review-file-patch" tabIndex={0} aria-label={`Diff for ${file.filename}`}><code>{lines.slice(0, 2_000).map((line, index) => <span key={index} className={line.startsWith("@@") ? "review-diff-hunk" : line.startsWith("+") ? "review-diff-added" : line.startsWith("-") ? "review-diff-deleted" : "review-diff-context"}>{line || " "}</span>)}</code></pre>
      {lines.length > 2_000 && <p className="review-file-missing">Showing the first 2,000 patch lines. This diff exceeds the desktop display limit.</p>}
    </> : <p className="review-file-missing">Patch unavailable. GitHub may omit patches for binary files or large changes.</p>)}
  </details>
}

export function ReviewFiles({ reviewId, totalFiles }: { reviewId: string; totalFiles?: number }) {
  const [result, setResult] = useState<ReviewFilesResult | null>(null)
  const [error, setError] = useState("")
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    setResult(null)
    setError("")
    void graphqlRequest<{ reviewFiles: ReviewFilesResult }>(
      "query($id: ID!) { reviewFiles(id: $id) { limit limitReached files { filename previousFilename status additions deletions changes patch } } }",
      { id: reviewId },
    ).then(({ reviewFiles }) => { if (active) setResult(reviewFiles) })
      .catch((error: unknown) => { if (active) setError(error instanceof Error ? error.message : "Could not load changed files.") })
    return () => { active = false }
  }, [reviewId, revision])

  return <section className="review-files" aria-label="Changed files">
    <div className="review-files-heading"><h2>Changed files {result && <span className="small-pill">{result.files.length}</span>}</h2>
      <button className="secondary-action" disabled={!result && !error} onClick={() => setRevision((value) => value + 1)}>Reload files</button>
    </div>
    {error ? <p role="alert">{error}</p> : !result ? <p role="status">Loading changed files…</p> : <>
      {(result.limitReached || (totalFiles !== undefined && totalFiles > result.files.length)) && <p role="status">Showing {result.files.length}{totalFiles !== undefined ? ` of ${totalFiles}` : ""} files. The hosted file list is limited to {result.limit} files; additional files may not be included.</p>}
      {result.files.length === 0 ? <p>No changed files were returned for this pull request.</p> : result.files.map((file) => <FileDiff file={file} key={file.filename} />)}
      {result.files.length > 0 && <p className="review-files-note">Read-only GitHub patches. Large patches may be incomplete; no inline commenting or file editing is available here.</p>}
    </>}
  </section>
}
