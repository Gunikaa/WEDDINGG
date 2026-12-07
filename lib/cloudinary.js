const crypto = require("node:crypto");

function getCloudinaryConfig() {
  let cloudName = (process.env.CLOUDINARY_CLOUD_NAME || "").trim();
  let apiKey = (process.env.CLOUDINARY_API_KEY || "").trim();
  let apiSecret = (process.env.CLOUDINARY_API_SECRET || "").trim();

  if ((!cloudName || !apiKey || !apiSecret) && process.env.CLOUDINARY_URL) {
    try {
      const parsed = new URL(process.env.CLOUDINARY_URL.trim());
      if (parsed.protocol === "cloudinary:") {
        cloudName = cloudName || parsed.hostname;
        apiKey = apiKey || decodeURIComponent(parsed.username || "");
        apiSecret = apiSecret || decodeURIComponent(parsed.password || "");
      }
    } catch {
      // Ignore malformed CLOUDINARY_URL
    }
  }

  if (!cloudName || !apiKey || !apiSecret) {
    return null;
  }
  return { cloudName, apiKey, apiSecret };
}

function isConfigured() {
  return Boolean(getCloudinaryConfig());
}

function signParams(params, apiSecret) {
  const sorted = Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== "")
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join("&");
  return crypto.createHash("sha1").update(`${sorted}${apiSecret}`).digest("hex");
}

async function uploadImageBuffer(buffer, { folder = "wedding-memories", filename = "photo.jpg", mimeType = "image/jpeg" } = {}) {
  const cfg = getCloudinaryConfig();
  if (!cfg) throw new Error("Cloudinary is not configured.");

  const timestamp = Math.floor(Date.now() / 1000);
  const signable = { folder, timestamp };
  const signature = signParams(signable, cfg.apiSecret);

  const form = new FormData();
  form.append("file", new Blob([buffer], { type: mimeType }), filename);
  form.append("api_key", cfg.apiKey);
  form.append("timestamp", String(timestamp));
  form.append("folder", folder);
  form.append("signature", signature);

  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/image/upload`,
    { method: "POST", body: form }
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `Cloudinary upload failed (${res.status}).`);
  }

  return {
    secureUrl: data.secure_url,
    publicId: data.public_id,
    width: data.width || null,
    height: data.height || null,
    bytes: data.bytes || buffer.length,
    format: data.format || null,
  };
}

async function destroyImage(publicId) {
  if (!publicId) return;
  const cfg = getCloudinaryConfig();
  if (!cfg) return;

  const timestamp = Math.floor(Date.now() / 1000);
  const signature = signParams({ public_id: publicId, timestamp }, cfg.apiSecret);

  const body = new URLSearchParams({
    public_id: publicId,
    api_key: cfg.apiKey,
    timestamp: String(timestamp),
    signature,
  });

  await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/image/destroy`,
    { method: "POST", body }
  ).catch(() => {});
}

async function uploadRawJson(publicId, jsonData) {
  const cfg = getCloudinaryConfig();
  if (!cfg) return null;

  const timestamp = Math.floor(Date.now() / 1000);
  const signable = {
    invalidate: "true",
    overwrite: "true",
    public_id: publicId,
    timestamp,
  };
  const signature = signParams(signable, cfg.apiSecret);

  const form = new FormData();
  form.append(
    "file",
    new Blob([JSON.stringify(jsonData, null, 2)], { type: "application/json" }),
    pathBasename(publicId)
  );
  form.append("api_key", cfg.apiKey);
  form.append("timestamp", String(timestamp));
  form.append("public_id", publicId);
  form.append("overwrite", "true");
  form.append("invalidate", "true");
  form.append("signature", signature);

  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/raw/upload`,
    { method: "POST", body: form }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Cloudinary raw upload failed (${res.status}): ${errText}`);
  }
  return res.json();
}

async function fetchRawJson(publicId) {
  const cfg = getCloudinaryConfig();
  if (!cfg) return null;

  const auth = Buffer.from(`${cfg.apiKey}:${cfg.apiSecret}`).toString("base64");
  const safePath = publicId.split("/").map(encodeURIComponent).join("/");
  const metaRes = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/resources/raw/upload/${safePath}`,
    { headers: { Authorization: `Basic ${auth}` } }
  );

  if (metaRes.status === 404) return null;
  if (!metaRes.ok) {
    throw new Error(`Cloudinary metadata fetch failed (${metaRes.status}).`);
  }
  const meta = await metaRes.json();
  if (!meta?.secure_url) return null;

  const fileRes = await fetch(`${meta.secure_url}?_=${Date.now()}`);
  if (!fileRes.ok) return null;
  return fileRes.json();
}

async function uploadAudioBuffer(buffer, { folder = "wedding-memories/audio", filename = "audio.mp3", mimeType = "audio/mpeg" } = {}) {
  const cfg = getCloudinaryConfig();
  if (!cfg) throw new Error("Cloudinary is not configured.");

  const timestamp = Math.floor(Date.now() / 1000);
  const signable = { folder, timestamp };
  const signature = signParams(signable, cfg.apiSecret);

  const form = new FormData();
  form.append("file", new Blob([buffer], { type: mimeType }), filename);
  form.append("api_key", cfg.apiKey);
  form.append("timestamp", String(timestamp));
  form.append("folder", folder);
  form.append("signature", signature);

  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(cfg.cloudName)}/video/upload`,
    { method: "POST", body: form }
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error?.message || `Cloudinary audio upload failed (${res.status}).`);
  }

  return {
    secureUrl: data.secure_url,
    publicId: data.public_id,
    bytes: data.bytes || buffer.length,
  };
}

function pathBasename(p) {
  const parts = String(p).split("/");
  return parts[parts.length - 1] || "data.json";
}

module.exports = {
  isConfigured,
  uploadImageBuffer,
  uploadAudioBuffer,
  destroyImage,
  uploadRawJson,
  fetchRawJson,
};
