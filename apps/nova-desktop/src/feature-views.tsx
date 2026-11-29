import { useState, type ComponentType } from "react"
import { Activity, Bot, ChevronRight, CircleCheck, Cloud, Computer, CreditCard, FolderGit2, GitPullRequest, Globe, KeyRound, Link2, ListChecks, Palette, Plus, Search, Settings2, ShieldCheck, Sparkles, UserRound, Zap } from "lucide-react"
import { AccountSettings } from "./account-settings"
import { PreferencesSettings } from "./preferences"
import { FeatureData } from "./feature-data"
import { ApprovalsView } from "./approvals-view"

export type FeatureView = "agents" | "automations" | "pulls" | "approvals" | "connections" | "more" | "settings"
type Icon = ComponentType<{ size?: number; strokeWidth?: number }>

const descriptions: Record<Exclude<FeatureView, "settings" | "more">, { title: string; description: string; icon: Icon; action?: string; empty: string; detail: string }> = {
  agents: { title: "Agents", description: "Create dedicated agents for the work you do most.", icon: Bot, action: "New agent", empty: "Your agents, in one place", detail: "Give an agent its own instructions, tools, and task history." },
  automations: { title: "Automations", description: "Put recurring work on a schedule.", icon: Zap, action: "New automation", empty: "Make room for more important work", detail: "Automations bring recurring tasks and their results into your workspace." },
  pulls: { title: "Pull requests", description: "Review work and keep track of what’s ready to ship.", icon: GitPullRequest, empty: "Pull requests will appear here", detail: "Connect your account to see and review pull requests in Nova." },
  approvals: { title: "Approvals", description: "Stay in control of actions that need your attention.", icon: CircleCheck, empty: "Review approvals here", detail: "When Nova needs your approval, you’ll be able to review it here." },
  connections: { title: "Connections", description: "Your apps and tools, available to Nova.", icon: Link2, empty: "Bring your tools together", detail: "Manage your connected apps, accounts, and integrations from one place." },
}

const settingsSections = [
  { id: "general", label: "General", icon: Settings2, detail: "Interface and input preferences" },
  { id: "appearance", label: "Appearance", icon: Palette, detail: "Theme, typography and chat appearance" },
  { id: "profile", label: "Profile", icon: UserRound, detail: "Your account and profile details" },
  { id: "projects", label: "Projects & setup", icon: FolderGit2, detail: "Projects and workspace configuration" },
  { id: "models", label: "Models", icon: Sparkles, detail: "Providers, models and credentials" },
  { id: "computer-use", label: "Computer use", icon: Computer, detail: "Device access and permissions" },
  { id: "activity", label: "Activity", icon: Activity, detail: "Review your account activity" },
  { id: "usage", label: "Usage", icon: ListChecks, detail: "View model and agent usage" },
  { id: "billing", label: "Billing", icon: CreditCard, detail: "Plan and billing details" },
] as const

function PendingNotice({ feature }: { feature: string }) {
  return <div className="pending-notice"><span className="pending-dot" /><span><strong>Coming to desktop</strong> · {feature} will be available once its Nova service is connected.</span></div>
}

export function FeatureViews({ view, onNavigate }: { view: FeatureView; onNavigate: (view: FeatureView) => void }) {
  const [settings, setSettings] = useState<(typeof settingsSections)[number]["id"]>("general")
  const [query, setQuery] = useState("")
  if (view === "approvals") return <ApprovalsView />
  if (["agents", "automations", "pulls", "connections"].includes(view)) return <FeatureData key={view} feature={view as "agents" | "automations" | "pulls" | "connections"} />
  if (view === "settings" && ["activity", "usage", "billing"].includes(settings)) return <div className="settings-data"><button className="secondary-action" onClick={() => setSettings("general")}>← All settings</button><FeatureData key={settings} feature={settings as "activity" | "usage" | "billing"} /></div>
  if (view === "settings") {
    const selected = settingsSections.find((item) => item.id === settings) ?? settingsSections[0]
    const SettingIcon = selected.icon
    return <div className="settings-layout"><aside className="settings-nav"><div className="settings-title">Settings</div><div className="settings-search"><Search size={14} /><input aria-label="Search settings" placeholder="Search settings" value={query} onChange={(event) => setQuery(event.target.value)} /></div><div className="settings-list">{settingsSections.filter((item) => item.label.toLowerCase().includes(query.toLowerCase())).map((item) => <button key={item.id} className={settings === item.id ? "active" : ""} onClick={() => setSettings(item.id)}><item.icon size={15} /><span>{item.label}</span></button>)}</div></aside><div className="settings-content"><div className="page-overline">SETTINGS / {selected.label.toUpperCase()}</div><div className="settings-icon"><SettingIcon size={19} /></div><h1>{selected.label}</h1><p>{selected.detail}</p>{settings === "profile" ? <AccountSettings /> : settings === "general" || settings === "appearance" ? <PreferencesSettings /> : <PendingNotice feature={selected.label} />}</div></div>
  }
  if (view === "more") return <div className="feature-scroll"><div className="feature-wrap"><div className="page-overline">YOUR WORKSPACE</div><h1>More from Nova</h1><p className="feature-description">Everything you need to make your workspace your own.</p><div className="more-grid">{[{ icon: Settings2, title: "Settings", desc: "Preferences, models, and your account", view: "settings" as const }, { icon: Link2, title: "Connections", desc: "Bring your apps and tools to Nova", view: "connections" as const }, { icon: ShieldCheck, title: "Approvals", desc: "Review actions that need your attention", view: "approvals" as const }].map((item) => <button className="more-card" key={item.title} onClick={() => onNavigate(item.view)}><span className="more-icon"><item.icon size={18} /></span><span><strong>{item.title}</strong><small>{item.desc}</small></span><ChevronRight size={15} /></button>)}</div></div></div>
  const page = descriptions[view]
  const PageIcon = page.icon
  return <div className="feature-scroll"><div className="feature-wrap"><div className="feature-heading"><div><div className="page-overline">WORKSPACE</div><h1>{page.title}</h1><p className="feature-description">{page.description}</p></div>{page.action && <button className="secondary-action" disabled title="Coming to desktop"><Plus size={14} />{page.action}</button>}</div>{(view === "agents" || view === "automations" || view === "pulls") && <div className="feature-search"><Search size={15} /><input disabled placeholder={`Search ${page.title.toLowerCase()}`} aria-label={`Search ${page.title.toLowerCase()}`} /></div>}{view === "pulls" && <div className="feature-tabs"><span className="active">Open</span><span>Merged</span><span>Closed</span></div>}<div className="feature-empty"><div className="feature-empty-icon"><PageIcon size={22} strokeWidth={1.5} /></div><h2>{page.empty}</h2><p>{page.detail}</p><span className="small-pill">Not connected yet</span></div>{view === "connections" && <div className="integration-hints"><span><KeyRound size={14} /> Model providers</span><span><Globe size={14} /> Apps & services</span><span><Cloud size={14} /> Cloud tools</span></div>}<PendingNotice feature={page.title} /></div></div>
}
