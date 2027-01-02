# AuditLens Agentic Hub

## Check a partner before sharing evidence

Choose **Agent Customs** for network inspection or **Evidence Desk** for source checking. Review the origin, then deny or allow the read-only check. A successful result cites the partner’s published manifest and network definition, checks that the advertised front agent exists and lists declared roles. This is not an endorsement, an independent compliance verdict or evidence that a remote tool ran.

No task text, claims, keys or cookies are sent by these checks. The destination receives ordinary network metadata such as your IP. Redirects and out-of-origin definitions are blocked. No model is needed. These independent entries are listed on the [organizer’s map](https://worldwideagenticweb.org/connections-map/): [Agent Customs](https://montbaga.github.io/agent-customs/agent-manifest.json) and [Evidence Desk](https://andipangeranm142.github.io/evidence-desk/agent-manifest.json).


<a href="https://devpost.com/software/auditlens-agentic-hub"><img src="assets/participant.png" width="124" height="124" alt="Open Agentic Web Challenge participant — AuditLens on Devpost"></a>

[Try AuditLens](https://ddzzhen.github.io/agenticweb/) · [Devpost entry](https://devpost.com/software/auditlens-agentic-hub) · [Watch the 79-second demo](https://www.youtube.com/watch?v=Hy2VnGKtIec)

[Participant badge](https://worldwideagenticweb.org/badge/) · [LinkedIn image](assets/auditlens-linkedin.png) · [Wide image](assets/auditlens-share.png) · #OpenAgenticWeb

An open agentic website built for the **Open Agentic Web Challenge** (Cognizant × Devpost, deadline `2027-01-11 08:00 PST / 16:00 UTC`), conforming to the **Minimum Viable Specification for a Worldwide Agentic Web (MVP Profile 0.3)**.

- **Official Challenge**: https://cognizant-agenticweb.devpost.com/
- **Official Specification**: https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md
- **Reference Live Manifest**: https://worldwideagenticweb.org/agent-manifest.json
- **License**: MIT (`LICENSE`)

## What It Does

AuditLens Agentic Hub lets visitors and peer agents audit compliance claims directly inside the browser with **traceable evidence locators (`doc:line`)**, **human-in-the-loop write confirmation**, **consent-gated peer discovery**, and a **live exportable audit trail**.

### Key Capabilities

- **Zero-Key Default Mode (No Paid APIs Required)**: Runs out of the box using a deterministic local rule/heuristic planner (`local-rule-engine-v1`), inspired by `zyrelyx-docaudit` rule-mode verification.
- **Session model access**: Enter a temporary OpenAI key above the task input, then run a sample. The task, agent instructions and tool results go to OpenAI (gpt-4o-mini); normal provider charges may apply. This field overrides saved settings without storing its value. Clear it to restore the selected mode. Use only sample data. The default no-key path is deterministic, not an LLM.
- **Advanced BYOK**: Saving a profile persists the router, model and key in localStorage on this origin. Do not save keys on shared devices. The separate temporary OpenAI key field is not saved and never inherits the custom endpoint.
- **Portable Multi-Agent Network**: `auditlens_guide` (front agent) delegates to `evidence_verifier`, `policy_reviewer`, and `peer_coordinator`, serialized as Neuro SAN JSON (`auditlens_network.network.json`).
- **User-Owned Writes**: Status write-back (`website_update_claim_status`) pauses for an explicit Confirmation Modal displaying origin, action, effect, arguments, and request ID. Denying fails closed and logs `denied_by_user`.
- **Cross-Site Interop & Trust Boundaries**: `links.json` binds named peer aliases (e.g., `worldwideagenticweb`). External contact requires explicit Consent Modal approval after deny-by-default `sly_data` private context filtering.

## Compliance Checklist (MVP Profile 0.3)

| Requirement | Artifact / Evidence |
| --- | --- |
| (a) Public compliant `.json` describing agent network & capabilities | `agent-manifest.json`, `auditlens_network.network.json`, `links.json`, `agent-mcp.json`, `agent-card.json` (Pages-accessible root copy, byte-identical mirror of standard `.well-known/agent-card.json`) |
| (b) Browser runtime file executing the agent network | `runtime/agent-runtime.js` (zero-dependency ES module) |
| (c) Interactive UI for users or agents | `index.html`, `styles.css`, `site.js` (console, claims table, evidence viewer, audit trail, confirmation & consent modals) |
| (d) Optional LLM / key config UI | Collapsible **Inference / BYOK** drawer in UI + `.env.example` |
| (e) Network interacts with site & optional peer interop | `site-actions.js` (`website_*` tools) + `links.json` consent-gated peer discovery (`worldwideagenticweb`) |

## Quick Start (Local)

Requires **Node.js 20+** (no `npm install` needed — zero external dependencies).

```bash
cd /home/ddz/apps/money/competitions/agenticweb
npm test    # runs automated self-check suite
npm start   # starts local server at http://127.0.0.1:4173
```

## Deployment (Vercel Static — Zero Cash Cost)

1. Push this directory to a public GitHub repository (with MIT `LICENSE`).
2. Import the repository in **Vercel** as a Static Site (no build command required, output directory `.`).
3. `vercel.json` automatically configures `Access-Control-Allow-Origin: *` for all `*.json`, `/.well-known/*`, and `/runtime/*.js` files so other open agentic websites can discover and load this network cross-origin.
4. Optional environment variables (for future serverless proxy extensions) are documented in `.env.example`.

> **GitHub Pages note**: GitHub Pages legacy/Jekyll builds exclude dot-directories such as `.well-known/`, so `.well-known/agent-card.json` can return 404 there. The repository keeps the standard `.well-known/agent-card.json` file and mirrors it byte-for-byte at the root [`agent-card.json`](./agent-card.json), which the homepage links to directly.

## Security Notes

- Inline executable definitions (`code`, `eval`, `class`) in network JSON are rejected before execution.
- Malformed networks, duplicate names, missing agent refs, invalid `front_man`, and composition cycles (`a -> b -> a`) are rejected fail-closed.
- Private context (`sly_data`) is deny-by-default across origins; only `downstream_allowlist` fields pass.
- BYOK credentials are redacted from audit traces and never attached to peer-site requests.
