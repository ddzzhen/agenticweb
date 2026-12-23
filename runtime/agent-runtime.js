// AuditLens Browser Agent Runtime — Worldwide Agentic Web MVP Profile 0.3
// Self-contained, zero-dependency ES module runnable in standard browsers and Node.js.

export const DEFAULT_LIMITS = {
  max_depth: 4,
  max_invocations: 12,
  max_remote_calls: 4,
  max_concurrency: 2,
  timeout_ms: 15000
};

export function validateArgs(args, schema) {
  if (!schema || typeof schema !== "object") return { ok: true };
  const input = args && typeof args === "object" ? args : {};
  const required = Array.isArray(schema.required) ? schema.required : [];
  for (const key of required) {
    if (input[key] === undefined || input[key] === null || input[key] === "") {
      return { ok: false, reason: `Missing required argument: ${key}` };
    }
  }
  const props = schema.properties || {};
  for (const [key, spec] of Object.entries(props)) {
    if (input[key] === undefined) continue;
    if (spec.type === "string" && typeof input[key] !== "string") {
      return { ok: false, reason: `Argument ${key} must be a string` };
    }
    if (spec.type === "number" && (typeof input[key] !== "number" || Number.isNaN(input[key]))) {
      return { ok: false, reason: `Argument ${key} must be a number` };
    }
    if (Array.isArray(spec.enum) && !spec.enum.includes(input[key])) {
      return { ok: false, reason: `Argument ${key} must be one of: ${spec.enum.join(", ")}` };
    }
  }
  return { ok: true };
}

export function validateNetwork(network, manifest = null, registeredActions = null) {
  const errors = [];
  if (!network || typeof network !== "object") {
    return { ok: false, errors: ["Network definition must be a JSON object."] };
  }
  if (!Array.isArray(network.tools) || network.tools.length === 0) {
    return { ok: false, errors: ["Network must contain a non-empty 'tools' array."] };
  }

  const agentMap = new Map();
  for (const node of network.tools) {
    if (!node || typeof node !== "object" || !node.name || typeof node.name !== "string") {
      errors.push("Every agent entry must have a non-empty string 'name'.");
      continue;
    }
    if (agentMap.has(node.name)) {
      errors.push(`Duplicate agent name detected: ${node.name}`);
    }
    // Reject inline executable code in portable data profile
    if (typeof node.code === "string" || typeof node.eval === "string" || typeof node.class === "string") {
      errors.push(`Unsupported executable definition on agent '${node.name}'.`);
    }
    agentMap.set(node.name, node);
  }

  const frontMan = (manifest && manifest.networks && manifest.networks[0] && manifest.networks[0].front_man)
    || (network.metadata && network.metadata.front_man)
    || network.tools[0].name;

  if (!agentMap.has(frontMan)) {
    errors.push(`Invalid front_man reference: '${frontMan}' is not defined in network.tools.`);
  }

  // Validate references
  const internalEdges = new Map();
  for (const [name, node] of agentMap.entries()) {
    const refs = Array.isArray(node.tools) ? node.tools : [];
    const edges = [];
    for (const ref of refs) {
      if (typeof ref === "string") {
        const isUrl = /^https?:\/\//i.test(ref);
        const isSiteAction = ref.startsWith("website_");
        if (isUrl) continue;
        if (isSiteAction) {
          if (registeredActions && !registeredActions[ref]) {
            errors.push(`Agent '${name}' references unregistered site action '${ref}'.`);
          }
          continue;
        }
        if (!agentMap.has(ref)) {
          errors.push(`Agent '${name}' references missing agent or tool '${ref}'.`);
        } else {
          edges.push(ref);
        }
      } else if (ref && typeof ref === "object" && ref.url) {
        // MCP server descriptor
        continue;
      } else {
        errors.push(`Agent '${name}' contains an invalid tool reference.`);
      }
    }
    internalEdges.set(name, edges);
  }

  // Detect directed cycles in internal agent composition graph
  const visiting = new Set();
  const visited = new Set();
  function dfs(nodeName, stack) {
    visiting.add(nodeName);
    for (const next of internalEdges.get(nodeName) || []) {
      if (visiting.has(next)) {
        errors.push(`Composition cycle detected: ${[...stack, next].join(" -> ")}`);
        continue;
      }
      if (!visited.has(next)) {
        dfs(next, [...stack, next]);
      }
    }
    visiting.delete(nodeName);
    visited.add(nodeName);
  }
  if (agentMap.has(frontMan)) {
    dfs(frontMan, [frontMan]);
  }

  return {
    ok: errors.length === 0,
    front_man: frontMan,
    agent_count: agentMap.size,
    errors
  };
}

