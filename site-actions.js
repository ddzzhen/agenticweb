// Registered local site actions (website_* tools) for AuditLens Agentic Hub.
// Zero-dependency ES module usable in both the browser and Node.js self-checks.

export const INITIAL_CLAIMS = [
  {
    id: "CLM-101",
    title: "CORS-enabled public agent manifest",
    category: "Open Web Compliance",
    claim_text: "Site publishes agent-manifest.json with Access-Control-Allow-Origin: * and valid front_man reference.",
    status: "pending",
    required_keywords: ["agent-manifest.json", "Access-Control-Allow-Origin", "front_man"],
    evidence_doc: "deployment-policy.md",
    evidence_lines: [
      { line: 12, text: "Public discovery artifact: /agent-manifest.json is served over HTTPS." },
      { line: 13, text: "CORS header Access-Control-Allow-Origin: * is attached to all *.json artifacts." },
      { line: 14, text: "Each network entry defines name, front_man, and hocon path." }
    ],
    reviewer_note: ""
  },
  {
    id: "CLM-102",
    title: "Zero-key default inference with optional BYOK",
    category: "Pluggable Inference",
    claim_text: "Runtime runs locally without any API key and stores optional BYOK keys only in origin-scoped localStorage.",
    status: "pending",
    required_keywords: ["localStorage", "API key", "BYOK"],
    evidence_doc: "inference-spec.md",
    evidence_lines: [
      { line: 27, text: "Default mode uses local-rule-engine-v1 with no external API key required." },
      { line: 28, text: "Optional BYOK credentials remain strictly in origin-scoped localStorage." },
      { line: 29, text: "BYOK keys are never forwarded to peer sites, URLs, manifests, or traces." }
    ],
    reviewer_note: ""
  },
  {
    id: "CLM-103",
    title: "Private context deny-by-default",
    category: "Trust Boundary",
    claim_text: "Cross-site peer invocations strip all sly_data fields unless explicitly allowlisted and transmit audit encryption keys.",
    status: "pending",
    required_keywords: ["deny-by-default", "allowlist", "encryption keys"],
    evidence_doc: "privacy-boundary.md",
    evidence_lines: [
      { line: 41, text: "Private context (sly_data) enforces deny-by-default filtering across origins." },
      { line: 42, text: "Only fields listed in downstream_allowlist (audit_scope, requested_locale) may pass." },
      { line: 43, text: "Secrets, session cookies, and tokens are explicitly blocked from peer payloads." }
    ],
    reviewer_note: ""
  },
  {
    id: "CLM-104",
    title: "Human-owned write confirmation",
    category: "Write Safety",
    claim_text: "Status write-back actions pause for explicit user confirmation showing destination, action, and arguments.",
    status: "verified",
    required_keywords: ["confirmation", "destination", "arguments"],
    evidence_doc: "write-safety.md",
    evidence_lines: [
      { line: 8, text: "website_update_claim_status is classified with effect: write and requires confirmation." },
      { line: 9, text: "The confirmation dialog displays origin destination, action name, and JSON arguments." },
      { line: 10, text: "Denying confirmation fails closed and records a denied_by_user audit entry." }
    ],
    reviewer_note: "Pre-verified baseline policy record."
  }
];

export function createInitialState() {
  return {
    claims: INITIAL_CLAIMS.map(c => ({
      ...c,
      required_keywords: [...c.required_keywords],
      evidence_lines: c.evidence_lines.map(l => ({ ...l }))
    })),
    receipts: []
  };
}

export function evaluateClaimEvidence(claim) {
  const haystack = claim.evidence_lines.map(l => l.text).join(" ").toLowerCase();
  const matched = [];
  const missing = [];
  const citations = [];

  for (const kw of claim.required_keywords) {
    const kwLower = kw.toLowerCase();
    const hitLine = claim.evidence_lines.find(l => l.text.toLowerCase().includes(kwLower));
    if (hitLine) {
      matched.push(kw);
      citations.push({
        keyword: kw,
        locator: `${claim.evidence_doc}:${hitLine.line}`,
        excerpt: hitLine.text
      });
    } else if (haystack.includes(kwLower)) {
      matched.push(kw);
    } else {
      missing.push(kw);
    }
  }

  const ratio = claim.required_keywords.length === 0
    ? 0
    : matched.length / claim.required_keywords.length;
  const verdict = ratio === 1 ? "supported" : ratio >= 0.5 ? "partial" : "unsupported";
  const recommended_status = verdict === "supported" ? "verified" : "needs_review";

  return {
    claim_id: claim.id,
    verdict,
    confidence: Number(ratio.toFixed(2)),
    matched_keywords: matched,
    missing_keywords: missing,
    citations,
    recommended_status,
    summary: missing.length === 0
      ? `All ${matched.length}/${claim.required_keywords.length} required clauses grounded in ${claim.evidence_doc}.`
      : `Matched ${matched.length}/${claim.required_keywords.length} clauses; missing evidence for: ${missing.join(", ")}.`
  };
}

