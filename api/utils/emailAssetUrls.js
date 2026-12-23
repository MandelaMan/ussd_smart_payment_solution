const ASSET_FILE = /^\/(?:email-images|media)\/[A-Za-z0-9._-]+$/;

/**
 * Point /email-images and /media URLs at `origin`.
 * Pass "" to keep paths relative for the admin preview.
 * Customer mail uses the public site so inboxes can load the files.
 */
function rewriteEmailAssetUrls(html, origin = "") {
  const prefix = String(origin || "").replace(/\/$/, "");
  return String(html || "").replace(
    /\b(src|href)=(["'])(?:https?:\/\/[^"'/]+)?(\/(?:email-images|media)\/[^"']+)\2/gi,
    (full, attr, quote, assetPath) => {
      const clean = String(assetPath || "").split("?")[0];
      if (!ASSET_FILE.test(clean)) return full;
      return `${attr}=${quote}${prefix}${clean}${quote}`;
    }
  );
}

module.exports = {
  rewriteEmailAssetUrls,
};
