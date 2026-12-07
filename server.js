require("dotenv").config();

const crypto = require("node:crypto");
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const archiver = require("archiver");
const express = require("express");
const rateLimit = require("express-rate-limit");
const multer = require("multer");

const {
  ADMIN_COOKIE,
  GUEST_COOKIE,
  ADMIN_TTL_MS,
  GUEST_TTL_MS,
  createAdminToken,
  createGuestToken,
  verifyAdminCredentials,
  verifyGuestPassword,
  getSessionFromRequest,
  setAuthCookie,
  clearAuthCookie,
} = require("./lib/auth");
const { getImageDimensions } = require("./lib/image-meta");
const { createStore } = require("./lib/store");
const cloudinary = require("./lib/cloudinary");

const ALLOWED_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const ALLOWED_MIMES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
]);
const MAX_FILE_BYTES = 50 * 1024 * 1024; // 50 MB per photo

function sanitizeFilename(name, fallback = "photo.jpg") {
  const base = String(name || "").split(/[/\\]/).pop() || "";
  const cleaned = base
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^[._]+|[._]+$/g, "")
    .slice(0, 120);
  return cleaned || fallback;
}

function createApp(options = {}) {
  const rootDir = options.rootDir || process.cwd();
  const publicDir = path.join(__dirname, "public");
  const useCloudinary =
    options.useCloudinary !== undefined
      ? Boolean(options.useCloudinary && cloudinary.isConfigured())
      : Boolean(rootDir === process.cwd() && cloudinary.isConfigured());
  const store = createStore(rootDir, { useCloudinary });

  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use(express.urlencoded({ extended: true }));

  // Static public assets (CSS, JS, SVG placeholders)
  app.use(express.static(publicDir));

  // Auth helpers
  async function requireAdmin(req, res, next) {
    const settings = await store.getSettings();
    const session = getSessionFromRequest(req, settings.guestPasswordVersion);
    if (!session.authenticated || session.role !== "admin") {
      return res
        .status(401)
        .json({ error: "Unauthorized. Administrator login required." });
    }
    req.adminUser = session.username || "admin";
    next();
  }

  async function requireGallery(req, res, next) {
    const settings = await store.getSettings();
    const session = getSessionFromRequest(req, settings.guestPasswordVersion);
    if (!session.authenticated || !session.role) {
      return res.status(401).json({ error: "Gallery authentication required." });
    }
    req.viewerRole = session.role;
    next();
  }

  // Login rate limiting
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: options.rateLimitMax || 12,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
      error: "Too many login attempts. Please wait a few minutes and try again.",
    },
  });

  // Multer storage into /uploads/<albumSlug>
  const storage = multer.diskStorage({
    destination: async (req, _file, cb) => {
      try {
        const folderName = req.uploadFolder || "misc";
        const dest = path.join(store.uploadsDir, folderName);
        await fsp.mkdir(dest, { recursive: true });
        cb(null, dest);
      } catch (err) {
        cb(err);
      }
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      const safeExt = ALLOWED_EXTS.has(ext) ? ext : ".jpg";
      const unique = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}${safeExt}`;
      cb(null, unique);
    },
  });

  const upload = multer({
    storage,
    limits: { fileSize: MAX_FILE_BYTES, files: 500 },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      const mime = (file.mimetype || "").toLowerCase();
      if (ALLOWED_EXTS.has(ext) || ALLOWED_MIMES.has(mime)) {
        cb(null, true);
      } else {
        cb(new Error("Only JPG, JPEG, PNG, and WEBP images are allowed."));
      }
    },
  });

  const AUDIO_EXTS = new Set([".mp3", ".mpeg", ".wav", ".m4a", ".ogg"]);
  const audioUpload = multer({
    storage,
    limits: { fileSize: 25 * 1024 * 1024, files: 1 },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname || "").toLowerCase();
      const mime = (file.mimetype || "").toLowerCase();
      if (AUDIO_EXTS.has(ext) || mime.startsWith("audio/")) {
        cb(null, true);
      } else {
        cb(new Error("Only MP3, WAV, M4A, or OGG audio files are allowed."));
      }
    },
  });

  // Public /uploads serving
  app.get("/uploads/*", async (req, res) => {
    const rel = req.params[0] || "";
    const resolved = path.resolve(store.uploadsDir, rel);
    const rootResolved = path.resolve(store.uploadsDir);
    if (!resolved.startsWith(rootResolved + path.sep)) {
      return res.status(400).json({ error: "Invalid path." });
    }

    if (!fs.existsSync(resolved)) {
      return res.status(404).json({ error: "Image not found." });
    }
    res.sendFile(resolved);
  });

  // Page routes
  app.get("/", (_req, res) => {
    res.sendFile(path.join(publicDir, "index.html"));
  });

  app.get("/login", (_req, res) => {
    res.redirect("/gallery");
  });

  app.get(["/gallery", "/gallery/:album"], (_req, res) => {
    res.sendFile(path.join(publicDir, "gallery.html"));
  });

  app.get("/admin/login", (_req, res) => {
    res.sendFile(path.join(publicDir, "admin-login.html"));
  });

  app.get(
    [
      "/admin",
      "/admin/dashboard",
      "/admin/albums",
      "/admin/photos",
      "/admin/settings",
    ],
    async (req, res) => {
      const settings = await store.getSettings();
      const session = getSessionFromRequest(req, settings.guestPasswordVersion);
      if (!session.authenticated || session.role !== "admin") {
        return res.redirect("/admin/login");
      }
      res.sendFile(path.join(publicDir, "admin.html"));
    }
  );

  // Health & Public Settings
  app.get("/api/health", async (_req, res) => {
    await store.init();
    res.json({ ok: true, storage: "local-fs-json" });
  });

  app.get("/api/settings/public", async (_req, res) => {
    const settings = await store.getSettings();
    const albums = await store.getAlbums(false);
    res.json({
      settings: store.toPublicSettings(settings),
      albumPreviews: albums.map((a) => ({
        name: a.name,
        slug: a.slug,
        description: a.description,
      })),
    });
  });

  // Session inspection
  app.get("/api/auth/session", async (req, res) => {
    const settings = await store.getSettings();
    const session = getSessionFromRequest(req, settings.guestPasswordVersion);
    res.json({ session });
  });

  // Guest Login / Logout
  app.post("/api/auth/guest/login", loginLimiter, async (req, res) => {
    const password = String(req.body?.password || "");
    if (!password) {
      return res.status(400).json({ error: "Please enter the gallery password." });
    }
    const settings = await store.getSettings();
    const valid = await verifyGuestPassword(password, settings.guestPasswordHash);
    if (!valid) {
      return res.status(401).json({
        error: "Incorrect wedding gallery password. Please check your invitation.",
      });
    }

    const token = createGuestToken(settings.guestPasswordVersion || 1);
    setAuthCookie(res, GUEST_COOKIE, token, GUEST_TTL_MS);
    res.json({ ok: true });
  });

  app.post("/api/auth/guest/logout", (_req, res) => {
    clearAuthCookie(res, GUEST_COOKIE);
    res.json({ ok: true });
  });

  // Admin Login / Logout
  app.post("/api/auth/admin/login", loginLimiter, async (req, res) => {
    const username = String(req.body?.username || "").trim();
    const password = String(req.body?.password || "");

    if (!username || !password) {
      return res
        .status(400)
        .json({ error: "Username and password are required." });
    }

    const valid = verifyAdminCredentials(username, password);
    if (!valid) {
      return res
        .status(401)
        .json({ error: "Invalid administrator username or password." });
    }

    await store.init();
    const token = createAdminToken(username);
    setAuthCookie(res, ADMIN_COOKIE, token, ADMIN_TTL_MS);
    res.json({ ok: true, username });
  });

  app.post("/api/auth/admin/logout", (_req, res) => {
    clearAuthCookie(res, ADMIN_COOKIE);
    res.json({ ok: true });
  });

  // Public Gallery APIs (Read-Only + Downloads, no visitor login required)
  app.get("/api/gallery/albums", async (req, res) => {
    const settings = await store.getSettings();
    const session = getSessionFromRequest(req, settings.guestPasswordVersion);
    const includeUnpublished = session.role === "admin";
    const [albums, allPhotos] = await Promise.all([
      store.getAlbums(includeUnpublished),
      store.getPhotos(),
    ]);

    const publishedIds = new Set(albums.map((a) => a.id));
    const photos = allPhotos.filter((p) => publishedIds.has(p.albumId));

    res.json({
      albums,
      photos,
      settings: store.toPublicSettings(settings),
      role: session.role || "public",
    });
  });

  app.get("/api/gallery/photos", async (req, res) => {
    const settings = await store.getSettings();
    if (!settings.galleryPublic && !requireGuestOrAdmin(req)) {
      return res.status(401).json({ error: "Gallery access requires guest login." });
    }
    const [albums, photos] = await Promise.all([
      store.getAlbums(false),
      store.getPhotos(),
    ]);
    const publishedIds = new Set(albums.map((a) => a.id));
    const albumMap = new Map(albums.map((a) => [a.id, a.name]));
    const visiblePhotos = photos
      .filter((p) => publishedIds.has(p.albumId))
      .map((p) => ({
        ...p,
        albumName: albumMap.get(p.albumId) || p.albumName || p.albumSlug,
      }));
    res.json({ photos: visiblePhotos, total: visiblePhotos.length });
  });

  app.get("/api/gallery/albums/:slug", async (req, res) => {
    const slug = req.params.slug;
    const settings = await store.getSettings();
    const session = getSessionFromRequest(req, settings.guestPasswordVersion);
    const includeUnpublished = session.role === "admin";
    const albums = await store.getAlbums(includeUnpublished);

    const album = albums.find((a) => a.slug === slug || a.id === slug);
    if (!album) {
      return res.status(404).json({ error: "Album not found." });
    }

    const photos = await store.getPhotos(album.id);
    res.json({
      album,
      photos,
      albums,
      settings: store.toPublicSettings(settings),
      role: session.role || "public",
    });
  });

  app.get("/api/gallery/photos/:id/download", async (req, res) => {
    const settings = await store.getSettings();
    const session = getSessionFromRequest(req, settings.guestPasswordVersion);
    if (settings.allowIndividualDownload === false && session.role !== "admin") {
      return res
        .status(403)
        .json({ error: "Individual downloads are currently disabled." });
    }

    const photos = await store.getPhotos();
    const photo = photos.find((p) => p.id === req.params.id);
    if (!photo) {
      return res.status(404).json({ error: "Photograph not found." });
    }

    const albums = await store.getAlbums(session.role === "admin");
    if (!albums.some((a) => a.id === photo.albumId)) {
      return res.status(404).json({ error: "Photograph not accessible." });
    }

    const downloadName = sanitizeFilename(
      photo.originalFilename || `${photo.id}.${photo.format || "jpg"}`
    );

    if (photo.storagePath) {
      const filePath = path.resolve(store.uploadsDir, photo.storagePath);
      if (
        filePath.startsWith(path.resolve(store.uploadsDir) + path.sep) &&
        fs.existsSync(filePath)
      ) {
        return res.download(filePath, downloadName);
      }
    }

    if (photo.url && /^https?:\/\//i.test(photo.url)) {
      try {
        const remote = await fetch(photo.url);
        if (!remote.ok) {
          return res.status(404).json({ error: "Image file missing on storage." });
        }
        const buf = Buffer.from(await remote.arrayBuffer());
        res.setHeader(
          "Content-Type",
          remote.headers.get("content-type") || "application/octet-stream"
        );
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="${downloadName}"`
        );
        return res.send(buf);
      } catch {
        return res.status(502).json({ error: "Failed to fetch image from storage." });
      }
    }

    return res.status(404).json({ error: "Image file missing on disk." });
  });

  app.get("/api/gallery/albums/:slug/zip", async (req, res) => {
    const settings = await store.getSettings();
    const session = getSessionFromRequest(req, settings.guestPasswordVersion);
    if (settings.allowZipDownload === false && session.role !== "admin") {
      return res
        .status(403)
        .json({ error: "Album ZIP downloads are currently disabled." });
    }

    const albums = await store.getAlbums(session.role === "admin");
    const album = albums.find(
      (a) => a.slug === req.params.slug || a.id === req.params.slug
    );
    if (!album) {
      return res.status(404).json({ error: "Album not found." });
    }

    const photos = await store.getPhotos(album.id);
    if (photos.length === 0) {
      return res
        .status(400)
        .json({ error: "This album has no photographs to download." });
    }

    const zipName = `Pooja-Karn-${sanitizeFilename(album.slug, "album")}.zip`;
    res.setHeader("Content-Type", "application/zip");
    res.setHeader("Content-Disposition", `attachment; filename="${zipName}"`);

    const archive = archiver("zip", { zlib: { level: 5 } });
    archive.on("error", (err) => {
      console.error("ZIP archive error:", err);
      if (!res.headersSent) res.status(500).end();
    });

    archive.pipe(res);

    for (let idx = 0; idx < photos.length; idx += 1) {
      const photo = photos[idx];
      const prefix = String(idx + 1).padStart(3, "0");
      const cleanName = sanitizeFilename(
        photo.originalFilename || `photo-${prefix}.${photo.format || "jpg"}`
      );
      const entryName = `${prefix}_${cleanName}`;

      if (photo.storagePath) {
        const filePath = path.resolve(store.uploadsDir, photo.storagePath);
        if (
          filePath.startsWith(path.resolve(store.uploadsDir) + path.sep) &&
          fs.existsSync(filePath)
        ) {
          archive.file(filePath, { name: entryName });
          continue;
        }
      }

      if (photo.url && /^https?:\/\//i.test(photo.url)) {
        try {
          const remote = await fetch(photo.url);
          if (remote.ok) {
            const buf = Buffer.from(await remote.arrayBuffer());
            archive.append(buf, { name: entryName });
          }
        } catch {
          // Skip unreachable remote file
        }
      }
    }

    await archive.finalize();
  });

  // ===========================================================================
  // ADMIN APIs (Strictly protected by requireAdmin)
  // ===========================================================================

  app.get("/api/admin/stats", requireAdmin, async (_req, res) => {
    const [albums, photos, settings] = await Promise.all([
      store.getAlbums(true),
      store.getPhotos(),
      store.getSettings(),
    ]);
    const albumMap = new Map(albums.map((a) => [a.id, a.name]));
    const totalBytes = photos.reduce((sum, p) => sum + (p.bytes || 0), 0);

    res.json({
      stats: {
        totalAlbums: albums.length,
        publishedAlbums: albums.filter((a) => a.published !== false).length,
        totalPhotos: photos.length,
        totalBytes,
        duplicateUploadsRejected: Number(settings.duplicateUploadsRejected) || 0,
        recentUploads: photos.slice(0, 8).map((p) => ({
          ...p,
          albumName: albumMap.get(p.albumId) || p.albumSlug,
        })),
      },
      albums,
    });
  });

  app.get("/api/admin/albums", requireAdmin, async (_req, res) => {
    const albums = await store.getAlbums(true);
    res.json({ albums });
  });

  app.post("/api/admin/albums", requireAdmin, async (req, res) => {
    const name = String(req.body?.name || "").trim();
    if (name.length < 2) {
      return res
        .status(400)
        .json({ error: "Album name must be at least 2 characters." });
    }
    const album = await store.createAlbum({
      name,
      description: String(req.body?.description || ""),
      published: req.body?.published !== false,
    });
    res.status(201).json({ album });
  });

  app.put("/api/admin/albums/reorder", requireAdmin, async (req, res) => {
    const albumIds = req.body?.albumIds;
    if (!Array.isArray(albumIds) || albumIds.length === 0) {
      return res.status(400).json({ error: "albumIds array is required." });
    }
    const albums = await store.reorderAlbums(albumIds);
    res.json({ ok: true, albums });
  });

  app.patch("/api/admin/albums/:id", requireAdmin, async (req, res) => {
    const updated = await store.updateAlbum(req.params.id, req.body || {});
    if (!updated) {
      return res.status(404).json({ error: "Album not found." });
    }
    res.json({ album: updated });
  });

  app.delete("/api/admin/albums/:id", requireAdmin, async (req, res) => {
    const result = await store.deleteAlbum(req.params.id, {
      mode: req.query.mode,
      targetAlbumId: req.query.targetAlbumId,
    });
    if (result.status === "not_found") {
      return res.status(404).json({ error: "Album not found." });
    }
    if (result.status === "bad_target") {
      return res.status(400).json({ error: "Invalid target album." });
    }
    if (result.status === "conflict") {
      return res.status(409).json({
        error: "Album still contains photographs.",
        photoCount: result.photoCount,
      });
    }
    res.json({ ok: true });
  });

  // Bulk photo upload to /uploads/<albumSlug>/
  app.get("/api/admin/photos", requireAdmin, async (req, res) => {
    const albumId = req.query.albumId ? String(req.query.albumId) : null;
    const [photos, albums] = await Promise.all([
      store.getPhotos(albumId),
      store.getAlbums(true),
    ]);
    const albumMap = new Map(albums.map((a) => [a.id, a.name]));
    res.json({
      photos: photos.map((p) => ({
        ...p,
        albumName: albumMap.get(p.albumId) || p.albumSlug,
      })),
      albums,
    });
  });

  app.post("/api/admin/photos/check-duplicates", requireAdmin, async (req, res) => {
    const hashes = Array.isArray(req.body?.hashes) ? req.body.hashes : [];
    const albumId = req.body?.albumId ? String(req.body.albumId) : null;
    const existing = await store.getPhotoHashes(albumId);
    const duplicates = hashes.filter((h) => typeof h === "string" && existing.has(h));
    res.json({ duplicates });
  });

  app.post(
    "/api/admin/photos/upload",
    requireAdmin,
    async (req, res, next) => {
      const albumId = String(req.query.albumId || "");
      const albums = await store.getAlbums(true);
      const album = albums.find((a) => a.id === albumId || a.slug === albumId);
      if (!album) {
        return res.status(400).json({ error: "Valid target albumId is required." });
      }
      req.targetAlbum = album;
      req.uploadFolder = album.slug;
      next();
    },
    (req, res, next) => {
      upload.array("photos", 100)(req, res, (err) => {
        if (err) {
          return res.status(400).json({ error: err.message });
        }
        next();
      });
    },
    async (req, res) => {
      const files = req.files || [];
      if (files.length === 0) {
        return res.status(400).json({ error: "No photographs were uploaded." });
      }

      const caption = String(req.body?.caption || "").trim();
      const album = req.targetAlbum;
      const now = new Date().toISOString();
      const existingHashes = await store.getPhotoHashes(album.id);
      const batchHashes = new Set();
      const records = [];
      const rejected = [];

      for (const file of files) {
        const buf = await fsp.readFile(file.path);
        const sha256 = crypto.createHash("sha256").update(buf).digest("hex");

        if (existingHashes.has(sha256) || batchHashes.has(sha256)) {
          await fsp.unlink(file.path).catch(() => {});
          rejected.push({
            filename: file.originalname,
            reason: "This photo has already been uploaded.",
          });
          continue;
        }

        batchHashes.add(sha256);
        const dims = getImageDimensions(buf);
        const format = path.extname(file.filename).slice(1).toLowerCase() || "jpg";
        let storagePath = `${album.slug}/${file.filename}`;
        let url = `/uploads/${storagePath}`;
        let cloudinaryPublicId = null;
        let width = dims.width;
        let height = dims.height;
        let bytes = file.size;

        if (useCloudinary) {
          try {
            const uploaded = await cloudinary.uploadImageBuffer(buf, {
              folder: `wedding-memories/${album.slug}`,
              filename: file.originalname || file.filename,
              mimeType: file.mimetype || "image/jpeg",
            });
            url = uploaded.secureUrl;
            cloudinaryPublicId = uploaded.publicId;
            storagePath = "";
            width = width || uploaded.width;
            height = height || uploaded.height;
            bytes = uploaded.bytes || bytes;
          } finally {
            await fsp.unlink(file.path).catch(() => {});
          }
        }

        records.push({
          id: `photo-${Date.now()}-${crypto.randomUUID().slice(0, 6)}`,
          albumId: album.id,
          albumSlug: album.slug,
          albumName: album.name,
          storagePath,
          url,
          ...(cloudinaryPublicId ? { cloudinaryPublicId } : {}),
          caption,
          originalFilename: file.originalname,
          sha256,
          format,
          width,
          height,
          bytes,
          uploadedBy: req.adminUser,
          createdAt: now,
          updatedAt: now,
        });
      }

      if (rejected.length > 0) {
        await store.incrementDuplicateRejected(rejected.length);
      }

      if (records.length === 0 && rejected.length > 0) {
        return res.status(409).json({
          error: "This photo has already been uploaded.",
          rejected,
          photos: [],
        });
      }

      await store.addPhotos(records);
      res.status(201).json({
        photos: records,
        rejected,
        duplicateCount: rejected.length,
      });
    }
  );

  app.patch("/api/admin/photos/:id", requireAdmin, async (req, res) => {
    const result = await store.updatePhoto(req.params.id, req.body || {});
    if (result.status === "not_found") {
      return res.status(404).json({ error: "Photo not found." });
    }
    if (result.status === "bad_album") {
      return res.status(404).json({ error: "Target album not found." });
    }
    res.json({ photo: result.photo });
  });

  app.delete("/api/admin/photos/:id", requireAdmin, async (req, res) => {
    const count = await store.deletePhotos([req.params.id]);
    if (count === 0) {
      return res.status(404).json({ error: "Photo not found." });
    }
    res.json({ ok: true });
  });

  app.put("/api/admin/photos/reorder", requireAdmin, async (req, res) => {
    const photoIds = Array.isArray(req.body?.photoIds) ? req.body.photoIds : null;
    if (!photoIds || photoIds.length === 0) {
      return res.status(400).json({ error: "photoIds array is required." });
    }
    await store.reorderPhotos(photoIds);
    res.json({ ok: true });
  });

  app.post("/api/admin/photos/bulk", requireAdmin, async (req, res) => {
    const { action, photoIds, targetAlbumId } = req.body || {};
    if (!Array.isArray(photoIds) || photoIds.length === 0) {
      return res.status(400).json({ error: "Select at least one photo." });
    }

    if (action === "delete") {
      const deletedCount = await store.deletePhotos(photoIds);
      return res.json({ ok: true, deletedCount });
    }

    if (action === "move") {
      if (!targetAlbumId) {
        return res.status(400).json({ error: "Target album is required." });
      }
      const result = await store.movePhotos(photoIds, targetAlbumId);
      if (result.status === "bad_album") {
        return res.status(404).json({ error: "Target album not found." });
      }
      if (result.status === "not_found") {
        return res.status(404).json({ error: "No matching photos found." });
      }
      return res.json({ ok: true, movedCount: result.movedCount });
    }

    res.status(400).json({ error: "Invalid bulk action." });
  });

  // Admin Settings & Cover Photo Upload
  app.get("/api/admin/settings", requireAdmin, async (_req, res) => {
    const settings = await store.getSettings();
    res.json({
      settings: store.toPublicSettings(settings),
      adminUsername: process.env.ADMIN_USERNAME || "admin",
    });
  });

  app.patch("/api/admin/settings", requireAdmin, async (req, res) => {
    const {
      siteTitle,
      coupleNames,
      subtitle,
      storyHeading,
      storyBody,
      weddingDate,
      venue,
      coverImageUrl,
      allowZipDownload,
      allowIndividualDownload,
      newGuestPassword,
    } = req.body || {};

    if (newGuestPassword !== undefined && newGuestPassword !== "") {
      if (String(newGuestPassword).length < 4) {
        return res
          .status(400)
          .json({ error: "Guest password must be at least 4 characters." });
      }
    }

    const updates = {};
    if (typeof siteTitle === "string" && siteTitle.trim()) updates.siteTitle = siteTitle.trim();
    if (typeof coupleNames === "string" && coupleNames.trim()) updates.coupleNames = coupleNames.trim();
    if (typeof subtitle === "string" && subtitle.trim()) updates.subtitle = subtitle.trim();
    if (typeof storyHeading === "string" && storyHeading.trim()) updates.storyHeading = storyHeading.trim();
    if (typeof storyBody === "string" && storyBody.trim()) updates.storyBody = storyBody.trim();
    if (typeof weddingDate === "string" && weddingDate.trim()) updates.weddingDate = weddingDate.trim();
    if (typeof venue === "string" && venue.trim()) updates.venue = venue.trim();
    if (typeof coverImageUrl === "string" && coverImageUrl.trim()) updates.coverImageUrl = coverImageUrl.trim();
    if (typeof allowZipDownload === "boolean") updates.allowZipDownload = allowZipDownload;
    if (typeof allowIndividualDownload === "boolean") updates.allowIndividualDownload = allowIndividualDownload;

    const updated = await store.updateSettings(
      updates,
      newGuestPassword ? String(newGuestPassword) : undefined
    );

    res.json({
      ok: true,
      passwordUpdated: Boolean(newGuestPassword),
      settings: store.toPublicSettings(updated),
    });
  });

  app.post(
    "/api/admin/settings/cover",
    requireAdmin,
    (req, _res, next) => {
      req.uploadFolder = "cover";
      next();
    },
    (req, res, next) => {
      upload.single("cover")(req, res, (err) => {
        if (err) return res.status(400).json({ error: err.message });
        next();
      });
    },
    async (req, res) => {
      if (!req.file) {
        return res.status(400).json({ error: "No cover image provided." });
      }
      let coverUrl = `/uploads/cover/${req.file.filename}`;
      if (useCloudinary) {
        try {
          const buf = await fsp.readFile(req.file.path);
          const uploaded = await cloudinary.uploadImageBuffer(buf, {
            folder: "wedding-memories/cover",
            filename: req.file.originalname || req.file.filename,
            mimeType: req.file.mimetype || "image/jpeg",
          });
          coverUrl = uploaded.secureUrl;
        } finally {
          await fsp.unlink(req.file.path).catch(() => {});
        }
      }
      await store.updateSettings({ coverImageUrl: coverUrl });
      res.json({ ok: true, coverImageUrl: coverUrl });
    }
  );

  app.post(
    "/api/admin/albums/:id/audio",
    requireAdmin,
    (req, _res, next) => {
      req.uploadFolder = "audio";
      next();
    },
    (req, res, next) => {
      audioUpload.single("audio")(req, res, (err) => {
        if (err) return res.status(400).json({ error: err.message });
        next();
      });
    },
    async (req, res) => {
      if (!req.file) {
        return res.status(400).json({ error: "No audio file provided." });
      }
      let audioUrl = `/uploads/audio/${req.file.filename}`;
      if (useCloudinary) {
        try {
          const buf = await fsp.readFile(req.file.path);
          const uploaded = await cloudinary.uploadAudioBuffer(buf, {
            folder: "wedding-memories/audio",
            filename: req.file.originalname || req.file.filename,
            mimeType: req.file.mimetype || "audio/mpeg",
          });
          audioUrl = uploaded.secureUrl;
        } finally {
          await fsp.unlink(req.file.path).catch(() => {});
        }
      }
      const updated = await store.updateAlbum(req.params.id, { audioUrl });
      if (!updated) {
        return res.status(404).json({ error: "Album not found." });
      }
      res.json({ ok: true, album: updated, audioUrl });
    }
  );

  app.delete("/api/admin/albums/:id/audio", requireAdmin, async (req, res) => {
    const updated = await store.updateAlbum(req.params.id, { audioUrl: null });
    if (!updated) {
      return res.status(404).json({ error: "Album not found." });
    }
    res.json({ ok: true, album: updated });
  });

  app.post("/api/admin/settings/reseed-albums", requireAdmin, async (_req, res) => {
    const created = await store.reseedDefaultAlbums();
    res.json({ ok: true, created });
  });

  return { app, store };
}

if (require.main === module) {
  const { app, store } = createApp();
  const port = Number(process.env.PORT || 3000);
  store.init().then(() => {
    app.listen(port, () => {
      console.log(`Pooja & Karn Wedding Memories running at http://localhost:${port}`);
    });
  });
}

module.exports = { createApp };
