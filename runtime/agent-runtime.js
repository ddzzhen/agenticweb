// AuditLens Browser Agent Runtime — Worldwide Agentic Web MVP Profile 0.3
// Self-contained, zero-dependency ES module runnable in standard browsers and Node.js.

export const DEFAULT_LIMITS = {
  max_depth: 4,
  max_invocations: 12,
  max_remote_calls: 4,
  max_concurrency: 2,
  timeout_ms: 15000
};

export function expandCommonDefs(network) {
  const replacements = (network && network.commondefs && network.commondefs.replacement_strings) || {};
  const keys = Object.keys(replacements);
  if (!network || !Array.isArray(network.tools) || keys.length === 0) {
    return network;
  }
  return {
    ...network,
    tools: network.tools.map(node => {
      if (!node || typeof node.instructions !== "string") return node;
      let expanded = node.instructions;
      for (const k of keys) {
        expanded = expanded.split(`{${k}}`).join(String(replacements[k]));
      }
      return { ...node, instructions: expanded };
    })
  };
}

export function getAllowlistForAgent(network, agentName, direction = "to_downstream") {
  if (!network || !Array.isArray(network.tools)) return [];
  const node = network.tools.find(n => n && n.name === agentName);
  const slyMap = node && node.allow && node.allow[direction] && node.allow[direction].sly_data;
  if (slyMap && typeof slyMap === "object") {
    return Object.entries(slyMap).filter(([, allowed]) => Boolean(allowed)).map(([k]) => k);
  }
  // Backwards-compatible fallback to top-level allow_private_context
  const fallbackKey = direction === "to_upstream" ? "upstream_allowlist" : "downstream_allowlist";
  const fallback = network.allow_private_context && network.allow_private_context[fallbackKey];
  return Array.isArray(fallback) ? fallback : [];
}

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

  const nodeMap = new Map();
  const toolboxNames = new Set();
  let agentCount = 0;

  for (const node of network.tools) {
    if (!node || typeof node !== "object" || !node.name || typeof node.name !== "string") {
      errors.push("Every tool/agent entry must have a non-empty string 'name'.");
      continue;
    }
    if (nodeMap.has(node.name)) {
      errors.push(`Duplicate agent/tool name detected: ${node.name}`);
    }
    if (typeof node.code === "string" || typeof node.eval === "string" || typeof node.class === "string") {
      errors.push(`Unsupported executable definition on entry '${node.name}'.`);
    }
    nodeMap.set(node.name, node);
    if (typeof node.toolbox === "string") {
      toolboxNames.add(node.name);
    } else {
      agentCount += 1;
    }
  }

  const frontMan = (manifest && manifest.networks && manifest.networks[0] && manifest.networks[0].front_man)
    || (network.metadata && network.metadata.front_man)
    || (network.tools.find(t => !t.toolbox) || network.tools[0]).name;

  if (!nodeMap.has(frontMan)) {
    errors.push(`Invalid front_man reference: '${frontMan}' is not defined in network.tools.`);
  }

  // Validate references
  const internalEdges = new Map();
  for (const [name, node] of nodeMap.entries()) {
    if (toolboxNames.has(name)) {
      internalEdges.set(name, []);
      continue;
    }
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
          if (!nodeMap.has(ref) && registeredActions) {
            // Warn only when validating local network with registeredActions provided
            errors.push(`Agent '${name}' references site action '${ref}' without matching toolbox entry in network.tools.`);
          }
          continue;
        }
        if (!nodeMap.has(ref)) {
          errors.push(`Agent '${name}' references missing agent or tool '${ref}'.`);
        } else if (!toolboxNames.has(ref)) {
          edges.push(ref);
        }
      } else if (ref && typeof ref === "object" && ref.url) {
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
  if (nodeMap.has(frontMan)) {
    dfs(frontMan, [frontMan]);
  }

  return {
    ok: errors.length === 0,
    front_man: frontMan,
    agent_count: agentCount,
    toolbox_count: toolboxNames.size,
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

// Read-only contract check. Peer text is evidence, never executable code or a model prompt.
export function peerEvidence(peer) {
  if (!peer.ok) return { ok: false, mode: "contract", answer: peer.reason, citations: [] };
  const nodes = peer.peer_network.tools;
  const guide = nodes.find(n => n.name === peer.peer_front_man && !n.toolbox);
  const actions = nodes.filter(n => typeof n.toolbox === "string").map(n => n.name);
  const claim = peer.network.front_man;
  const match = Boolean(guide && claim && guide.name === claim);
  const label = match ? `Front agent ${claim} confirmed` : "Front agent not confirmed";
  return {
    ok: match, mode: "contract",
    answer: `${peer.peer_brand}: ${label}. ${peer.peer_agent_count} agents. ` +
      `Roles: ${nodes.filter(n => !n.toolbox).map(n => n.name).slice(0, 5).join(", ")}. ` +
      `Declared toolboxes: ${actions.slice(0, 6).join(", ") || "none"}. ` +
      "This verifies public declarations, not tool behavior or compliance. No partner actions were executed.",
    citations: [
      { locator: `${peer.peer_manifest_url} → ${peer.network.name}.front_man` },
      { locator: `${peer.peer_network_url} → tools[].name` }
    ]
  };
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
  let network = config.network ? expandCommonDefs(config.network) : null;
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

  function makeContext() {
    return { invocations: 0, remoteCalls: 0, depth: 0, inFlight: 0, startedAt: Date.now() };
  }

  function checkBudget(ctx, extra = {}) {
    if (Date.now() - ctx.startedAt > limits.timeout_ms) {
      throw new Error(`Execution timeout exceeded (timeout_ms=${limits.timeout_ms}).`);
    }
    if (extra.depth !== undefined && extra.depth > limits.max_depth) {
      throw new Error(`Composition depth limit exceeded (max_depth=${limits.max_depth}).`);
    }
    if (ctx.inFlight >= limits.max_concurrency) {
      throw new Error(`Concurrency limit exceeded (max_concurrency=${limits.max_concurrency}).`);
    }
  }

  async function fetchWithTimeout(url, options = {}, timeoutMs = limits.timeout_ms) {
    if (!fetchImpl) throw new Error("No fetch implementation available.");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`Timeout after ${timeoutMs}ms`)), timeoutMs);
    try {
      return await fetchImpl(url, { ...options, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
  }

  function isPeerOriginAllowed(targetOrigin) {
    const policyMode = (manifest && manifest.peer_policy && manifest.peer_policy.mode) || "closed";
    if (policyMode === "open") return true;
    const allowed = (manifest && Array.isArray(manifest.allowed_peers)) ? manifest.allowed_peers : [];
    return allowed.includes(targetOrigin);
  }

  async function discover(manifestUrl = "./agent-manifest.json", linksUrl = "./links.json") {
    if (!manifest) {
      const res = await fetchWithTimeout(manifestUrl);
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
      const netRes = await fetchWithTimeout(netEntry.hocon);
      if (!netRes.ok) throw new Error(`Failed to fetch network (${netRes.status}): ${netEntry.hocon}`);
      network = expandCommonDefs(await netRes.json());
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
        const linkRes = await fetchWithTimeout(linksUrl);
        if (linkRes.ok) links = await linkRes.json();
      } catch {
        links = { version: 1, networks: {} };
      }
    }

    return { manifest, network, links, validation };
  }

  async function invokeSiteAction(actionName, args, agentName, ctx) {
    try {
      checkBudget(ctx);
    } catch (budgetErr) {
      record("ERROR", { agent: agentName, action: actionName, status: "failed", detail: { reason: budgetErr.message } });
      return { ok: false, reason: budgetErr.message };
    }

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

    ctx.inFlight += 1;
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
    } finally {
      ctx.inFlight -= 1;
    }
  }

  async function resolvePeer(peerAlias, slyData = {}, ctx = makeContext()) {
    const netName = (network && network.metadata && network.metadata.name) || "auditlens_network";
    const map = (links && links.networks && links.networks[netName]) || {};
    const peerUrl = map[peerAlias] || (/^https?:\/\//i.test(peerAlias) ? peerAlias : null);
    if (!peerUrl) {
      record("ERROR", { agent: "peer_coordinator", action: "resolve_peer", status: "failed", detail: { reason: `Unknown peer alias: ${peerAlias}` } });
      return { ok: false, reason: `Unknown peer alias: ${peerAlias}` };
    }

    let parsed;
    try {
      parsed = new URL(peerUrl);
    } catch {
      record("ERROR", { agent: "peer_coordinator", action: "resolve_peer", status: "failed", detail: { reason: `Invalid peer URL: ${peerUrl}` } });
      return { ok: false, reason: `Invalid peer URL: ${peerUrl}` };
    }

    // Enforce allowed_peers whitelist when peer_policy.mode !== "open"
    if (!isPeerOriginAllowed(parsed.origin)) {
      const msg = `Origin '${parsed.origin}' is blocked by peer_policy (mode=${(manifest && manifest.peer_policy && manifest.peer_policy.mode) || "closed"}) and not in allowed_peers.`;
      record("ERROR", { agent: "peer_coordinator", origin: parsed.origin, action: "peer_origin_blocked", status: "denied", detail: { reason: msg, peerUrl } });
      return { ok: false, outcome: "blocked_by_policy", origin: parsed.origin, reason: msg };
    }

    if (ctx.remoteCalls >= limits.max_remote_calls) {
      const msg = `Remote call limit exceeded (${limits.max_remote_calls}).`;
      record("ERROR", { agent: "peer_coordinator", action: "resolve_peer", status: "failed", detail: { reason: msg } });
      return { ok: false, reason: msg };
    }

    try {
      checkBudget(ctx, { depth: ctx.depth + 1 });
    } catch (budgetErr) {
      record("ERROR", { agent: "peer_coordinator", origin: parsed.origin, action: "resolve_peer", status: "failed", detail: { reason: budgetErr.message } });
      return { ok: false, reason: budgetErr.message };
    }

    const allowlist = getAllowlistForAgent(network, "peer_coordinator", "to_downstream");
    const filtered = filterPrivateContext(slyData, allowlist);
    record("FILTER", {
      agent: "peer_coordinator",
      action: "sly_data_filter",
      status: "ok",
      detail: {
        destination: peerUrl,
        source_rule: "allow.to_downstream.sly_data",
        forwarded_keys: Object.keys(filtered.forwarded),
        stripped_keys: filtered.stripped,
        byok_key_transmitted: false
      }
    });

    const basePath = parsed.pathname.split("/").slice(0, -1).join("/") || "";
    const manifestUrl = `${parsed.origin}${basePath}/agent-manifest.json`;

    const consented = await confirmConsent({
      origin: parsed.origin,
      purpose: `Fetch agent-manifest.json & portable network definition for '${peerAlias}'`,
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
    ctx.inFlight += 1;
    try {
      const remaining = Math.max(500, limits.timeout_ms - (Date.now() - ctx.startedAt));
      const peerOptions = { mode: "cors", credentials: "omit", redirect: "error", referrerPolicy: "no-referrer" };
      const res = await fetchWithTimeout(manifestUrl, peerOptions, remaining);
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

      // Resolve exact.hocon and fetch + validate the peer's portable network definition
      if (typeof exact.hocon !== "string" || !exact.hocon.trim()) {
        return { ok: false, reason: "Peer network definition is missing." };
      }
      const definition = new URL(exact.hocon, manifestUrl);
      if (definition.origin !== parsed.origin || definition.username || definition.password) {
        return { ok: false, reason: "Network definition outside the approved origin." };
      }
      const peerNetUrl = definition.href;
      ctx.remoteCalls += 1;
      const netRemaining = Math.max(500, limits.timeout_ms - (Date.now() - ctx.startedAt));
      const netRes = await fetchWithTimeout(peerNetUrl, peerOptions, netRemaining);
      if (!netRes.ok) {
        record("ERROR", { agent: "peer_coordinator", origin: parsed.origin, action: "fetch_peer_network", status: "failed", detail: { status: netRes.status, peerNetUrl } });
        return { ok: false, origin: parsed.origin, reason: `Peer network fetch returned HTTP ${netRes.status}: ${peerNetUrl}` };
      }
      const peerNetwork = expandCommonDefs(await netRes.json());
      const peerValidation = validateNetwork(peerNetwork, { networks: [exact] });
      record("VALIDATE", {
        agent: "peer_coordinator",
        origin: parsed.origin,
        action: "peer_network_validated",
        status: peerValidation.ok ? "ok" : "failed",
        detail: { peerNetUrl, ...peerValidation }
      });
      if (!peerValidation.ok) {
        return { ok: false, origin: parsed.origin, reason: `Peer network validation failed: ${peerValidation.errors.join("; ")}` };
      }

      return {
        ok: true,
        origin: parsed.origin,
        peer_brand: peerManifest.brand,
        peer_manifest_url: manifestUrl,
        network: exact,
        peer_network_url: peerNetUrl,
        peer_validation: peerValidation,
        peer_front_man: peerValidation.front_man,
        peer_agent_count: peerValidation.agent_count,
        peer_network: peerNetwork,
        stripped_private_keys: filtered.stripped,
        execution_note: inferenceConfig.mode === "byok" ? "Loaded locally; caller BYOK router retained (never sent to peer)." : "Loaded locally; zero-key runtime retained."
      };
    } catch (err) {
      const reason = `Peer fetch blocked, timed out, or unreachable (fail-closed): ${String(err && err.message || err)}`;
      record("ERROR", { agent: "peer_coordinator", origin: parsed.origin, action: "fetch_peer_manifest", status: "failed", detail: { reason, manifestUrl } });
      return { ok: false, origin: parsed.origin, reason };
    } finally {
      ctx.inFlight -= 1;
    }
  }

  function delegate(ctx, targetAgent, detail) {
    const nextDepth = ctx.depth + 1;
    checkBudget(ctx, { depth: nextDepth });
    ctx.depth = nextDepth;
    record("DELEGATE", { agent: "auditlens_guide", action: `delegate_to_${targetAgent}`, status: "ok", detail: { target: targetAgent, depth: nextDepth, ...detail } });
  }

  async function runHeuristic(userTask, ctx) {
    const q = String(userTask || "").trim();
    const lower = q.toLowerCase();

    try {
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
        delegate(ctx, "peer_coordinator", { alias: "worldwideagenticweb" });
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
          answer: `Discovered & validated peer "${peerRes.peer_brand}" at ${peerRes.origin}. Network: ${peerRes.network.name} (front_man: ${peerRes.peer_front_man}, ${peerRes.peer_agent_count} agents). Stripped private keys: [${peerRes.stripped_private_keys.join(", ")}]. ${peerRes.execution_note}`,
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
        delegate(ctx, "policy_reviewer", { claim_id: claimId, proposed_status: newStatus });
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
        delegate(ctx, "evidence_verifier", { claim_id: claimId });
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
        delegate(ctx, "evidence_verifier", { claim_id: c.id });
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
    } catch (err) {
      record("ERROR", { agent: "runtime", action: "execution_stopped", status: "failed", detail: { reason: err.message } });
      return { ok: false, mode: "heuristic", answer: `Execution halted (fail-closed): ${err.message}`, citations: [] };
    }
  }

  function buildOpenAiTools() {
    return Object.values(siteActions).map(a => ({
      type: "function",
      function: {
        name: a.name,
        description: a.purpose,
        parameters: a.inputSchema || { type: "object", properties: {} }
      }
    }));
  }

  async function runByok(userTask, ctx, inferenceConfig) {
    if (!inferenceConfig.api_key) {
      const msg = "BYOK mode is selected, but no API key is configured. Add a key in Settings or switch back to Zero-Key Heuristic mode.";
      record("ERROR", { agent: "runtime", action: "byok_preflight", status: "failed", detail: { reason: msg } });
      return { ok: false, mode: "byok", answer: msg, citations: [] };
    }

    const endpoint = `${inferenceConfig.base_url.replace(/\/+$/, "")}/chat/completions`;
    const routerOrigin = new URL(endpoint).origin;
    const frontManName = (manifest && manifest.networks && manifest.networks[0] && manifest.networks[0].front_man)
      || (network && network.metadata && network.metadata.front_man)
      || "auditlens_guide";
    const frontNode = network && Array.isArray(network.tools) && network.tools.find(n => n.name === frontManName);
    const systemInstructions = (frontNode && frontNode.instructions)
      || "You are auditlens_guide running inside the browser for AuditLens Agentic Hub.";

    const toolsSchema = buildOpenAiTools();
    const messages = [
      { role: "system", content: systemInstructions },
      { role: "user", content: userTask }
    ];

    const collectedCitations = [];
    const maxTurns = Math.max(1, Math.min(limits.max_depth + 2, limits.max_invocations));

    for (let turn = 0; turn < maxTurns; turn++) {
      try {
        checkBudget(ctx);
      } catch (budgetErr) {
        record("ERROR", { agent: "runtime", origin: routerOrigin, action: "byok_budget_exceeded", status: "failed", detail: { reason: budgetErr.message } });
        return { ok: false, mode: "byok", answer: `BYOK halted (fail-closed): ${budgetErr.message}`, citations: collectedCitations };
      }

      record("PLAN", {
        agent: frontManName,
        origin: routerOrigin,
        action: "byok_chat_completion",
        status: "ok",
        detail: { turn: turn + 1, model: inferenceConfig.model, tools_count: toolsSchema.length, key_sent_only_to_router: true }
      });

      ctx.inFlight += 1;
      let data;
      try {
        const remaining = Math.max(500, limits.timeout_ms - (Date.now() - ctx.startedAt));
        const res = await fetchWithTimeout(endpoint, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Authorization": `Bearer ${inferenceConfig.api_key}`
          },
          body: JSON.stringify({
            model: inferenceConfig.model || "gpt-4o-mini",
            temperature: 0,
            messages,
            tools: toolsSchema,
            tool_choice: "auto"
          })
        }, remaining);
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          const safeErr = redactSecrets(errText.slice(0, 200), inferenceConfig.api_key);
          record("ERROR", { agent: "runtime", origin: routerOrigin, action: "byok_chat_completion", status: "failed", detail: { http_status: res.status, error: safeErr } });
          return { ok: false, mode: "byok", answer: `Router returned HTTP ${res.status}: ${safeErr}`, citations: collectedCitations };
        }
        data = await res.json();
      } catch (err) {
        const safeErr = redactSecrets(String(err && err.message || err), inferenceConfig.api_key);
        record("ERROR", { agent: "runtime", origin: routerOrigin, action: "byok_chat_completion", status: "failed", detail: { error: safeErr } });
        return { ok: false, mode: "byok", answer: `BYOK router call failed (CORS, timeout, or network): ${safeErr}`, citations: collectedCitations };
      } finally {
        ctx.inFlight -= 1;
      }

      const msg = data && data.choices && data.choices[0] && data.choices[0].message;
      if (!msg) {
        return { ok: false, mode: "byok", answer: "BYOK router returned an empty message payload.", citations: collectedCitations };
      }
      messages.push(msg);

      const calls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      if (calls.length === 0) {
        return { ok: true, mode: "byok", answer: msg.content || "", citations: collectedCitations };
      }

      for (const call of calls) {
        const fnName = call && call.function && call.function.name;
        let parsedArgs = {};
        try {
          parsedArgs = call.function.arguments ? JSON.parse(call.function.arguments) : {};
        } catch {
          parsedArgs = {};
        }
        const toolRes = await invokeSiteAction(fnName, parsedArgs, frontManName, ctx);
        if (toolRes && Array.isArray(toolRes.citations)) {
          collectedCitations.push(...toolRes.citations);
        }
        messages.push({
          role: "tool",
          tool_call_id: call.id || generateRequestId("call"),
          name: fnName,
          content: JSON.stringify(toolRes)
        });
      }
    }

    return { ok: false, mode: "byok", answer: `BYOK tool-calling loop stopped after max turns (${maxTurns}).`, citations: collectedCitations };
  }

  async function run(userTask, sessionKey = "") {
    // Snapshot the route per run; a temporary key must never follow a saved custom endpoint.
    const route = sessionKey
      ? { mode: "byok", base_url: "https://api.openai.com/v1", model: "gpt-4o-mini", api_key: sessionKey }
      : { ...inferenceConfig };
    if (!manifest || !network) {
      await discover();
    }
    const ctx = makeContext();
    record("PLAN", {
      agent: "auditlens_guide",
      action: "start_task",
      status: "ok",
      detail: { mode: route.mode, task: redactSecrets(userTask, sessionKey) }
    });
    return route.mode === "byok" ? runByok(userTask, ctx, route) : runHeuristic(userTask, ctx);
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

    // 4. Private context deny-by-default using Neuro SAN allow.to_downstream.sly_data
    const allowlist = getAllowlistForAgent(network, "peer_coordinator", "to_downstream");
    const effectiveAllow = allowlist.length ? allowlist : ["audit_scope"];
    const sly = filterPrivateContext({ audit_scope: "public", secret_token: "xyz", byok_key: "sk-123456789" }, effectiveAllow);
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
