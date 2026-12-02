"use client"

import type { AnchorHTMLAttributes } from "react"

export function GithubStarLink({ children, onClick, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return (
    <a
      {...props}
      href="https://github.com/yashdev9274/superCli"
      onClick={(event) => {
        navigator.sendBeacon("/api/github/star")
        onClick?.(event)
      }}
    >
      {children}
    </a>
  )
}
