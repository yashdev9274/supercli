import { useEffect, useState } from "react"

import { graphqlRequest } from "./graphql"

export function AccountSettings() {
  const [account, setAccount] = useState<{ signedIn: boolean; source: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState("")
  useEffect(() => {
    let active = true
    void graphqlRequest<{ account: NonNullable<typeof account> }>("{ account { signedIn source } }")
      .then(({ account }) => { if (active) setAccount(account) })
      .catch(() => { if (active) setNotice("Account status is unavailable.") })
    return () => { active = false }
  }, [])
  async function change(action: "import" | "sign-out") {
    setBusy(true)
    setNotice("")
    try {
      if (action === "import") {
        const result = await graphqlRequest<{ importCliLogin: boolean }>("mutation { importCliLogin }")
        if (!result.importCliLogin) throw new Error("No valid CLI login is available. Sign in from the Threads sidebar.")
        setAccount({ signedIn: true, source: "cli" })
        setNotice("CLI login imported. Signing out of Nova will preserve the CLI login.")
      } else {
        const result = await graphqlRequest<{ signOut: { revocation: string } }>("mutation { signOut { state revocation } }")
        setAccount({ signedIn: false, source: null })
        setNotice(result.signOut.revocation === "unconfirmed" ? "Local login removed. Server revocation could not be confirmed; revoke this session from your account when connected." : "Signed out. Nova's stored credential and project grants were removed.")
      }
      window.dispatchEvent(new Event("nova-account-changed"))
    } catch (error) { setNotice(error instanceof Error ? error.message : "Account change could not be confirmed") }
    finally { setBusy(false) }
  }
  return <div className="account-settings">
    <p>{account ? account.signedIn ? `Signed in with ${account.source === "cli" ? "an explicitly imported CLI login" : "a Nova desktop login"}.` : "Not signed in." : "Checking account…"}</p>
    <p>Nova stores its login in your OS credential store. The CLI login is used only when you choose to import it.</p>
    {account?.signedIn ? <button className="secondary-action" disabled={busy} onClick={() => void change("sign-out")}>Sign out of Nova</button> : <button className="secondary-action" disabled={busy} onClick={() => void change("import")}>Import existing CLI login</button>}
    {notice && <p role="status">{notice}</p>}
  </div>
}
