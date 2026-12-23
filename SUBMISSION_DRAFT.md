# Devpost 提交文案草稿（Open Agentic Web Challenge）

**Project title**: AuditLens Agentic Hub

**Tagline**: Traceable compliance-claim verification for the open agentic web — a zero-key agent network with human-gated write-back and cross-site consent.

**Description（正文草稿）**:
AuditLens Agentic Hub is an open agentic website built to the Worldwide Agentic Web MVP Profile 0.3 spec: a browser-runnable agent runtime plus a public, CORS-enabled agent manifest that any other agentic site or runtime can discover, validate, and interoperate with.

What it does:
- Verifies compliance claims against cited evidence documents with a zero-key rule engine (no API key required for the default path), returning SUPPORTED/PARTIAL verdicts with doc:line evidence localization.
- Runs a 4-agent Neuro SAN portable network (guide / evidence_verifier / policy_reviewer / peer_coordinator) executed by a dependency-free in-browser runtime (runtime/agent-runtime.js).
- Human-gated write-back: state-changing actions (e.g. approving a claim) require an explicit confirmation modal before the audit log records the receipt.
- Cross-site interop: peer discovery enforces allowed_peers + consent, then fetches and validates the peer agent-manifest and portable .network.json; sly_data (internal secrets, BYOK keys) is stripped before any cross-origin call.
- Optional BYOK inference drawer (OpenAI-compatible base_url/model/key, stored per-origin in localStorage) with a tool-calling loop over the website_* actions.
- Full traceable audit trail, exportable as JSON; security self-test suite runs in-page.

Spec compliance: agent-manifest.json (worldwide-agentic-web-mvp-0.3), auditlens_network.network.json (portable Neuro SAN), links.json, agent-mcp.json, .well-known/agent-card.json; all served with Access-Control-Allow-Origin: *.

Zero cost: no npm dependencies, no paid API required; static hosting only.

**URLs**: live site https://ddzzhen.github.io/agenticweb/ ; repo https://github.com/ddzzhen/agenticweb

**Video**: <待录屏后填 YouTube 链接，<2 分钟>

**Images/cover（可选）**: 待截图首页与审计面板。