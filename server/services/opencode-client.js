require("dotenv").config();

// OpenCode sidecar client (OpenCode V2 HTTP API, `opencode serve`).
// V2 serves one-shot text generation at POST /api/experimental/generate/text
// behind HTTP Basic auth: username "opencode" + OPENCODE_PASSWORD.
// The legacy @opencode-ai/sdk V1 `/session` routes no longer exist in V2.

const BASE_URL = process.env.OPENCODE_SERVER_URL || "http://127.0.0.1:4096";

const PROVIDER_ID = "opencode-go";

function configuredModels() {
  // Prefer validated config; fall back to env/defaults for standalone scripts.
  try {
    const { config } = require("../config");
    return {
      pro: { providerID: PROVIDER_ID, modelID: config.opencodeProModel },
      flash: { providerID: PROVIDER_ID, modelID: config.opencodeFlashModel },
    };
  } catch {
    return {
      pro: {
        providerID: PROVIDER_ID,
        modelID: process.env.OPENCODE_PRO_MODEL || "gpt-6-luna",
      },
      flash: {
        providerID: PROVIDER_ID,
        modelID: process.env.OPENCODE_FLASH_MODEL || "gpt-6-luna",
      },
    };
  }
}

function modelFor(modelKey) {
  const models = configuredModels();
  return models[modelKey] || models.pro;
}

// Human label recorded in mirrors/logs, e.g. "opencode-go/gpt-6-luna".
function modelLabel(modelKey = "pro") {
  const m = modelFor(modelKey);
  return `${m.providerID}/${m.modelID}`;
}

function opencodePassword() {
  try {
    const { config } = require("../config");
    return String(config.opencodePassword || "");
  } catch {
    return String(process.env.OPENCODE_PASSWORD || process.env.OPENCODE_SERVER_PASSWORD || "");
  }
}

function authorizationHeader() {
  return `Basic ${Buffer.from(`opencode:${opencodePassword()}`).toString("base64")}`;
}

function formatError(context, err) {
  const message = err?.message || String(err);
  console.error(`[OpenCode] ${context}:`, message);
  return new Error(`[OpenCode] ${context}: ${message}`);
}

/**
 * Generate raw text for a prompt using the requested model tier.
 * Uses OpenCode V2's one-shot generation endpoint (no session kept).
 * @param {string} prompt
 * @param {"pro"|"flash"} modelKey
 * @returns {Promise<string>}
 */
async function generate(prompt, modelKey = "pro") {
  const model = modelFor(modelKey);
  if (!opencodePassword()) {
    throw new Error(
      "[OpenCode] OPENCODE_PASSWORD is not set — set it in .env and restart the sidecar and API (see .env.example).",
    );
  }

  let res;
  try {
    res = await fetch(`${BASE_URL}/api/experimental/generate/text`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: authorizationHeader(),
      },
      body: JSON.stringify({
        prompt,
        model: { providerID: model.providerID, id: model.modelID },
      }),
    });
  } catch (err) {
    const cause = err?.cause?.message ? ` (${err.cause.message})` : "";
    throw formatError(
      `connect to OpenCode sidecar at ${BASE_URL} — is \`opencode serve --port 4096 --hostname 127.0.0.1\` running?${cause}`,
      err,
    );
  }

  const raw = await res.text();
  let payload = null;
  if (raw) {
    try {
      payload = JSON.parse(raw);
    } catch {
      // Non-JSON error body; keep raw text for diagnostics below.
    }
  }

  if (!res.ok) {
    let detail = payload?.message || payload?._tag || raw.trim().slice(0, 300) || `HTTP ${res.status}`;
    if (res.status === 401) {
      detail = "unauthorized — OPENCODE_PASSWORD does not match the sidecar's OPENCODE_PASSWORD";
    }
    throw formatError(`generate HTTP ${res.status}`, new Error(detail));
  }

  const text = payload?.data?.text;
  if (typeof text !== "string" || !text.trim()) {
    throw new Error("[OpenCode] Empty response from model");
  }
  return text.trim();
}

function parseJSON(text) {
  try {
    return JSON.parse(text);
  } catch (e) {
    const match = text.match(/```json([\s\S]*?)```/);
    if (match) {
      try {
        return JSON.parse(match[1]);
      } catch (e2) {
        console.error("Failed to parse extracted JSON", e2);
      }
    }
    const first = text.indexOf("{");
    const last = text.lastIndexOf("}");
    if (first !== -1 && last !== -1 && last > first) {
      try {
        return JSON.parse(text.substring(first, last + 1));
      } catch (e3) {
        console.error("Failed to parse fuzzy JSON", e3);
      }
    }
    const arrFirst = text.indexOf("[");
    const arrLast = text.lastIndexOf("]");
    if (arrFirst !== -1 && arrLast !== -1 && arrLast > arrFirst) {
      try {
        return JSON.parse(text.substring(arrFirst, arrLast + 1));
      } catch (e4) {
        console.error("Failed to parse fuzzy JSON array", e4);
      }
    }
    return null;
  }
}

/**
 * Generate structured JSON for a prompt using the requested model tier.
 * @returns {Promise<object|null>}
 */
async function generateJSON(prompt, modelKey = "pro") {
  const text = await generate(prompt, modelKey);
  return parseJSON(text);
}

module.exports = {
  generate,
  generateJSON,
  parseJSON,
  modelFor,
  modelLabel,
};
