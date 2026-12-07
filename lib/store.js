const fs = require("node:fs/promises");
const path = require("node:path");
const crypto = require("node:crypto");
const bcrypt = require("bcryptjs");
const cloudinary = require("./cloudinary");

const DEFAULT_ALBUMS = [
  {
    name: "Mehendi",
    slug: "mehendi",
    description: "Intricate henna artistry and joyful celebrations.",
    order: 1,
  },
  {
    name: "Pre-Wedding Celebrations",
    slug: "pre-wedding-celebrations",
    description: "Pre-wedding celebrations and portraits.",
    order: 2,
  },
  {
    name: "Mata Ki Chowki",
    slug: "mata-ki-chowki",
    description: "Sacred prayers, devotional music, and blessings.",
    order: 3,
  },
  {
    name: "Wedding Celebrations – 19 November",
    slug: "wedding-celebrations-19-november",
    description: "Festivities and moments from 19 November.",
    order: 4,
  },
  {
    name: "Wedding Celebrations – 20 November",
    slug: "wedding-celebrations-20-november",
    description: "Festivities and moments from 20 November.",
    order: 5,
  },
  {
    name: "Haldi",
    slug: "haldi",
    description: "Turmeric blessings and sunlit morning festivities.",
    order: 6,
  },
  {
    name: "Cocktail Night",
    slug: "cocktail-night",
    description: "An evening of toasts, music, and celebration.",
    order: 7,
  },
  {
    name: "Wedding Ceremony – 21 November",
    slug: "wedding-ceremony-21-november",
    description: "The sacred wedding ceremony and vows on 21 November.",
    order: 8,
  },
  {
    name: "Family Moments",
    slug: "family-moments",
    description: "Cherished portraits and moments with family.",
    order: 9,
  },
  {
    name: "Friends & Guests",
    slug: "friends-and-guests",
    description: "Celebrations with dear friends and guests.",
    order: 10,
  },
  {
    name: "Candid Moments",
    slug: "candid-moments",
    description: "Unscripted smiles and pure emotion.",
    order: 11,
  },
  {
    name: "Special Memories",
    slug: "special-memories",
    description: "Unforgettable highlights from our wedding.",
    order: 12,
  },
];

const DEFAULT_SETTINGS = {
  siteTitle: "Pooja & Karn – Wedding Memories",
  coupleNames: "POOJA & KARN",
  subtitle: "A Collection of Beautiful Memories",
  storyHeading: "Our Wedding Story",
  storyBody:
    "Celebrating the wedding of Pooja & Karn on 19 – 21 November 2026. Explore our albums and relive every cherished moment with family and friends.",
  weddingDate: "19 – 21 November 2026",
  venue: "Taj Jai Mahal Palace, Jaipur",
  coverImageUrl: "",
  allowZipDownload: true,
  allowIndividualDownload: true,
  galleryPublic: true,
  duplicateUploadsRejected: 0,
};

