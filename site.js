import { createInitialState, createSiteActions } from "./site-actions.js";
import { createAgentRuntime, peerEvidence } from "./runtime/agent-runtime.js";

const BYOK_STORAGE_KEY = "auditlens_byok_profile_v1";
const state = createInitialState();

const el = {
  modeBadge: document.getElementById("modeBadge"),
  discoveryStatus: document.getElementById("discoveryStatus"),
  selfTestBtn: document.getElementById("selfTestBtn"),
  settingsToggleBtn: document.getElementById("settingsToggleBtn"),
  settingsDrawer: document.getElementById("settingsDrawer"),
  inferenceMode: document.getElementById("inferenceMode"),
  byokBaseUrl: document.getElementById("byokBaseUrl"),
  byokModel: document.getElementById("byokModel"),
  byokApiKey: document.getElementById("byokApiKey"),
  saveSettingsBtn: document.getElementById("saveSettingsBtn"),
  deleteSettingsBtn: document.getElementById("deleteSettingsBtn"),
  settingsFeedback: document.getElementById("settingsFeedback"),
  taskForm: document.getElementById("taskForm"),
  taskInput: document.getElementById("taskInput"),
  agentResponse: document.getElementById("agentResponse"),
  claimsSummary: document.getElementById("claimsSummary"),
  claimsBody: document.getElementById("claimsBody"),
  evidencePanel: document.getElementById("evidencePanel"),
  networkList: document.getElementById("networkList"),
  auditFeed: document.getElementById("auditFeed"),
  exportTraceBtn: document.getElementById("exportTraceBtn"),
  clearTraceBtn: document.getElementById("clearTraceBtn"),
  confirmModal: document.getElementById("confirmModal"),
  confirmDetails: document.getElementById("confirmDetails"),
  confirmApproveBtn: document.getElementById("confirmApproveBtn"),
  confirmDenyBtn: document.getElementById("confirmDenyBtn"),
  consentModal: document.getElementById("consentModal"),
  consentDetails: document.getElementById("consentDetails"),
  consentApproveBtn: document.getElementById("consentApproveBtn"),
  consentDenyBtn: document.getElementById("consentDenyBtn")
};

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function statusBadgeClass(status) {
  if (status === "verified") return "badge-green";
  if (status === "rejected") return "badge-red";
  if (status === "needs_review") return "badge-amber";
  return "badge-neutral";
}

function askModal(modal, detailsEl, approveBtn, denyBtn, payload) {
  // A second operation must not inherit a click meant for the open request.
  if (!modal.classList.contains("hidden")) return Promise.resolve(false);
  return new Promise(resolve => {
    detailsEl.textContent = JSON.stringify(payload, null, 2);
    modal.classList.remove("hidden");
    const cleanup = (val) => {
      modal.classList.add("hidden");
      approveBtn.removeEventListener("click", onApprove);
      denyBtn.removeEventListener("click", onDeny);
      resolve(val);
    };
    const onApprove = () => cleanup(true);
    const onDeny = () => cleanup(false);
    approveBtn.addEventListener("click", onApprove);
    denyBtn.addEventListener("click", onDeny);
  });
}

const siteActions = createSiteActions(state, {
  onStateChange: () => renderClaims()
});

const runtime = createAgentRuntime({
  siteActions,
  onAudit: (_entry, all) => renderAudit(all),
  confirmWrite: (proposal) => askModal(el.confirmModal, el.confirmDetails, el.confirmApproveBtn, el.confirmDenyBtn, proposal),
  confirmConsent: (info) => askModal(el.consentModal, el.consentDetails, el.consentApproveBtn, el.consentDenyBtn, info)
});

function renderClaims() {
  const verifiedCount = state.claims.filter(c => c.status === "verified").length;
  const pendingCount = state.claims.filter(c => c.status === "pending").length;
  el.claimsSummary.textContent = `${state.claims.length} total · ${verifiedCount} verified · ${pendingCount} pending`;

  el.claimsBody.innerHTML = state.claims.map(c => {
    const first = c.evidence_lines[0].line;
    const last = c.evidence_lines[c.evidence_lines.length - 1].line;
    const noteHtml = c.reviewer_note ? `<div class="claim-note">Note: ${escapeHtml(c.reviewer_note)}</div>` : "";
    return `
      <tr>
        <td class="claim-id">${escapeHtml(c.id)}</td>
        <td>
          <strong>${escapeHtml(c.title)}</strong>
          <div class="muted">${escapeHtml(c.claim_text)}</div>
          ${noteHtml}
        </td>
        <td class="mono">${escapeHtml(c.evidence_doc)}:${first}-${last}</td>
        <td><span class="badge ${statusBadgeClass(c.status)}">${escapeHtml(c.status)}</span></td>
        <td>
          <div class="btn-row">
            <button class="btn btn-small" type="button" data-inspect="${escapeHtml(c.id)}">Inspect</button>
            <button class="btn btn-small" type="button" data-verify="${escapeHtml(c.id)}">Verify</button>
          </div>
        </td>
      </tr>
    `;
  }).join("");
}