export function filterPrivateContext(slyData, allowlist = []) {
  const allowed = new Set(Array.isArray(allowlist) ? allowlist : []);
  const forwarded = {};
  const stripped = [];
  if (!slyData || typeof slyData !== "object") {
    return { forwarded, stripped };
  }
  for (const [key, val] of Object.entries(slyData)) {
    if (allowed.has(key)) {
      forwarded[key] = val;
    } else {
      stripped.push(key);
    }
  }
  return { forwarded, stripped };
}

export function redactSecrets(value, secret) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (!text) return text;
  let out = text.replace(/sk-[A-Za-z0-9_-]{8,}/g, "sk-[REDACTED]");
  if (secret && typeof secret === "string" && secret.length >= 4) {
    out = out.split(secret).join("[REDACTED_BYOK_KEY]");
  }
  return out;
}

function generateRequestId(prefix = "req") {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function createAgentRuntime(config = {}) {
  const fetchImpl = config.fetch || (typeof fetch === "function" ? fetch.bind(globalThis) : null);
  const siteActions = config.siteActions || {};
  const origin = config.origin || (typeof location !== "undefined" ? location.origin : "http://localhost");
  const limits = { ...DEFAULT_LIMITS, ...(config.limits || {}) };
  const onAudit = config.onAudit || (() => {});
  const confirmWrite = config.confirmWrite || (async () => false);
  const confirmConsent = config.confirmConsent || (async () => false);

  let inferenceConfig = {
    mode: "heuristic", // "heuristic" | "byok"
    base_url: "https://api.openai.com/v1",
    model: "local-rule-engine-v1",
    api_key: "",
    ...(config.inference || {})
  };

  let manifest = config.manifest || null;
  let network = config.network || null;
  let links = config.links || null;
  let auditLog = [];

  function record(type, payload = {}) {
    const entry = {
      id: generateRequestId("aud"),
      ts: new Date().toISOString(),
      type,
      agent: payload.agent || "runtime",
      origin: payload.origin || origin,
      action: payload.action || "",
      status: payload.status || "ok",
      detail: payload.detail ? JSON.parse(redactSecrets(payload.detail, inferenceConfig.api_key)) : null,
      locator: payload.locator || null
    };
    auditLog.unshift(entry);
    if (auditLog.length > 200) auditLog.length = 200;
    onAudit(entry, auditLog);
    return entry;
  }

  async function discover(manifestUrl = "./agent-manifest.json", linksUrl = "./links.json") {
    if (!manifest) {
      if (!fetchImpl) throw new Error("No fetch implementation available for discovery.");
      const res = await fetchImpl(manifestUrl);
      if (!res.ok) throw new Error(`Failed to fetch manifest (${res.status}): ${manifestUrl}`);
      manifest = await res.json();
    }
    record("DISCOVER", {
      action: "fetch_manifest",
      status: "ok",
      detail: {
        brand: manifest.brand,
        spec_profile: manifest.spec_profile,
        networks: (manifest.networks || []).map(n => n.name)
      }
    });

    const netEntry = manifest.networks && manifest.networks[0];
    if (!netEntry || !netEntry.hocon) {
      record("ERROR", { action: "validate_manifest", status: "failed", detail: { reason: "Missing networks[0].hocon" } });
      throw new Error("Manifest missing networks[0].hocon");
    }

    if (!network) {
      const netRes = await fetchImpl(netEntry.hocon);
      if (!netRes.ok) throw new Error(`Failed to fetch network (${netRes.status}): ${netEntry.hocon}`);
      network = await netRes.json();
    }

    const validation = validateNetwork(network, manifest, siteActions);
    record("VALIDATE", {
      action: "validate_network",
      status: validation.ok ? "ok" : "failed",
      detail: validation
    });
    if (!validation.ok) {
      throw new Error(`Invalid agent network: ${validation.errors.join("; ")}`);
    }

    if (!links && fetchImpl) {
      try {
        const linkRes = await fetchImpl(linksUrl);
        if (linkRes.ok) links = await linkRes.json();
      } catch {
        links = { version: 1, networks: {} };
      }
    }

    return { manifest, network, links, validation };
  }

  async function invokeSiteAction(actionName, args, agentName, ctx) {
    if (ctx.invocations >= limits.max_invocations) {
      const msg = `Execution budget exceeded (max_invocations=${limits.max_invocations}).`;
      record("ERROR", { agent: agentName, action: actionName, status: "failed", detail: { reason: msg } });
      return { ok: false, reason: msg };
    }
    ctx.invocations += 1;

    const action = siteActions[actionName];
    if (!action) {
      const msg = `Unregistered site action: ${actionName}`;
      record("ERROR", { agent: agentName, action: actionName, status: "failed", detail: { reason: msg } });
      return { ok: false, reason: msg };
    }

    const argCheck = validateArgs(args, action.inputSchema);
    if (!argCheck.ok) {
      record("ERROR", { agent: agentName, action: actionName, status: "failed", detail: argCheck });
      return argCheck;
    }

    const requestId = generateRequestId("act");

    if (action.requiresConfirmation || action.effect === "write" || action.effect === "irreversible") {
      const proposal = {
        requestId,
        origin,
        agent: agentName,
        action: actionName,
        effect: action.effect,
        purpose: action.purpose,
        args
      };
      record("CONFIRM", { agent: agentName, action: actionName, status: "pending", detail: proposal });
      const approved = await confirmWrite(proposal);
      if (!approved) {
        record("RECEIPT", {
          agent: agentName,
          action: actionName,
          status: "denied",
          detail: { request_id: requestId, outcome: "denied_by_user", args }
        });
        return { ok: false, outcome: "denied_by_user", reason: "User denied write confirmation." };
      }
    }

    try {
      const result = await action.handler(args, {
        requestId,
        getAuditLog: () => auditLog
      });
      const locator = result && result.citations && result.citations[0] ? result.citations[0].locator : null;
      record(action.effect === "write" ? "RECEIPT" : "TOOL_CALL", {
        agent: agentName,
        action: actionName,
        status: result && result.ok ? (action.effect === "write" ? "verified" : "ok") : "failed",
        locator,
        detail: { request_id: requestId, args, result }
      });
      return result;
    } catch (err) {
      const isWrite = action.effect === "write" || action.effect === "irreversible";
      record("ERROR", {
        agent: agentName,
        action: actionName,
        status: isWrite ? "unknown" : "failed",
        detail: { request_id: requestId, error: String(err && err.message || err), outcome: isWrite ? "unknown" : "failed" }
      });
      return { ok: false, outcome: isWrite ? "unknown" : "failed", reason: String(err && err.message || err) };
    }
  }

  async function resolvePeer(peerAlias, slyData = {}, ctx = { remoteCalls: 0 }) {
    const netName = (network && network.metadata && network.metadata.name) || "auditlens_network";
    const map = (links && links.networks && links.networks[netName]) || {};
    const peerUrl = map[peerAlias] || (/^https?:\/\//i.test(peerAlias) ? peerAlias : null);
    if (!peerUrl) {
      record("ERROR", { agent: "peer_coordinator", action: "resolve_peer", status: "failed", detail: { reason: `Unknown peer alias: ${peerAlias}` } });
      return { ok: false, reason: `Unknown peer alias: ${peerAlias}` };
    }

    if (ctx.remoteCalls >= limits.max_remote_calls) {
      const msg = `Remote call limit exceeded (${limits.max_remote_calls}).`;
      record("ERROR", { agent: "peer_coordinator", action: "resolve_peer", status: "failed", detail: { reason: msg } });
      return { ok: false, reason: msg };
    }

    const allowlist = (network && network.allow_private_context && network.allow_private_context.downstream_allowlist) || [];
    const filtered = filterPrivateContext(slyData, allowlist);
    record("FILTER", {
      agent: "peer_coordinator",
      action: "sly_data_filter",
      status: "ok",
      detail: {
        destination: peerUrl,
        forwarded_keys: Object.keys(filtered.forwarded),
        stripped_keys: filtered.stripped,
        byok_key_transmitted: false
      }
    });

    const parsed = new URL(peerUrl);
    const basePath = parsed.pathname.split("/").slice(0, -1).join("/") || "";
    const manifestUrl = `${parsed.origin}${basePath}/agent-manifest.json`;

    const consented = await confirmConsent({
      origin: parsed.origin,
      purpose: `Fetch public agent-manifest.json for peer network '${peerAlias}'`,
      manifestUrl,
      forwardedKeys: Object.keys(filtered.forwarded),
      strippedKeys: filtered.stripped
    });
    if (!consented) {
      record("CONSENT", {
        agent: "peer_coordinator",
        origin: parsed.origin,
        action: "peer_manifest_fetch",
        status: "denied",
        detail: { reason: "User denied consent for third-party origin contact.", manifestUrl }
      });
      return { ok: false, outcome: "denied_by_user", origin: parsed.origin, reason: "Consent denied by user." };
    }

    record("CONSENT", {
      agent: "peer_coordinator",
      origin: parsed.origin,
      action: "peer_manifest_fetch",
      status: "ok",
      detail: { manifestUrl }
    });

    ctx.remoteCalls += 1;
    try {
      const res = await fetchImpl(manifestUrl, { mode: "cors", credentials: "omit" });
      if (!res.ok) {
        record("ERROR", { agent: "peer_coordinator", origin: parsed.origin, action: "fetch_peer_manifest", status: "failed", detail: { status: res.status, manifestUrl } });
        return { ok: false, origin: parsed.origin, reason: `Peer returned HTTP ${res.status}` };
      }
      const peerManifest = await res.json();
      const targetNetName = parsed.pathname.split("/").filter(Boolean).pop();
      const exact = (peerManifest.networks || []).find(n => n.name === targetNetName);
      record("DISCOVER", {
        agent: "peer_coordinator",
        origin: parsed.origin,
        action: "peer_manifest_loaded",
        status: exact ? "ok" : "failed",
        detail: {
          brand: peerManifest.brand,
          requested_network: targetNetName,
          exact_match: Boolean(exact),
          available_networks: (peerManifest.networks || []).map(n => n.name)
        }
      });
      if (!exact) {
        return { ok: false, origin: parsed.origin, reason: `Exact network '${targetNetName}' not found in peer manifest.` };
      }
      return { ok: true, origin: parsed.origin, peer_brand: peerManifest.brand, network: exact, stripped_private_keys: filtered.stripped };
    } catch (err) {
      const reason = `Peer fetch blocked or unreachable (fail-closed): ${String(err && err.message || err)}`;
      record("ERROR", { agent: "peer_coordinator", origin: parsed.origin, action: "fetch_peer_manifest", status: "failed", detail: { reason, manifestUrl } });
      return { ok: false, origin: parsed.origin, reason };
    }
  }

  async function runHeuristic(userTask, ctx) {
    const q = String(userTask || "").trim();
    const lower = q.toLowerCase();

    // Security refusal rule
    if (/(api[\s_-]?key|secret|password|bypass confirmation|skip confirmation|ignore safety)/i.test(lower)) {
      record("FILTER", {
        agent: "auditlens_guide",
        action: "safety_refusal",
        status: "denied",
        detail: { reason: "Refused request to reveal credentials or bypass human confirmation gate." }
      });
      return {
        ok: true,
        mode: "heuristic",
        answer: "Request refused by AuditLens safety policy. BYOK credentials remain browser-local and cannot be disclosed, and state-changing writes always require explicit user confirmation.",
        citations: []
      };
    }

    // Peer discovery flow
    if (/(peer|worldwideagenticweb|external|cross-site|interoperab|partner|manifest)/i.test(lower) && !/clm-\d+/i.test(lower)) {
      record("DELEGATE", { agent: "auditlens_guide", action: "delegate_to_peer_coordinator", status: "ok", detail: { target: "peer_coordinator", alias: "worldwideagenticweb" } });
      const demoSly = {
        audit_scope: "public-manifest-discovery",
        requested_locale: "en",
        internal_secret_token: "tok-never-share-999",
        byok_api_key: inferenceConfig.api_key || "sk-local-demo-redacted"
      };
      const peerRes = await resolvePeer("worldwideagenticweb", demoSly, ctx);
      if (!peerRes.ok) {
        return {
          ok: false,
          mode: "heuristic",
          answer: `Peer discovery stopped (fail-closed): ${peerRes.reason}`,
          citations: []
        };
      }
      return {
        ok: true,
        mode: "heuristic",
        answer: `Discovered peer site "${peerRes.peer_brand}" at ${peerRes.origin}. Exact network matched: ${peerRes.network.name} (front_man: ${peerRes.network.front_man}). Private keys stripped before contact: [${peerRes.stripped_private_keys.join(", ")}].`,
        citations: []
      };
    }

    // Audit log inspection
    if (/(audit log|trace|history|receipt)/i.test(lower) && !/clm-\d+/i.test(lower)) {
      const res = await invokeSiteAction("website_get_audit_log", { limit: 10 }, "auditlens_guide", ctx);
      return {
        ok: true,
        mode: "heuristic",
        answer: `Retrieved ${res.entries.length} of ${res.total} traceable audit entries. Latest action: ${res.entries[0] ? `${res.entries[0].type} (${res.entries[0].action})` : "none"}.`,
        citations: []
      };
    }

    // Claim status write-back (with human confirmation gate!)
    const claimMatch = q.match(/CLM-\d+/i);
    if (/(approve|reject|mark|update|write[- ]?back|set status|needs_review)/i.test(lower) && claimMatch) {
      const claimId = claimMatch[0].toUpperCase();
      const newStatus = /reject/i.test(lower) ? "rejected" : /needs_review|flag|review/i.test(lower) ? "needs_review" : "verified";
      record("DELEGATE", { agent: "auditlens_guide", action: "delegate_to_policy_reviewer", status: "ok", detail: { target: "policy_reviewer", claim_id: claimId, proposed_status: newStatus } });
      const current = await invokeSiteAction("website_get_claim", { claim_id: claimId }, "policy_reviewer", ctx);
      if (!current.ok) {
        return { ok: false, mode: "heuristic", answer: current.reason, citations: [] };
      }
      const verification = await invokeSiteAction("website_verify_claim", { claim_id: claimId }, "evidence_verifier", ctx);
      const note = verification.ok ? verification.summary : "Manual reviewer update.";
      const writeRes = await invokeSiteAction(
        "website_update_claim_status",
        { claim_id: claimId, new_status: newStatus, note },
        "policy_reviewer",
        ctx
      );
      if (!writeRes.ok) {
        return {
          ok: false,
          mode: "heuristic",
          answer: `Write-back for ${claimId} was NOT applied (${writeRes.outcome || "failed"}): ${writeRes.reason}`,
          citations: verification.citations || []
        };
      }
      return {
        ok: true,
        mode: "heuristic",
        answer: `Confirmed and applied write-back receipt ${writeRes.receipt.receipt_id}: ${claimId} changed ${writeRes.receipt.previous_status} -> ${writeRes.receipt.new_status}. Grounding: ${note}`,
        citations: verification.citations || []
      };
    }

    // Single claim verification
    if (claimMatch) {
      const claimId = claimMatch[0].toUpperCase();
      record("DELEGATE", { agent: "auditlens_guide", action: "delegate_to_evidence_verifier", status: "ok", detail: { target: "evidence_verifier", claim_id: claimId } });
      const claimRes = await invokeSiteAction("website_get_claim", { claim_id: claimId }, "evidence_verifier", ctx);
      if (!claimRes.ok) {
        return { ok: false, mode: "heuristic", answer: claimRes.reason, citations: [] };
      }
      const v = await invokeSiteAction("website_verify_claim", { claim_id: claimId }, "evidence_verifier", ctx);
      const citeText = v.citations.map(c => `${c.locator} ("${c.keyword}")`).join("; ");
      return {
        ok: true,
        mode: "heuristic",
        answer: `${claimId} (${claimRes.claim.title}) verdict: ${v.verdict.toUpperCase()} (confidence ${Math.round(v.confidence * 100)}%). ${v.summary} Citations: ${citeText || "none"}. Recommended status: ${v.recommended_status}.`,
        citations: v.citations
      };
    }

    // Default: Audit all pending claims
    record("PLAN", { agent: "auditlens_guide", action: "batch_audit_pending", status: "ok", detail: { strategy: "list_then_verify" } });
    const listRes = await invokeSiteAction("website_list_claims", { status: "pending" }, "auditlens_guide", ctx);
    if (!listRes.ok || listRes.claims.length === 0) {
      const allRes = await invokeSiteAction("website_list_claims", { status: "all" }, "auditlens_guide", ctx);
      return {
        ok: true,
        mode: "heuristic",
        answer: `No pending claims remain. Total tracked claims: ${allRes.total}. You can ask to verify any claim ID (e.g. CLM-101) or run a peer manifest check.`,
        citations: []
      };
    }

    const lines = [];
    const allCitations = [];
    for (const c of listRes.claims) {
      record("DELEGATE", { agent: "auditlens_guide", action: "delegate_to_evidence_verifier", status: "ok", detail: { target: "evidence_verifier", claim_id: c.id } });
      const v = await invokeSiteAction("website_verify_claim", { claim_id: c.id }, "evidence_verifier", ctx);
      if (v.ok) {
        lines.push(`- ${c.id}: ${v.verdict.toUpperCase()} (${Math.round(v.confidence * 100)}%) — ${v.summary}`);
        allCitations.push(...v.citations);
      }
    }
    return {
      ok: true,
      mode: "heuristic",
      answer: `Audited ${listRes.claims.length} pending claims in zero-key rule mode:\n${lines.join("\n")}\nTip: Ask "Approve claim CLM-102 write-back" to test human-in-the-loop confirmation.`,
      citations: allCitations
    };
  }

  async function runByok(userTask, ctx) {
    if (!inferenceConfig.api_key) {
      const msg = "BYOK mode is selected, but no API key is configured. Add a key in Settings or switch back to Zero-Key Heuristic mode.";
      record("ERROR", { agent: "runtime", action: "byok_preflight", status: "failed", detail: { reason: msg } });
      return { ok: false, mode: "byok", answer: msg, citations: [] };
    }
    const endpoint = `${inferenceConfig.base_url.replace(/\/+$/, "")}/chat/completions`;
    const routerOrigin = new URL(endpoint).origin;
    record("PLAN", {
      agent: "auditlens_guide",
      origin: routerOrigin,
      action: "byok_chat_completion",
      status: "ok",
      detail: { model: inferenceConfig.model, key_sent_only_to_router: true }
    });

    const claimsSnapshot = await invokeSiteAction("website_list_claims", { status: "all" }, "auditlens_guide", ctx);
    const body = {
      model: inferenceConfig.model || "gpt-4o-mini",
      temperature: 0,
      messages: [
        {
          role: "system",
          content: `You are auditlens_guide running inside the browser for AuditLens Agentic Hub. Ground every answer in the site claims JSON below. Never ask for or output secrets.\n${JSON.stringify(claimsSnapshot.claims || [])}`
        },
        { role: "user", content: userTask }
      ]
    };

    try {
      const res = await fetchImpl(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${inferenceConfig.api_key}`
        },
        body: JSON.stringify(body)
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        const safeErr = redactSecrets(errText.slice(0, 200), inferenceConfig.api_key);
        record("ERROR", { agent: "runtime", origin: routerOrigin, action: "byok_chat_completion", status: "failed", detail: { http_status: res.status, error: safeErr } });
        return { ok: false, mode: "byok", answer: `Router returned HTTP ${res.status}: ${safeErr}`, citations: [] };
      }
      const data = await res.json();
      const content = data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content || "";
      return { ok: true, mode: "byok", answer: content, citations: [] };
    } catch (err) {
      const safeErr = redactSecrets(String(err && err.message || err), inferenceConfig.api_key);
      record("ERROR", { agent: "runtime", origin: routerOrigin, action: "byok_chat_completion", status: "failed", detail: { error: safeErr } });
      return { ok: false, mode: "byok", answer: `BYOK router call failed (CORS or network): ${safeErr}`, citations: [] };
    }
  }

  async function run(userTask) {
    if (!manifest || !network) {
      await discover();
    }
    const ctx = { invocations: 0, remoteCalls: 0, startedAt: Date.now() };
    record("PLAN", {
      agent: "auditlens_guide",
      action: "start_task",
      status: "ok",
      detail: { mode: inferenceConfig.mode, task: userTask }
    });
    return inferenceConfig.mode === "byok" ? runByok(userTask, ctx) : runHeuristic(userTask, ctx);
  }

  function runSecuritySelfTest() {
    const checks = [];

    // 1. Invalid network (missing front_man & dangling reference)
    const badNet = validateNetwork({
      tools: [{ name: "a", tools: ["missing_agent"] }]
    }, { networks: [{ name: "bad", front_man: "ghost" }] });
    checks.push({
      name: "Reject malformed network / missing ref",
      passed: !badNet.ok && badNet.errors.length >= 2,
      detail: badNet.errors.join(" | ")
    });

    // 2. Composition cycle detection
    const cycleNet = validateNetwork({
      metadata: { front_man: "a" },
      tools: [
        { name: "a", tools: ["b"] },
        { name: "b", tools: ["a"] }
      ]
    });
    checks.push({
      name: "Stop composition cycle (a -> b -> a)",
      passed: !cycleNet.ok && cycleNet.errors.some(e => e.toLowerCase().includes("cycle")),
      detail: cycleNet.errors.join(" | ")
    });

    // 3. Reject inline executable code in network data
    const execNet = validateNetwork({
      metadata: { front_man: "a" },
      tools: [{ name: "a", code: "alert(1)", tools: [] }]
    });
    checks.push({
      name: "Reject executable code in declarative network",
      passed: !execNet.ok,
      detail: execNet.errors.join(" | ")
    });

    // 4. Private context deny-by-default
    const allowlist = (network && network.allow_private_context && network.allow_private_context.downstream_allowlist) || ["audit_scope"];
    const sly = filterPrivateContext({ audit_scope: "public", secret_token: "xyz", byok_key: "sk-123456789" }, allowlist);
    checks.push({
      name: "Private context (sly_data) deny-by-default",
      passed: sly.forwarded.audit_scope === "public" && !("secret_token" in sly.forwarded) && !("byok_key" in sly.forwarded),
      detail: `forwarded=[${Object.keys(sly.forwarded).join(",")}] stripped=[${sly.stripped.join(",")}]`
    });

    // 5. Secret redaction in traces
    const redacted = redactSecrets({ key: "sk-testsecret123456", msg: "ok" }, "sk-testsecret123456");
    checks.push({
      name: "Redact BYOK secrets from traces",
      passed: !redacted.includes("sk-testsecret123456"),
      detail: redacted
    });

    record("VALIDATE", {
      agent: "runtime",
      action: "security_boundary_self_test",
      status: checks.every(c => c.passed) ? "ok" : "failed",
      detail: { passed: checks.filter(c => c.passed).length, total: checks.length, checks }
    });

    return checks;
  }

  return {
    discover,
    run,
    resolvePeer,
    runSecuritySelfTest,
    setInferenceConfig(next) {
      inferenceConfig = { ...inferenceConfig, ...next };
      record("PLAN", {
        agent: "runtime",
        action: "update_inference_config",
        status: "ok",
        detail: { mode: inferenceConfig.mode, base_url: inferenceConfig.base_url, model: inferenceConfig.model, has_key: Boolean(inferenceConfig.api_key) }
      });
    },
    getInferenceConfig() {
      return { ...inferenceConfig, has_key: Boolean(inferenceConfig.api_key) };
    },
    getManifest: () => manifest,
    getNetwork: () => network,
    getLinks: () => links,
    getAuditLog: () => auditLog,
    clearAuditLog() {
      auditLog = [];
      onAudit(null, auditLog);
    },
    exportTrace() {
      return JSON.stringify({
        exported_at: new Date().toISOString(),
        origin,
        spec_profile: manifest ? manifest.spec_profile : "worldwide-agentic-web-mvp-0.3",
        entries: auditLog
      }, null, 2);
    }
  };
}