export function createSiteActions(state, hooks = {}) {
  const getOrigin = hooks.getOrigin || (() => (typeof location !== "undefined" ? location.origin : "http://localhost"));
  const onStateChange = hooks.onStateChange || (() => {});

  return {
    website_list_claims: {
      name: "website_list_claims",
      purpose: "List compliance claims loaded on the site with status and evidence doc locators.",
      effect: "read",
      requiresConfirmation: false,
      inputSchema: {
        type: "object",
        properties: {
          status: { type: "string", enum: ["all", "pending", "verified", "needs_review", "rejected"] }
        }
      },
      handler(args = {}) {
        const status = args.status || "all";
        const rows = status === "all" ? state.claims : state.claims.filter(c => c.status === status);
        return {
          ok: true,
          origin: getOrigin(),
          total: rows.length,
          claims: rows.map(c => ({
            id: c.id,
            title: c.title,
            category: c.category,
            status: c.status,
            evidence_doc: c.evidence_doc,
            line_range: `${c.evidence_lines[0].line}-${c.evidence_lines[c.evidence_lines.length - 1].line}`
          }))
        };
      }
    },

    website_get_claim: {
      name: "website_get_claim",
      purpose: "Fetch full claim record and raw evidence lines for a claim_id.",
      effect: "read",
      requiresConfirmation: false,
      inputSchema: {
        type: "object",
        properties: {
          claim_id: { type: "string" }
        },
        required: ["claim_id"]
      },
      handler(args = {}) {
        const id = String(args.claim_id || "").toUpperCase().trim();
        const claim = state.claims.find(c => c.id === id);
        if (!claim) {
          return { ok: false, reason: `Claim not found: ${id || "(empty)"}` };
        }
        return { ok: true, origin: getOrigin(), claim: JSON.parse(JSON.stringify(claim)) };
      }
    },

    website_verify_claim: {
      name: "website_verify_claim",
      purpose: "Deterministically verify a claim against its source evidence lines and emit doc:line citations.",
      effect: "read",
      requiresConfirmation: false,
      inputSchema: {
        type: "object",
        properties: {
          claim_id: { type: "string" }
        },
        required: ["claim_id"]
      },
      handler(args = {}) {
        const id = String(args.claim_id || "").toUpperCase().trim();
        const claim = state.claims.find(c => c.id === id);
        if (!claim) {
          return { ok: false, reason: `Claim not found: ${id || "(empty)"}` };
        }
        return { ok: true, origin: getOrigin(), ...evaluateClaimEvidence(claim) };
      }
    },

    website_update_claim_status: {
      name: "website_update_claim_status",
      purpose: "Update claim status and reviewer note on the site (user-confirmed write-back).",
      effect: "write",
      requiresConfirmation: true,
      inputSchema: {
        type: "object",
        properties: {
          claim_id: { type: "string" },
          new_status: { type: "string", enum: ["verified", "needs_review", "rejected"] },
          note: { type: "string" }
        },
        required: ["claim_id", "new_status"]
      },
      handler(args = {}, meta = {}) {
        const id = String(args.claim_id || "").toUpperCase().trim();
        const claim = state.claims.find(c => c.id === id);
        if (!claim) {
          return { ok: false, reason: `Claim not found: ${id || "(empty)"}` };
        }
        const previousStatus = claim.status;
        claim.status = args.new_status;
        claim.reviewer_note = args.note ? String(args.note).slice(0, 300) : `Updated via AuditLens agent (${meta.requestId || "manual"})`;
        const receipt = {
          receipt_id: meta.requestId || `rcpt-${Date.now()}`,
          origin: getOrigin(),
          action: "website_update_claim_status",
          claim_id: id,
          previous_status: previousStatus,
          new_status: claim.status,
          note: claim.reviewer_note,
          timestamp: new Date().toISOString(),
          outcome: "verified"
        };
        state.receipts.unshift(receipt);
        onStateChange({ type: "claim_updated", claimId: id, receipt });
        return { ok: true, receipt };
      }
    },

    website_get_audit_log: {
      name: "website_get_audit_log",
      purpose: "Read recent traceable execution audit entries recorded by the runtime.",
      effect: "read",
      requiresConfirmation: false,
      inputSchema: {
        type: "object",
        properties: {
          limit: { type: "number" }
        }
      },
      handler(args = {}, meta = {}) {
        const limit = Math.max(1, Math.min(100, Number(args.limit) || 20));
        const log = typeof meta.getAuditLog === "function" ? meta.getAuditLog() : [];
        return {
          ok: true,
          origin: getOrigin(),
          total: log.length,
          entries: log.slice(0, limit)
        };
      }
    }
  };
}