function showEvidence(claimId) {
  const claim = state.claims.find(c => c.id === claimId);
  if (!claim) return;
  el.evidencePanel.classList.remove("hidden");
  el.evidencePanel.innerHTML = `
    <h3>Source Evidence: ${escapeHtml(claim.evidence_doc)} (${escapeHtml(claim.id)})</h3>
    ${claim.evidence_lines.map(l => `<div class="ev-line"><span class="ev-num">L${l.line}</span>${escapeHtml(l.text)}</div>`).join("")}
  `;
}

function renderNetwork(network, manifest) {
  const frontMan = manifest?.networks?.[0]?.front_man || network?.metadata?.front_man || "";
  const nodes = (network?.tools || []).filter(n => !n.toolbox);
  const toolboxes = (network?.tools || []).filter(n => Boolean(n.toolbox));
  el.networkList.innerHTML = nodes.map(node => {
    const isFront = node.name === frontMan;
    const toolsText = (node.tools || []).map(t => typeof t === "string" ? t : t.url).join(", ");
    return `
      <div class="agent-node">
        <div class="agent-head">
          <span class="agent-name">${escapeHtml(node.name)}</span>
          ${isFront ? "<span class=\"badge badge-green\">front_man</span>" : "<span class=\"badge badge-neutral\">specialist</span>"}
        </div>
        <div class="agent-desc">${escapeHtml(node.function?.description || "")}</div>
        <div class="agent-tools">tools: ${escapeHtml(toolsText || "none")}</div>
      </div>
    `;
  }).join("") + (toolboxes.length ? `
    <div class="agent-node">
      <div class="agent-head">
        <span class="agent-name">Registered Toolbox</span>
        <span class="badge badge-neutral">${toolboxes.length} actions</span>
      </div>
      <div class="agent-tools">${escapeHtml(toolboxes.map(t => t.name).join(", "))}</div>
    </div>
  ` : "");
}

function renderAudit(entries) {
  if (!entries || entries.length === 0) {
    el.auditFeed.innerHTML = "<div class=\"muted\">No trace events recorded yet.</div>";
    return;
  }
  el.auditFeed.innerHTML = entries.slice(0, 40).map(e => {
    const summary = e.detail ? JSON.stringify(e.detail).slice(0, 180) : "";
    const loc = e.locator ? ` · loc=${e.locator}` : "";
    return `
      <div class="audit-entry status-${escapeHtml(e.status)}">
        <div class="audit-top">
          <span class="audit-type">${escapeHtml(e.type)} &middot; ${escapeHtml(e.agent)}</span>
          <span class="audit-time">${escapeHtml(e.ts.slice(11, 19))}</span>
        </div>
        <div class="audit-detail">${escapeHtml(e.action)}${escapeHtml(loc)} [${escapeHtml(e.status)}]${summary ? `<br>${escapeHtml(summary)}` : ""}</div>
      </div>
    `;
  }).join("");
}

function renderAnswer(result) {
  const modeTag = result.mode === "contract" ? "Public contract check" :
    result.mode === "byok" ? "BYOK Router" : "Zero-Key Rule Mode";
  const statusClass = result.ok ? "badge-green" : "badge-amber";
  const cites = Array.isArray(result.citations) && result.citations.length > 0
    ? `<ul class="citation-list">${result.citations.map(c => `<li class="citation-pill">${escapeHtml(c.locator)}</li>`).join("")}</ul>`
    : "";
  el.agentResponse.innerHTML = `
    <div class="response-meta"><span class="badge ${statusClass}">${result.ok ? "OK" : "STOPPED / DENIED"}</span> &middot; ${escapeHtml(modeTag)}</div>
    <div style="margin-top:8px;">${escapeHtml(result.answer)}</div>
    ${cites}
  `;
}

function updateModeBadge() {
  if (sessionKey.value.trim()) {
    el.modeBadge.textContent = "Session · OpenAI gpt-4o-mini";
    return;
  }
  const cfg = runtime.getInferenceConfig();
  if (cfg.mode === "byok") {
    el.modeBadge.textContent = cfg.has_key ? `BYOK: ${cfg.model || "custom"}` : "BYOK (Key Missing)";
    el.modeBadge.className = cfg.has_key ? "badge badge-neutral" : "badge badge-amber";
  } else {
    el.modeBadge.textContent = "Zero-Key Rule Mode";
    el.modeBadge.className = "badge badge-green";
  }
}

