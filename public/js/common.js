(function () {
  let toastRoot = null;

  function ensureToastRoot() {
    if (!toastRoot) {
      toastRoot = document.createElement("div");
      toastRoot.className = "toast-container";
      document.body.appendChild(toastRoot);
    }
    return toastRoot;
  }

  window.showToast = function showToast(message, type) {
    const root = ensureToastRoot();
    const el = document.createElement("div");
    el.className = "toast " + (type === "error" ? "error" : "success");
    el.textContent = message;
    root.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 4200);
  };

  window.escapeHtml = function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  };

  window.formatBytes = function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "0 B";
    const units = ["B", "KB", "MB", "GB"];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    const val = bytes / Math.pow(1024, i);
    return (val >= 10 || i === 0 ? val.toFixed(0) : val.toFixed(2)) + " " + units[i];
  };
})();
