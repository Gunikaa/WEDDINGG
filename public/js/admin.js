(function () {
  let albums = [];
  let photos = [];
  let selectedPhotoIds = new Set();

  function activeTabFromUrl() {
    const p = window.location.pathname;
    if (p.includes("/admin/albums")) return "albums";
    if (p.includes("/admin/photos")) return "photos";
    if (p.includes("/admin/settings")) return "settings";
    return "dashboard";
  }

  function switchTab(tab, pushUrl) {
    ["dashboard", "albums", "photos", "settings"].forEach((t) => {
      const sec = document.getElementById("tab-" + t);
      if (sec) sec.classList.toggle("hidden", t !== tab);
    });
    document.querySelectorAll(".admin-nav-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.tab === tab);
    });
    document.getElementById("admin-sidebar").classList.remove("open");
    if (pushUrl) {
      window.history.pushState({}, "", "/admin/" + tab);
    }
  }

  document.querySelectorAll(".admin-nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab, true));
  });
  document.getElementById("goto-photos-btn").addEventListener("click", () => switchTab("photos", true));
  document.getElementById("mobile-menu-btn").addEventListener("click", () => {
    document.getElementById("admin-sidebar").classList.toggle("open");
  });

  document.getElementById("admin-logout-btn").addEventListener("click", async () => {
    await fetch("/api/auth/admin/logout", { method: "POST" });
    window.location.href = "/admin/login";
  });

  async function loadAllData() {
    const [statsRes, photosRes, settingsRes] = await Promise.all([
      fetch("/api/admin/stats"),
      fetch("/api/admin/photos"),
      fetch("/api/admin/settings"),
    ]);

    if (statsRes.status === 401 || photosRes.status === 401) {
      window.location.href = "/admin/login";
      return;
    }

    const statsData = await statsRes.json();
    const photosData = await photosRes.json();
    const settingsData = await settingsRes.json();

    albums = statsData.albums || [];
    photos = photosData.photos || [];

    renderStats(statsData.stats);
    renderAlbumsList();
    renderPhotoFiltersAndGrid();
    syncUploaderDropdowns();
    populateSettings(settingsData.settings);
  }

  function renderStats(stats) {
    document.getElementById("stat-albums").textContent = stats.totalAlbums;
    document.getElementById("stat-published").textContent =
      stats.publishedAlbums + " published to guests";
    document.getElementById("stat-photos").textContent = stats.totalPhotos;
    document.getElementById("stat-bytes").textContent = window.formatBytes(stats.totalBytes);
    document.getElementById("stat-recent").textContent = (stats.recentUploads || []).length;
    const dupEl = document.getElementById("stat-duplicates");
    if (dupEl) dupEl.textContent = stats.duplicateUploadsRejected || 0;

    const recentGrid = document.getElementById("recent-uploads-grid");
    const recents = stats.recentUploads || [];
    if (recents.length === 0) {
      recentGrid.innerHTML =
        '<div style="grid-column: 1 / -1; text-align: center; padding: 2rem; color: var(--ink-muted);">No photographs uploaded yet. Use the Bulk Photo Uploader above to add wedding memories.</div>';
      return;
    }

    recentGrid.innerHTML = recents
      .map(
        (p) =>
          '<div style="border: 1px solid rgba(197,159,89,0.35); border-radius: 12px; overflow: hidden; background: var(--ivory);">' +
          '<img src="' +
          window.escapeHtml(p.url) +
          '" alt="" style="width: 100%; aspect-ratio: 4/3; object-fit: cover; display: block;" />' +
          '<div style="padding: 0.5rem 0.65rem;">' +
          '<div style="font-size: 0.75rem; font-weight: 700; color: var(--burgundy); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">' +
          window.escapeHtml(p.albumName || p.albumSlug) +
          "</div>" +
          '<div style="font-size: 0.7rem; color: var(--ink-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">' +
          window.escapeHtml(p.caption || p.originalFilename) +
          "</div></div></div>"
      )
      .join("");
  }

  function syncUploaderDropdowns() {
    document.querySelectorAll(".uploader-album-select").forEach((sel) => {
      const current = sel.value;
      sel.innerHTML = albums
        .map(
          (a) =>
            '<option value="' +
            window.escapeHtml(a.id) +
            '">' +
            window.escapeHtml(a.name) +
            (a.published ? "" : " (Draft)") +
            "</option>"
        )
        .join("");
      if (current && albums.some((a) => a.id === current)) sel.value = current;
    });
  }

  // Reusable Bulk Photo Uploader initializer
  function mountUploader(hostId) {
    const host = document.getElementById(hostId);
    const tpl = document.getElementById("uploader-template");
    host.appendChild(tpl.content.cloneNode(true));

    const dropzone = host.querySelector(".uploader-dropzone");
    const fileInput = host.querySelector(".uploader-file-input");
    const albumSelect = host.querySelector(".uploader-album-select");
    const newAlbumBtn = host.querySelector(".uploader-new-album-btn");
    const captionInput = host.querySelector(".uploader-caption-input");

    if (newAlbumBtn) {
      newAlbumBtn.addEventListener("click", async () => {
        const name = window.prompt("New album name:");
        if (!name || !name.trim()) return;
        const res = await fetch("/api/admin/albums", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: name.trim(), published: true }),
        });
        if (res.ok) {
          const data = await res.json();
          window.showToast('Created album "' + data.album.name + '".', "success");
          await loadAllData();
          albumSelect.value = data.album.id;
        }
      });
    }
    const queueWrap = host.querySelector(".uploader-queue-wrap");
    const queueTitle = host.querySelector(".uploader-queue-title");
    const previewGrid = host.querySelector(".uploader-preview-grid");
    const clearBtn = host.querySelector(".uploader-clear-btn");
    const startBtn = host.querySelector(".uploader-start-btn");

    let queue = [];
    let uploading = false;

    function addFiles(fileList) {
      const allowedExt = ["jpg", "jpeg", "png", "webp"];
      for (const file of Array.from(fileList)) {
        const ext = (file.name.split(".").pop() || "").toLowerCase();
        if (!allowedExt.includes(ext)) {
          window.showToast(file.name + ": Only JPG, JPEG, PNG, WEBP allowed.", "error");
          continue;
        }
        if (file.size > 25 * 1024 * 1024) {
          window.showToast(file.name + ": Exceeds 25 MB limit.", "error");
          continue;
        }
        queue.push({
          id: Date.now() + "-" + Math.random().toString(36).slice(2, 7),
          file,
          previewUrl: URL.createObjectURL(file),
          progress: 0,
          status: "pending",
        });
      }
      renderQueue();
    }

    function renderQueue() {
      if (queue.length === 0) {
        queueWrap.classList.add("hidden");
        return;
      }
      queueWrap.classList.remove("hidden");
      const done = queue.filter((q) => q.status === "done").length;
      queueTitle.textContent = "Queue (" + queue.length + " files • " + done + " uploaded)";

      previewGrid.innerHTML = queue
        .map(
          (item) =>
            '<div style="display: flex; gap: 0.6rem; align-items: center; padding: 0.55rem; border: 1px solid rgba(197,159,89,0.35); border-radius: 10px; background: var(--ivory);">' +
            '<img src="' +
            item.previewUrl +
            '" alt="" style="width: 52px; height: 52px; object-fit: cover; border-radius: 8px; flex-shrink: 0;" />' +
            '<div style="min-width: 0; flex: 1;">' +
            '<div style="font-size: 0.76rem; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">' +
            window.escapeHtml(item.file.name) +
            "</div>" +
            '<div style="font-size: 0.68rem; color: var(--ink-muted);">' +
            window.formatBytes(item.file.size) +
            " • " +
            (item.status === "done"
              ? "Saved"
              : item.status === "error"
              ? "Error"
              : item.status === "uploading"
              ? item.progress + "%"
              : "Ready") +
            "</div>" +
            '<div class="progress-track"><div class="progress-fill" style="width: ' +
            item.progress +
            '%; background: ' +
            (item.status === "done" ? "#15803d" : item.status === "error" ? "#5a1221" : "#967131") +
            ';"></div></div></div></div>'
        )
        .join("");
    }

    dropzone.addEventListener("click", () => fileInput.click());
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("dragover");
    });
    dropzone.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("dragover");
      if (e.dataTransfer.files?.length) addFiles(e.dataTransfer.files);
    });
    fileInput.addEventListener("change", () => {
      if (fileInput.files?.length) addFiles(fileInput.files);
      fileInput.value = "";
    });

    clearBtn.addEventListener("click", () => {
      if (uploading) return;
      queue.forEach((q) => URL.revokeObjectURL(q.previewUrl));
      queue = [];
      renderQueue();
    });

    startBtn.addEventListener("click", async () => {
      if (uploading) return;
      const pending = queue.filter((q) => q.status === "pending" || q.status === "error");
      if (pending.length === 0) return;

      const albumId = albumSelect.value;
      if (!albumId) {
        window.showToast("Please select a destination album.", "error");
        return;
      }

      uploading = true;
      startBtn.disabled = true;

      const BATCH_SIZE = 10;
      let uploadedCount = 0;

      try {
        for (let i = 0; i < pending.length; i += BATCH_SIZE) {
          const chunk = pending.slice(i, i + BATCH_SIZE);
          startBtn.textContent =
            "Uploading " + uploadedCount + " / " + pending.length + "...";

          const formData = new FormData();
          chunk.forEach((item) => {
            item.status = "uploading";
            formData.append("photos", item.file);
          });
          formData.append("caption", captionInput.value.trim());
          renderQueue();

          await new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open(
              "POST",
              "/api/admin/photos/upload?albumId=" + encodeURIComponent(albumId)
            );
            xhr.upload.onprogress = (evt) => {
              if (evt.lengthComputable) {
                const pct = Math.min(98, Math.round((evt.loaded / evt.total) * 100));
                chunk.forEach((item) => (item.progress = pct));
                renderQueue();
              }
            };
            xhr.onload = () => {
              try {
                const json = JSON.parse(xhr.responseText);
                if (xhr.status >= 200 && xhr.status < 300) resolve(json);
                else reject(new Error(json.error || "Upload failed."));
              } catch {
                reject(new Error("Invalid server response."));
              }
            };
            xhr.onerror = () => reject(new Error("Network error during upload."));
            xhr.send(formData);
          });

          chunk.forEach((item) => {
            item.status = "done";
            item.progress = 100;
          });
          uploadedCount += chunk.length;
          renderQueue();
        }

        window.showToast("Uploaded " + pending.length + " photograph(s) successfully!", "success");
        await loadAllData();
      } catch (err) {
        pending
          .filter((item) => item.status === "uploading")
          .forEach((item) => (item.status = "error"));
        renderQueue();
        window.showToast(err.message || "Upload failed.", "error");
      } finally {
        uploading = false;
        startBtn.disabled = false;
        startBtn.textContent = "Upload Photos";
      }
    });
  }

  // Album Management
  function renderAlbumsList() {
    const list = document.getElementById("albums-manage-list");
    list.innerHTML = albums
      .map(
        (a, idx) =>
          '<div class="panel" style="margin-bottom: 0; display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 1rem;">' +
          '<div style="display: flex; align-items: center; gap: 0.9rem; flex: 1; min-width: 240px;">' +
          '<div style="display: flex; flex-direction: column; gap: 0.25rem;">' +
          '<button type="button" class="btn btn-outline album-up-btn" data-idx="' +
          idx +
          '" ' +
          (idx === 0 ? "disabled" : "") +
          ' style="padding: 0.2rem 0.5rem;">↑</button>' +
          '<button type="button" class="btn btn-outline album-down-btn" data-idx="' +
          idx +
          '" ' +
          (idx === albums.length - 1 ? "disabled" : "") +
          ' style="padding: 0.2rem 0.5rem;">↓</button></div>' +
          '<img src="' +
          window.escapeHtml(a.coverUrl || "/images/album-placeholder.svg") +
          '" alt="" style="width: 60px; height: 74px; object-fit: cover; border-radius: 10px; border: 1px solid rgba(197,159,89,0.4);" />' +
          '<div><div style="display: flex; flex-wrap: wrap; gap: 0.45rem; align-items: center;">' +
          '<strong class="font-serif" style="font-size: 1.45rem; color: var(--burgundy);">' +
          window.escapeHtml(a.name) +
          "</strong>" +
          '<span style="font-size: 0.72rem; padding: 0.15rem 0.55rem; border-radius: 999px; background: var(--ivory); border: 1px solid rgba(197,159,89,0.4);">' +
          (a.photoCount || 0) +
          " photos</span>" +
          '<span style="font-size: 0.68rem; font-weight: 700; text-transform: uppercase; padding: 0.15rem 0.55rem; border-radius: 999px; background: ' +
          (a.published ? "#dcfce7; color: #166534;" : "#fef3c7; color: #92400e;") +
          '">' +
          (a.published ? "Published" : "Draft") +
          "</span>" +
          (a.audioUrl
            ? '<span style="font-size: 0.68rem; font-weight: 600; padding: 0.15rem 0.55rem; border-radius: 999px; background: #ede9fe; color: #5b21b6;">🎵 Audio</span>'
            : "") +
          "</div>" +
          '<div style="font-size: 0.8rem; color: var(--ink-muted); margin-top: 0.2rem;">' +
          window.escapeHtml(a.description || "") +
          "</div></div></div>" +
          '<div style="display: flex; flex-wrap: wrap; gap: 0.45rem;">' +
          '<button type="button" class="btn btn-outline album-cover-btn" data-id="' +
          window.escapeHtml(a.id) +
          '" style="padding: 0.4rem 0.85rem;">Cover</button>' +
          '<button type="button" class="btn btn-outline album-audio-btn" data-id="' +
          window.escapeHtml(a.id) +
          '" style="padding: 0.4rem 0.85rem;">' +
          (a.audioUrl ? "Change MP3" : "Upload MP3") +
          "</button>" +
          (a.audioUrl
            ? '<button type="button" class="btn btn-outline album-audio-remove-btn" data-id="' +
              window.escapeHtml(a.id) +
              '" style="padding: 0.4rem 0.85rem;">Remove MP3</button>'
            : "") +
          '<button type="button" class="btn btn-outline album-rename-btn" data-id="' +
          window.escapeHtml(a.id) +
          '" style="padding: 0.4rem 0.85rem;">Rename</button>' +
          '<button type="button" class="btn btn-outline album-toggle-btn" data-id="' +
          window.escapeHtml(a.id) +
          '" style="padding: 0.4rem 0.85rem;">' +
          (a.published ? "Unpublish" : "Publish") +
          "</button>" +
          '<button type="button" class="btn btn-danger album-delete-btn" data-id="' +
          window.escapeHtml(a.id) +
          '" style="padding: 0.4rem 0.85rem;">Delete</button>' +
          "</div></div>"
      )
      .join("");

    list.querySelectorAll(".album-up-btn, .album-down-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const idx = Number(btn.dataset.idx);
        const dir = btn.classList.contains("album-up-btn") ? -1 : 1;
        const target = idx + dir;
        if (target < 0 || target >= albums.length) return;
        const reordered = [...albums];
        const [moved] = reordered.splice(idx, 1);
        reordered.splice(target, 0, moved);
        await fetch("/api/admin/albums/reorder", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ albumIds: reordered.map((x) => x.id) }),
        });
        window.showToast("Album order updated.", "success");
        await loadAllData();
      });
    });

    list.querySelectorAll(".album-audio-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const input = document.createElement("input");
        input.type = "file";
        input.accept = ".mp3,.wav,.m4a,.ogg,audio/mpeg,audio/mp4,audio/wav";
        input.addEventListener("change", async () => {
          const file = input.files?.[0];
          if (!file) return;
          const form = new FormData();
          form.append("audio", file);
          window.showToast("Uploading audio...", "success");
          const res = await fetch(
            "/api/admin/albums/" + encodeURIComponent(btn.dataset.id) + "/audio",
            { method: "POST", body: form }
          );
          const data = await res.json().catch(() => ({}));
          if (!res.ok) {
            window.showToast(data.error || "Audio upload failed.", "error");
            return;
          }
          window.showToast("Album audio updated.", "success");
          await loadAllData();
        });
        input.click();
      });
    });

    list.querySelectorAll(".album-audio-remove-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        await fetch(
          "/api/admin/albums/" + encodeURIComponent(btn.dataset.id) + "/audio",
          { method: "DELETE" }
        );
        window.showToast("Album audio removed.", "success");
        await loadAllData();
      });
    });

    list.querySelectorAll(".album-rename-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const album = albums.find((x) => x.id === btn.dataset.id);
        if (!album) return;
        const nextName = window.prompt("Rename album:", album.name);
        if (!nextName || !nextName.trim()) return;
        const nextDesc = window.prompt("Album description:", album.description || "");
        await fetch("/api/admin/albums/" + encodeURIComponent(album.id), {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: nextName.trim(),
            description: nextDesc !== null ? nextDesc.trim() : album.description,
          }),
        });
        window.showToast("Album renamed.", "success");
        await loadAllData();
      });
    });

    list.querySelectorAll(".album-toggle-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const album = albums.find((x) => x.id === btn.dataset.id);
        if (!album) return;
        await fetch("/api/admin/albums/" + encodeURIComponent(album.id), {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ published: !album.published }),
        });
        window.showToast(
          !album.published ? "Album published." : "Album hidden as draft.",
          "success"
        );
        await loadAllData();
      });
    });

    list.querySelectorAll(".album-cover-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const album = albums.find((x) => x.id === btn.dataset.id);
        if (!album) return;
        const pool = photos.filter((p) => p.albumId === album.id);
        const choices = pool.length ? pool : photos;
        const grid = document.getElementById("cover-modal-grid");
        if (choices.length === 0) {
          grid.innerHTML =
            '<p style="grid-column: 1 / -1; text-align: center; color: var(--ink-muted);">Upload photos first to pick a cover.</p>';
        } else {
          grid.innerHTML = choices
            .map(
              (p) =>
                '<button type="button" data-pid="' +
                window.escapeHtml(p.id) +
                '" data-url="' +
                window.escapeHtml(p.url) +
                '" style="border: 2px solid transparent; padding: 0; border-radius: 10px; overflow: hidden; cursor: pointer;">' +
                '<img src="' +
                window.escapeHtml(p.url) +
                '" alt="" style="width: 100%; aspect-ratio: 1; object-fit: cover; display: block;" /></button>'
            )
            .join("");
          grid.querySelectorAll("button").forEach((imgBtn) => {
            imgBtn.addEventListener("click", async () => {
              await fetch("/api/admin/albums/" + encodeURIComponent(album.id), {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  coverPhotoId: imgBtn.dataset.pid,
                  coverUrl: imgBtn.dataset.url,
                }),
              });
              document.getElementById("cover-modal").classList.add("hidden");
              window.showToast("Album cover updated.", "success");
              await loadAllData();
            });
          });
        }
        document.getElementById("cover-modal").classList.remove("hidden");
      });
    });

    list.querySelectorAll(".album-delete-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const album = albums.find((x) => x.id === btn.dataset.id);
        if (!album) return;
        if ((album.photoCount || 0) > 0) {
          const confirmDel = window.confirm(
            '"' +
              album.name +
              '" contains ' +
              album.photoCount +
              " photo(s). Permanently delete the album and its photos?"
          );
          if (!confirmDel) return;
          await fetch(
            "/api/admin/albums/" + encodeURIComponent(album.id) + "?mode=delete-photos",
            { method: "DELETE" }
          );
        } else {
          if (!window.confirm('Delete album "' + album.name + '"?')) return;
          await fetch("/api/admin/albums/" + encodeURIComponent(album.id), {
            method: "DELETE",
          });
        }
        window.showToast("Album deleted.", "success");
        await loadAllData();
      });
    });
  }

  document.getElementById("close-cover-modal").addEventListener("click", () => {
    document.getElementById("cover-modal").classList.add("hidden");
  });

  document.getElementById("create-album-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = document.getElementById("new-album-name").value.trim();
    const description = document.getElementById("new-album-desc").value.trim();
    const published = document.getElementById("new-album-published").checked;
    if (!name) return;

    const res = await fetch("/api/admin/albums", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, description, published }),
    });
    if (res.ok) {
      document.getElementById("new-album-name").value = "";
      document.getElementById("new-album-desc").value = "";
      window.showToast('Album "' + name + '" created.', "success");
      await loadAllData();
    } else {
      const d = await res.json().catch(() => ({}));
      window.showToast(d.error || "Unable to create album.", "error");
    }
  });

  // Photo Management
  function renderPhotoFiltersAndGrid() {
    const filterSel = document.getElementById("photo-filter-album");
    const prevFilter = filterSel.value || "all";
    filterSel.innerHTML =
      '<option value="all">All Albums (' +
      photos.length +
      ")</option>" +
      albums
        .map(
          (a) =>
            '<option value="' +
            window.escapeHtml(a.id) +
            '">' +
            window.escapeHtml(a.name) +
            " (" +
            photos.filter((p) => p.albumId === a.id).length +
            ")</option>"
        )
        .join("");
    filterSel.value = prevFilter;

    const bulkMoveSel = document.getElementById("bulk-move-album");
    bulkMoveSel.innerHTML = albums
      .map(
        (a) =>
          '<option value="' +
          window.escapeHtml(a.id) +
          '">Move to: ' +
          window.escapeHtml(a.name) +
          "</option>"
      )
      .join("");

    drawPhotosGrid();
  }

  function getFilteredPhotos() {
    const albumFilter = document.getElementById("photo-filter-album").value || "all";
    const q = (document.getElementById("photo-search").value || "").trim().toLowerCase();
    return photos.filter((p) => {
      if (albumFilter !== "all" && p.albumId !== albumFilter) return false;
      if (!q) return true;
      return (
        (p.caption || "").toLowerCase().includes(q) ||
        (p.originalFilename || "").toLowerCase().includes(q)
      );
    });
  }

  function updateBulkBar() {
    const count = selectedPhotoIds.size;
    document.getElementById("bulk-bar").classList.toggle("hidden", count === 0);
    document.getElementById("clear-sel-btn").classList.toggle("hidden", count === 0);
    document.getElementById("selected-count-label").textContent = count + " Selected";
  }

  function drawPhotosGrid() {
    const visible = getFilteredPhotos();
    const grid = document.getElementById("photos-manage-grid");
    if (visible.length === 0) {
      grid.innerHTML =
        '<div class="panel" style="grid-column: 1 / -1; text-align: center; color: var(--ink-muted);">No photographs found.</div>';
      updateBulkBar();
      return;
    }

    grid.innerHTML = visible
      .map((p) => {
        const isSel = selectedPhotoIds.has(p.id);
        return (
          '<div class="panel admin-photo-card" draggable="true" data-photo-id="' +
          window.escapeHtml(p.id) +
          '" style="padding: 0; overflow: hidden; margin: 0; cursor: grab; border-width: ' +
          (isSel ? "2px; border-color: var(--burgundy);" : "1px;") +
          '">' +
          '<div style="position: relative; aspect-ratio: 4/3; background: var(--ivory-dark);">' +
          '<img src="' +
          window.escapeHtml(p.url) +
          '" alt="" style="width: 100%; height: 100%; object-fit: cover; display: block;" />' +
          '<input type="checkbox" class="photo-sel-chk" data-id="' +
          window.escapeHtml(p.id) +
          '" ' +
          (isSel ? "checked" : "") +
          ' style="position: absolute; top: 0.6rem; left: 0.6rem; width: 20px; height: 20px; cursor: pointer;" />' +
          "</div>" +
          '<div style="padding: 0.75rem; display: flex; flex-direction: column; gap: 0.45rem;">' +
          '<select class="select photo-album-move" data-id="' +
          window.escapeHtml(p.id) +
          '" style="padding: 0.35rem 0.5rem; font-size: 0.76rem;">' +
          albums
            .map(
              (a) =>
                '<option value="' +
                window.escapeHtml(a.id) +
                '" ' +
                (a.id === p.albumId ? "selected" : "") +
                ">" +
                window.escapeHtml(a.name) +
                "</option>"
            )
            .join("") +
          "</select>" +
          '<div style="font-size: 0.78rem; color: var(--ink); min-height: 1.2rem;">' +
          window.escapeHtml(p.caption || p.originalFilename) +
          "</div>" +
          '<div style="display: flex; gap: 0.35rem; justify-content: flex-end;">' +
          '<button type="button" class="btn btn-outline photo-cap-btn" data-id="' +
          window.escapeHtml(p.id) +
          '" style="padding: 0.3rem 0.6rem; font-size: 0.68rem;">Caption</button>' +
          '<button type="button" class="btn btn-danger photo-del-btn" data-id="' +
          window.escapeHtml(p.id) +
          '" style="padding: 0.3rem 0.6rem; font-size: 0.68rem;">Delete</button>' +
          "</div></div></div>"
        );
      })
      .join("");

    let draggedPhotoId = null;
    grid.querySelectorAll(".admin-photo-card").forEach((card) => {
      card.addEventListener("dragstart", (e) => {
        draggedPhotoId = card.dataset.photoId;
        card.style.opacity = "0.5";
        if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
      });
      card.addEventListener("dragend", () => {
        card.style.opacity = "1";
        draggedPhotoId = null;
      });
      card.addEventListener("dragover", (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
      });
      card.addEventListener("drop", async (e) => {
        e.preventDefault();
        const targetId = card.dataset.photoId;
        if (!draggedPhotoId || !targetId || draggedPhotoId === targetId) return;
        const fromIdx = photos.findIndex((x) => x.id === draggedPhotoId);
        const toIdx = photos.findIndex((x) => x.id === targetId);
        if (fromIdx === -1 || toIdx === -1) return;
        const [moved] = photos.splice(fromIdx, 1);
        photos.splice(toIdx, 0, moved);
        drawPhotosGrid();
        await fetch("/api/admin/photos/reorder", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ photoIds: photos.map((x) => x.id) }),
        });
        window.showToast("Photo order updated.", "success");
      });
    });

    grid.querySelectorAll(".photo-sel-chk").forEach((chk) => {
      chk.addEventListener("change", () => {
        if (chk.checked) selectedPhotoIds.add(chk.dataset.id);
        else selectedPhotoIds.delete(chk.dataset.id);
        drawPhotosGrid();
      });
    });

    grid.querySelectorAll(".photo-album-move").forEach((sel) => {
      sel.addEventListener("change", async () => {
        await fetch("/api/admin/photos/" + encodeURIComponent(sel.dataset.id), {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ albumId: sel.value }),
        });
        window.showToast("Moved photograph to new album.", "success");
        await loadAllData();
      });
    });

    grid.querySelectorAll(".photo-cap-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const photo = photos.find((x) => x.id === btn.dataset.id);
        if (!photo) return;
        const caption = window.prompt("Edit photo caption:", photo.caption || "");
        if (caption === null) return;
        await fetch("/api/admin/photos/" + encodeURIComponent(photo.id), {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ caption: caption.trim() }),
        });
        window.showToast("Caption updated.", "success");
        await loadAllData();
      });
    });

    grid.querySelectorAll(".photo-del-btn").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (!window.confirm("Permanently delete this photograph?")) return;
        await fetch("/api/admin/photos/" + encodeURIComponent(btn.dataset.id), {
          method: "DELETE",
        });
        selectedPhotoIds.delete(btn.dataset.id);
        window.showToast("Photograph deleted.", "success");
        await loadAllData();
      });
    });

    updateBulkBar();
  }

  document.getElementById("photo-filter-album").addEventListener("change", drawPhotosGrid);
  document.getElementById("photo-search").addEventListener("input", drawPhotosGrid);
  document.getElementById("select-all-btn").addEventListener("click", () => {
    getFilteredPhotos().forEach((p) => selectedPhotoIds.add(p.id));
    drawPhotosGrid();
  });
  document.getElementById("clear-sel-btn").addEventListener("click", () => {
    selectedPhotoIds.clear();
    drawPhotosGrid();
  });
  document.getElementById("bulk-move-btn").addEventListener("click", async () => {
    const targetAlbumId = document.getElementById("bulk-move-album").value;
    if (!targetAlbumId || selectedPhotoIds.size === 0) return;
    await fetch("/api/admin/photos/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "move",
        photoIds: Array.from(selectedPhotoIds),
        targetAlbumId,
      }),
    });
    selectedPhotoIds.clear();
    window.showToast("Moved selected photographs.", "success");
    await loadAllData();
  });
  document.getElementById("bulk-delete-btn").addEventListener("click", async () => {
    if (selectedPhotoIds.size === 0) return;
    if (
      !window.confirm(
        "Permanently delete " + selectedPhotoIds.size + " selected photograph(s)?"
      )
    ) {
      return;
    }
    await fetch("/api/admin/photos/bulk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "delete",
        photoIds: Array.from(selectedPhotoIds),
      }),
    });
    selectedPhotoIds.clear();
    window.showToast("Deleted selected photographs.", "success");
    await loadAllData();
  });

  // Settings
  function populateSettings(s) {
    if (!s) return;
    document.getElementById("share-link-input").value =
      window.location.origin + "/login";
    document.getElementById("settings-cover-preview").src =
      s.coverImageUrl || "/images/wedding-cover.svg";
    document.getElementById("set-site-title").value = s.siteTitle || "";
    document.getElementById("set-couple-names").value = s.coupleNames || "";
    document.getElementById("set-subtitle").value = s.subtitle || "";
    document.getElementById("set-date").value = s.weddingDate || "";
    document.getElementById("set-venue").value = s.venue || "";
    document.getElementById("set-story-heading").value = s.storyHeading || "";
    document.getElementById("set-story-body").value = s.storyBody || "";
    document.getElementById("set-allow-individual").checked =
      s.allowIndividualDownload !== false;
    document.getElementById("set-allow-zip").checked = s.allowZipDownload !== false;
  }

  document.getElementById("copy-share-btn").addEventListener("click", async () => {
    const val = document.getElementById("share-link-input").value;
    await navigator.clipboard.writeText(val);
    window.showToast("Guest gallery link copied!", "success");
  });

  document.getElementById("cover-upload-btn").addEventListener("click", () => {
    document.getElementById("cover-upload-input").click();
  });

  document
    .getElementById("cover-upload-input")
    .addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const formData = new FormData();
      formData.append("cover", file);
      const res = await fetch("/api/admin/settings/cover", {
        method: "POST",
        body: formData,
      });
      const data = await res.json();
      if (res.ok) {
        document.getElementById("settings-cover-preview").src = data.coverImageUrl;
        window.showToast("Homepage cover image updated!", "success");
      } else {
        window.showToast(data.error || "Cover upload failed.", "error");
      }
    });

  document.getElementById("settings-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const res = await fetch("/api/admin/settings", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        siteTitle: document.getElementById("set-site-title").value,
        coupleNames: document.getElementById("set-couple-names").value,
        subtitle: document.getElementById("set-subtitle").value,
        weddingDate: document.getElementById("set-date").value,
        venue: document.getElementById("set-venue").value,
        storyHeading: document.getElementById("set-story-heading").value,
        storyBody: document.getElementById("set-story-body").value,
        allowIndividualDownload: document.getElementById("set-allow-individual").checked,
        allowZipDownload: document.getElementById("set-allow-zip").checked,
        newGuestPassword: document.getElementById("set-new-password").value || undefined,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      document.getElementById("set-new-password").value = "";
      window.showToast(
        data.passwordUpdated
          ? "Settings and new guest password saved!"
          : "Gallery settings saved!",
        "success"
      );
    } else {
      window.showToast(data.error || "Unable to save settings.", "error");
    }
  });

  document.getElementById("reseed-albums-btn").addEventListener("click", async () => {
    const res = await fetch("/api/admin/settings/reseed-albums", { method: "POST" });
    const data = await res.json();
    window.showToast(
      data.created > 0
        ? "Restored " + data.created + " missing default album(s)."
        : "All 10 default albums are present.",
      "success"
    );
    await loadAllData();
  });

  // Boot
  mountUploader("uploader-host-dashboard");
  mountUploader("uploader-host-photos");
  switchTab(activeTabFromUrl(), false);
  loadAllData();
})();