function loadStoredByok() {
  try {
    const raw = localStorage.getItem(BYOK_STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    el.inferenceMode.value = saved.mode || "heuristic";
    el.byokBaseUrl.value = saved.base_url || "https://api.openai.com/v1";
    el.byokModel.value = saved.model || "gpt-4o-mini";
    el.byokApiKey.value = saved.api_key || "";
    runtime.setInferenceConfig(saved);
  } catch {
    // Ignore malformed localStorage
  }
  updateModeBadge();
}

const sessionKey = document.getElementById("sessionKey");
sessionKey.addEventListener("input", updateModeBadge);

async function runQuery(text) {
  const q = String(text || "").trim();
  if (!q) return;
  el.taskInput.value = q;
  el.agentResponse.innerHTML = "<div class=\"response-meta\">Running browser agent network...</div>";
  try {
    const result = await runtime.run(q, sessionKey.value.trim());
    renderAnswer(result);
  } catch (err) {
    renderAnswer({ ok: false, mode: runtime.getInferenceConfig().mode, answer: String(err && err.message || err), citations: [] });
  }
}

for (const button of document.querySelectorAll("button[data-peer]")) {
  button.addEventListener("click", async () => {
    const buttons = document.querySelectorAll("button[data-peer]");
    buttons.forEach(b => { b.disabled = true; });
    try {
      const peer = await runtime.resolvePeer(button.dataset.peer);
      renderAnswer(peerEvidence(peer));
    } catch {
      renderAnswer({ ok: false, mode: "contract", answer: "Could not validate the partner definition." });
    } finally {
      buttons.forEach(b => { b.disabled = false; });
    }
  });
}

// Event bindings
el.taskForm.addEventListener("submit", (e) => {
  e.preventDefault();
  runQuery(el.taskInput.value);
});

document.querySelectorAll(".chip").forEach(btn => {
  btn.addEventListener("click", () => runQuery(btn.dataset.query));
});

el.claimsBody.addEventListener("click", (e) => {
  const inspectId = e.target.dataset?.inspect;
  const verifyId = e.target.dataset?.verify;
  if (inspectId) showEvidence(inspectId);
  if (verifyId) runQuery(`Verify claim ${verifyId} and cite its exact evidence`);
});

el.settingsToggleBtn.addEventListener("click", () => {
  el.settingsDrawer.classList.toggle("hidden");
});

el.saveSettingsBtn.addEventListener("click", () => {
  const profile = {
    mode: el.inferenceMode.value,
    base_url: el.byokBaseUrl.value.trim() || "https://api.openai.com/v1",
    model: el.byokModel.value.trim() || (el.inferenceMode.value === "byok" ? "gpt-4o-mini" : "local-rule-engine-v1"),
    api_key: el.byokApiKey.value.trim()
  };
  try {
    localStorage.setItem(BYOK_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // Ignore storage errors
  }
  runtime.setInferenceConfig(profile);
  updateModeBadge();
  el.settingsFeedback.textContent = "Saved to browser localStorage only.";
});

el.deleteSettingsBtn.addEventListener("click", () => {
  sessionKey.value = "";
  try { localStorage.removeItem(BYOK_STORAGE_KEY); } catch {}
  el.inferenceMode.value = "heuristic";
  el.byokBaseUrl.value = "https://api.openai.com/v1";
  el.byokModel.value = "local-rule-engine-v1";
  el.byokApiKey.value = "";
  runtime.setInferenceConfig({ mode: "heuristic", base_url: "https://api.openai.com/v1", model: "local-rule-engine-v1", api_key: "" });
  updateModeBadge();
  el.settingsFeedback.textContent = "Stored BYOK profile deleted.";
});

el.selfTestBtn.addEventListener("click", () => {
  const checks = runtime.runSecuritySelfTest();
  const passed = checks.filter(c => c.passed).length;
  renderAnswer({
    ok: passed === checks.length,
    mode: runtime.getInferenceConfig().mode,
    answer: `Security Boundary Self-Test: ${passed}/${checks.length} PASSED\n` + checks.map(c => `${c.passed ? "[PASS]" : "[FAIL]"} ${c.name} — ${c.detail}`).join("\n"),
    citations: []
  });
});

el.exportTraceBtn.addEventListener("click", () => {
  const blob = new Blob([runtime.exportTrace()], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `auditlens-trace-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

el.clearTraceBtn.addEventListener("click", () => runtime.clearAuditLog());

// Expose page object for inspection / automated browser tests
export const App = { state, siteActions, runtime, runQuery };
if (typeof window !== "undefined") window.AuditLensApp = App;

async function init() {
  renderClaims();
  loadStoredByok();
  try {
    const { manifest, network, validation } = await runtime.discover("./agent-manifest.json", "./links.json");
    renderNetwork(network, manifest);
    el.discoveryStatus.textContent = `Ready · ${validation.agent_count} agents`;
    el.discoveryStatus.className = "badge badge-green";
  } catch (err) {
    el.discoveryStatus.textContent = "Discovery Error";
    el.discoveryStatus.className = "badge badge-red";
    renderAnswer({ ok: false, mode: "heuristic", answer: `Discovery failed: ${String(err && err.message || err)}`, citations: [] });
  }
}

init();
