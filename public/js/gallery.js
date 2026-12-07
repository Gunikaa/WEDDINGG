(function () {
  let state = {
    albums: [],
    photos: [],
    settings: {},
    role: "public",
    activeIndex: null,
    zoom: 1,
    touchStartX: null,
    slideshowTimer: null,
  };

  function getColumnCount() {
    const w = window.innerWidth;
    if (w < 700) return 2;
    if (w < 1100) return 3;
    return 4;
  }

  function renderMasonry(container, photos, allowDownload) {
    container.innerHTML = "";
    const colCount = getColumnCount();
    const cols = Array.from({ length: colCount }, () => {
      const div = document.createElement("div");
      div.className = "masonry-col";
      return div;
    });
    const heights = new Array(colCount).fill(0);

    photos.forEach((photo, index) => {
      let shortest = 0;
      for (let i = 1; i < colCount; i++) {
        if (heights[i] < heights[shortest]) shortest = i;
      }

      const tile = document.createElement("div");
      tile.className = "photo-tile";
      tile.innerHTML =
        '<img src="' +
        window.escapeHtml(photo.url) +
        '" alt="' +
        window.escapeHtml(photo.caption || photo.originalFilename) +
        '" loading="lazy" />' +
        '<div class="photo-tile-overlay">' +
        '<span class="photo-tile-caption">' +
        window.escapeHtml(photo.caption || "") +
        "</span>" +
        (allowDownload
          ? '<a href="/api/gallery/photos/' +
            encodeURIComponent(photo.id) +
            '/download" download class="tile-dl-btn">Download</a>'
          : "") +
        "</div>";

      tile.addEventListener("click", function (e) {
        if (e.target.closest(".tile-dl-btn")) return;
        openLightbox(index);
      });

      cols[shortest].appendChild(tile);
      const ratio = photo.width && photo.height ? photo.height / photo.width : 1.25;
      heights[shortest] += ratio;
    });

    cols.forEach((c) => container.appendChild(c));
  }

  function openLightbox(index) {
    if (!state.photos.length) return;
    state.activeIndex = index;
    state.zoom = 1;
    updateLightbox();
    document.getElementById("lightbox").classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }

  const slideshowAudio = new Audio("/audio/wedding-bells.mp3");
  slideshowAudio.loop = true;

  function stopSlideshow() {
    if (state.slideshowTimer) {
      clearInterval(state.slideshowTimer);
      state.slideshowTimer = null;
    }
    slideshowAudio.pause();
    const btn = document.getElementById("lb-slideshow");
    if (btn) {
      btn.textContent = "▶ Slideshow";
      btn.classList.remove("active");
    }
  }

  function getSlideshowInterval() {
    const sel = document.getElementById("lb-slideshow-speed");
    return sel ? Number(sel.value) || 3000 : 3000;
  }

  function getAlbumAudioUrl() {
    const currentPhoto = state.photos[state.activeIndex];
    const album = currentPhoto
      ? state.albums.find((a) => a.id === currentPhoto.albumId)
      : null;
    return album?.audioUrl || "/audio/wedding-bells.mp3";
  }

  function startSlideshow() {
    stopSlideshow();
    if (!state.photos.length) return;
    const btn = document.getElementById("lb-slideshow");
    if (btn) {
      btn.textContent = "⏸ Pause";
      btn.classList.add("active");
    }
    const targetSrc = getAlbumAudioUrl();
    if (slideshowAudio.getAttribute("data-src") !== targetSrc) {
      slideshowAudio.src = targetSrc;
      slideshowAudio.setAttribute("data-src", targetSrc);
    }
    slideshowAudio.play().catch(() => {});
    state.slideshowTimer = setInterval(() => {
      stepLightbox(1);
    }, getSlideshowInterval());
  }

  function toggleSlideshow() {
    if (state.slideshowTimer) stopSlideshow();
    else startSlideshow();
  }

  function closeLightbox() {
    stopSlideshow();
    state.activeIndex = null;
    document.getElementById("lightbox").classList.add("hidden");
    document.body.style.overflow = "";
  }

  function updateLightbox() {
    const photo = state.photos[state.activeIndex];
    if (!photo) return;
    const img = document.getElementById("lb-img");
    img.src = photo.url;
    img.alt = photo.caption || photo.originalFilename;
    img.style.transform = "scale(" + state.zoom + ")";

    document.getElementById("lb-counter").textContent =
      state.activeIndex + 1 + " / " + state.photos.length;
    document.getElementById("lb-caption").textContent = photo.caption || "";
    document.getElementById("lb-zoom-label").textContent =
      Math.round(state.zoom * 100) + "%";

    const dl = document.getElementById("lb-download");
    if (state.settings.allowIndividualDownload !== false) {
      dl.href = "/api/gallery/photos/" + encodeURIComponent(photo.id) + "/download";
      dl.classList.remove("hidden");
    } else if (albumSlug === "all") {
      const [photosRes, albumsRes] = await Promise.all([
        fetch("/api/gallery/photos"),
        fetch("/api/gallery/albums"),
      ]);
      if (!photosRes.ok) {
        window.location.href = "/gallery";
        return;
      }
      const photosData = await photosRes.json();
      const albumsData = albumsRes.ok ? await albumsRes.json() : {};
      const album = { name: "All Photos", slug: "all" };
      state.albums = albumsData.albums || [];
      state.photos = photosData.photos || [];
      state.settings = albumsData.settings || {};
      state.role = albumsData.role || "public";

      if (state.role === "admin") {
        document.getElementById("admin-link").classList.remove("hidden");
      }

      document.title =
        "All Photos – " + (state.settings.coupleNames || "Pooja & Karn");
      document.getElementById("single-album-title").textContent = "All Photos";
      document.getElementById("single-album-count").textContent =
        state.photos.length +
        (state.photos.length === 1 ? " Photograph" : " Photographs");
    } else {
      dl.classList.add("hidden");
    }
  }

  function stepLightbox(dir) {
    if (state.activeIndex === null || !state.photos.length) return;
    state.zoom = 1;
    state.activeIndex =
      (state.activeIndex + dir + state.photos.length) % state.photos.length;
    updateLightbox();
  }

  async function init() {
    const parts = window.location.pathname.replace(/^\/+|\/+$/g, "").split("/");
    const albumSlug =
      parts[0] === "gallery" && parts[1] ? decodeURIComponent(parts[1]) : null;

    if (!albumSlug) {
      const res = await fetch("/api/gallery/albums");
      const data = await res.json();
      state.albums = data.albums || [];
      state.settings = data.settings || {};
      state.role = data.role || "public";

      if (state.role === "admin") {
        document.getElementById("admin-link").classList.remove("hidden");
      }
      document.getElementById("gal-couple").textContent =
        state.settings.coupleNames || "POOJA & KARN";
      document.getElementById("gal-meta").textContent =
        state.settings.weddingDate || "19 – 21 November 2026";

      document.getElementById("albums-grid").innerHTML = state.albums
        .map(
          (a) =>
            '<a href="/gallery/' +
            encodeURIComponent(a.slug) +
            '" class="album-card">' +
            '<div class="album-cover-wrap">' +
            (a.coverUrl
              ? '<img src="' +
                window.escapeHtml(a.coverUrl) +
                '" alt="' +
                window.escapeHtml(a.name) +
                '" loading="lazy" />'
              : '<div class="album-empty-cover">' +
                window.escapeHtml(a.name) +
                "</div>") +
            '<span class="album-badge">' +
            (a.photoCount || 0) +
            " Photos</span></div>" +
            '<div class="album-body"><h3>' +
            window.escapeHtml(a.name) +
            "</h3><p>" +
            window.escapeHtml(a.description || "") +
            "</p></div></a>"
        )
        .join("");

      document.getElementById("overview-view").classList.remove("hidden");
    } else if (albumSlug === "all") {
      const [photosRes, albumsRes] = await Promise.all([
        fetch("/api/gallery/photos"),
        fetch("/api/gallery/albums"),
      ]);
      if (!photosRes.ok) {
        window.location.href = "/gallery";
        return;
      }
      const photosData = await photosRes.json();
      const albumsData = albumsRes.ok ? await albumsRes.json() : {};
      const album = { name: "All Photos", slug: "all" };
      state.albums = albumsData.albums || [];
      state.photos = photosData.photos || [];
      state.settings = albumsData.settings || {};
      state.role = albumsData.role || "public";

      if (state.role === "admin") {
        document.getElementById("admin-link").classList.remove("hidden");
      }

      document.title =
        "All Photos – " + (state.settings.coupleNames || "Pooja & Karn");
      document.getElementById("single-album-title").textContent = "All Photos";
      document.getElementById("single-album-count").textContent =
        state.photos.length +
        (state.photos.length === 1 ? " Photograph" : " Photographs");
    } else {
      const res = await fetch("/api/gallery/albums/" + encodeURIComponent(albumSlug));
      if (!res.ok) {
        window.location.href = "/gallery";
        return;
      }
      const data = await res.json();
      const album = data.album;
      state.albums = data.albums || [];
      state.photos = data.photos || [];
      state.settings = data.settings || {};
      state.role = data.role || "public";

      if (state.role === "admin") {
        document.getElementById("admin-link").classList.remove("hidden");
      }

      document.title =
        album.name + " – " + (state.settings.coupleNames || "Pooja & Karn");
      document.getElementById("single-album-title").textContent = album.name;
      document.getElementById("single-album-count").textContent =
        state.photos.length +
        (state.photos.length === 1 ? " Photograph" : " Photographs");
      document.getElementById("lb-album").textContent = album.name;

      if (state.photos.length === 0) {
        document.getElementById("album-empty").classList.remove("hidden");
      } else if (albumSlug === "all") {
      const [photosRes, albumsRes] = await Promise.all([
        fetch("/api/gallery/photos"),
        fetch("/api/gallery/albums"),
      ]);
      if (!photosRes.ok) {
        window.location.href = "/gallery";
        return;
      }
      const photosData = await photosRes.json();
      const albumsData = albumsRes.ok ? await albumsRes.json() : {};
      const album = { name: "All Photos", slug: "all" };
      state.albums = albumsData.albums || [];
      state.photos = photosData.photos || [];
      state.settings = albumsData.settings || {};
      state.role = albumsData.role || "public";

      if (state.role === "admin") {
        document.getElementById("admin-link").classList.remove("hidden");
      }

      document.title =
        "All Photos – " + (state.settings.coupleNames || "Pooja & Karn");
      document.getElementById("single-album-title").textContent = "All Photos";
      document.getElementById("single-album-count").textContent =
        state.photos.length +
        (state.photos.length === 1 ? " Photograph" : " Photographs");
    } else {
        if (state.settings.allowZipDownload !== false) {
          const zipBtn = document.getElementById("download-zip-btn");
          zipBtn.classList.remove("hidden");
          zipBtn.addEventListener("click", function () {
            window.showToast("Preparing ZIP archive...", "success");
            window.location.href =
              "/api/gallery/albums/" + encodeURIComponent(album.slug) + "/zip";
          });
        }
        const ssBtn = document.getElementById("open-slideshow-btn");
        ssBtn.classList.remove("hidden");
        ssBtn.addEventListener("click", () => {
          openLightbox(0);
          startSlideshow();
        });

        renderMasonry(
          document.getElementById("album-masonry"),
          state.photos,
          state.settings.allowIndividualDownload !== false
        );
      }

      document.getElementById("album-view").classList.remove("hidden");
    }
  }

  document.getElementById("lb-close").addEventListener("click", closeLightbox);
  document.getElementById("lb-slideshow").addEventListener("click", toggleSlideshow);
  document.getElementById("lb-slideshow-speed").addEventListener("change", () => {
    if (state.slideshowTimer) startSlideshow();
  });
  document.getElementById("lb-prev").addEventListener("click", () => stepLightbox(-1));
  document.getElementById("lb-next").addEventListener("click", () => stepLightbox(1));
  document.getElementById("lb-zoom-in").addEventListener("click", () => {
    state.zoom = Math.min(3, +(state.zoom + 0.5).toFixed(1));
    updateLightbox();
  });
  document.getElementById("lb-zoom-out").addEventListener("click", () => {
    state.zoom = Math.max(1, +(state.zoom - 0.5).toFixed(1));
    updateLightbox();
  });
  document.getElementById("lb-img").addEventListener("dblclick", () => {
    state.zoom = state.zoom > 1 ? 1 : 2;
    updateLightbox();
  });

  // Mobile touch swipe
  const stage = document.getElementById("lb-stage");
  stage.addEventListener("touchstart", (e) => {
    if (state.zoom === 1 && e.touches.length === 1) {
      state.touchStartX = e.touches[0].clientX;
    }
  });
  stage.addEventListener("touchend", (e) => {
    if (state.zoom === 1 && state.touchStartX !== null) {
      const delta = e.changedTouches[0].clientX - state.touchStartX;
      state.touchStartX = null;
      if (delta > 50) stepLightbox(-1);
      else if (delta < -50) stepLightbox(1);
    }
  });

  window.addEventListener("keydown", function (e) {
    if (state.activeIndex === null) return;
    if (e.key === "Escape") closeLightbox();
    else if (e.key === "ArrowLeft") stepLightbox(-1);
    else if (e.key === "ArrowRight") stepLightbox(1);
  });

  window.addEventListener("resize", function () {
    if (!state.photos.length) return;
    const albumView = document.getElementById("album-view");
    if (!albumView.classList.contains("hidden")) {
      renderMasonry(
        document.getElementById("album-masonry"),
        state.photos,
        state.settings.allowIndividualDownload !== false
      );
    }
  });

  init();
})();
