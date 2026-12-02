# assistant-ui Elements in Nova

Standalone source components from [assistant-ui Elements](https://www.assistant-ui.com/elements/), downloaded from `https://r.assistant-ui.com/elements-{name}.json` on 2026-12-02. The upstream MIT license is retained in `LICENSE`. The registry is configured in `apps/web/components.json` for future additions.

Nova keeps its existing session, streaming, provider, approval, and workspace APIs. These components take their state from Nova; an assistant-ui runtime or hosted account is not required.

## Integrated surfaces

| Elements category | Nova integration |
| --- | --- |
| Reasoning | `ThinkingIndicator`, elapsed time, collapsible `RunActivity` |
| Messages | `MessageActions` copy confirmation, timestamps, attachment metadata, `ErrorState` |
| Tool use | `RunActivity` groups recorded tools, reads, writes, and exploration; activity disclosures preserve plan/tool bodies |
| Knowledge | `Sources` disclosure for explicit Markdown links, keeping original inline links |
| Structured output | Existing GFM tables and workspace previews; code blocks with copy and wrap controls |
| Agents | `ApprovalCard`, `TaskCard` for real subagent status, existing task transcripts; free-text and multiple-choice questions |
| Observability | `QuotaBanner` for provider-reported remaining limits; recorded run timing |
| Composer | `Composer`, `ComposerToolbar`, `ComposerSend`, `ComposerAttachmentChip`; existing mentions, uploads, models, reasoning, and conversation modes |
| Voice | Web voice button is disabled with an explanatory label; it previously had no handler. No new voice backend is introduced. |
| Thread | `EmptyState` suggestions populate the draft; scroll anchoring respects reading earlier messages |
| AUI connected | Standalone lane uses Nova's session state instead of introducing a second conversation runtime |
| Renderers | Existing React Markdown/GFM and reusable Nova `CodeBlock` |
| Primitives | Shared Elements surfaces, Radix disclosures, keyboard focus, reduced-motion handling |
| Generative | `ArtifactCard` presents proposed files that open in the existing workspace viewer |

Only existing data and callbacks are exposed. Regeneration, ratings, persistent permission grants, per-tool retries, synthetic progress percentages, token costs, and new domain widgets require backend support and are not presented as working features.

## Local adaptations

- Use the installed `@radix-ui/react-collapsible` package rather than the umbrella `radix-ui` package, with matching state selectors and natural content height.
- Scope semantic colors to `.nova-ai` so Elements match Nova and inherit chat appearance settings.
- Use a local reduced-motion-aware presence animation instead of adding `tw-shimmer`.
- Approval buttons accept a disabled state while a decision is being saved.
- Optional message actions and error recovery controls are omitted when no callback exists.
- Sources accept a label so ordinary response links are described as “Referenced links”. This is not a claim of source verification.
- Quota reset labels accept the provider's actual reset timestamp or an unavailable state.