function createStore(rootDir = process.cwd(), options = {}) {
  const dataDir = path.join(rootDir, "data");
  const uploadsDir = path.join(rootDir, "uploads");
  const albumsFile = path.join(dataDir, "albums.json");
  const photosFile = path.join(dataDir, "photos.json");
  const settingsFile = path.join(dataDir, "settings.json");
  const cloudSyncEnabled =
    options.useCloudinary !== undefined
      ? Boolean(options.useCloudinary && cloudinary.isConfigured())
      : Boolean(rootDir === process.cwd() && cloudinary.isConfigured());

  let writeQueue = Promise.resolve();
  let cloudInitPromise = null;

  function enqueue(fn) {
    const next = writeQueue.then(fn, fn);
    writeQueue = next.catch(() => {});
    return next;
  }

  async function readJson(filePath, fallback) {
    try {
      const raw = await fs.readFile(filePath, "utf8");
      return JSON.parse(raw);
    } catch {
      return fallback;
    }
  }

  async function syncFileToCloud(filePath, value) {
    if (!cloudSyncEnabled) return;
    const publicId = `wedding-memories-db/${path.basename(filePath)}`;
    try {
      await cloudinary.uploadRawJson(publicId, value);
    } catch (err) {
      console.error(`Cloudinary sync warning (${publicId}):`, err.message);
    }
  }

  async function writeJson(filePath, value) {
    await fs.writeFile(filePath, JSON.stringify(value, null, 2), "utf8");
    await syncFileToCloud(filePath, value);
  }

  async function bootstrapFromCloud() {
    if (!cloudSyncEnabled) return;
    if (!cloudInitPromise) {
      cloudInitPromise = (async () => {
        const files = [albumsFile, photosFile, settingsFile];
        for (const filePath of files) {
          const publicId = `wedding-memories-db/${path.basename(filePath)}`;
          try {
            const remoteData = await cloudinary.fetchRawJson(publicId);
            if (remoteData !== null) {
              await fs.writeFile(
                filePath,
                JSON.stringify(remoteData, null, 2),
                "utf8"
              );
            } else {
              const localData = await readJson(filePath, null);
              if (localData !== null) {
                await cloudinary.uploadRawJson(publicId, localData);
              }
            }
          } catch (err) {
            console.error(`Cloudinary restore warning (${publicId}):`, err.message);
          }
        }
        try {
          const remoteSettings = await readJson(settingsFile, null);
          if (remoteSettings && !remoteSettings.v4AlbumsApplied) {
            const desiredOrder = [
              { id: "pre-wedding-celebrations", name: "Pre-Wedding Celebrations", description: "Pre-wedding celebrations and portraits." },
              { id: "rk-birthday", name: "RK Birthday", description: "RK Birthday celebrations and joyful memories." },
              { id: "entry-in-jaipur", name: "Entry in Jaipur", description: "Arrival and celebrations in Jaipur." },
              { id: "mehendi", name: "Mehendi", description: "Intricate henna artistry and joyful celebrations." },
              { id: "cocktail", name: "Cocktail", description: "An evening of toasts, music, and celebration." },
              { id: "haldi", name: "Haldi", description: "Turmeric blessings and sunlit morning festivities." },
              { id: "wedding", name: "Wedding", description: "The sacred wedding ceremony and vows." },
              { id: "reception", name: "Reception", description: "Evening reception, toasts, and celebrations." },
            ];
            const desiredMap = new Map(desiredOrder.map((d, idx) => [d.id, { ...d, order: idx + 1 }]));
            const currentAlbums = await readJson(albumsFile, []);
            const currentPhotos = await readJson(photosFile, []);
            const photoCounts = new Map();
            for (const p of currentPhotos) {
              photoCounts.set(p.albumId, (photoCounts.get(p.albumId) || 0) + 1);
            }
            const byId = new Map(currentAlbums.map((a) => [a.id, a]));
            const nowTs = new Date().toISOString();
            const merged = desiredOrder.map((d, idx) => {
              const prev = byId.get(d.id);
              if (prev) {
                return { ...prev, name: d.name, order: idx + 1, published: true, updatedAt: nowTs };
              }
              return {
                id: d.id,
                name: d.name,
                slug: d.id,
                description: d.description,
                coverPhotoId: null,
                coverUrl: null,
                order: idx + 1,
                published: true,
                photoCount: photoCounts.get(d.id) || 0,
                createdAt: nowTs,
                updatedAt: nowTs,
              };
            });
            let nextOrder = desiredOrder.length + 1;
            for (const a of currentAlbums) {
              if (!desiredMap.has(a.id) && (photoCounts.get(a.id) || a.photoCount || 0) > 0) {
                merged.push({ ...a, order: nextOrder++ });
              }
            }
            const nextSettings = { ...remoteSettings, v4AlbumsApplied: true };
            await writeJson(albumsFile, merged);
            await writeJson(settingsFile, nextSettings);
          }
        } catch (err) {
          console.error("Cloudinary album migration warning:", err.message);
        }
      })();
    }
    await cloudInitPromise;
  }

  async function init() {
    await fs.mkdir(dataDir, { recursive: true });
    await fs.mkdir(uploadsDir, { recursive: true });
    await bootstrapFromCloud();

    const now = new Date().toISOString();

    // Seed albums.json only when missing
    const existingAlbums = await readJson(albumsFile, null);
    if (!Array.isArray(existingAlbums)) {
      const seededAlbums = DEFAULT_ALBUMS.map((seed) => ({
        id: seed.slug,
        name: seed.name,
        slug: seed.slug,
        description: seed.description,
        coverPhotoId: null,
        coverUrl: null,
        order: seed.order,
        published: true,
        photoCount: 0,
        createdAt: now,
        updatedAt: now,
      }));
      await writeJson(albumsFile, seededAlbums);
    }

    // Seed photos.json (empty — admin uploads all photos, zero stock images)
    const existingPhotos = await readJson(photosFile, null);
    if (!Array.isArray(existingPhotos)) {
      await writeJson(photosFile, []);
    }

    // Seed settings.json
    const existingSettings = await readJson(settingsFile, null);
    if (!existingSettings || typeof existingSettings !== "object") {
      const initialPassword =
        (process.env.INITIAL_GUEST_PASSWORD || "PoojaKarn2026").trim();
      const guestPasswordHash = await bcrypt.hash(initialPassword, 10);
      await writeJson(settingsFile, {
        ...DEFAULT_SETTINGS,
        guestPasswordHash,
        guestPasswordVersion: 1,
        updatedAt: now,
      });
    }
  }

  async function getAlbums(includeUnpublished = false) {
    await init();
    const albums = await readJson(albumsFile, []);
    const filtered = includeUnpublished
      ? albums
      : albums.filter((a) => a.published !== false);
    return filtered.sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
  }

  async function getPhotos(albumId = null) {
    await init();
    const photos = await readJson(photosFile, []);
    const list = albumId ? photos.filter((p) => p.albumId === albumId) : photos;
    return list.sort((a, b) => {
      const ao = typeof a.order === "number" ? a.order : 999999;
      const bo = typeof b.order === "number" ? b.order : 999999;
      if (ao !== bo) return ao - bo;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }

  async function getSettings() {
    await init();
    return readJson(settingsFile, DEFAULT_SETTINGS);
  }

  function toPublicSettings(settings) {
    return {
      siteTitle: settings.siteTitle,
      coupleNames: settings.coupleNames,
      subtitle: settings.subtitle,
      storyHeading: settings.storyHeading,
      storyBody: settings.storyBody,
      weddingDate: settings.weddingDate,
      venue: settings.venue,
      coverImageUrl: settings.coverImageUrl || DEFAULT_SETTINGS.coverImageUrl,
      allowZipDownload: settings.allowZipDownload !== false,
      allowIndividualDownload: settings.allowIndividualDownload !== false,
    };
  }

  function recalculateAlbums(albums, photos, targetIds) {
    const unique = new Set(targetIds.filter(Boolean));
    const now = new Date().toISOString();

    for (const album of albums) {
      if (!unique.has(album.id)) continue;
      const matching = photos
        .filter((p) => p.albumId === album.id)
        .sort(
          (a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );

      const coverValid =
        album.coverPhotoId && matching.some((p) => p.id === album.coverPhotoId);
      album.photoCount = matching.length;
      album.coverPhotoId = coverValid
        ? album.coverPhotoId
        : matching[0]?.id || null;
      album.coverUrl = coverValid ? album.coverUrl : matching[0]?.url || null;
      album.updatedAt = now;
    }
  }

  function slugify(name) {
    return String(name || "")
      .toLowerCase()
      .trim()
      .replace(/['’]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 80);
  }

  async function createAlbum({ name, description = "", published = true }) {
    return enqueue(async () => {
      await init();
      const albums = await readJson(albumsFile, []);
      const baseSlug = slugify(name) || `album-${Date.now()}`;
      let slug = baseSlug;
      let counter = 2;
      const taken = new Set(albums.flatMap((a) => [a.id, a.slug]));
      while (taken.has(slug)) {
        slug = `${baseSlug}-${counter++}`;
      }

      const maxOrder = albums.reduce((m, a) => Math.max(m, a.order || 0), 0);
      const now = new Date().toISOString();
      const album = {
        id: slug,
        name: name.trim(),
        slug,
        description: description.trim(),
        coverPhotoId: null,
        coverUrl: null,
        order: maxOrder + 1,
        published: Boolean(published),
        photoCount: 0,
        createdAt: now,
        updatedAt: now,
      };
      albums.push(album);
      await writeJson(albumsFile, albums);
      return album;
    });
  }

  async function updateAlbum(id, updates) {
    return enqueue(async () => {
      await init();
      const albums = await readJson(albumsFile, []);
      const idx = albums.findIndex((a) => a.id === id || a.slug === id);
      if (idx === -1) return null;

      const allowed = {};
      if (typeof updates.name === "string" && updates.name.trim()) {
        allowed.name = updates.name.trim();
      }
      if (typeof updates.description === "string") {
        allowed.description = updates.description.trim();
      }
      if (typeof updates.published === "boolean") {
        allowed.published = updates.published;
      }
      if (updates.coverPhotoId !== undefined) {
        allowed.coverPhotoId = updates.coverPhotoId;
      }
      if (updates.coverUrl !== undefined) {
        allowed.coverUrl = updates.coverUrl;
      }
      if (updates.audioUrl !== undefined) {
        allowed.audioUrl = updates.audioUrl;
      }
      if (typeof updates.order === "number") {
        allowed.order = updates.order;
      }

      albums[idx] = {
        ...albums[idx],
        ...allowed,
        updatedAt: new Date().toISOString(),
      };
      await writeJson(albumsFile, albums);
      return albums[idx];
    });
  }

  async function reorderAlbums(albumIds) {
    return enqueue(async () => {
      await init();
      const albums = await readJson(albumsFile, []);
      const now = new Date().toISOString();
      albumIds.forEach((id, index) => {
        const album = albums.find((a) => a.id === id);
        if (album) {
          album.order = index + 1;
          album.updatedAt = now;
        }
      });
      await writeJson(albumsFile, albums);
      return albums.sort((a, b) => a.order - b.order);
    });
  }

  async function deleteStoredFile(photoOrPath) {
    const relPath =
      typeof photoOrPath === "string" ? photoOrPath : photoOrPath?.storagePath;
    const publicId =
      typeof photoOrPath === "object" ? photoOrPath?.cloudinaryPublicId : null;

    if (publicId && cloudSyncEnabled) {
      await cloudinary.destroyImage(publicId);
    }
    if (!relPath) return;
    const normalized = path.resolve(uploadsDir, relPath);
    if (!normalized.startsWith(path.resolve(uploadsDir) + path.sep)) return;
    await fs.unlink(normalized).catch(() => {});
  }

  async function deleteAlbum(id, { mode, targetAlbumId } = {}) {
    return enqueue(async () => {
      await init();
      let albums = await readJson(albumsFile, []);
      let photos = await readJson(photosFile, []);
      const album = albums.find((a) => a.id === id || a.slug === id);
      if (!album) return { status: "not_found" };

      const albumPhotos = photos.filter((p) => p.albumId === album.id);
      if (albumPhotos.length > 0) {
        if (targetAlbumId) {
          const target = albums.find(
            (a) => a.id === targetAlbumId || a.slug === targetAlbumId
          );
          if (!target || target.id === album.id) {
            return { status: "bad_target" };
          }
          const now = new Date().toISOString();
          photos = photos.map((p) =>
            p.albumId === album.id
              ? { ...p, albumId: target.id, albumSlug: target.slug, updatedAt: now }
              : p
          );
          recalculateAlbums(albums, photos, [target.id]);
        } else if (mode === "delete-photos") {
          for (const p of albumPhotos) {
            await deleteStoredFile(p);
          }
          photos = photos.filter((p) => p.albumId !== album.id);
        } else {
          return { status: "conflict", photoCount: albumPhotos.length };
        }
      }

      albums = albums.filter((a) => a.id !== album.id);
      await writeJson(albumsFile, albums);
      await writeJson(photosFile, photos);
      return { status: "deleted" };
    });
  }

  async function addPhotos(newPhotoRecords) {
    return enqueue(async () => {
      await init();
      const albums = await readJson(albumsFile, []);
      const photos = await readJson(photosFile, []);
      const affected = [];

      for (const item of newPhotoRecords) {
        photos.unshift(item);
        affected.push(item.albumId);
      }

      recalculateAlbums(albums, photos, affected);
      await writeJson(photosFile, photos);
      await writeJson(albumsFile, albums);
      return newPhotoRecords;
    });
  }

  async function updatePhoto(id, updates) {
    return enqueue(async () => {
      await init();
      const albums = await readJson(albumsFile, []);
      const photos = await readJson(photosFile, []);
      const idx = photos.findIndex((p) => p.id === id);
      if (idx === -1) return { status: "not_found" };

      const affected = [photos[idx].albumId];
      if (typeof updates.caption === "string") {
        photos[idx].caption = updates.caption.trim();
      }
      if (updates.albumId && updates.albumId !== photos[idx].albumId) {
        const target = albums.find(
          (a) => a.id === updates.albumId || a.slug === updates.albumId
        );
        if (!target) return { status: "bad_album" };
        photos[idx].albumId = target.id;
        photos[idx].albumSlug = target.slug;
        affected.push(target.id);
      }
      photos[idx].updatedAt = new Date().toISOString();

      if (affected.length > 1) {
        recalculateAlbums(albums, photos, affected);
        await writeJson(albumsFile, albums);
      }
      await writeJson(photosFile, photos);
      return { status: "ok", photo: photos[idx] };
    });
  }

  async function deletePhotos(photoIds) {
    return enqueue(async () => {
      await init();
      const albums = await readJson(albumsFile, []);
      let photos = await readJson(photosFile, []);
      const idSet = new Set(photoIds);
      const toDelete = photos.filter((p) => idSet.has(p.id));
      if (toDelete.length === 0) return 0;

      for (const p of toDelete) {
        await deleteStoredFile(p);
      }

      const affected = toDelete.map((p) => p.albumId);
      photos = photos.filter((p) => !idSet.has(p.id));
      recalculateAlbums(albums, photos, affected);

      await writeJson(photosFile, photos);
      await writeJson(albumsFile, albums);
      return toDelete.length;
    });
  }

  async function movePhotos(photoIds, targetAlbumId) {
    return enqueue(async () => {
      await init();
      const albums = await readJson(albumsFile, []);
      const photos = await readJson(photosFile, []);
      const target = albums.find(
        (a) => a.id === targetAlbumId || a.slug === targetAlbumId
      );
      if (!target) return { status: "bad_album" };

      const idSet = new Set(photoIds);
      const affected = [target.id];
      const now = new Date().toISOString();
      let movedCount = 0;

      for (const p of photos) {
        if (idSet.has(p.id)) {
          affected.push(p.albumId);
          p.albumId = target.id;
          p.albumSlug = target.slug;
          p.updatedAt = now;
          movedCount += 1;
        }
      }

      if (movedCount === 0) return { status: "not_found" };
      recalculateAlbums(albums, photos, affected);
      await writeJson(photosFile, photos);
      await writeJson(albumsFile, albums);
      return { status: "ok", movedCount };
    });
  }

  async function reorderPhotos(photoIds) {
    return enqueue(async () => {
      await init();
      const photos = await readJson(photosFile, []);
      const now = new Date().toISOString();
      photoIds.forEach((id, index) => {
        const photo = photos.find((p) => p.id === id);
        if (photo) {
          photo.order = index + 1;
          photo.updatedAt = now;
        }
      });
      await writeJson(photosFile, photos);
      return photos;
    });
  }

  async function updateSettings(updates, newGuestPassword) {
    return enqueue(async () => {
      await init();
      const current = await readJson(settingsFile, DEFAULT_SETTINGS);
      const next = {
        ...current,
        ...updates,
        updatedAt: new Date().toISOString(),
      };
      if (newGuestPassword && newGuestPassword.length >= 4) {
        next.guestPasswordHash = await bcrypt.hash(newGuestPassword, 10);
        next.guestPasswordVersion = (current.guestPasswordVersion || 1) + 1;
      }
      await writeJson(settingsFile, next);
      return next;
    });
  }

  async function reseedDefaultAlbums() {
    return enqueue(async () => {
      await init();
      const albums = await readJson(albumsFile, []);
      const existing = new Set(albums.map((a) => a.slug));
      const now = new Date().toISOString();
      let created = 0;
      for (const seed of DEFAULT_ALBUMS) {
        if (!existing.has(seed.slug)) {
          albums.push({
            id: seed.slug,
            name: seed.name,
            slug: seed.slug,
            description: seed.description,
            coverPhotoId: null,
            coverUrl: null,
            order: seed.order,
            published: true,
            photoCount: 0,
            createdAt: now,
            updatedAt: now,
          });
          created += 1;
        }
      }
      if (created > 0) await writeJson(albumsFile, albums);
      return created;
    });
  }

  async function getPhotoHashes(albumId = null) {
    const allPhotos = await readJson(photosFile, []);
    const photos = albumId ? allPhotos.filter((p) => p.albumId === albumId) : allPhotos;
    const hashes = new Set();
    let updated = false;
    for (const p of photos) {
      if (p.sha256) {
        hashes.add(p.sha256);
      } else if (p.storagePath) {
        try {
          const buf = await fs.readFile(path.join(uploadsDir, p.storagePath));
          const hash = crypto.createHash("sha256").update(buf).digest("hex");
          p.sha256 = hash;
          hashes.add(hash);
          updated = true;
        } catch {
          // ignore missing file
        }
      }
    }
    if (updated) {
      await enqueue(() => writeJson(photosFile, photos));
    }
    return hashes;
  }

  async function incrementDuplicateRejected(count = 1) {
    if (!count || count <= 0) return 0;
    return enqueue(async () => {
      const settings = await readJson(settingsFile, { ...DEFAULT_SETTINGS });
      settings.duplicateUploadsRejected =
        (Number(settings.duplicateUploadsRejected) || 0) + count;
      await writeJson(settingsFile, settings);
      return settings.duplicateUploadsRejected;
    });
  }

  return {
    dataDir,
    uploadsDir,
    DEFAULT_ALBUMS,
    init,
    getAlbums,
    getPhotos,
    getSettings,
    toPublicSettings,
    createAlbum,
    updateAlbum,
    reorderAlbums,
    deleteAlbum,
    addPhotos,
    updatePhoto,
    deletePhotos,
    movePhotos,
    reorderPhotos,
    updateSettings,
    reseedDefaultAlbums,
    getPhotoHashes,
    incrementDuplicateRejected,
  };
}

module.exports = { createStore };
