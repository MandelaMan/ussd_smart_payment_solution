/**
 * Keeps public signup and lead form values in this tab across reload.
 * A form reset (after a successful submit) or a Clear/Reset control drops them.
 */
(function () {
  var KEY = "sul.formDrafts.v1";

  function load() {
    try {
      var parsed = JSON.parse(sessionStorage.getItem(KEY) || "{}");
      return parsed && typeof parsed === "object" ? parsed : {};
    } catch (e) {
      return {};
    }
  }

  function save(map) {
    try {
      sessionStorage.setItem(KEY, JSON.stringify(map));
    } catch (e) {
      /* ignore quota */
    }
  }

  function skip(el) {
    if (!el || !el.tagName) return true;
    var tag = el.tagName;
    if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") return true;
    if (el.closest("[data-no-draft]") || el.closest("[aria-hidden='true']")) return true;
    var type = (el.getAttribute("type") || "").toLowerCase();
    if (
      type === "password" ||
      type === "file" ||
      type === "hidden" ||
      type === "button" ||
      type === "submit" ||
      type === "reset"
    ) {
      return true;
    }
    if ((el.getAttribute("name") || "") === "companyWebsite") return true;
    var autoComplete = (el.getAttribute("autocomplete") || "").toLowerCase();
    if (autoComplete.indexOf("password") !== -1) return true;
    return false;
  }

  function fieldKey(el) {
    var form = el.closest("form");
    var formId = form ? form.id || "form" : "page";
    var name = el.getAttribute("name") || el.id || el.getAttribute("placeholder") || "field";
    var root = form || document.body;
    var fields = root.querySelectorAll("input, textarea, select");
    var index = 0;
    var seen = 0;
    for (var i = 0; i < fields.length; i++) {
      if (skip(fields[i])) continue;
      var peer = fields[i].getAttribute("name") || fields[i].id || fields[i].getAttribute("placeholder") || "field";
      if (peer !== name) continue;
      if (fields[i] === el) index = seen;
      seen += 1;
    }
    return "public:" + location.pathname + "::" + formId + "::" + name + "::" + index;
  }

  function read(el) {
    if (el.type === "checkbox") return el.checked ? "1" : "0";
    if (el.type === "radio") return el.checked ? el.value : "";
    return el.value || "";
  }

  function write(el, value) {
    if (el.type === "checkbox") {
      el.checked = value === "1";
      return;
    }
    if (el.type === "radio") {
      if (el.value === value) el.checked = true;
      return;
    }
    el.value = value;
  }

  function remember(el) {
    if (skip(el)) return;
    if (el.type === "radio" && !el.checked) return;
    var map = load();
    map[fieldKey(el)] = { v: read(el), t: Date.now() };
    save(map);
  }

  function restore() {
    var map = load();
    var fields = document.querySelectorAll("input, textarea, select");
    for (var i = 0; i < fields.length; i++) {
      var el = fields[i];
      if (skip(el)) continue;
      var draft = map[fieldKey(el)];
      if (!draft || draft.v == null) continue;
      if (el.type === "radio" && el.value !== draft.v) continue;
      if (read(el) === draft.v) continue;
      write(el, draft.v);
    }
  }

  function forgetForm(form) {
    var map = load();
    var fields = form.querySelectorAll("input, textarea, select");
    for (var i = 0; i < fields.length; i++) delete map[fieldKey(fields[i])];
    save(map);
  }

  document.addEventListener("input", function (event) { remember(event.target); }, true);
  document.addEventListener("change", function (event) { remember(event.target); }, true);
  document.addEventListener("reset", function (event) {
    if (event.target && event.target.tagName === "FORM") forgetForm(event.target);
  }, true);
  document.addEventListener("click", function (event) {
    var button = event.target && event.target.closest && event.target.closest("button, [role='button']");
    if (!button) return;
    var name = (button.getAttribute("aria-label") || button.textContent || "").replace(/\s+/g, " ").trim().toLowerCase();
    if (name.indexOf("style") !== -1) return;
    var clears = name === "clear" || name.indexOf("clear ") === 0 || name === "reset" || name.indexOf("reset ") === 0;
    if (!clears) return;
    var form = button.closest("form");
    if (form) setTimeout(function () { forgetForm(form); }, 0);
  }, true);

  function boot() {
    restore();
    [200, 800, 2000, 5000, 12000].forEach(function (ms) { setTimeout(restore, ms); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
