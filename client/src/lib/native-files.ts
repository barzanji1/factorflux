import { Capacitor } from "@capacitor/core";

/**
 * Installed iOS/Android app only. A WebView cannot download blobs or open
 * authenticated file links, so save the file to the app cache and hand it to
 * the system share sheet (preview, save, send). Web browsers never run this.
 */
type Location_ = { protocol: string; host: string };
const FOLDER = "shared-files";
const EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf", "text/csv": "csv", "image/jpeg": "jpg", "image/png": "png", "image/tiff": "tiff",
  "text/plain": "txt", "text/html": "html", "application/json": "json",
};
const blobs = new Map<string, Blob>();

/** Our API/upload files and presigned S3 files. Other links open normally. */
export function isFileLink(href: string, app: Location_ = window.location, apiBase = import.meta.env?.VITE_API_BASE_URL): boolean {
  if (href.startsWith("blob:")) return true;
  let url: URL;
  try { url = new URL(href, `${app.protocol}//${app.host}`); } catch { return false; }
  if (url.protocol === "https:" && url.hostname.endsWith(".amazonaws.com")) return true;
  // Compare protocol and host: URL.origin is "null" for capacitor:// addresses.
  const ours = (url.protocol === app.protocol && url.host === app.host) ||
    (!!apiBase && url.protocol === "https:" && url.host === new URL(apiBase).host);
  return ours && /^\/(api|uploads)\//.test(url.pathname);
}

export function fileName(disposition: string | null, suggested: string, href: string, type: string): string {
  const encoded = disposition?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const quoted = disposition?.match(/filename="?([^";]+)"?/i)?.[1];
  let name = suggested || "";
  if (!name && encoded) { try { name = decodeURIComponent(encoded); } catch { /* use the plain name */ } }
  if (!name) name = quoted || "";
  if (!name && !href.startsWith("blob:")) {
    const last = href.split(/[?#]/)[0].split("/").pop() || "";
    if (last.includes(".")) name = last;
  }
  name = (name || "document").replace(/[^\w.() -]+/g, "_").replace(/^\.+/, "").slice(-120) || "document";
  const extension = EXTENSIONS[type.split(";")[0].trim().toLowerCase()];
  // The share sheet picks its preview from the extension.
  return extension && !/\.[a-z0-9]{2,5}$/i.test(name) ? `${name}.${extension}` : name;
}

const toBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});

type Cache = Pick<typeof import("@capacitor/filesystem")["Filesystem"], "readdir" | "rmdir">;

export async function clearSharedFiles(filesystem?: Cache) {
  const { Filesystem: plugin, Directory } = await import("@capacitor/filesystem");
  const Filesystem = filesystem ?? plugin;
  try {
    // Removing a folder that is not there logs a native error on every launch.
    const { files } = await Filesystem.readdir({ path: "", directory: Directory.Cache });
    if (!files.some(file => file.name === FOLDER)) return;
  } catch { /* The cache could not be listed; still try to remove saved files. */ }
  await Filesystem.rmdir({ path: FOLDER, directory: Directory.Cache, recursive: true }).catch(() => {});
}

async function load(href: string, depth = 0): Promise<{ blob: Blob; disposition: string | null; href: string }> {
  const url = new URL(href, `${window.location.protocol}//${window.location.host}`);
  const external = url.hostname.endsWith(".amazonaws.com");
  // window.fetch is the app's patched client: it targets the production API
  // and sends the signed-in session. Presigned S3 links carry their own auth.
  const target = external ? url.href : `${url.pathname}${url.search}`;
  const { apiUrl } = await import("./native-platform");
  const response = await window.fetch(external || url.pathname.startsWith("/api/") ? target : apiUrl(target),
    { credentials: external ? "omit" : "include" });
  if (!response.ok) throw new Error(response.status === 401 ? "Please sign in again." : `The file is unavailable (${response.status}).`);
  const type = response.headers.get("content-type") || "";
  if (type.startsWith("application/json") && depth === 0) {
    const body = await response.json();
    const next = body?.url || body?.downloadUrl;
    if (typeof next === "string" && isFileLink(next)) return load(next, 1);
    throw new Error("The file is unavailable.");
  }
  return { blob: await response.blob(), disposition: response.headers.get("content-disposition"), href };
}

export async function shareFile(href: string, suggested = ""): Promise<void> {
  // Take a blob reference before any await: callers revoke the URL right away.
  const local = blobs.get(href);
  try {
    const file = local ? { blob: local, disposition: null, href } : await load(href);
    const [{ Filesystem, Directory }, { Share }] = await Promise.all([
      import("@capacitor/filesystem"), import("@capacitor/share"),
    ]);
    await clearSharedFiles();
    const name = fileName(file.disposition, suggested, file.href, file.blob.type);
    const { uri } = await Filesystem.writeFile({
      path: `${FOLDER}/${name}`, directory: Directory.Cache, data: await toBase64(file.blob), recursive: true,
    });
    await Share.share({ title: name, url: uri });
  } catch (error) {
    const message = error instanceof Error ? error.message : "The file could not be opened.";
    if (!/cancell?ed/i.test(message)) window.alert(message);
  }
}

/** Route every file link, programmatic click and window.open through shareFile. */
export function installNativeFileHandling() {
  if (!Capacitor.isNativePlatform()) return;
  void clearSharedFiles(); // Drop anything left from a previous run.

  const createObjectURL = URL.createObjectURL.bind(URL);
  const revokeObjectURL = URL.revokeObjectURL.bind(URL);
  URL.createObjectURL = (object) => {
    const url = createObjectURL(object);
    if (object instanceof Blob) blobs.set(url, object);
    return url;
  };
  URL.revokeObjectURL = (url) => { blobs.delete(url); revokeObjectURL(url); };

  const handles = (anchor: HTMLAnchorElement) => anchor.hasAttribute("href") && isFileLink(anchor.href);
  // Capture phase, so row-level stopPropagation cannot bypass the handler.
  document.addEventListener("click", event => {
    const anchor = (event.target as Element | null)?.closest?.("a");
    if (!anchor || !handles(anchor)) return;
    event.preventDefault();
    void shareFile(anchor.href, anchor.download);
  }, true);
  // Detached anchors (a.click()) never reach a document listener.
  const click = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.isConnected && handles(this)) void shareFile(this.href, this.download);
    else click.call(this);
  };
  const open = window.open.bind(window);
  window.open = (url, target, features) => {
    if (url && isFileLink(String(url))) { void shareFile(String(url)); return null; }
    return open(url, target, features);
  };
}

/** For code that would otherwise navigate the page to a download. */
export function openFileLocation(href: string) {
  if (Capacitor.isNativePlatform()) void shareFile(href);
  else window.location.href = href;
}
