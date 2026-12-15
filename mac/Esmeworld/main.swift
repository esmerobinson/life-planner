// Esmeworld: a thin AppKit + WKWebView shell around the bundled web app (hub/dist).
//
// The web app is served from Contents/Resources/web through a custom URL scheme,
// esmeworld://app/. That origin is where WKWebView keeps the app's IndexedDB, so it
// must NEVER change: a different scheme or host would show an empty app (the data
// would still be on disk, under the old origin). See mac/README.md.
//
// Native chrome is system default only: standard window, standard menus, no colours.

import AppKit
import EventKit
import LocalAuthentication
import UserNotifications
import WebKit

// MARK: - Constants

let kScheme = "esmeworld"
let kHost = "app"
let kStartURL = URL(string: "esmeworld://app/")!
let kAppName = "Esmeworld"

let env = ProcessInfo.processInfo.environment
let isSelfTest = env["ESMEWORLD_SELFTEST"] == "1"
/// Self-test only: delete the self-test data store first so a fresh pair of runs
/// always reads 1 then 2. Never touches the app's own data.
let isSelfTestReset = env["ESMEWORLD_SELFTEST_RESET"] == "1"
/// The self-test's own persistent data store (WKWebsiteDataStore(forIdentifier:)).
/// Fixed so launch 2 sees what launch 1 wrote. Normal launches never use it.
let kSelfTestStoreID = UUID(uuidString: "5E1F7E57-0000-4000-8000-00000000E5E1")!
/// Web Inspector: `ESMEWORLD_DEBUG=1` or `defaults write world.esme.esmeworld EsmeworldDebug -bool YES`.
let isDebug = env["ESMEWORLD_DEBUG"] == "1" || UserDefaults.standard.bool(forKey: "EsmeworldDebug")

/// Self-test output: every line starts with "SELFTEST " and is flushed at once
/// (stdout is block-buffered when the build script captures it).
func say(_ s: String) {
    print("SELFTEST \(s)")
    fflush(stdout)
}

// MARK: - WebCrypto master key (never the login keychain)

/// WebKit wraps every CryptoKey a page stores in IndexedDB (the journal key) with a
/// "master key". By default it keeps that key in the login keychain as
/// "Esmeworld WebCrypto Master Key", and macOS asks for the keychain password whenever
/// the app's signature changes (every ad-hoc build). Instead the navigation delegate
/// hands WebKit this key (private SPI `_webCryptoMasterKeyForWebView:`), so the
/// keychain is never used.
///
/// The key is 32 random bytes made once and kept in
/// ~/Library/Application Support/Esmeworld/webcrypto-master.key (folder 0700, file
/// 0600). The self-test uses its own file and never reads or writes hers. The bytes
/// are never logged. If this file is lost, stored CryptoKeys can no longer be read
/// (the journal then asks for the passphrase once); nothing else depends on it.
enum WebCryptoMasterKey {
    static let length = 32

    static var directory: URL {
        FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent(kAppName, isDirectory: true)
    }

    static var fileURL: URL {
        directory.appendingPathComponent(isSelfTest ? "webcrypto-master-selftest.key" : "webcrypto-master.key")
    }

    enum Origin: String { case created, loaded }

    /// Self-test reset only: deletes the self-test key file (never hers).
    static func deleteSelfTestKey() {
        precondition(isSelfTest)
        try? FileManager.default.removeItem(at: fileURL)
    }

    /// The key from the file, or a new one written to it. Never overwrites an
    /// existing file (a bad one is an error, so no stored key is ever orphaned).
    static func loadOrCreate() throws -> (Data, Origin) {
        let url = fileURL
        if let existing = try read(url) { return (existing, .loaded) }

        let fm = FileManager.default
        try fm.createDirectory(at: directory, withIntermediateDirectories: true,
                               attributes: [.posixPermissions: 0o700])
        try fm.setAttributes([.posixPermissions: 0o700], ofItemAtPath: directory.path)

        var bytes = [UInt8](repeating: 0, count: length)
        guard SecRandomCopyBytes(kSecRandomDefault, length, &bytes) == errSecSuccess else {
            throw error("SecRandomCopyBytes failed")
        }
        defer { bytes.withUnsafeMutableBytes { _ = memset_s($0.baseAddress, $0.count, 0, $0.count) } }

        // Atomic and no-clobber: write a 0600 temp file, fsync, then link() it into
        // place (fails if the file appeared meanwhile, and then that one is used).
        let temp = directory.appendingPathComponent(".webcrypto-master-\(UUID().uuidString).tmp")
        let fd = open(temp.path, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0o600)
        guard fd >= 0 else { throw error("can't create \(temp.lastPathComponent): \(String(cString: strerror(errno)))") }
        defer { unlink(temp.path) }
        let written = bytes.withUnsafeBytes { write(fd, $0.baseAddress, $0.count) }
        let synced = fsync(fd)
        close(fd)
        guard written == length, synced == 0 else { throw error("can't write the master key file") }
        if link(temp.path, url.path) != 0 {
            let e = errno
            if e == EEXIST, let existing = try read(url) { return (existing, .loaded) }
            throw error("can't place the master key file: \(String(cString: strerror(e)))")
        }
        // The folder entry itself is durable too.
        let dfd = open(directory.path, O_RDONLY)
        if dfd >= 0 { fsync(dfd); close(dfd) }
        return (Data(bytes), .created)
    }

    /// nil if there is no file; an error if it is there but not a 32-byte key.
    private static func read(_ url: URL) throws -> Data? {
        guard FileManager.default.fileExists(atPath: url.path) else { return nil }
        let data = try Data(contentsOf: url)
        guard data.count == length else {
            throw error("\(url.path) is \(data.count) bytes, not \(length); left as it is")
        }
        return data
    }

    private static func error(_ text: String) -> NSError {
        NSError(domain: "Esmeworld.WebCryptoMasterKey", code: 1, userInfo: [NSLocalizedDescriptionKey: text])
    }
}

// MARK: - Serving the bundled web app

/// Maps esmeworld://app/<path> to files under Contents/Resources/web/, and
/// esmeworld://app/reel-lab-files/<path> to Reel Lab's allowlisted files in the folder
/// ReelLabBridge holds (same origin, so no cross-origin rules come into it; see ReelLabFiles).
final class WebAppSchemeHandler: NSObject, WKURLSchemeHandler {
    private let root: URL
    private let rootPath: String
    /// Reel Lab's folder, as the bridge holds it right now (nil: none, every reel-lab file is 404).
    private let reelLabRoot: () -> URL?
    /// Tasks WebKit stopped while their file was being read off the main thread: never answered.
    private var stopped = Set<ObjectIdentifier>()

    init(root: URL, reelLabRoot: @escaping () -> URL? = { nil }) {
        let resolved = root.standardizedFileURL.resolvingSymlinksInPath()
        self.root = resolved
        self.rootPath = resolved.path.hasSuffix("/") ? resolved.path : resolved.path + "/"
        self.reelLabRoot = reelLabRoot
    }

    private static let mimeTypes: [String: String] = [
        "html": "text/html; charset=utf-8",
        "js": "text/javascript; charset=utf-8",
        "mjs": "text/javascript; charset=utf-8",
        "css": "text/css; charset=utf-8",
        "json": "application/json; charset=utf-8",
        "webmanifest": "application/manifest+json; charset=utf-8",
        "png": "image/png",
        "jpg": "image/jpeg",
        "jpeg": "image/jpeg",
        "svg": "image/svg+xml",
        "ico": "image/x-icon",
        "woff2": "font/woff2",
        "txt": "text/plain; charset=utf-8",
    ]

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        guard url.scheme?.lowercased() == kScheme, url.host?.lowercased() == kHost else {
            respond(task, url: url, status: 404, body: Data("Not found".utf8), mime: Self.mimeTypes["txt"]!)
            return
        }
        if ReelLabFiles.isReelLabPath(url.path) {
            serveReelLab(task, url: url)
            return
        }
        guard let file = resolve(url) else {
            respond(task, url: url, status: 404, body: Data("Not found".utf8), mime: Self.mimeTypes["txt"]!)
            return
        }
        do {
            let data = try Data(contentsOf: file)
            let ext = file.pathExtension.lowercased()
            let mime = Self.mimeTypes[ext] ?? "application/octet-stream"
            let isHead = task.request.httpMethod?.uppercased() == "HEAD"
            respond(task, url: url, status: 200, body: isHead ? Data() : data, mime: mime, length: data.count)
        } catch {
            respond(task, url: url, status: 404, body: Data("Not found".utf8), mime: Self.mimeTypes["txt"]!)
        }
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {
        // Bundled files are answered synchronously in start; a Reel Lab file read off the main
        // thread may still be in flight: it is never answered once WebKit has stopped its task.
        stopped.insert(ObjectIdentifier(task))
    }

    /// A Reel Lab file (reels.json, about 1 MB, a reel's picture, inspo.json, a moodboard picture,
    /// creators/catalogues.json or a creator sprite):
    /// looked up, checked and read off the main thread, answered on it. Anything not on ReelLabFiles'
    /// allowlist is 404, as is everything before a folder is held. The type comes from the RESOLVED
    /// real file (after any symlink): a JPEG/PNG/WebP picture or a list's JSON, within its size cap.
    private func serveReelLab(_ task: WKURLSchemeTask, url: URL) {
        guard let root = reelLabRoot() else {
            respond(task, url: url, status: 404, body: Data("Not found".utf8), mime: Self.mimeTypes["txt"]!)
            return
        }
        let isHead = task.request.httpMethod?.uppercased() == "HEAD"
        let path = url.path
        let id = ObjectIdentifier(task)
        DispatchQueue.global(qos: .userInitiated).async {
            var data: Data?
            var mime = ""
            if let file = ReelLabFiles.resolve(path, root: root), let type = ReelLabFiles.servedType(file) {
                mime = type
                data = try? Data(contentsOf: file)
                // Grown since it was checked: refused too.
                if let d = data, d.count > ReelLabFiles.maxBytes(file) { data = nil }
            }
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    if self.stopped.remove(id) != nil { return }
                    if let data {
                        self.respond(task, url: url, status: 200, body: isHead ? Data() : data, mime: mime, length: data.count)
                    } else {
                        self.respond(task, url: url, status: 404, body: Data("Not found".utf8), mime: Self.mimeTypes["txt"]!)
                    }
                }
            }
        }
    }

    /// The file to serve, or nil for 404. A path with no extension is an app route
    /// (BrowserRouter) and gets index.html. Any "." or ".." segment is refused, and
    /// the resolved file must still sit inside the web root.
    private func resolve(_ url: URL) -> URL? {
        let path = url.path // percent-decoded
        if path.contains("\0") || path.contains("\\") { return nil }
        let segments = path.split(separator: "/", omittingEmptySubsequences: true).map(String.init)
        if segments.contains(where: { $0 == ".." || $0 == "." }) { return nil }

        let isRoute = segments.isEmpty || (segments.last.map { ($0 as NSString).pathExtension.isEmpty } ?? true)
        let candidate: URL
        if isRoute {
            candidate = root.appendingPathComponent("index.html")
        } else {
            candidate = segments.reduce(root) { $0.appendingPathComponent($1) }
        }
        let resolved = candidate.standardizedFileURL.resolvingSymlinksInPath()
        guard resolved.path.hasPrefix(rootPath) else { return nil }
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: resolved.path, isDirectory: &isDir), !isDir.boolValue else {
            return nil
        }
        return resolved
    }

    private func respond(_ task: WKURLSchemeTask, url: URL, status: Int, body: Data, mime: String, length: Int? = nil) {
        let headers = [
            "Content-Type": mime,
            "Content-Length": String(length ?? body.count),
            "Cache-Control": "no-cache",
            // Never let WebKit guess another type than the one given (review content-reel-lab I3).
            "X-Content-Type-Options": "nosniff",
        ]
        let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers)!
        task.didReceive(response)
        if !body.isEmpty { task.didReceive(body) }
        task.didFinish()
    }
}

// MARK: - Reel Lab files (1 Dec 2026; the Content area's Reel Lab tab since 3 Dec)

/// Which files of Reel Lab's folder the page may read, through esmeworld://app/reel-lab-files/:
///   reel-lab-files/reels.json                 → <root>/esmeworld/reels.json (written by the exporter)
///   reel-lab-files/reels/<code>/<name>.jpg    → <root>/reels/<code>/<name>.jpg, name one of
///                                               hook f1 f2 f3 strip sheet, code ^[A-Za-z0-9_-]{5,20}$
///   reel-lab-files/inspo.json                 → <root>/esmeworld/inspo.json (the moodboard's list,
///                                               written by the exporter; 10 Dec 2026)
///   reel-lab-files/inspo/<file>               → <root>/esmeworld/inspo/<file>, a picture: file
///                                               ^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$ ending .jpg .jpeg .png .webp
///   reel-lab-files/creators/catalogues.json   → <root>/esmeworld/creators/catalogues.json (the creator
///                                               catalogues, written by the exporter; 10 Dec 2026)
///   reel-lab-files/creators/<file>            → <root>/esmeworld/creators/<file>, a sprite picture,
///                                               same name rule as inspo/
/// Everything else is 404: transcript.txt, meta.json, any other file, "." or "..", sub-folders,
/// anything in inspo/ or creators/ that isn't a picture (or catalogues.json), any inspo/ or
/// creators/ file whose real file is not inside that folder itself, and any path (a symlink
/// included) that resolves outside the root.
enum ReelLabFiles {
    static let prefix = "/reel-lab-files/"
    static let imageNames: Set<String> = ["hook", "f1", "f2", "f3", "strip", "sheet"]
    /// The most a picture and reels.json may weigh (review content-reel-lab I3): bigger is 404.
    static let maxImageBytes = 2 * 1024 * 1024
    static let maxJSONBytes = 5 * 1024 * 1024

    /// The cap for a resolved file, by its real extension.
    static func maxBytes(_ file: URL) -> Int {
        file.pathExtension.lowercased() == "json" ? maxJSONBytes : maxImageBytes
    }

    /// The type to serve a RESOLVED file as, from its own real extension (never the requested
    /// name, which a symlink may dress up): JPEG, PNG, WebP or JSON only, and within its size cap;
    /// else nil (404). (A reel's picture is only ever a real .jpg/.jpeg: resolve checks that.)
    static func servedType(_ file: URL) -> String? {
        let type: String
        switch file.pathExtension.lowercased() {
        case "jpg", "jpeg": type = "image/jpeg"
        case "png": type = "image/png"
        case "webp": type = "image/webp"
        case "json": type = "application/json; charset=utf-8"
        default: return nil
        }
        guard let size = (try? FileManager.default.attributesOfItem(atPath: file.path))?[.size] as? NSNumber,
              size.intValue <= maxBytes(file) else { return nil }
        return type
    }

    static func isReelLabPath(_ path: String) -> Bool {
        path.hasPrefix(prefix) || path == String(prefix.dropLast())
    }

    static func validCode(_ s: String) -> Bool {
        (5...20).contains(s.count) && s.unicodeScalars.allSatisfy { c in
            (c >= "A" && c <= "Z") || (c >= "a" && c <= "z") || (c >= "0" && c <= "9") || c == "_" || c == "-"
        }
    }

    /// The moodboard's picture types (by real extension).
    static let inspoImageExts: Set<String> = ["jpg", "jpeg", "png", "webp"]

    /// A moodboard picture's file name: letters, digits, "_", "-" and "." (never first), at most
    /// 100 characters, ending in a picture extension. So never "", ".", "..", a hidden file or a path.
    static func validPictureFile(_ s: String) -> Bool {
        guard (1...100).contains(s.count), let first = s.unicodeScalars.first, first != ".",
              inspoImageExts.contains((s as NSString).pathExtension.lowercased()) else { return false }
        return s.unicodeScalars.allSatisfy { c in
            (c >= "A" && c <= "Z") || (c >= "a" && c <= "z") || (c >= "0" && c <= "9") || c == "_" || c == "-" || c == "."
        }
    }

    /// The file for a (percent-decoded) URL path, or nil for 404.
    static func resolve(_ path: String, root: URL) -> URL? {
        guard path.hasPrefix(prefix), !path.contains("\0"), !path.contains("\\") else { return nil }
        let parts = path.dropFirst(prefix.count).split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        let candidate: URL
        /// The real extensions the resolved file may have.
        let wantExts: Set<String>
        if parts == ["reels.json"] || parts == ["inspo.json"] {
            candidate = root.appendingPathComponent("esmeworld").appendingPathComponent(parts[0])
            wantExts = ["json"]
        } else if parts.count == 3, parts[0] == "reels", validCode(parts[1]),
                  parts[2].hasSuffix(".jpg"), imageNames.contains(String(parts[2].dropLast(4))) {
            candidate = root.appendingPathComponent("reels").appendingPathComponent(parts[1]).appendingPathComponent(parts[2])
            wantExts = ["jpg", "jpeg"]
        } else if parts.count == 2, parts[0] == "inspo", validPictureFile(parts[1]) {
            candidate = root.appendingPathComponent("esmeworld").appendingPathComponent("inspo").appendingPathComponent(parts[1])
            wantExts = inspoImageExts
        } else if parts == ["creators", "catalogues.json"] {
            candidate = root.appendingPathComponent("esmeworld").appendingPathComponent("creators").appendingPathComponent(parts[1])
            wantExts = ["json"]
        } else if parts.count == 2, parts[0] == "creators", validPictureFile(parts[1]) {
            candidate = root.appendingPathComponent("esmeworld").appendingPathComponent("creators").appendingPathComponent(parts[1])
            wantExts = inspoImageExts
        } else {
            return nil
        }
        let resolved = candidate.standardizedFileURL.resolvingSymlinksInPath()
        // The real file must be what was asked for: a picture asked for is a real picture file, the
        // lists a real .json (a symlink named hook.jpg to page.html or transcript.txt is 404).
        guard wantExts.contains(resolved.pathExtension.lowercased()) else { return nil }
        guard FilesBridge.isInside(resolved, root), resolved.path != root.resolvingSymlinksInPath().standardizedFileURL.path else { return nil }
        // A moodboard picture stays inside esmeworld/inspo/ itself, and a creators file (catalogues.json
        // or a sprite) inside esmeworld/creators/ itself (the exporter copies real files there).
        if let first = parts.first, first == "inspo" || first == "creators" {
            let folder = root.appendingPathComponent("esmeworld").appendingPathComponent(first)
            guard FilesBridge.isInside(resolved, folder) else { return nil }
        }
        var isDir: ObjCBool = false
        guard FileManager.default.fileExists(atPath: resolved.path, isDirectory: &isDir), !isDir.boolValue else { return nil }
        return resolved
    }
}

/// Reel Lab's folder (messages: window.webkit.messageHandlers.esmeworldReelLab.postMessage → Promise):
///   { action: "status" }     → { root, found, exportedAt }  (found: <root>/esmeworld/reels.json is
///                              there; exportedAt: that file's modified time, ISO 8601, or null)
///   { action: "chooseRoot" } → { root } | { cancelled: true }   (the Mac's folder picker)
///   { action: "resetRoot" }  → { root }                         (back to the default)
/// The root is held HERE (UserDefaults `EsmeworldReelLabRoot`), never taken from the page; the
/// default is ~/Documents/content-research/video-library. macOS asks once before the app reads
/// Documents. Self-test: no panel and none of her settings; the root lives in memory, none until
/// `chooseRoot` gives `selfTestRoot` (a folder inside the temporary folder).
final class ReelLabBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let name = "esmeworldReelLab"
    static let defaultRoot = "~/Documents/content-research/video-library"
    static let rootKey = "EsmeworldReelLabRoot"
    weak var window: NSWindow?
    private var selfTestRoot: String?

    /// The folder as she chose it ("~/…" style). Self-test: nil until one is chosen.
    var rootText: String? {
        if isSelfTest { return selfTestRoot }
        return UserDefaults.standard.string(forKey: Self.rootKey) ?? Self.defaultRoot
    }

    /// The folder as a URL (read by the scheme handler on every request).
    var rootURL: URL? { rootText.flatMap(FilesBridge.expand) }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void)
    {
        // Only the app's own page may ask.
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == kScheme, origin.host == kHost,
              let body = message.body as? [String: Any], let action = body["action"] as? String
        else {
            replyHandler(nil, "not allowed")
            return
        }
        switch action {
        case "status": status(replyHandler)
        case "chooseRoot": chooseRoot(body, replyHandler)
        case "resetRoot":
            if isSelfTest { selfTestRoot = nil } else { UserDefaults.standard.removeObject(forKey: Self.rootKey) }
            replyHandler(["root": (rootText as Any?) ?? NSNull()], nil)
        default: replyHandler(nil, "unknown action")
        }
    }

    private func status(_ reply: @escaping @MainActor (Any?, String?) -> Void) {
        let text = rootText
        let url = rootURL
        DispatchQueue.global(qos: .userInitiated).async {
            var found = false
            var exportedAt: Any = NSNull()
            if let url {
                let file = url.appendingPathComponent("esmeworld").appendingPathComponent("reels.json")
                if let attrs = try? FileManager.default.attributesOfItem(atPath: file.path),
                   (attrs[.type] as? FileAttributeType) == .typeRegular {
                    found = true
                    if let date = attrs[.modificationDate] as? Date { exportedAt = ISO8601DateFormatter().string(from: date) }
                }
            }
            DispatchQueue.main.async {
                MainActor.assumeIsolated { reply(["root": (text as Any?) ?? NSNull(), "found": found, "exportedAt": exportedAt], nil) }
            }
        }
    }

    private func chooseRoot(_ body: [String: Any], _ reply: @escaping @MainActor (Any?, String?) -> Void) {
        if isSelfTest {
            let tmp = FileManager.default.temporaryDirectory
            guard let p = body["selfTestRoot"] as? String, let url = FilesBridge.expand(p), FilesBridge.isInside(url, tmp), url.path != tmp.path else {
                reply(["cancelled": true, "selfTest": true], nil)
                return
            }
            selfTestRoot = p
            reply(["root": p, "selfTest": true], nil)
            return
        }
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = false
        panel.allowsMultipleSelection = false
        panel.prompt = "Use this folder" // placeholder wording (Esme may reword)
        let done: (NSApplication.ModalResponse) -> Void = { response in
            guard response == .OK, let url = panel.url else {
                reply(["cancelled": true], nil)
                return
            }
            let chosen = FilesBridge.tilde(url)
            UserDefaults.standard.set(chosen, forKey: Self.rootKey)
            reply(["root": chosen], nil)
        }
        if let window { panel.beginSheetModal(for: window, completionHandler: done) } else { done(panel.runModal()) }
    }
}

// MARK: - Console bridge (self-test and debug only)

/// Forwards console.error, uncaught errors and unhandled rejections to stdout.
final class ConsoleBridge: NSObject, WKScriptMessageHandler {
    static let name = "esmeworldConsole"
    static let script = """
    (() => {
      const send = (kind, args) => {
        try {
          const text = args.map((a) => {
            try {
              if (a instanceof Error) return a.stack || String(a);
              return typeof a === "string" ? a : JSON.stringify(a);
            } catch (e) { return String(a); }
          }).join(" ");
          window.webkit.messageHandlers.\(name).postMessage(kind + ": " + text);
        } catch (e) {}
      };
      const original = console.error.bind(console);
      console.error = (...args) => { send("console.error", args); original(...args); };
      window.addEventListener("error", (e) => send("error", [e.message + " @ " + e.filename + ":" + e.lineno]));
      window.addEventListener("unhandledrejection", (e) => send("unhandledrejection", [e.reason]));
    })();
    """

    var messages: [String] = []

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        let text = String(describing: message.body)
        messages.append(text)
        if isSelfTest {
            say("console \(text)")
        } else {
            FileHandle.standardError.write(Data("[web] \(text)\n".utf8))
        }
    }
}

// MARK: - Reminders (local notifications)


/// The web app works out the reminders ahead (hub/src/reminders/schedule.ts: soonest first, up
/// to 60) and sends the whole list here; this replaces every pending Esmeworld reminder with
/// it. They are ordinary scheduled local notifications, so they fire with the app closed. Only
/// titles, counts and an app path cross the bridge (never journal text).
///
/// Messages (window.webkit.messageHandlers.esmeworldReminders.postMessage, which returns a
/// Promise with the reply):
///   { action: "status" }                → { status }
///   { action: "requestPermission" }     → { status }   (macOS asks once, the first time)
///   { action: "schedule", reminders, today?, keepToday? } → { status, scheduled, pending }
///      `today` (the app-day) and `keepToday` (today's reminder ids that still stand): any other
///      of today's already in Notification Center is taken out (it was done).
/// status is "authorized", "denied" or "not-determined". Nothing is scheduled until she allows
/// notifications; the app never asks at launch (only the Reminders page asks).
///
/// Self-test: the binary shares her bundle id (so her notification settings and her pending
/// list, 64 at most). It uses its own identifier prefix, and only the harness's probe schedule
/// (`selfTestProbe: true`) is ever scheduled: the page's own scheduler is answered and ignored.
// MARK: - Device owner check (pairing codes, 2026-11-17)

/// "Is it really her?" before the Sync page shows a pairing code: one tap there hands over the
/// journal secret, so the Mac asks for Touch ID, or the Mac login password as the fallback
/// (LAPolicy.deviceOwnerAuthentication). That is the Mac's own lock, not her Esmeworld
/// passphrase. The page never chooses the wording, and nothing about the code crosses here.
///
/// Messages (window.webkit.messageHandlers.esmeworldDeviceOwner.postMessage → Promise):
///   { action: "confirm" } → { ok: Bool }   (ok only when macOS says it was her)
/// Self-test: never prompts; answers { ok: false, selfTest: true }.
final class DeviceOwnerBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let name = "esmeworldDeviceOwner"
    /// Shown by macOS as "Esmeworld is trying to …". Placeholder wording (Esme may reword).
    static let reason = "show a pairing code for another device"

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void)
    {
        // Only the app's own page may ask.
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == kScheme, origin.host == kHost,
              let body = message.body as? [String: Any], let action = body["action"] as? String
        else {
            replyHandler(nil, "not allowed")
            return
        }
        guard action == "confirm" else {
            replyHandler(nil, "unknown action")
            return
        }
        if isSelfTest {
            replyHandler(["ok": false, "selfTest": true], nil)
            return
        }
        let context = LAContext()
        var error: NSError?
        guard context.canEvaluatePolicy(.deviceOwnerAuthentication, error: &error) else {
            replyHandler(["ok": false], nil) // no way to check: never shown
            return
        }
        context.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: Self.reason) { ok, _ in
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    _ = context // kept alive until macOS has answered
                    replyHandler(["ok": ok], nil)
                }
            }
        }
    }
}

// MARK: - Files bridge ("What I did", 2026-11-19)

/// "What I did": on ticking a to-do she can keep files with what she did. Attach files shows the
/// Mac's own Open panel; each chosen file is COPIED (never moved, never deleted) into
/// `<root>/<Area>` or `<root>/<Area>/<Project>`, folders made when missing, never overwriting
/// (" (2)", " (3)"…). Only names and folder paths go back to the page, never contents.
///
/// Messages (window.webkit.messageHandlers.esmeworldFiles.postMessage → Promise):
///   { action: "attach", root, parts } → { saved: [{ name, folder }], failed: [name] }
///                                       | { cancelled: true } | { error: "permission" | "root" | "folder" }
///      `root` must be the folder this app holds (below); `parts` the area (and project) folder
///      names, made safe by the page (hub/src/domain/whatIDid.ts safeName) and checked again here.
///   { action: "getRoot" }             → { root }
///   { action: "chooseRoot" }          → { root } | { cancelled: true }   (the Mac's folder picker)
///   { action: "resetRoot" }           → { root: "~/Desktop" }
///   { action: "reveal", folder, name } → { ok: true } | { ok: false, missing: true } | { ok: false, refused: true }
///   { action: "savePhoto", root, parts, name, data } → as attach (19 Nov 2026: a photo added to a
///      "What I did" note on the page: `data` its bytes as base64, at most 100 MB, `name` one safe
///      file name with a photo's extension, jpg jpeg png heic heif gif webp tif tiff). Written to a
///      private temporary file, then copied exactly as attach copies.
///
/// The root is held HERE, never trusted from the page (review M1): "~/Desktop" until she chooses
/// another folder in the native folder picker (UserDefaults `EsmeworldFilesRoot`). An attach with
/// any other root is refused. Show in Finder only reveals files inside a root she has used
/// (the Desktop or one she chose; `EsmeworldFilesRoots`), since file records come from synced rows (M2).
///
/// The app is not sandboxed, so no entitlement is needed; macOS still guards the Desktop,
/// Documents and Downloads (privacy, "Files and Folders") and asks her once the first time the
/// app writes there. A refusal comes back as { error: "permission" } and the page says how to
/// allow it. The copying runs off the main thread, so the window never hangs while macOS asks.
///
/// Self-test: never shows a panel, never touches her folders or her settings (its root is held in
/// memory, none until chosen). `chooseRoot` takes `selfTestRoot` (inside the temporary folder)
/// instead of the picker; `attach` takes `selfTestSources` instead of the Open panel and only a
/// root inside the temporary folder (anything else, the Desktop included, is refused before any
/// file is looked at); `savePhoto` likewise; `reveal` only says whether the file is there, never opens Finder.
final class FilesBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let name = "esmeworldFiles"
    static let defaultRoot = "~/Desktop"
    static let rootKey = "EsmeworldFilesRoot"
    static let rootsKey = "EsmeworldFilesRoots"
    /// The largest photo savePhoto takes (bytes, decoded).
    static let maxPhotoBytes = 100_000_000
    /// The only kinds of file savePhoto writes (review M4): photos, by their name's extension.
    static let photoExtensions: Set<String> = ["jpg", "jpeg", "png", "heic", "heif", "gif", "webp", "tif", "tiff"]

    /// A photo's file name savePhoto takes: one safe name, not hidden, with a photo's extension.
    static func photoName(_ name: String) -> Bool {
        safePart(name) && !name.hasPrefix(".") && photoExtensions.contains((name as NSString).pathExtension.lowercased())
    }

    /// The base64 text is no longer than `max` bytes would make (checked before decoding; utf8.count, not a character walk).
    static func photoTextFits(_ text: String, max: Int = maxPhotoBytes) -> Bool {
        text.utf8.count <= (max + 2) / 3 * 4
    }
    weak var window: NSWindow?
    /// The self-test's own root and roots (in memory; her settings are never read or written).
    private var selfTestRoot: String?
    private var selfTestRoots: [String] = []

    /// The folder files go into ("~/Desktop" style). Self-test: nil until it chooses one.
    var root: String? {
        if isSelfTest { return selfTestRoot }
        return UserDefaults.standard.string(forKey: Self.rootKey) ?? Self.defaultRoot
    }

    /// Every root she has used (the Desktop always): Show in Finder stays inside these.
    var roots: [String] {
        if isSelfTest { return selfTestRoots }
        return [Self.defaultRoot] + (UserDefaults.standard.stringArray(forKey: Self.rootsKey) ?? [])
    }

    private func setRoot(_ r: String) {
        if isSelfTest {
            selfTestRoot = r
            if !selfTestRoots.contains(r) { selfTestRoots.append(r) }
            return
        }
        UserDefaults.standard.set(r, forKey: Self.rootKey)
        var all = UserDefaults.standard.stringArray(forKey: Self.rootsKey) ?? []
        if !all.contains(r) { all.append(r) }
        UserDefaults.standard.set(all, forKey: Self.rootsKey)
    }

    /// `path` is `root` itself or inside it (both expanded, symlinks resolved).
    static func isInside(_ path: URL, _ root: URL) -> Bool {
        let p = path.resolvingSymlinksInPath().standardizedFileURL.path
        let r = root.resolvingSymlinksInPath().standardizedFileURL.path
        return p == r || p.hasPrefix(r.hasSuffix("/") ? r : r + "/")
    }

    struct Saved { let name: String; let folder: String }
    struct CopyResult { var saved: [Saved] = []; var failed: [String] = []; var permission = false }

    /// "~", "~/…" or an absolute path, as a file URL; nil for anything else (or "..").
    static func expand(_ path: String) -> URL? {
        let home = FileManager.default.homeDirectoryForCurrentUser.path
        let full: String
        if path == "~" { full = home }
        else if path.hasPrefix("~/") { full = home + String(path.dropFirst(1)) }
        else if path.hasPrefix("/") { full = path }
        else { return nil }
        if full.contains("\u{0}") || full.split(separator: "/").contains("..") { return nil }
        return URL(fileURLWithPath: full, isDirectory: true).standardizedFileURL
    }

    /// A path shown with "~" for her home folder.
    static func tilde(_ url: URL) -> String {
        let home = FileManager.default.homeDirectoryForCurrentUser.standardizedFileURL.path
        let p = url.standardizedFileURL.path
        if p == home { return "~" }
        return p.hasPrefix(home + "/") ? "~" + p.dropFirst(home.count) : p
    }

    /// One folder or file name: not empty, not "." or "..", no "/" or NUL, at most 255 bytes.
    static func safePart(_ s: String) -> Bool {
        !s.isEmpty && s != "." && s != ".." && !s.contains("/") && !s.contains("\u{0}") && s.utf8.count <= 255
    }

    /// "plan.pdf", then "plan (2).pdf", "plan (3).pdf"… : the first name not taken in `dir`.
    static func candidate(_ name: String, _ n: Int) -> String {
        if n == 1 { return name }
        let ns = name as NSString
        let ext = ns.pathExtension
        let base = ext.isEmpty ? name : ns.deletingPathExtension
        return ext.isEmpty ? "\(base) (\(n))" : "\(base) (\(n)).\(ext)"
    }

    static func isPermission(_ error: Error) -> Bool {
        let e = error as NSError
        if e.domain == NSCocoaErrorDomain && (e.code == NSFileWriteNoPermissionError || e.code == NSFileReadNoPermissionError) {
            return true
        }
        if e.domain == NSPOSIXErrorDomain && (e.code == Int(EPERM) || e.code == Int(EACCES)) { return true }
        if let under = e.userInfo[NSUnderlyingErrorKey] as? Error { return isPermission(under) }
        return false
    }

    /// Copies each source into `<root>/<parts…>`, making the folders, never overwriting.
    /// `folderShown` is how the folder is written back ("~/Desktop/Writing").
    static func copy(_ sources: [URL], root: URL, rootShown: String, parts: [String]) -> CopyResult {
        let fm = FileManager.default
        var result = CopyResult()
        var dir = root
        for p in parts { dir.appendPathComponent(p, isDirectory: true) }
        let folderShown = ([rootShown == "/" ? "" : rootShown.replacingOccurrences(of: "/+$", with: "", options: .regularExpression)] + parts)
            .joined(separator: "/")
        do {
            try fm.createDirectory(at: dir, withIntermediateDirectories: true)
        } catch {
            result.permission = isPermission(error)
            result.failed = sources.map(\.lastPathComponent)
            return result
        }
        for src in sources {
            let name = src.lastPathComponent
            var done = false
            for n in 1...999 where !done {
                let target = dir.appendingPathComponent(candidate(name, n), isDirectory: false)
                if fm.fileExists(atPath: target.path) { continue }
                do {
                    try fm.copyItem(at: src, to: target) // fails if it appeared meanwhile: the next name
                    result.saved.append(Saved(name: target.lastPathComponent, folder: folderShown))
                    done = true
                } catch {
                    if fm.fileExists(atPath: target.path) { continue }
                    if isPermission(error) { result.permission = true }
                    break
                }
            }
            if !done { result.failed.append(name) }
        }
        return result
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void)
    {
        // Only the app's own page may ask.
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == kScheme, origin.host == kHost,
              let body = message.body as? [String: Any], let action = body["action"] as? String
        else {
            replyHandler(nil, "not allowed")
            return
        }
        switch action {
        case "attach": attach(body, replyHandler)
        case "getRoot": replyHandler(["root": root ?? Self.defaultRoot], nil)
        case "chooseRoot": chooseRoot(body, replyHandler)
        case "resetRoot":
            setRoot(Self.defaultRoot)
            replyHandler(["root": Self.defaultRoot], nil)
        case "reveal": reveal(body, replyHandler)
        case "savePhoto": savePhoto(body, replyHandler)
        default: replyHandler(nil, "unknown action")
        }
    }

    /// Where an attach or savePhoto may write: the folder this app holds (she chose it in the
    /// picker, or the Desktop: review M1) and one or two safe folder names. Else the error to answer.
    private func target(_ body: [String: Any]) -> (root: URL, rootText: String, parts: [String])? {
        guard let rootText = body["root"] as? String, let root = Self.expand(rootText),
              let held = self.root, let heldURL = Self.expand(held),
              root.standardizedFileURL.path == heldURL.standardizedFileURL.path,
              let parts = body["parts"] as? [String], (1...2).contains(parts.count), parts.allSatisfy(Self.safePart)
        else { return nil }
        return (root, rootText, parts)
    }

    /// Why `target` refused: the root first, then the folder names.
    private func targetError(_ body: [String: Any]) -> String {
        guard let rootText = body["root"] as? String, let root = Self.expand(rootText),
              let held = self.root, let heldURL = Self.expand(held),
              root.standardizedFileURL.path == heldURL.standardizedFileURL.path
        else { return "root" }
        return "folder"
    }

    private func attach(_ body: [String: Any], _ reply: @escaping @MainActor (Any?, String?) -> Void) {
        guard let t = target(body) else {
            reply(["error": targetError(body)], nil)
            return
        }
        let (root, rootText, parts) = (t.root, t.rootText, t.parts)
        if isSelfTest {
            // Never her folders: only a root inside the temporary folder, checked before anything.
            let tmp = FileManager.default.temporaryDirectory.standardizedFileURL.resolvingSymlinksInPath().path
            guard root.resolvingSymlinksInPath().path.hasPrefix(tmp + "/"),
                  let paths = body["selfTestSources"] as? [String]
            else {
                reply(["error": "selftest-root"], nil)
                return
            }
            run(paths.map { URL(fileURLWithPath: $0) }, root: root, rootShown: rootText, parts: parts, reply)
            return
        }
        var isDir: ObjCBool = false
        // The root itself is never made: one that is gone (a folder she deleted) is a plain failure.
        guard FileManager.default.fileExists(atPath: root.path, isDirectory: &isDir), isDir.boolValue else {
            reply(["error": "root"], nil)
            return
        }
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = true
        panel.prompt = "Attach" // placeholder wording (Esme may reword)
        let done: (NSApplication.ModalResponse) -> Void = { response in
            guard response == .OK, !panel.urls.isEmpty else {
                reply(["cancelled": true], nil)
                return
            }
            self.run(panel.urls, root: root, rootShown: rootText, parts: parts, reply)
        }
        if let window { panel.beginSheetModal(for: window, completionHandler: done) } else { done(panel.runModal()) }
    }

    private func run(_ sources: [URL], root: URL, rootShown: String, parts: [String],
                     _ reply: @escaping @MainActor (Any?, String?) -> Void)
    {
        DispatchQueue.global(qos: .userInitiated).async {
            let r = Self.copy(sources, root: root, rootShown: rootShown, parts: parts)
            DispatchQueue.main.async { MainActor.assumeIsolated { Self.answer(r, reply) } }
        }
    }

    @MainActor static func answer(_ r: CopyResult, _ reply: @escaping @MainActor (Any?, String?) -> Void) {
        if r.saved.isEmpty && r.permission {
            reply(["error": "permission"], nil)
        } else {
            reply(["saved": r.saved.map { ["name": $0.name, "folder": $0.folder] }, "failed": r.failed], nil)
        }
    }

    /// A photo added on the page: its bytes go to a private temporary file named as she knows it,
    /// which is then copied like any attached file (never overwriting), and the temporary file goes.
    private func savePhoto(_ body: [String: Any], _ reply: @escaping @MainActor (Any?, String?) -> Void) {
        guard let t = target(body) else {
            reply(["error": targetError(body)], nil)
            return
        }
        let (root, rootText, parts) = (t.root, t.rootText, t.parts)
        guard let name = body["name"] as? String, Self.photoName(name),
              let text = body["data"] as? String, Self.photoTextFits(text)
        else {
            reply(["error": "photo"], nil)
            return
        }
        if isSelfTest {
            // Never her folders: only a root inside the temporary folder.
            let tmp = FileManager.default.temporaryDirectory.standardizedFileURL.resolvingSymlinksInPath().path
            guard root.resolvingSymlinksInPath().path.hasPrefix(tmp + "/") else {
                reply(["error": "selftest-root"], nil)
                return
            }
        } else {
            var isDir: ObjCBool = false
            guard FileManager.default.fileExists(atPath: root.path, isDirectory: &isDir), isDir.boolValue else {
                reply(["error": "root"], nil)
                return
            }
        }
        // Decoding (up to about 133 MB of text) happens off the main thread, so the window never stalls (M5).
        DispatchQueue.global(qos: .userInitiated).async {
            guard let data = Data(base64Encoded: text), !data.isEmpty else {
                DispatchQueue.main.async { MainActor.assumeIsolated { reply(["error": "photo"], nil) } }
                return
            }
            let fm = FileManager.default
            let dir = fm.temporaryDirectory.appendingPathComponent("esmeworld-photo-\(UUID().uuidString)", isDirectory: true)
            defer { try? fm.removeItem(at: dir) }
            var r = CopyResult()
            do {
                try fm.createDirectory(at: dir, withIntermediateDirectories: true)
                let src = dir.appendingPathComponent(name, isDirectory: false)
                try data.write(to: src)
                r = Self.copy([src], root: root, rootShown: rootText, parts: parts)
            } catch {
                r.failed = [name]
            }
            let done = r
            DispatchQueue.main.async { MainActor.assumeIsolated { Self.answer(done, reply) } }
        }
    }

    private func chooseRoot(_ body: [String: Any], _ reply: @escaping @MainActor (Any?, String?) -> Void) {
        if isSelfTest {
            // Stands in for her choice in the picker: only a folder inside the temporary folder.
            let tmp = FileManager.default.temporaryDirectory
            guard let p = body["selfTestRoot"] as? String, let url = Self.expand(p), Self.isInside(url, tmp), url.path != tmp.path else {
                reply(["cancelled": true, "selfTest": true], nil)
                return
            }
            setRoot(p)
            reply(["root": p, "selfTest": true], nil)
            return
        }
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        panel.allowsMultipleSelection = false
        panel.prompt = "Use this folder" // placeholder wording (Esme may reword)
        let done: (NSApplication.ModalResponse) -> Void = { response in
            guard response == .OK, let url = panel.url else {
                reply(["cancelled": true], nil)
                return
            }
            let chosen = Self.tilde(url)
            self.setRoot(chosen)
            reply(["root": chosen], nil)
        }
        if let window { panel.beginSheetModal(for: window, completionHandler: done) } else { done(panel.runModal()) }
    }

    private func reveal(_ body: [String: Any], _ reply: @escaping @MainActor (Any?, String?) -> Void) {
        guard let folderText = body["folder"] as? String, let folder = Self.expand(folderText),
              let name = body["name"] as? String, Self.safePart(name)
        else {
            reply(["ok": false], nil)
            return
        }
        // Only inside a root she has used (review M2): a synced row can't point Finder anywhere.
        guard roots.contains(where: { r in Self.expand(r).map { Self.isInside(folder, $0) } ?? false }) else {
            reply(["ok": false, "refused": true], nil)
            return
        }
        let file = folder.appendingPathComponent(name, isDirectory: false)
        let there = FileManager.default.fileExists(atPath: file.path)
        if isSelfTest {
            reply(["ok": there, "missing": !there, "selfTest": true], nil)
            return
        }
        guard there else {
            reply(["ok": false, "missing": true], nil)
            return
        }
        NSWorkspace.shared.activateFileViewerSelecting([file])
        reply(["ok": true], nil)
    }
}

// MARK: - Calendar bridge (Meetings Phase 2, 2026-12-01)

/// Apple Calendar through EventKit (Esme, 25 Nov and 1 Dec 2026): events she accepted or made on
/// the calendars she picks go into Esmeworld (her iCloud calendars, and Google accounts added to
/// Calendar); the meetings she adds in Esmeworld go into an "Esmeworld" calendar (on her iCloud
/// account when there is one, so her iPhone has them too); Calendar opens on a day. The page
/// (hub/src/data/calendarSync.ts) decides what to import and push; this only reads and writes.
///
/// Messages (window.webkit.messageHandlers.esmeworldCalendar.postMessage → Promise):
///   { action: "status" }        → { access: "full" | "notDetermined" | "denied" | "restricted" | "writeOnly" | "selfTest" }
///   { action: "requestAccess" } → as status (macOS asks once, only while not yet asked)
///   { action: "calendars" }     → { calendars: [{ id, title, source, kind, writable, esmeworld }] }
///   { action: "events", from: "YYYY-MM-DD", days: 1…120, calendars: [id] (≤ 100) }
///      → { events: [{ eventId, uid?, calendarId, calendarTitle, calendarSource, title, start, end,
///           allDay, location?, link?, status, my, recurring, occurrence? (UTC), people? }] }
///        | { error: "access" | "input" }
///      Never an event's notes: only a known video-call link in them (Zoom, Meet, Teams, FaceTime,
///      Webex, Whereby).
///   { action: "push", from, to: "YYYY-MM-DD", events: [{ key, title, date, start, end?, tz?, place?, link?,
///     allDay?, write? }] (≤ 1000), remove: [key] }
///      → { ok: true, created, updated, removed, skipped,
///          edited: [{ key, title, date, start, end?, place?, allDay?, endNextDay? }] }
///        | { error: "access" | "input" | "calendar" | "save" }
///      Puts these into the Esmeworld calendar: each event carries its meeting's id and a stamp of its
///      content as EventKit holds it (esmeworld://app/meeting/<key>?c=…), so it is found again and her
///      own changes in Calendar are told apart: handed back once in `edited`, never undone, and
///      stamped as seen. An existing event is rewritten only when `write` (her meeting changed since
///      the last push: re-review R-C1). Only
///      the events of `remove` (meetings she deleted) are removed. One without such a URL (she added
///      it herself) is never touched. No alarms (Due does the reminding). A meeting it can't take
///      is skipped (`skipped`).
///   { action: "openCalendar", date } → { ok } (Calendar on that day; Calendar alone if macOS
///      doesn't let Esmeworld steer it)
///
/// Only the app's own page may ask, and every input is checked here (dates real, sizes capped, ids
/// and addresses well formed): a malformed message changes nothing. EventKit runs on its own queue.
/// When something changes in her calendars the page is told (event "esmeworld-calendar-changed").
///
/// Self-test: never asks for access and never touches EventKit or Calendar: every action checks
/// its input as usual, then answers { selfTest: true }.
final class CalendarBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let name = "esmeworldCalendar"
    static let calendarTitle = "Esmeworld"
    static let calendarIDKey = "EsmeworldCalendarID"
    static let maxDays = 120
    static let maxCalendars = 100
    static let maxPush = 1000
    static let maxRemove = 20_000
    static let maxPushDays = 1500
    static let maxEvents = 5000
    weak var webView: WKWebView?
    /// All EventKit work happens here, one thing at a time.
    private let queue = DispatchQueue(label: "world.esme.esmeworld.calendar")
    /// Made on `queue`, only once access is asked about (never in the self-test).
    private var store: EKEventStore?
    private var observer: NSObjectProtocol?

    // ---- checks (static, so the self-test can try them) ----------------------------------

    /// "YYYY-MM-DD", a real day.
    static func day(_ v: Any?) -> DateComponents? {
        guard let s = v as? String, s.utf8.count == 10,
              s.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil
        else { return nil }
        let p = s.split(separator: "-").compactMap { Int($0) }
        guard p.count == 3, (2000...2200).contains(p[0]) else { return nil }
        var c = DateComponents(year: p[0], month: p[1], day: p[2])
        let cal = Calendar(identifier: .gregorian)
        guard let d = cal.date(from: c), cal.component(.day, from: d) == p[2], cal.component(.month, from: d) == p[1] else { return nil }
        c.hour = 0
        return c
    }

    /// "HH:MM", 24-hour.
    static func time(_ v: Any?) -> (Int, Int)? {
        guard let s = v as? String, s.range(of: #"^([01]\d|2[0-3]):[0-5]\d$"#, options: .regularExpression) != nil else { return nil }
        let p = s.split(separator: ":").compactMap { Int($0) }
        return (p[0], p[1])
    }

    static func text(_ v: Any?, max: Int) -> String? {
        guard let s = v as? String, !s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty, s.count <= max,
              !s.contains("\u{0}") else { return nil }
        return s
    }

    static func isKey(_ s: String) -> Bool {
        s.range(of: #"^[A-Za-z0-9_-]{1,128}$"#, options: .regularExpression) != nil
    }

    static func isLink(_ s: String) -> Bool {
        s.count <= 2000 && s.range(of: #"^https://[^\s/?#]+[^\s]*$"#, options: .regularExpression) != nil && URL(string: s) != nil
    }

    /// The URL an Esmeworld event carries: how it is found again (stamps: keyURL(_:content:full:)).
    static func keyURL(_ key: String) -> URL { URL(string: "esmeworld://app/meeting/\(key)")! }

    /// The meeting key of an Esmeworld event's URL, or nil for any other URL (or none).
    static func key(of url: URL?) -> String? {
        guard let url, url.scheme == kScheme, url.host == kHost else { return nil }
        let parts = url.path.split(separator: "/")
        guard parts.count == 2, parts[0] == "meeting", isKey(String(parts[1])) else { return nil }
        return String(parts[1])
    }

    struct PushItem: Equatable {
        let key: String
        let title: String
        let start: Date
        let end: Date
        let zone: TimeZone
        let place: String?
        let link: String?
        /** An all-day meeting (from an all-day edit she made in Calendar). */
        var allDay = false
        /** Her meeting changed since the last push (the page decides): only then is an existing event written. */
        var write = true
    }

    /// One pushed event, checked; its times worked out in its zone (end: an hour on when absent).
    static func pushItem(_ v: Any) -> PushItem? {
        guard let o = v as? [String: Any], let key = o["key"] as? String, isKey(key),
              let title = text(o["title"], max: 120), var day = day(o["date"]), let (h, m) = time(o["start"])
        else { return nil }
        var zone = TimeZone.current
        if let tz = o["tz"] {
            guard let s = tz as? String, s.count <= 64, let z = TimeZone(identifier: s) else { return nil }
            zone = z
        }
        var place: String?
        if let p = o["place"] { guard let s = text(p, max: 200) else { return nil }; place = s }
        var link: String?
        if let l = o["link"] { guard let s = l as? String, isLink(s) else { return nil }; link = s }
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        day.hour = h
        day.minute = m
        guard let start = cal.date(from: day) else { return nil }
        let allDay = o["allDay"] as? Bool == true
        var end = start.addingTimeInterval(3600)
        if allDay {
            guard let next = cal.date(byAdding: .day, value: 1, to: start) else { return nil }
            end = next
        } else if let e = o["end"] {
            guard let (eh, em) = time(e) else { return nil }
            day.hour = eh
            day.minute = em
            guard let d = cal.date(from: day), d > start else { return nil }
            end = d
        }
        var item = PushItem(key: key, title: title, start: start, end: end, zone: zone, place: place, link: link)
        item.allDay = allDay
        item.write = o["write"] as? Bool ?? true
        return item
    }

    static func accessName() -> String {
        if isSelfTest { return "selfTest" }
        // Raw values (macOS 13 and 14 name 3 differently): 0 not asked, 1 restricted, 2 denied,
        // 3 full (macOS 14: fullAccess; before: authorized), 4 write only (macOS 14).
        switch EKEventStore.authorizationStatus(for: .event).rawValue {
        case 0: return "notDetermined"
        case 1: return "restricted"
        case 2: return "denied"
        case 3: return "full"
        case 4: return "writeOnly"
        default: return "denied"
        }
    }

    // ---- messages ----------------------------------------------------------------------

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void)
    {
        // Only the app's own page may ask.
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == kScheme, origin.host == kHost,
              let body = message.body as? [String: Any], let action = body["action"] as? String
        else {
            replyHandler(nil, "not allowed")
            return
        }
        switch action {
        case "status":
            replyHandler(["access": Self.accessName()], nil)
            if Self.accessName() == "full" { work { self.watch() } }
        case "requestAccess": requestAccess(replyHandler)
        case "calendars": calendars(replyHandler)
        case "events": events(body, replyHandler)
        case "push": push(body, replyHandler)
        case "openCalendar": openCalendar(body, replyHandler)
        default: replyHandler(nil, "unknown action")
        }
    }

    /// Runs on the EventKit queue.
    private func work(_ job: @escaping () -> Void) { queue.async(execute: job) }

    private static func answer(_ reply: @escaping @MainActor (Any?, String?) -> Void, _ value: [String: Any]) {
        DispatchQueue.main.async { MainActor.assumeIsolated { reply(value, nil) } }
    }

    /// The store (made on first use, on the queue).
    private func eventStore() -> EKEventStore {
        if let store { return store }
        let s = EKEventStore()
        store = s
        return s
    }

    /// Tells the page when her calendars change (made once, after access is given).
    private func watch() {
        guard observer == nil, !isSelfTest else { return }
        let s = eventStore()
        observer = NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: s, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated {
                self?.webView?.evaluateJavaScript("window.dispatchEvent(new Event('esmeworld-calendar-changed'))", completionHandler: nil)
            }
        }
    }

    private func requestAccess(_ reply: @escaping @MainActor (Any?, String?) -> Void) {
        if isSelfTest {
            reply(["access": "selfTest", "asked": false], nil)
            return
        }
        work {
            let s = self.eventStore()
            let done: (Bool, Error?) -> Void = { _, _ in
                self.work {
                    // A fresh store sees the calendars just allowed.
                    if Self.accessName() == "full" {
                        if let o = self.observer { NotificationCenter.default.removeObserver(o); self.observer = nil }
                        self.store = EKEventStore()
                        self.watch()
                    }
                    Self.answer(reply, ["access": Self.accessName()])
                }
            }
            if #available(macOS 14.0, *) { s.requestFullAccessToEvents(completion: done) } else { s.requestAccess(to: .event, completion: done) }
        }
    }

    /// Esmeworld's own calendar: the one remembered, else one by its name she can write to; made
    /// (on iCloud when she has it) only when `create`.
    private func esmeworldCalendar(_ s: EKEventStore, create: Bool) -> EKCalendar? {
        let d = UserDefaults.standard
        if let id = d.string(forKey: Self.calendarIDKey), let c = s.calendar(withIdentifier: id), c.allowsContentModifications { return c }
        let all = s.calendars(for: .event).filter { $0.title == Self.calendarTitle && $0.allowsContentModifications }
        if let c = all.first(where: { $0.source.title == "iCloud" }) ?? all.first {
            d.set(c.calendarIdentifier, forKey: Self.calendarIDKey)
            return c
        }
        guard create else { return nil }
        // iCloud first (so her iPhone has it), then her default account, then On My Mac: the first
        // that takes a new calendar (review M3: Google and Exchange often can't).
        var sources: [EKSource] = []
        for src in [s.sources.first(where: { $0.sourceType == .calDAV && $0.title == "iCloud" }),
                    s.defaultCalendarForNewEvents?.source,
                    s.sources.first(where: { $0.sourceType == .local })].compactMap({ $0 })
        where !sources.contains(where: { $0.sourceIdentifier == src.sourceIdentifier }) {
            sources.append(src)
        }
        for source in sources {
            let c = EKCalendar(for: .event, eventStore: s)
            c.title = Self.calendarTitle // its colour: Calendar's own choice (art direction: not chosen here)
            c.source = source
            if (try? s.saveCalendar(c, commit: true)) != nil {
                d.set(c.calendarIdentifier, forKey: Self.calendarIDKey)
                return c
            }
        }
        return nil
    }

    private func isEsmeworld(_ c: EKCalendar) -> Bool {
        c.calendarIdentifier == UserDefaults.standard.string(forKey: Self.calendarIDKey)
            || (c.title == Self.calendarTitle && c.allowsContentModifications)
    }

    private static func kind(_ c: EKCalendar) -> String {
        switch c.type {
        case .birthday: return "birthdays"
        case .subscription: return "subscribed"
        case .exchange: return "exchange"
        case .local: return "local"
        default:
            let source = c.source.title.lowercased()
            if source == "icloud" { return "icloud" }
            if source.contains("google") || source.hasSuffix("@gmail.com") { return "google" }
            return "other"
        }
    }

    private func calendars(_ reply: @escaping @MainActor (Any?, String?) -> Void) {
        if isSelfTest {
            reply(["calendars": [], "selfTest": true], nil)
            return
        }
        guard Self.accessName() == "full" else {
            reply(["calendars": []], nil)
            return
        }
        work {
            self.watch()
            let s = self.eventStore()
            let list: [[String: Any]] = s.calendars(for: .event).map { c in
                ["id": c.calendarIdentifier, "title": c.title, "source": c.source.title, "kind": Self.kind(c),
                 "writable": c.allowsContentModifications, "esmeworld": self.isEsmeworld(c)]
            }
            Self.answer(reply, ["calendars": list])
        }
    }

    private static let isoFormatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        f.timeZone = .current
        return f
    }()

    private static func iso(_ d: Date) -> String {
        isoFormatter.timeZone = .current
        return isoFormatter.string(from: d)
    }

    private static let utcFormatter: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime]
        f.timeZone = TimeZone(identifier: "UTC")
        return f
    }()

    private static func utc(_ d: Date) -> String { utcFormatter.string(from: d) }

    private static func dayString(_ d: Date) -> String {
        let c = Calendar.current.dateComponents([.year, .month, .day], from: d)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    private static let linkDetector = try? NSDataDetector(types: NSTextCheckingResult.CheckingType.link.rawValue)

    /// Known video-call services: the only links ever kept (privacy: never an agenda or a token link).
    static let callHosts = ["zoom.us", "meet.google.com", "teams.microsoft.com", "teams.live.com", "facetime.apple.com", "webex.com", "whereby.com"]

    static func isCallLink(_ s: String) -> Bool {
        guard isLink(s), let host = URL(string: s)?.host?.lowercased() else { return false }
        return callHosts.contains { host == $0 || host.hasSuffix("." + $0) }
    }

    /// The event's own call link, else the first call link in its notes (only that address).
    private static func link(of e: EKEvent) -> String? {
        if let u = e.url?.absoluteString, isCallLink(u) { return u }
        guard let notes = e.notes, let detector = linkDetector else { return nil }
        let text = String(notes.prefix(20_000))
        for m in detector.matches(in: text, range: NSRange(text.startIndex..., in: text)) {
            if let u = m.url?.absoluteString, isCallLink(u) { return u }
        }
        return nil
    }

    private static func response(of e: EKEvent) -> String {
        if e.organizer?.isCurrentUser == true { return "organizer" }
        guard let attendees = e.attendees, !attendees.isEmpty else { return "none" }
        guard let me = attendees.first(where: { $0.isCurrentUser }) else { return "none" }
        switch me.participantStatus {
        case .accepted, .completed, .delegated: return "accepted"
        case .declined: return "declined"
        case .tentative: return "tentative"
        case .pending, .inProcess: return "pending"
        default: return "unknown"
        }
    }

    private static func status(of e: EKEvent) -> String {
        switch e.status {
        case .confirmed: return "confirmed"
        case .tentative: return "tentative"
        case .canceled: return "cancelled"
        default: return "none"
        }
    }

    /// First names of the other people (never an address).
    private static func people(of e: EKEvent) -> [String] {
        (e.attendees ?? []).filter { !$0.isCurrentUser }.compactMap { p in
            guard let name = p.name?.trimmingCharacters(in: .whitespacesAndNewlines), !name.isEmpty, !name.contains("@") else { return nil }
            return String(name.split(separator: " ").first ?? Substring(name)).prefix(60).description
        }.prefix(8).map { $0 }
    }

    private func events(_ body: [String: Any], _ reply: @escaping @MainActor (Any?, String?) -> Void) {
        guard let from = Self.day(body["from"]), let days = body["days"] as? Int, (1...Self.maxDays).contains(days),
              let ids = body["calendars"] as? [String], ids.count <= Self.maxCalendars,
              ids.allSatisfy({ !$0.isEmpty && $0.count <= 256 })
        else {
            reply(["error": "input"], nil)
            return
        }
        if isSelfTest {
            reply(["events": [], "selfTest": true], nil)
            return
        }
        guard Self.accessName() == "full" else {
            reply(["error": "access"], nil)
            return
        }
        work {
            self.watch()
            let s = self.eventStore()
            let wanted = Set(ids)
            let cals = s.calendars(for: .event).filter { wanted.contains($0.calendarIdentifier) && !self.isEsmeworld($0) }
            guard !cals.isEmpty, let start = Calendar.current.date(from: from),
                  let end = Calendar.current.date(byAdding: .day, value: days, to: start)
            else {
                Self.answer(reply, ["events": []])
                return
            }
            let found = s.events(matching: s.predicateForEvents(withStart: start, end: end, calendars: cals))
            let list: [[String: Any]] = found.prefix(Self.maxEvents).map { e in
                var o: [String: Any] = [
                    "eventId": e.eventIdentifier ?? "", "calendarId": e.calendar.calendarIdentifier, "calendarTitle": e.calendar.title,
                    "calendarSource": e.calendar.source.title,
                    "title": String((e.title ?? "").prefix(1000)), "allDay": e.isAllDay,
                    "start": e.isAllDay ? Self.dayString(e.startDate) : Self.iso(e.startDate),
                    "end": e.isAllDay ? Self.dayString(e.endDate) : Self.iso(e.endDate),
                    "status": Self.status(of: e), "my": Self.response(of: e),
                    "recurring": e.hasRecurrenceRules || e.isDetached,
                ]
                if let uid = e.calendarItemExternalIdentifier, !uid.isEmpty, uid.count <= 1024 { o["uid"] = uid }
                if let l = e.location?.trimmingCharacters(in: .whitespacesAndNewlines), !l.isEmpty { o["location"] = String(l.prefix(1000)) }
                if let link = Self.link(of: e) { o["link"] = link }
                // In UTC (review I1): never the Mac's own offset, so travelling changes no id.
                if let occ = e.occurrenceDate { o["occurrence"] = e.isAllDay ? Self.dayString(occ) : Self.utc(occ) }
                let people = Self.people(of: e)
                if !people.isEmpty { o["people"] = people }
                return o
            }
            Self.answer(reply, ["events": list])
        }
    }

    /// FNV-1a, 64 bits, as hex: a stamp that is the same on every run for the same words.
    static func fnv(_ s: String) -> String {
        var h: UInt64 = 0xcbf2_9ce4_8422_2325
        for b in s.utf8 {
            h ^= UInt64(b)
            h = h &* 0x0000_0100_0000_01b3
        }
        return String(h, radix: 16)
    }

    /// What she can change in Calendar: title, times, all-day, location (never the notes).
    static func contentStamp(title: String, start: Date, end: Date, allDay: Bool, place: String?) -> String {
        fnv([title.trimmingCharacters(in: .whitespacesAndNewlines), String(Int(start.timeIntervalSince1970)),
             String(Int(end.timeIntervalSince1970)), allDay ? "1" : "0",
             (place ?? "").trimmingCharacters(in: .whitespacesAndNewlines)].joined(separator: "\u{1}"))
    }

    /// The stamp of an event as EventKit holds it (both sides read the same way: re-review R-C1).
    static func contentStamp(of e: EKEvent) -> String {
        contentStamp(title: e.title ?? "", start: e.startDate, end: e.endDate, allDay: e.isAllDay, place: e.location)
    }

    /// An Esmeworld event's URL: its meeting and the stamp of its content when last written or seen.
    static func keyURL(_ key: String, content: String) -> URL {
        URL(string: "esmeworld://app/meeting/\(key)?c=\(content)")!
    }

    /// The stamp in an Esmeworld event's URL.
    static func stamps(of url: URL?) -> (content: String?, full: String?) {
        guard let url, let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return (nil, nil) }
        return (items.first { $0.name == "c" }?.value, items.first { $0.name == "f" }?.value)
    }

    /// After a save, the stamp is made from the event as EventKit now holds it (it may round an
    /// all-day end, or tidy a location), so reading it back never looks like her edit.
    private static func settle(_ e: EKEvent, _ key: String, _ s: EKEventStore) throws {
        let now = contentStamp(of: e)
        guard stamps(of: e.url).content != now else { return }
        e.url = keyURL(key, content: now)
        try s.save(e, span: .thisEvent, commit: false)
    }

    /// Fix round 1 (review I6): an event is REMOVED only when its meeting's key is in `remove`
    /// (she deleted it in Esmeworld), never because a meeting is missing from the list. A change she
    /// made in Calendar (her iPhone too) is left as she made it and handed back in `edited`, so the
    /// page makes it her change. A meeting the bridge can't take is skipped, never blocking the
    /// others (M2).
    private func push(_ body: [String: Any], _ reply: @escaping @MainActor (Any?, String?) -> Void) {
        let removeRaw = body["remove"] ?? []
        guard let from = Self.day(body["from"]), let to = Self.day(body["to"]), let raw = body["events"] as? [Any],
              raw.count <= Self.maxPush, let removeList = removeRaw as? [String], removeList.count <= Self.maxRemove
        else {
            reply(["error": "input"], nil)
            return
        }
        var seen = Set<String>()
        var items: [PushItem] = []
        for v in raw {
            guard let item = Self.pushItem(v), !seen.contains(item.key) else { continue }
            seen.insert(item.key)
            items.append(item)
        }
        let skipped = raw.count - items.count
        let remove = Set(removeList.filter { Self.isKey($0) && !seen.contains($0) })
        let cal = Calendar.current
        guard let start = cal.date(from: from), let last = cal.date(from: to), last >= start,
              let end = cal.date(byAdding: .day, value: 1, to: last),
              (cal.dateComponents([.day], from: start, to: end).day ?? Int.max) <= Self.maxPushDays
        else {
            reply(["error": "input"], nil)
            return
        }
        if isSelfTest {
            reply(["selfTest": true, "checked": items.count, "skipped": skipped, "remove": remove.count], nil)
            return
        }
        guard Self.accessName() == "full" else {
            reply(["error": "access"], nil)
            return
        }
        work {
            let s = self.eventStore()
            guard let esme = self.esmeworldCalendar(s, create: true) else {
                Self.answer(reply, ["error": "calendar"])
                return
            }
            var have: [String: EKEvent] = [:]
            var extra: [EKEvent] = []
            for e in s.events(matching: s.predicateForEvents(withStart: start, end: end, calendars: [esme])) {
                guard let k = Self.key(of: e.url) else { continue } // hers: never touched
                if have[k] == nil { have[k] = e } else { extra.append(e) }
            }
            var created = 0, updated = 0, removed = 0
            var edited: [[String: Any]] = []
            do {
                for item in items {
                    if let e = have.removeValue(forKey: item.key) {
                        let stamped = Self.stamps(of: e.url).content
                        let now = Self.contentStamp(of: e)
                        if let stamped, now != stamped {
                            // She changed it in Calendar (her iPhone too): left as she made it, handed
                            // back ONCE, and stamped as seen, so the next read is a no-op (re-review R-C1).
                            edited.append(Self.edit(of: e, key: item.key, zone: item.zone))
                            e.url = Self.keyURL(item.key, content: now)
                            try s.save(e, span: .thisEvent, commit: false)
                            continue
                        }
                        // Written only when HER meeting changed since the last push (never because
                        // of a change that came from Calendar).
                        guard item.write else {
                            if stamped == nil {
                                e.url = Self.keyURL(item.key, content: now)
                                try s.save(e, span: .thisEvent, commit: false)
                            }
                            continue
                        }
                        try Self.write(e, item)
                        try s.save(e, span: .thisEvent, commit: false)
                        try Self.settle(e, item.key, s)
                        updated += 1
                    } else {
                        let e = EKEvent(eventStore: s)
                        e.calendar = esme
                        try Self.write(e, item)
                        try s.save(e, span: .thisEvent, commit: false)
                        try Self.settle(e, item.key, s)
                        created += 1
                    }
                }
                // Only meetings she deleted, and a second copy of one (never anything else).
                for e in extra + have.filter({ remove.contains($0.key) }).map(\.value) {
                    try s.remove(e, span: .thisEvent, commit: false)
                    removed += 1
                }
                try s.commit()
            } catch {
                s.reset()
                Self.answer(reply, ["error": "save"])
                return
            }
            Self.answer(reply, ["ok": true, "created": created, "updated": updated, "removed": removed, "skipped": skipped, "edited": edited])
        }
    }

    private static func write(_ e: EKEvent, _ item: PushItem) throws {
        e.title = item.title
        e.isAllDay = item.allDay
        e.timeZone = item.allDay ? nil : item.zone
        e.startDate = item.start
        e.endDate = item.end
        e.location = item.place
        e.notes = item.link
        e.url = keyURL(item.key)
        e.alarms = nil // Due does the reminding: she is never told twice
    }

    /// Her change, in the meeting's own zone: { key, title, date, start, end, place }.
    private static func edit(of e: EKEvent, key: String, zone: TimeZone) -> [String: Any] {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = zone
        let s = cal.dateComponents([.year, .month, .day, .hour, .minute], from: e.startDate)
        let en = cal.dateComponents([.year, .month, .day, .hour, .minute], from: e.endDate)
        var o: [String: Any] = [
            "key": key, "title": String((e.title ?? "").prefix(500)),
            "date": String(format: "%04d-%02d-%02d", s.year ?? 0, s.month ?? 0, s.day ?? 0),
            "start": String(format: "%02d:%02d", s.hour ?? 0, s.minute ?? 0),
        ]
        if e.isAllDay {
            o["allDay"] = true
        } else if en.year == s.year && en.month == s.month && en.day == s.day {
            if e.endDate > e.startDate { o["end"] = String(format: "%02d:%02d", en.hour ?? 0, en.minute ?? 0) }
        } else if e.endDate > e.startDate {
            o["endNextDay"] = true // the meeting keeps 23:59 (the page clamps it)
        }
        if let l = e.location?.trimmingCharacters(in: .whitespacesAndNewlines), !l.isEmpty { o["place"] = String(l.prefix(500)) }
        return o
    }

    /// Calendar on a day: AppleScript (macOS asks her once to let Esmeworld steer Calendar), else
    /// Calendar opened as it is. Never waits.
    private func openCalendar(_ body: [String: Any], _ reply: @escaping @MainActor (Any?, String?) -> Void) {
        guard let day = Self.day(body["date"]), let y = day.year, let m = day.month, let d = day.day else {
            reply(["error": "input"], nil)
            return
        }
        if isSelfTest {
            reply(["ok": true, "selfTest": true], nil)
            return
        }
        let script = """
        on run argv
          set d to current date
          set day of d to 1
          set year of d to (item 1 of argv as integer)
          set month of d to (item 2 of argv as integer)
          set day of d to (item 3 of argv as integer)
          set hours of d to 9
          set minutes of d to 0
          set seconds of d to 0
          tell application "Calendar"
            activate
            switch view to day view
            view calendar at d
          end tell
        end run
        """
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        p.arguments = ["-e", script, String(y), String(m), String(d)]
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        p.terminationHandler = { proc in
            guard proc.terminationStatus != 0 else { return }
            DispatchQueue.main.async {
                NSWorkspace.shared.openApplication(at: URL(fileURLWithPath: "/System/Applications/Calendar.app"),
                                                   configuration: NSWorkspace.OpenConfiguration(), completionHandler: nil)
            }
        }
        do {
            try p.run()
            reply(["ok": true], nil)
        } catch {
            NSWorkspace.shared.openApplication(at: URL(fileURLWithPath: "/System/Applications/Calendar.app"),
                                               configuration: NSWorkspace.OpenConfiguration(), completionHandler: nil)
            reply(["ok": true, "plain": true], nil)
        }
    }
}

final class RemindersBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let name = "esmeworldReminders"
    /// Apple keeps at most 64 pending requests per app; the web app sends at most 60, which
    /// leaves room for the self-test's 2 probe requests.
    static let maxRequests = 60
    /// Every Esmeworld reminder's identifier starts with this; the self-test's never match hers.
    static var prefix: String { isSelfTest ? "esmeworld-selftest." : "esmeworld.reminder." }

    private let center = UNUserNotificationCenter.current()
    /// Schedules (and the self-test's cleanups) run one at a time, in the order they arrived.
    private var queue: [(@escaping () -> Void) -> Void] = []
    private var busy = false

    static func statusName(_ s: UNAuthorizationStatus) -> String {
        switch s {
        case .authorized, .provisional: return "authorized"
        case .denied: return "denied"
        case .notDetermined: return "not-determined"
        default: return "denied"
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void)
    {
        // Only the app's own page may schedule.
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == kScheme, origin.host == kHost,
              let body = message.body as? [String: Any], let action = body["action"] as? String
        else {
            replyHandler(nil, "not allowed")
            return
        }
        switch action {
        case "status":
            status { replyHandler(["status": $0], nil) }
        case "requestPermission":
            requestPermission { replyHandler(["status": $0], nil) }
        case "schedule":
            // A missing or malformed list is refused: it never empties her pending reminders.
            guard let raw = body["reminders"] as? [Any] else {
                replyHandler(nil, "reminders must be a list")
                return
            }
            if isSelfTest && body["selfTestProbe"] as? Bool != true {
                // The page's own scheduler during a self-test: never scheduled.
                status { replyHandler(["status": $0, "scheduled": 0, "pending": 0, "ignored": true], nil) }
                return
            }
            let list = raw.compactMap { $0 as? [String: Any] }
            let today = body["today"] as? String
            let keep = Set((body["keepToday"] as? [Any] ?? []).compactMap { $0 as? String })
            schedule(list, today: today, keepToday: keep) { status, scheduled, pending in
                replyHandler(["status": status, "scheduled": scheduled, "pending": pending], nil)
            }
        default:
            replyHandler(nil, "unknown action")
        }
    }

    func status(_ done: @escaping @MainActor (String) -> Void) {
        center.getNotificationSettings { s in
            let name = Self.statusName(s.authorizationStatus)
            DispatchQueue.main.async { MainActor.assumeIsolated { done(name) } }
        }
    }

    /// macOS shows its own prompt only while the answer is "not determined". The self-test
    /// never asks (it must not put a prompt on her screen): it only reports the status.
    func requestPermission(_ done: @escaping @MainActor (String) -> Void) {
        if isSelfTest { status(done); return }
        center.requestAuthorization(options: [.alert, .sound]) { [weak self] _, _ in
            DispatchQueue.main.async {
                MainActor.assumeIsolated {
                    guard let self else { return }
                    self.status(done)
                }
            }
        }
    }

    /// "YYYY-MM-DDTHH:MM" (local wall-clock time, Gregorian whatever her calendar setting) as
    /// calendar components, or nil: a real date, this year or next, nothing more or less.
    static func components(_ at: String, now: Date = Date()) -> DateComponents? {
        let gregorian = Calendar(identifier: .gregorian)
        guard at.count == 16, at.range(of: #"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$"#, options: .regularExpression) != nil else { return nil }
        let parts = at.split(whereSeparator: { $0 == "-" || $0 == "T" || $0 == ":" }).compactMap { Int($0) }
        let thisYear = gregorian.component(.year, from: now)
        guard parts.count == 5, (thisYear...thisYear + 1).contains(parts[0]), (1...12).contains(parts[1]),
              (0...23).contains(parts[3]), (0...59).contains(parts[4]) else { return nil }
        var c = DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: parts[3], minute: parts[4])
        // The day must exist in that month (no 30 February).
        guard let firstOfMonth = gregorian.date(from: DateComponents(year: parts[0], month: parts[1], day: 1)),
              let days = gregorian.range(of: .day, in: .month, for: firstOfMonth), days.contains(parts[2]) else { return nil }
        c.calendar = gregorian
        return c
    }

    /// An app route ("/today"), never another site.
    static func isAppPath(_ p: String) -> Bool {
        p.hasPrefix("/") && !p.hasPrefix("//") && !p.contains("\\") && p.count < 512
    }

    /// The app-day in an id ("checkin:2026-11-04", "session:2026-11-04:<item>").
    static func appDay(ofID id: String) -> String? {
        let parts = id.split(separator: ":", omittingEmptySubsequences: false)
        return parts.count >= 2 ? String(parts[1]) : nil
    }

    /// Replaces every pending Esmeworld reminder with `list`. Nothing is added unless she has
    /// allowed notifications. `pending` is how many of ours the system then holds
    /// (getPendingNotificationRequests).
    func schedule(_ list: [[String: Any]], today: String?, keepToday: Set<String>,
                  _ done: @escaping @MainActor (String, Int, Int) -> Void)
    {
        let requests: [UNNotificationRequest] = list.prefix(Self.maxRequests).compactMap { r in
            guard let id = r["id"] as? String, !id.isEmpty, id.count < 200,
                  let at = r["at"] as? String, let when = Self.components(at),
                  let title = r["title"] as? String, let text = r["body"] as? String,
                  let path = r["path"] as? String, Self.isAppPath(path) else { return nil }
            let content = UNMutableNotificationContent()
            content.title = String(title.prefix(200))
            content.body = String(text.prefix(400))
            content.sound = .default
            content.userInfo = ["path": path]
            let trigger = UNCalendarNotificationTrigger(dateMatching: when, repeats: false)
            return UNNotificationRequest(identifier: Self.prefix + id, content: content, trigger: trigger)
        }
        enqueue { [center] finished in
            center.getNotificationSettings { s in
                let status = Self.statusName(s.authorizationStatus)
                let allowed = s.authorizationStatus == .authorized || s.authorizationStatus == .provisional
                center.getPendingNotificationRequests { pending in
                    let ours = pending.map(\.identifier).filter { $0.hasPrefix(Self.prefix) }
                    if !allowed {
                        // Not allowed (yet): leave nothing of ours waiting.
                        center.removePendingNotificationRequests(withIdentifiers: ours)
                        DispatchQueue.main.async { MainActor.assumeIsolated { done(status, 0, 0); finished() } }
                        return
                    }
                    if let today {
                        // Today's reminders already shown whose thing is now done leave Notification Center.
                        center.getDeliveredNotifications { delivered in
                            let gone = delivered.map(\.request.identifier).filter { full in
                                guard full.hasPrefix(Self.prefix) else { return false }
                                let id = String(full.dropFirst(Self.prefix.count))
                                return Self.appDay(ofID: id) == today && !keepToday.contains(id)
                            }
                            if !gone.isEmpty { center.removeDeliveredNotifications(withIdentifiers: gone) }
                        }
                    }
                    center.removePendingNotificationRequests(withIdentifiers: ours)
                    let group = DispatchGroup()
                    let lock = NSLock()
                    var added = 0
                    for req in requests {
                        group.enter()
                        center.add(req) { error in
                            if error == nil { lock.lock(); added += 1; lock.unlock() }
                            group.leave()
                        }
                    }
                    group.notify(queue: .global()) {
                        center.getPendingNotificationRequests { after in
                            let count = after.filter { $0.identifier.hasPrefix(Self.prefix) }.count
                            DispatchQueue.main.async { MainActor.assumeIsolated { done(status, added, count); finished() } }
                        }
                    }
                }
            }
        }
    }

    /// Self-test only: removes the self-test's own pending reminders (never hers), in turn
    /// after any schedule still running; then reports how many of its own are left.
    func removeSelfTestReminders(_ done: @escaping @MainActor (Int) -> Void) {
        precondition(isSelfTest)
        enqueue { [center] finished in
            center.getPendingNotificationRequests { pending in
                center.removePendingNotificationRequests(
                    withIdentifiers: pending.map(\.identifier).filter { $0.hasPrefix(Self.prefix) })
                center.getPendingNotificationRequests { after in
                    let left = after.filter { $0.identifier.hasPrefix(Self.prefix) }.count
                    DispatchQueue.main.async { MainActor.assumeIsolated { done(left); finished() } }
                }
            }
        }
    }

    private func enqueue(_ job: @escaping (@escaping () -> Void) -> Void) {
        queue.append(job)
        runNext()
    }

    private func runNext() {
        guard !busy, !queue.isEmpty else { return }
        busy = true
        let job = queue.removeFirst()
        job { [weak self] in
            self?.busy = false
            self?.runNext()
        }
    }
}

// MARK: - New versions under a running app (bug #39)

/// mac/build.sh --install swaps a whole new bundle in under a running Esmeworld. Its files
/// then sit at the same path, so the running app keeps old code in memory but would serve
/// NEW files to its old page. The build writes two ids into Info.plist: a hash of the web
/// files (EsmeworldWebBuild) and of the compiled app (EsmeworldShellBuild). The app compares
/// the ids on disk with the ones it is running: a new web build means "save, then reload the
/// page"; a new app build means "save, then quit and reopen". Never mid-typing: see
/// AppDelegate.checkForNewVersion.
// MARK: - Claude panel (the Coach inside Esmeworld, 15 Dec 2026)

/// Her claude.ai Reel Lab page (the Coach, Generate ideas) in a panel beside the app, inside the
/// window (Esme, 15 Dec 2026: "we don't want to be taken out of the app"). The page asks for it with
/// window.webkit.messageHandlers.esmeworldOpenPanel.postMessage({ url }) → Promise ({ opened: true }
/// or a refusal). Only https://claude.ai/… is ever opened: exactly that host, no other.
///
/// The panel is a SEPARATE web view: its own persistent website data store (she signs in to
/// claude.ai once and stays signed in; nothing of hers is shared with the app's store, and nothing
/// of claude.ai's reaches the app), no message handlers, no injected scripts, no esmeworld:// scheme
/// handler. The app's own navigation rules are untouched (other links still go to her browser).
/// Needs macOS 14 (WKWebsiteDataStore(forIdentifier:)); before that the bridge is not added and the
/// page opens claude.ai in her browser as before.
@MainActor
final class ClaudePanel: NSObject, WKNavigationDelegate, WKUIDelegate {
    /// Her panel's store. Fixed, so the sign-in survives relaunches. Never the app's store.
    static let storeID = UUID(uuidString: "C1A0DE00-5E55-4000-8000-00000000C1A0")!
    /// The self-test's panel store (never hers).
    static let selfTestStoreID = UUID(uuidString: "C1A0DE00-5E1F-4000-8000-00000000E5E1")!

    /// The only pages the page may ask for: https, host exactly claude.ai, no user, password or port.
    nonisolated static func isAllowedURL(_ url: URL?) -> Bool {
        guard let url, url.scheme?.lowercased() == "https", url.host?.lowercased() == "claude.ai",
              url.user == nil, url.password == nil, url.port == nil || url.port == 443
        else { return false }
        return true
    }

    /// Hosts the panel's own top-level pages may be on (claude.ai and its sign-in pages).
    nonisolated static func isPanelHost(_ host: String?) -> Bool {
        guard let h = host?.lowercased() else { return false }
        if h == "claude.ai" || h.hasSuffix(".claude.ai") || h == "anthropic.com" || h.hasSuffix(".anthropic.com") { return true }
        return ["accounts.google.com", "appleid.apple.com"].contains(h)
    }

    enum Choice: Equatable { case allow, cancel, openOutside }

    /// Where a navigation INSIDE the panel goes: claude.ai (and its sign-in pages) load in the panel;
    /// a subframe's https load stays in its frame (claude.ai's own frames, a sign-in check); any other
    /// https page she taps, or is sent to, opens in her browser; anything else is never loaded. The
    /// app's own esmeworld:// pages never load here.
    nonisolated static func navigationChoice(url: URL?, isMainFrame: Bool, linkActivated: Bool) -> Choice {
        guard let url, let scheme = url.scheme?.lowercased() else { return .cancel }
        switch scheme {
        case "about", "blob", "data": return .allow
        case "https":
            if isPanelHost(url.host) { return .allow }
            if isMainFrame || linkActivated { return .openOutside }
            return .allow
        case "mailto": return .openOutside
        default: return .cancel
        }
    }

    weak var split: NSSplitView?
    private(set) var view: NSView?
    private(set) var webView: WKWebView?
    /// What the page last asked for (the self-test checks it; it never loads claude.ai).
    private(set) var requested: URL?
    private var store: WKWebsiteDataStore?

    var isOpen: Bool { view?.superview != nil }

    private func dataStore() -> WKWebsiteDataStore? {
        if let store { return store }
        guard #available(macOS 14.0, *) else { return nil }
        let s = WKWebsiteDataStore(forIdentifier: isSelfTest ? Self.selfTestStoreID : Self.storeID)
        store = s
        return s
    }

    /// Opens (or brings to) the given claude.ai page. False when it isn't allowed.
    @discardableResult
    func open(_ url: URL) -> Bool {
        guard Self.isAllowedURL(url), let split, let store = dataStore() else { return false }
        requested = url
        if view == nil { build(store: store) }
        guard let view, let webView else { return false }
        if view.superview == nil {
            split.addArrangedSubview(view)
            split.setHoldingPriority(NSLayoutConstraint.Priority(260), forSubviewAt: 1)
            split.setHoldingPriority(NSLayoutConstraint.Priority(250), forSubviewAt: 0)
            split.layoutSubtreeIfNeeded()
            let total = split.bounds.width
            let width = total < 800 ? total * 0.6 : max(400, min(600, total * 0.42))
            split.setPosition(total - width, ofDividerAt: 0)
        }
        if isSelfTest {
            // Never claude.ai in a self-test: a local page stands in.
            webView.loadHTMLString("<!doctype html><title>Pretend panel</title><p>Pretend panel</p>", baseURL: nil)
        } else if webView.url != url {
            webView.load(URLRequest(url: url))
        }
        return true
    }

    /// Close: the panel goes; its sign-in stays in its own store.
    @objc func close(_ sender: Any?) {
        view?.removeFromSuperview()
        webView?.stopLoading()
        webView = nil
        view = nil
        split?.adjustSubviews()
    }

    private func build(store: WKWebsiteDataStore) {
        // A fresh configuration: its own store, a fresh content controller (no handlers, no
        // scripts), no esmeworld:// handler.
        let config = WKWebViewConfiguration()
        config.websiteDataStore = store
        config.userContentController = WKUserContentController()
        let web = WKWebView(frame: NSRect(x: 0, y: 0, width: 420, height: 600), configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        web.translatesAutoresizingMaskIntoConstraints = false

        let title = NSTextField(labelWithString: "Claude") // placeholder wording
        let back = NSButton(title: "Back", target: self, action: #selector(goBack(_:)))
        let closeButton = NSButton(title: "Close", target: self, action: #selector(close(_:)))
        closeButton.identifier = NSUserInterfaceItemIdentifier("claude-panel-close")
        closeButton.keyEquivalent = "\u{1b}"
        let bar = NSStackView(views: [title, NSView(), back, closeButton])
        bar.orientation = .horizontal
        bar.edgeInsets = NSEdgeInsets(top: 6, left: 10, bottom: 6, right: 10)
        bar.translatesAutoresizingMaskIntoConstraints = false

        let box = NSView(frame: NSRect(x: 0, y: 0, width: 420, height: 600))
        box.addSubview(bar)
        box.addSubview(web)
        NSLayoutConstraint.activate([
            bar.topAnchor.constraint(equalTo: box.topAnchor),
            bar.leadingAnchor.constraint(equalTo: box.leadingAnchor),
            bar.trailingAnchor.constraint(equalTo: box.trailingAnchor),
            web.topAnchor.constraint(equalTo: bar.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: box.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: box.trailingAnchor),
            web.bottomAnchor.constraint(equalTo: box.bottomAnchor),
            box.widthAnchor.constraint(greaterThanOrEqualToConstant: 280),
        ])
        view = box
        webView = web
    }

    @objc func goBack(_ sender: Any?) { if webView?.canGoBack == true { webView?.goBack() } }

    // Its own navigation rules (never the app's).
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void)
    {
        if navigationAction.shouldPerformDownload { decisionHandler(.cancel); return }
        switch Self.navigationChoice(url: navigationAction.request.url,
                                     isMainFrame: navigationAction.targetFrame?.isMainFrame ?? true,
                                     linkActivated: navigationAction.navigationType == .linkActivated) {
        case .allow: decisionHandler(.allow)
        case .cancel: decisionHandler(.cancel)
        case .openOutside:
            if !isSelfTest, let url = navigationAction.request.url { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel)
        }
    }

    // A new window (target=_blank, window.open): claude.ai's own pages in the panel, others in her browser.
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView?
    {
        if let url = navigationAction.request.url {
            switch Self.navigationChoice(url: url, isMainFrame: true, linkActivated: true) {
            case .allow: if url.scheme?.lowercased() == "https" { webView.load(URLRequest(url: url)) }
            case .openOutside: if !isSelfTest { NSWorkspace.shared.open(url) }
            case .cancel: break
            }
        }
        return nil
    }

    // Attachments she adds in claude.ai.
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void)
    {
        if isSelfTest { completionHandler(nil); return }
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = false
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.begin { response in completionHandler(response == .OK ? panel.urls : nil) }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void)
    {
        if isSelfTest { completionHandler(false); return }
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { webView.reload() }
}

/// The page's way to ask for the Claude panel: { url } → { opened: true }, or refused. Only the
/// app's own page (main frame, esmeworld://app) may ask, and only for an https://claude.ai/ page.
final class ClaudePanelBridge: NSObject, WKScriptMessageHandlerWithReply {
    static let name = "esmeworldOpenPanel"
    let panel: ClaudePanel
    init(panel: ClaudePanel) { self.panel = panel }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor (Any?, String?) -> Void)
    {
        let origin = message.frameInfo.securityOrigin
        guard message.frameInfo.isMainFrame, origin.protocol == kScheme, origin.host == kHost,
              let body = message.body as? [String: Any], let text = body["url"] as? String, text.count <= 2000,
              let url = URL(string: text), ClaudePanel.isAllowedURL(url)
        else {
            replyHandler(nil, "not allowed")
            return
        }
        MainActor.assumeIsolated {
            if panel.open(url) { replyHandler(["opened": true], nil) } else { replyHandler(nil, "not available") }
        }
    }
}

struct BuildID: Equatable {
    let web: String
    let shell: String
}

enum AppVersion {
    static let webKey = "EsmeworldWebBuild"
    static let shellKey = "EsmeworldShellBuild"
    /// Posted by mac/build.sh --install (object: the installed bundle's path) so a running
    /// app looks at once instead of at its next check.
    static let installedNotification = Notification.Name("world.esme.esmeworld.newVersionInstalled")
    /// How often a running app looks at the bundle on disk anyway.
    static let checkInterval: TimeInterval = 120
    /// While a new version waits (she is typing), how soon to look again.
    static let retryInterval: TimeInterval = 10
    /// In front, the page reloads only after this long with nothing typed (ms).
    static let idleBeforeReloadMs = 30_000

    /// The bundle's Info.plist on disk now (after a swap: the new one). The self-test points
    /// this at a copy it can change.
    static var infoPlistURL = Bundle.main.bundleURL.appendingPathComponent("Contents/Info.plist")

    static func ids(_ info: [String: Any]?) -> BuildID? {
        guard let web = info?[webKey] as? String, let shell = info?[shellKey] as? String,
              !web.isEmpty, !shell.isEmpty else { return nil }
        return BuildID(web: web, shell: shell)
    }

    /// What this process is running (read once at launch, before any install can swap it).
    static let launched: BuildID? = ids(Bundle.main.infoDictionary)

    static func onDisk() -> BuildID? {
        ids(NSDictionary(contentsOf: infoPlistURL) as? [String: Any])
    }

    enum Action: String { case none, reload, relaunch }

    /// Unknown ids (an old build without them, an unreadable file mid-swap) never act.
    static func decide(launched: BuildID?, page: String?, disk: BuildID?) -> Action {
        guard let launched, let disk else { return .none }
        if disk.shell != launched.shell { return .relaunch }
        if disk.web != (page ?? launched.web) { return .reload }
        return .none
    }

    /// What the running app is on, for mac/build.sh to report. The self-test has its own file.
    static var statusURL: URL {
        WebCryptoMasterKey.directory.appendingPathComponent(isSelfTest ? "running-build-selftest.json" : "running-build.json")
    }

    /// state: "current" (on the version on disk) or "waiting" (a new one is on disk and is
    /// taken as soon as she stops typing). Best effort: a failure here changes nothing else.
    static func writeStatus(state: String, reason: String = "", page: String?, disk: BuildID?) {
        let status: [String: Any] = [
            "pid": Int(ProcessInfo.processInfo.processIdentifier),
            "web": page ?? "",
            "shell": launched?.shell ?? "",
            "diskWeb": disk?.web ?? "",
            "diskShell": disk?.shell ?? "",
            "state": state,
            "reason": reason,
            "at": ISO8601DateFormatter().string(from: Date()),
        ]
        guard let data = try? JSONSerialization.data(withJSONObject: status, options: [.sortedKeys]) else { return }
        try? FileManager.default.createDirectory(at: WebCryptoMasterKey.directory, withIntermediateDirectories: true,
                                                 attributes: [.posixPermissions: 0o700])
        try? data.write(to: statusURL, options: .atomic)
    }
}

// MARK: - App

final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate,
    WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, UNUserNotificationCenterDelegate
{
    var window: NSWindow!
    var webView: WKWebView!
    let console = ConsoleBridge()
    let reminders = RemindersBridge()
    let deviceOwner = DeviceOwnerBridge()
    let files = FilesBridge()
    let calendarBridge = CalendarBridge()
    let reelLab = ReelLabBridge()
    /// The Coach's claude.ai page, in a panel inside the window (ClaudePanel; its own web view and store).
    let claudePanel = ClaudePanel()
    /// A reminder clicked before the window existed (the click launched the app): opened first.
    private var launchPath: String?

    /// The WebCrypto master key handed to WebKit (see WebCryptoMasterKey). nil only
    /// if the key file could not be read or made.
    private var masterKey: Data?
    /// How often WebKit asked for it, per SPI variant (the self-test checks this).
    private var masterKeyCallsSync = 0
    private var masterKeyCallsAsync = 0

    // Self-test plumbing.
    private var loadWaiter: CheckedContinuation<Void, Error>?
    private var downloadWaiter: CheckedContinuation<URL, Error>?
    private var selfTestDownloadDir: URL?
    private var downloadDestinations: [ObjectIdentifier: URL] = [:]

    // New versions (see AppVersion).
    /// The web build the page in the window was loaded from (set when a load commits).
    private(set) var pageWebBuild: String?
    private var versionTimer: Timer?
    private var versionRetry: DispatchWorkItem?
    private var versionCheckRunning = false
    /// Set once the page has been flushed for quitting (relaunch or ⌘Q), so it is done once.
    private var flushedForQuit = false
    /// Self-test only: behave as if the window were in front (the self-test app never is).
    var selfTestPretendInFront = false
    private var selfTestCommits = 0
    static let relaunchPathKey = "EsmeworldRelaunchPath"
    static let relaunchInBackgroundKey = "EsmeworldRelaunchInBackground"

    func applicationWillFinishLaunching(_ notification: Notification) {
        // Before launch finishes, so a reminder click that launched the app reaches us. Never in
        // the self-test: a click on one of her reminders must not go to its hidden window.
        if !isSelfTest { UNUserNotificationCenter.current().delegate = self }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSWindow.allowsAutomaticWindowTabbing = false
        NSApp.mainMenu = buildMainMenu()

        if isSelfTest {
            // Headless-ish: no Dock icon, window never shown, no saved frame touched.
            NSApp.setActivationPolicy(.accessory)
            Task { @MainActor in
                // Watchdog: never hang the build.
                DispatchQueue.main.asyncAfter(deadline: .now() + 75) {
                    say("FAIL watchdog timeout")
                    exit(1)
                }
                guard let store = await self.selfTestDataStore() else {
                    say("FAILED")
                    exit(1)
                }
                if isSelfTestReset { WebCryptoMasterKey.deleteSelfTestKey() }
                self.loadMasterKey()
                guard self.masterKey != nil else {
                    say("FAILED")
                    exit(1)
                }
                self.setUpWindow(dataStore: store)
                self.startWatchingForNewVersions()
                await self.runSelfTest()
            }
            return
        }

        // The default, persistent store: this is where her tasks live. Never use
        // .nonPersistent() here, and never change it.
        loadMasterKey()
        setUpWindow(dataStore: WKWebsiteDataStore.default())

        // Reopened by itself onto a new version (relaunchOntoNewVersion): back to the same
        // page, and left behind her other windows if she was in another app.
        let defaults = UserDefaults.standard
        let relaunchPath = defaults.string(forKey: Self.relaunchPathKey)
        let relaunchedInBackground = defaults.bool(forKey: Self.relaunchInBackgroundKey)
        defaults.removeObject(forKey: Self.relaunchPathKey)
        defaults.removeObject(forKey: Self.relaunchInBackgroundKey)
        if launchPath == nil { launchPath = relaunchPath }

        // Restores the saved size and position if there is one.
        window.setFrameAutosaveName("EsmeworldMainWindow")
        if relaunchedInBackground && launchPath == relaunchPath {
            window.orderBack(nil)
        } else {
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        }
        webView.load(URLRequest(url: launchPath.flatMap(Self.appURL) ?? kStartURL))
        launchPath = nil
        startWatchingForNewVersions()
    }

    // MARK: New versions (bug #39; see AppVersion)

    /// Looks when she comes back to the app, when she leaves it, every few minutes, and when
    /// mac/build.sh --install says it has just installed one.
    func startWatchingForNewVersions() {
        DistributedNotificationCenter.default().addObserver(
            self, selector: #selector(newVersionInstalled(_:)), name: AppVersion.installedNotification,
            object: nil, suspensionBehavior: .deliverImmediately)
        if !isSelfTest {
            versionTimer = Timer.scheduledTimer(withTimeInterval: AppVersion.checkInterval, repeats: true) { [weak self] _ in
                MainActor.assumeIsolated { self?.checkForNewVersion("timer") }
            }
        }
    }

    @objc func newVersionInstalled(_ note: Notification) {
        // Only an install of this very bundle (the self-test's build is elsewhere).
        guard let path = note.object as? String,
              URL(fileURLWithPath: path).standardizedFileURL.resolvingSymlinksInPath().path
                == Bundle.main.bundleURL.standardizedFileURL.resolvingSymlinksInPath().path
        else { return }
        MainActor.assumeIsolated { checkForNewVersion("installed") }
    }

    func applicationDidBecomeActive(_ notification: Notification) {
        if !isSelfTest { checkForNewVersion("active") }
    }

    func applicationDidResignActive(_ notification: Notification) {
        // She has gone to another app: nothing can be typed here, the safest moment.
        if !isSelfTest { checkForNewVersion("inactive") }
    }

    func windowDidMiniaturize(_ notification: Notification) {
        if !isSelfTest { checkForNewVersion("minimized") }
    }

    /// Nothing can be typed into the window: another app is in front, or it is hidden or minimized.
    private var windowIsBehind: Bool {
        if isSelfTest { return !selfTestPretendInFront }
        return !NSApp.isActive || NSApp.isHidden || !window.isVisible || window.isMiniaturized
    }

    /// If the bundle on disk is newer than what is running: save the page (the same saves as
    /// switching away), then reload it from the new files, or quit and reopen for a new app
    /// build. In front, only after 30 s with nothing typed; otherwise it tries again shortly.
    @MainActor
    func checkForNewVersion(_ why: String) {
        guard webView != nil, !versionCheckRunning, !flushedForQuit else { return }
        let disk = AppVersion.onDisk()
        let action = AppVersion.decide(launched: AppVersion.launched, page: pageWebBuild, disk: disk)
        if isSelfTest { say("version.check why=\(why) action=\(action.rawValue)") }
        guard action != .none else {
            versionRetry?.cancel()
            versionRetry = nil
            return
        }
        versionCheckRunning = true
        let behind = windowIsBehind
        prepareForReload(minIdleMs: behind ? 0 : AppVersion.idleBeforeReloadMs, pageMayBeOld: behind) { [weak self] ready, reason in
            guard let self else { return }
            self.versionCheckRunning = false
            if isSelfTest { say("version.prepare ready=\(ready) reason=\(reason)") }
            guard ready else {
                AppVersion.writeStatus(state: "waiting", reason: reason, page: self.pageWebBuild, disk: disk)
                self.scheduleVersionRetry()
                return
            }
            self.versionRetry?.cancel()
            self.versionRetry = nil
            switch action {
            case .reload: self.reloadOntoNewVersion()
            case .relaunch: self.relaunchOntoNewVersion(inBackground: behind)
            case .none: break
            }
        }
    }

    private func scheduleVersionRetry() {
        versionRetry?.cancel()
        let work = DispatchWorkItem { [weak self] in
            MainActor.assumeIsolated { self?.checkForNewVersion("retry") }
        }
        versionRetry = work
        DispatchQueue.main.asyncAfter(deadline: .now() + AppVersion.retryInterval, execute: work)
    }

    /// Asks the page to save everything and say when it has landed (window.esmeworldPrepareReload,
    /// hub/src/native/appUpdate.ts). A page from before that hook gets the "page hidden" event its
    /// saves listen for, then a moment for them to land; that is only done when nothing can be
    /// typed (`pageMayBeOld`), since such a page can't tell whether she is typing.
    private func prepareForReload(minIdleMs: Int, pageMayBeOld: Bool, done: @escaping @MainActor (Bool, String) -> Void) {
        guard webView.url != nil else { done(true, ""); return } // an error page: nothing to save
        var answered = false
        let answer: @MainActor (Bool, String) -> Void = { ready, reason in
            if answered { return }
            answered = true
            done(ready, reason)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { answer(false, "no answer from the page") }
        webView.callAsyncJavaScript("""
            const prepare = window.esmeworldPrepareReload;
            if (typeof prepare === "function") return JSON.stringify(await prepare(minIdleMs));
            if (!pageMayBeOld) return JSON.stringify({ ready: false, reason: "old page; waiting until the window is behind" });
            Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
            try { document.dispatchEvent(new Event("visibilitychange")); } finally { delete document.visibilityState; }
            await new Promise((r) => setTimeout(r, 2000));
            return JSON.stringify({ ready: true, reason: "" });
            """, arguments: ["minIdleMs": minIdleMs, "pageMayBeOld": pageMayBeOld], in: nil, in: .page
        ) { result in
            guard case .success(let raw) = result, let text = raw as? String, let data = text.data(using: .utf8),
                  let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            else { answer(false, "the page did not answer"); return }
            answer(obj["ready"] as? Bool == true, obj["reason"] as? String ?? "")
        }
    }

    private func reloadOntoNewVersion() {
        if isSelfTest { say("version.reload") }
        // From the files on disk, not from any cache; the same page she was on.
        if webView.url == nil { webView.load(URLRequest(url: kStartURL)) } else { webView.reloadFromOrigin() }
    }

    /// The app itself changed: a small shell waits for this process to end, then opens the
    /// installed app again (in the background if she was elsewhere), on the same page.
    private func relaunchOntoNewVersion(inBackground: Bool) {
        if isSelfTest { return } // never: the self-test only checks the decision
        let path = webView.url.flatMap { $0.scheme == kScheme ? $0.path : nil } ?? "/"
        UserDefaults.standard.set(path, forKey: Self.relaunchPathKey)
        UserDefaults.standard.set(inBackground, forKey: Self.relaunchInBackgroundKey)
        let reopen = Process()
        reopen.executableURL = URL(fileURLWithPath: "/bin/sh")
        reopen.arguments = ["-c", "while kill -0 \"$1\" 2>/dev/null; do sleep 0.2; done; exec /usr/bin/open \(inBackground ? "-g " : "")\"$2\"",
                            "esmeworld-relaunch", String(ProcessInfo.processInfo.processIdentifier), Bundle.main.bundlePath]
        do {
            try reopen.run()
        } catch {
            UserDefaults.standard.removeObject(forKey: Self.relaunchPathKey)
            UserDefaults.standard.removeObject(forKey: Self.relaunchInBackgroundKey)
            FileHandle.standardError.write(Data("Esmeworld: can't reopen itself: \(error.localizedDescription)\n".utf8))
            return
        }
        flushedForQuit = true // just saved by prepareForReload
        NSApp.terminate(nil)
    }

    /// Quitting (⌘Q, the Quit menu, a relaunch, or closing the window): the page saves first.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard !isSelfTest, !flushedForQuit, let webView, webView.url != nil else { return .terminateNow }
        flushedForQuit = true
        var answered = false
        let finish = {
            if answered { return }
            answered = true
            NSApp.reply(toApplicationShouldTerminate: true)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { finish() }
        webView.callAsyncJavaScript(
            "const f = window.esmeworldFlush; if (typeof f === 'function') await f(); return true;",
            arguments: [:], in: nil, in: .page
        ) { _ in finish() }
        return .terminateLater
    }

    /// esmeworld://app<path> for an app path ("/today"), or nil.
    static func appURL(_ path: String) -> URL? {
        RemindersBridge.isAppPath(path) ? URL(string: "\(kScheme)://\(kHost)\(path)") : nil
    }

    /// Self-test only: a separate persistent store, so the self-test never shares
    /// IndexedDB, Web Locks or anything else with her real store (which a running
    /// Esmeworld holds open). With ESMEWORLD_SELFTEST_RESET=1 that store, and only
    /// that store, is deleted first.
    @MainActor
    private func selfTestDataStore() async -> WKWebsiteDataStore? {
        guard #available(macOS 14.0, *) else {
            say("FAIL self-test needs macOS 14 or later (WKWebsiteDataStore(forIdentifier:))")
            return nil
        }
        say("store=selftest \(kSelfTestStoreID.uuidString)")
        if isSelfTestReset {
            // WebKit crashes (null RunLoop in removeDataStoreWithIdentifierImpl) when
            // this is the process's first WebKit call; creating any WebKit object first
            // avoids it.
            _ = WKWebViewConfiguration()
            do {
                try await WKWebsiteDataStore.remove(forIdentifier: kSelfTestStoreID)
                say("store.reset=ok")
            } catch {
                // Normal on the very first run, when the store does not exist yet.
                say("store.reset=\(error.localizedDescription)")
            }
        }
        return WKWebsiteDataStore(forIdentifier: kSelfTestStoreID)
    }

    /// Must run before the web view exists, so WebKit's first request finds the key.
    private func loadMasterKey() {
        do {
            let (key, origin) = try WebCryptoMasterKey.loadOrCreate()
            masterKey = key
            if isSelfTest { say("masterKey=\(origin.rawValue) file=\(WebCryptoMasterKey.fileURL.lastPathComponent)") }
        } catch {
            // Never the bytes; only what went wrong.
            if isSelfTest {
                say("FAIL masterKey \(error.localizedDescription)")
            } else {
                FileHandle.standardError.write(Data("Esmeworld: WebCrypto master key: \(error.localizedDescription)\n".utf8))
            }
        }
    }

    private func setUpWindow(dataStore: WKWebsiteDataStore) {
        let webRoot = Bundle.main.resourceURL!.appendingPathComponent("web", isDirectory: true)
        let config = WKWebViewConfiguration()
        config.websiteDataStore = dataStore
        let reelLab = self.reelLab
        config.setURLSchemeHandler(WebAppSchemeHandler(root: webRoot, reelLabRoot: { reelLab.rootURL }), forURLScheme: kScheme)
        // No back/forward cache. WebKit keeps a page loaded away from (a reminder's link, a link
        // opened here, the self-test's pages) in that cache with any IndexedDB write it had going
        // suspended, still holding its lock: every later save to that table then waits for ever,
        // and so does the save before a new version's reload ("saving" for ever). There is no Back
        // in this window, so the cache never helps. WebKit SPI `_usesPageCache`, set the same way
        // as developerExtrasEnabled below; the self-test's "left page" check fails without it.
        if config.preferences.responds(to: Selector(("_setUsesPageCache:"))) {
            config.preferences.setValue(false, forKey: "usesPageCache")
        }
        // Reminders: the web app sends its schedule here (RemindersBridge).
        config.userContentController.addScriptMessageHandler(reminders, contentWorld: .page, name: RemindersBridge.name)
        // Pairing codes: Touch ID or the Mac password before one is shown (DeviceOwnerBridge).
        config.userContentController.addScriptMessageHandler(deviceOwner, contentWorld: .page, name: DeviceOwnerBridge.name)
        // "What I did": attach files (copied into her area folders), choose that folder, show one in Finder.
        config.userContentController.addScriptMessageHandler(files, contentWorld: .page, name: FilesBridge.name)
        // Apple Calendar: her events in, the Esmeworld calendar out, Calendar on a day (CalendarBridge).
        config.userContentController.addScriptMessageHandler(calendarBridge, contentWorld: .page, name: CalendarBridge.name)
        // Reel Lab: its folder (status, choose, reset); its files are served by the scheme handler.
        config.userContentController.addScriptMessageHandler(reelLab, contentWorld: .page, name: ReelLabBridge.name)
        // The Claude panel (15 Dec 2026): the page may ask for an https://claude.ai/ page in a panel
        // beside it (ClaudePanel: a separate web view with its own store, no bridges). macOS 14+ only.
        if #available(macOS 14.0, *) {
            config.userContentController.addScriptMessageHandler(
                ClaudePanelBridge(panel: claudePanel), contentWorld: .page, name: ClaudePanelBridge.name)
        }
        if isSelfTest || isDebug {
            config.userContentController.add(console, name: ConsoleBridge.name)
            config.userContentController.addUserScript(
                WKUserScript(source: ConsoleBridge.script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        }

        webView = WKWebView(frame: NSRect(x: 0, y: 0, width: 1100, height: 760), configuration: config)
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = false
        if isDebug {
            if #available(macOS 13.3, *) { webView.isInspectable = true }
            // Enables Inspect Element and Cmd+Option+I inside the window.
            config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        }

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1100, height: 760),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false)
        window.title = kAppName
        window.minSize = NSSize(width: 480, height: 400)
        // The app's page, and beside it (only while open) the Claude panel.
        let split = NSSplitView(frame: NSRect(x: 0, y: 0, width: 1100, height: 760))
        split.isVertical = true
        split.dividerStyle = .thin
        split.addArrangedSubview(webView)
        window.contentView = split
        claudePanel.split = split
        window.delegate = self
        window.isReleasedWhenClosed = false
        window.center()
        files.window = window
        calendarBridge.webView = webView
        reelLab.window = window
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    // MARK: Menus (system standard items only)

    private func buildMainMenu() -> NSMenu {
        let main = NSMenu()

        let appMenu = NSMenu(title: kAppName)
        appMenu.addItem(withTitle: "About \(kAppName)",
                        action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide \(kAppName)", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Quit \(kAppName)", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        main.addItem(submenuItem(appMenu))

        // Without these, text fields get no Cmd+C / Cmd+V.
        let edit = NSMenu(title: "Edit")
        edit.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        let redo = edit.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "z")
        redo.keyEquivalentModifierMask = [.command, .shift]
        edit.addItem(.separator())
        edit.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        edit.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        main.addItem(submenuItem(edit))

        let view = NSMenu(title: "View")
        view.addItem(withTitle: "Reload", action: #selector(reloadPage(_:)), keyEquivalent: "r").target = self
        view.addItem(.separator())
        view.addItem(withTitle: "Actual Size", action: #selector(actualSize(_:)), keyEquivalent: "0").target = self
        view.addItem(withTitle: "Zoom In", action: #selector(zoomIn(_:)), keyEquivalent: "+").target = self
        // Hidden twin so Cmd+= (the unshifted + key) also zooms in, as in Safari.
        let zoomInAlt = view.addItem(withTitle: "Zoom In", action: #selector(zoomIn(_:)), keyEquivalent: "=")
        zoomInAlt.target = self
        zoomInAlt.isHidden = true
        zoomInAlt.allowsKeyEquivalentWhenHidden = true
        view.addItem(withTitle: "Zoom Out", action: #selector(zoomOut(_:)), keyEquivalent: "-").target = self
        main.addItem(submenuItem(view))

        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Zoom", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
        windowMenu.addItem(.separator())
        windowMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        main.addItem(submenuItem(windowMenu))
        NSApp.windowsMenu = windowMenu

        return main
    }

    private func submenuItem(_ menu: NSMenu) -> NSMenuItem {
        let item = NSMenuItem(title: menu.title, action: nil, keyEquivalent: "")
        item.submenu = menu
        return item
    }

    @objc func reloadPage(_ sender: Any?) {
        // A reload of an error page has nothing to reload; go home instead.
        if webView.url == nil { webView.load(URLRequest(url: kStartURL)) } else { webView.reload() }
    }

    // Zoom steps are a behaviour setting (not a visual design choice): 10% per step, 50%..300%.
    @objc func actualSize(_ sender: Any?) { webView.pageZoom = 1.0 }
    @objc func zoomIn(_ sender: Any?) { webView.pageZoom = min(3.0, (webView.pageZoom * 1.1 * 100).rounded() / 100) }
    @objc func zoomOut(_ sender: Any?) { webView.pageZoom = max(0.5, (webView.pageZoom / 1.1 * 100).rounded() / 100) }

    // MARK: Navigation policy

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void)
    {
        if isSelfTest {
            let u = navigationAction.request.url?.absoluteString ?? "nil"
            say("nav \(u.hasPrefix("blob:") ? "blob:…" : u) shouldPerformDownload=\(navigationAction.shouldPerformDownload)")
        }
        if navigationAction.shouldPerformDownload {
            decisionHandler(.download)
            return
        }
        let choice = AppDelegate.navigationChoice(
            url: navigationAction.request.url,
            isMainFrame: navigationAction.targetFrame?.isMainFrame ?? true,
            linkActivated: navigationAction.navigationType == .linkActivated)
        switch choice {
        case .allow:
            decisionHandler(.allow)
        case .cancel:
            decisionHandler(.cancel)
        case .openOutside:
            if let url = navigationAction.request.url { NSWorkspace.shared.open(url) }
            decisionHandler(.cancel)
        }
    }

    enum NavigationChoice: Equatable { case allow, cancel, openOutside }

    /// Where a navigation goes. The app's own pages load in the window; http(s), mailto and anything
    /// else never replace them: a top-level load, or a link she taps (in the page or inside an
    /// embed), opens in her browser. A SUBFRAME's own https load stays in its frame: that is how the
    /// Content area's in-app reel player works (Instagram's embed, https://www.instagram.com/reel/
    /// <code>/embed/, in an iframe; 15 Dec 2026). Plain http in a subframe is never loaded.
    nonisolated static func navigationChoice(url: URL?, isMainFrame: Bool, linkActivated: Bool) -> NavigationChoice {
        guard let url = url, let scheme = url.scheme?.lowercased() else { return .cancel }
        switch scheme {
        case kScheme:
            return url.host?.lowercased() == kHost ? .allow : .cancel
        case "blob", "data", "about":
            return .allow
        default:
            if isMainFrame || linkActivated { return .openOutside }
            return scheme == "https" ? .allow : .cancel
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationResponse: WKNavigationResponse,
                 decisionHandler: @escaping @MainActor (WKNavigationResponsePolicy) -> Void)
    {
        if let http = navigationResponse.response as? HTTPURLResponse,
           let disposition = http.value(forHTTPHeaderField: "Content-Disposition"),
           disposition.lowercased().trimmingCharacters(in: .whitespaces).hasPrefix("attachment")
        {
            decisionHandler(.download)
        } else if !navigationResponse.canShowMIMEType {
            decisionHandler(.download)
        } else {
            decisionHandler(.allow)
        }
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        if isSelfTest { say("nav didBecomeDownload") }
        download.delegate = self
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        download.delegate = self
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        selfTestCommits += 1
        // A new page is in: it came from the files on disk now (the scheme handler reads them per request).
        pageWebBuild = AppVersion.onDisk()?.web ?? AppVersion.launched?.web
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        let disk = AppVersion.onDisk()
        if AppVersion.decide(launched: AppVersion.launched, page: pageWebBuild, disk: disk) == .none {
            AppVersion.writeStatus(state: "current", page: pageWebBuild, disk: disk)
        } else {
            // Swapped while loading: get onto it as usual.
            DispatchQueue.main.async { [weak self] in MainActor.assumeIsolated { self?.checkForNewVersion("loaded") } }
        }
        loadWaiter?.resume()
        loadWaiter = nil
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        loadFailed(error)
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        loadFailed(error)
    }

    private func loadFailed(_ error: Error) {
        if let waiter = loadWaiter {
            loadWaiter = nil
            waiter.resume(throwing: error)
        } else if !isSelfTest {
            FileHandle.standardError.write(Data("Esmeworld: load failed: \(error.localizedDescription)\n".utf8))
        }
    }

    // MARK: WebCrypto master key (private WKNavigationDelegatePrivate SPI)

    // WebKit asks the navigation delegate for the key that wraps CryptoKeys stored in
    // IndexedDB; when the delegate answers, it never creates or reads the
    // "Esmeworld WebCrypto Master Key" keychain item. Both variants are implemented
    // so whichever this WebKit calls is answered (the completion-handler one is
    // preferred by newer WebKit). nil (no key file) lets WebKit fall back to its default.

    @objc(_webCryptoMasterKeyForWebView:)
    func _webCryptoMasterKey(forWebView webView: WKWebView) -> NSData? {
        masterKeyCallsSync += 1
        return masterKey.map { $0 as NSData }
    }

    @objc(_webCryptoMasterKeyForWebView:completionHandler:)
    func _webCryptoMasterKey(forWebView webView: WKWebView, completionHandler: @escaping (NSData?) -> Void) {
        masterKeyCallsAsync += 1
        completionHandler(masterKey.map { $0 as NSData })
    }

    // MARK: Reminders (UNUserNotificationCenterDelegate)

    /// While Esmeworld is the front app, a reminder still shows as a banner.
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                withCompletionHandler completionHandler: @escaping (UNNotificationPresentationOptions) -> Void)
    {
        completionHandler([.banner, .list, .sound])
    }

    /// Clicking a reminder opens Esmeworld at its page.
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void)
    {
        let path = response.notification.request.content.userInfo["path"] as? String
        let clicked = response.actionIdentifier == UNNotificationDefaultActionIdentifier
        DispatchQueue.main.async { [weak self] in
            MainActor.assumeIsolated {
                if let path, clicked { self?.openFromReminder(path) }
                completionHandler()
            }
        }
    }

    /// Shows the window and goes to `path`: through the app's router when the page is up (no
    /// reload, nothing typed is lost), else by loading that address.
    @MainActor
    func openFromReminder(_ path: String) {
        guard Self.appURL(path) != nil else { return }
        guard webView != nil, let window else {
            launchPath = path // the window isn't made yet; applicationDidFinishLaunching opens it
            return
        }
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        go(toAppPath: path)
    }

    /// Goes to an app path inside the web view (the router, else a load).
    @MainActor
    func go(toAppPath path: String, then done: (() -> Void)? = nil) {
        guard let url = Self.appURL(path), let webView else { done?(); return }
        webView.callAsyncJavaScript(
            "return typeof window.esmeworldNavigate === 'function' ? window.esmeworldNavigate(p) === true : false",
            arguments: ["p": path], in: nil, in: .page
        ) { result in
            if case .success(let went) = result, went as? Bool == true { done?(); return }
            webView.load(URLRequest(url: url))
            done?()
        }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // The page's process crashed or was killed; bring the app back.
        webView.reload()
    }

    // MARK: New windows (target=_blank, window.open)

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView?
    {
        if let url = navigationAction.request.url, let scheme = url.scheme?.lowercased() {
            if scheme == kScheme {
                if url.host?.lowercased() == kHost { webView.load(URLRequest(url: url)) }
            } else if scheme != "blob" && scheme != "data" && scheme != "about" && scheme != "javascript" {
                NSWorkspace.shared.open(url)
            }
        }
        return nil // never open a second web view
    }

    // MARK: File input

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void)
    {
        let panel = NSOpenPanel()
        panel.canChooseFiles = true
        panel.canChooseDirectories = parameters.allowsDirectories
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { response in
            completionHandler(response == .OK ? panel.urls : nil)
        }
    }

    // MARK: JavaScript dialogs

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor () -> Void)
    {
        if isSelfTest { say("alert \(message)"); completionHandler(); return }
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.beginSheetModal(for: window) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor (Bool) -> Void)
    {
        if isSelfTest { say("confirm \(message)"); completionHandler(false); return }
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.beginSheetModal(for: window) { response in completionHandler(response == .alertFirstButtonReturn) }
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping @MainActor (String?) -> Void)
    {
        if isSelfTest { say("prompt \(prompt)"); completionHandler(nil); return }
        let alert = NSAlert()
        alert.messageText = prompt
        let field = NSTextField(frame: NSRect(x: 0, y: 0, width: 260, height: 24))
        field.stringValue = defaultText ?? ""
        alert.accessoryView = field
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        alert.window.initialFirstResponder = field
        alert.beginSheetModal(for: window) { response in
            completionHandler(response == .alertFirstButtonReturn ? field.stringValue : nil)
        }
    }

    // MARK: Downloads (WKDownload, macOS 11.3+)

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse,
                  suggestedFilename: String, completionHandler: @escaping @MainActor (URL?) -> Void)
    {
        if isSelfTest, let dir = selfTestDownloadDir {
            let dest = dir.appendingPathComponent(suggestedFilename)
            say("download suggestedFilename=\(suggestedFilename)")
            downloadDestinations[ObjectIdentifier(download)] = dest
            completionHandler(dest)
            return
        }
        let panel = NSSavePanel()
        panel.nameFieldStringValue = suggestedFilename
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: window) { [weak self] response in
            guard response == .OK, let dest = panel.url else { completionHandler(nil); return }
            // WKDownload refuses to write over an existing file. The Save panel has
            // already asked "Replace?", so move the old file to the Trash (recoverable)
            // rather than deleting it.
            if FileManager.default.fileExists(atPath: dest.path) {
                do {
                    try FileManager.default.trashItem(at: dest, resultingItemURL: nil)
                } catch {
                    self?.showError("The old file could not be replaced. Choose another name.", error)
                    completionHandler(nil)
                    return
                }
            }
            self?.downloadDestinations[ObjectIdentifier(download)] = dest
            completionHandler(dest)
        }
    }

    func downloadDidFinish(_ download: WKDownload) {
        let dest = downloadDestinations.removeValue(forKey: ObjectIdentifier(download))
        if let waiter = downloadWaiter, let dest {
            downloadWaiter = nil
            waiter.resume(returning: dest)
        }
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        downloadDestinations.removeValue(forKey: ObjectIdentifier(download))
        if let waiter = downloadWaiter {
            downloadWaiter = nil
            waiter.resume(throwing: error)
            return
        }
        showError("The download did not finish.", error)
    }

    private func showError(_ message: String, _ error: Error) {
        let alert = NSAlert()
        alert.messageText = message
        alert.informativeText = error.localizedDescription
        alert.addButton(withTitle: "OK")
        alert.beginSheetModal(for: window, completionHandler: nil)
    }

    // MARK: - Self-test (ESMEWORLD_SELFTEST=1, run by mac/build.sh)

    private func load(_ url: URL) async throws {
        try await withCheckedThrowingContinuation { (c: CheckedContinuation<Void, Error>) in
            loadWaiter = c
            webView.load(URLRequest(url: url))
        }
    }

    /// Runs an async JS function body that returns a JSON string; decodes it.
    private func js(_ body: String) async throws -> [String: Any] {
        let raw: Any = try await withCheckedThrowingContinuation { (c: CheckedContinuation<Any, Error>) in
            webView.callAsyncJavaScript(body, arguments: [:], in: nil, in: .page) { result in
                c.resume(with: result)
            }
        }
        guard let text = raw as? String, let data = text.data(using: .utf8),
              let obj = try JSONSerialization.jsonObject(with: data) as? [String: Any]
        else {
            throw NSError(domain: "selftest", code: 1, userInfo: [NSLocalizedDescriptionKey: "bad JS result: \(raw)"])
        }
        return obj
    }

    private func waitForDownload(seconds: Double) async throws -> URL {
        try await withCheckedThrowingContinuation { (c: CheckedContinuation<URL, Error>) in
            downloadWaiter = c
            DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in
                if let waiter = self?.downloadWaiter {
                    self?.downloadWaiter = nil
                    waiter.resume(throwing: NSError(domain: "selftest", code: 2,
                                                    userInfo: [NSLocalizedDescriptionKey: "download timed out"]))
                }
            }
        }
    }

    /// Polls in the page until `check` (a JS expression) is truthy or ~10 s pass.
    private static func waitJS(_ check: String) -> String {
        """
        for (let i = 0; i < 200; i++) {
          if (\(check)) break;
          await new Promise((r) => setTimeout(r, 50));
        }
        """
    }

    /// Our pending requests, as the system holds them (self-test prefix only).
    private func selfTestPending() async -> [String] {
        await withCheckedContinuation { (c: CheckedContinuation<[String], Never>) in
            UNUserNotificationCenter.current().getPendingNotificationRequests { reqs in
                c.resume(returning: reqs.map(\.identifier).filter { $0.hasPrefix(RemindersBridge.prefix) })
            }
        }
    }

    /// Never asks for permission (the bridge refuses to in the self-test, so no prompt reaches
    /// her screen). When notifications aren't allowed for Esmeworld, the scheduling part is
    /// skipped and says so. Everything it schedules uses the self-test prefix and is removed.
    @MainActor
    private func runReminderSelfTest(_ check: (Bool, String) -> Void) async {
        do {
            // The Reminders page, in the Mac app, speaks of this Mac.
            try await load(URL(string: "esmeworld://app/reminders")!)
            let page = try await js("""
            \(Self.waitJS("document.querySelectorAll('.rem-row').length > 0"))
            return JSON.stringify({
              h1: (document.querySelector('h1')?.textContent || '').trim(),
              rows: document.querySelectorAll('.rem-row').length,
              workbook: Array.from(document.querySelectorAll('.rem-name')).some((n) => (n.textContent || '').trim() === 'Workbook card'),
              mac: (document.querySelector('.rem-intro')?.textContent || '').includes('on this Mac'),
            });
            """)
            say("reminders.page h1=\(page["h1"] ?? "nil") rows=\(page["rows"] ?? "nil") mac=\(page["mac"] as? Bool ?? false)")
            check(page["h1"] as? String == "Reminders", "Reminders page")
            // Seven since the workbook card reminder (monthly-review branch, 2 Dec 2026).
            check(page["rows"] as? Int == 7, "Reminders page has seven rows")
            check(page["workbook"] as? Bool == true, "Reminders page has the workbook card reminder")
            check(page["mac"] as? Bool == true, "Reminders page knows it is in the Mac app")

            // The bridge's time parsing (checked here, whether or not notifications are allowed).
            let y = Calendar(identifier: .gregorian).component(.year, from: Date())
            let good = RemindersBridge.components("\(y + 1)-01-31T09:05")
            let bad = ["\(y + 1)-02-30T09:00", "\(y + 1)-01-31T09:00:00", "\(y + 5)-01-01T09:00", "\(y + 1)-13-01T09:00",
                       "\(y + 1)-01-31T24:00", "not a date", "\(y + 1)-1-31T09:00"].filter { RemindersBridge.components($0) != nil }
            say("reminders.parse good=\(good?.day ?? -1)/\(good?.minute ?? -1) acceptedBad=\(bad)")
            check(good?.day == 31 && good?.minute == 5 && good?.calendar?.identifier == .gregorian, "a valid reminder time is read")
            check(bad.isEmpty, "invalid reminder times are refused")

            // The bridge: status, a permission request (answered without asking), a schedule.
            let r = try await js("""
            const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.\(RemindersBridge.name);
            if (!h || typeof h.postMessage !== "function") return JSON.stringify({ bridge: false });
            const st = await h.postMessage({ action: "status" });
            const asked = await h.postMessage({ action: "requestPermission" });
            const far = new Date(); far.setDate(far.getDate() + 300);
            const p = (n) => String(n).padStart(2, "0");
            const d = far.getFullYear() + "-" + p(far.getMonth() + 1) + "-" + p(far.getDate());
            const y = new Date().getFullYear();
            // The page's own scheduler is never scheduled in a self-test (only the probe below is).
            const page = await h.postMessage({ action: "schedule", reminders: [
              { id: "selftest:page", at: d + "T09:00", title: "x", body: "x", path: "/today" },
            ] });
            let malformed = "accepted";
            try { await h.postMessage({ action: "schedule", reminders: "not a list", selfTestProbe: true }); } catch (e) { malformed = "rejected"; }
            const reply = await h.postMessage({ action: "schedule", selfTestProbe: true, reminders: [
              { id: "selftest:a", at: d + "T09:00", title: "Self-test", body: "Pretend reminder one", path: "/today" },
              { id: "selftest:b", at: d + "T10:00", title: "Self-test", body: "Pretend reminder two", path: "/journal/morning" },
              { id: "selftest:bad-date", at: "not a date", title: "x", body: "x", path: "/today" },
              { id: "selftest:no-such-day", at: (y + 1) + "-02-30T09:00", title: "x", body: "x", path: "/today" },
              { id: "selftest:seconds", at: d + "T09:00:00", title: "x", body: "x", path: "/today" },
              { id: "selftest:far-year", at: (y + 5) + "-01-01T09:00", title: "x", body: "x", path: "/today" },
              { id: "selftest:bad-path", at: d + "T11:00", title: "x", body: "x", path: "https://example.org/" },
              "not an object",
            ] });
            let unknown = "accepted";
            try { await h.postMessage({ action: "no-such-action" }); } catch (e) { unknown = "rejected"; }
            return JSON.stringify({
              bridge: true, status: st.status, asked: asked.status, pageIgnored: page.ignored === true && page.scheduled === 0,
              malformed, scheduled: reply.scheduled, pending: reply.pending, replyStatus: reply.status, unknown,
            });
            """)
            let status = r["status"] as? String ?? "nil"
            say("reminders.bridge=\(r["bridge"] as? Bool ?? false) status=\(status) afterRequest=\(r["asked"] ?? "nil") unknownAction=\(r["unknown"] ?? "nil")")
            check(r["bridge"] as? Bool == true, "reminders bridge exists")
            check(["authorized", "denied", "not-determined"].contains(status), "reminders status")
            check(r["asked"] as? String == status, "self-test never asks for notification permission")
            check(r["unknown"] as? String == "rejected", "reminders bridge rejects unknown actions")
            say("reminders.pageSchedulerIgnored=\(r["pageIgnored"] as? Bool ?? false) malformedList=\(r["malformed"] ?? "nil")")
            check(r["pageIgnored"] as? Bool == true, "the page's own scheduler is never scheduled in a self-test")
            check(r["malformed"] as? String == "rejected", "a malformed reminders list is refused")
            let scheduled = r["scheduled"] as? Int ?? -1
            let pendingReply = r["pending"] as? Int ?? -1
            if status == "authorized" {
                let held = await selfTestPending()
                say("reminders.schedule scheduled=\(scheduled) pending=\(pendingReply) getPendingNotificationRequests=\(held.count)")
                check(scheduled == 2 && pendingReply == 2 && held.count == 2, "schedule sent and held (2 valid of 8)")
            } else {
                say("reminders.schedule=skipped (notifications not authorised: \(status)) scheduled=\(scheduled) pending=\(pendingReply)")
                check(scheduled == 0 && pendingReply == 0, "nothing scheduled while not authorised")
            }

            // Pairing codes: the device owner check is there, and the self-test never prompts.
            let owner = try await js("""
            const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.esmeworldDeviceOwner;
            if (!h) return JSON.stringify({ bridge: false });
            const answer = await h.postMessage({ action: "confirm" });
            let unknown = "accepted";
            try { await h.postMessage({ action: "no-such-action" }); } catch (e) { unknown = "rejected"; }
            return JSON.stringify({ bridge: true, ok: answer && answer.ok === true, selfTest: answer && answer.selfTest === true, unknown });
            """)
            say("deviceOwner.bridge=\(owner["bridge"] as? Bool ?? false) ok=\(owner["ok"] ?? "nil") selfTest=\(owner["selfTest"] ?? "nil") unknownAction=\(owner["unknown"] ?? "nil")")
            check(owner["bridge"] as? Bool == true, "device owner bridge exists")
            check(owner["ok"] as? Bool == false && owner["selfTest"] as? Bool == true, "the self-test never asks for Touch ID and is never let through")
            check(owner["unknown"] as? String == "rejected", "device owner bridge rejects unknown actions")

            // A reminder's link: opens the page through the app's router.
            try await load(kStartURL)
            _ = try await js("""
            \(Self.waitJS("typeof window.esmeworldNavigate === 'function'"))
            return JSON.stringify({});
            """)
            await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
                go(toAppPath: "/journal/morning") { c.resume() }
            }
            let nav = try await js("""
            \(Self.waitJS("location.pathname === '/journal/morning'"))
            return JSON.stringify({ path: location.pathname });
            """)
            say("reminders.link path=\(nav["path"] ?? "nil")")
            check(nav["path"] as? String == "/journal/morning", "a reminder's link opens its page")
        } catch {
            check(false, "reminders: \(error.localizedDescription)")
        }
    }

    /// Reel Lab (ReelLabBridge + ReelLabFiles): a temporary root with a made-up reels.json, a
    /// picture, a transcript, a symlink pointing out of the root and a file beside the root. Through
    /// the page: nothing is served before a root is chosen; then reels.json and the .jpg load with
    /// their types, and transcript.txt, meta.json, "..", a symlink out, an unknown picture name and
    /// a code that isn't one are all 404. The temporary folder is deleted at the end.
    private func runReelLabSelfTest(_ check: (Bool, String) -> Void) async {
        let fm = FileManager.default
        let base = fm.temporaryDirectory.appendingPathComponent("esmeworld-selftest-reellab-\(UUID().uuidString)", isDirectory: true)
        defer { try? fm.removeItem(at: base) }
        do {
            try await load(kStartURL)
            let root = base.appendingPathComponent("library", isDirectory: true)
            let reel = root.appendingPathComponent("reels/FAKEcode01", isDirectory: true)
            try fm.createDirectory(at: reel, withIntermediateDirectories: true)
            try fm.createDirectory(at: root.appendingPathComponent("esmeworld"), withIntermediateDirectories: true)
            try fm.createDirectory(at: root.appendingPathComponent("reels/LINKout001"), withIntermediateDirectories: true)
            try Data(#"{"version":1,"exportedAt":"2026-12-01T00:00:00Z","reels":[]}"#.utf8).write(to: root.appendingPathComponent("esmeworld/reels.json"))
            try Data([0xFF, 0xD8, 0xFF, 0xD9]).write(to: reel.appendingPathComponent("hook.jpg"))
            try Data("pretend words".utf8).write(to: reel.appendingPathComponent("transcript.txt"))
            try Data("{}".utf8).write(to: reel.appendingPathComponent("meta.json"))
            let outside = base.appendingPathComponent("outside.jpg")
            try Data([0xFF, 0xD8]).write(to: outside)
            try fm.createSymbolicLink(at: root.appendingPathComponent("reels/LINKout001/hook.jpg"), withDestinationURL: outside)
            // Review content-reel-lab I3: symlinks INSIDE the root dressed as pictures (to an HTML
            // page and to a transcript), and a picture over the 2 MB cap.
            let linkIn = root.appendingPathComponent("reels/LINKin0001", isDirectory: true)
            try fm.createDirectory(at: linkIn, withIntermediateDirectories: true)
            try Data("<script>pretend</script>".utf8).write(to: root.appendingPathComponent("page.html"))
            try fm.createSymbolicLink(at: linkIn.appendingPathComponent("hook.jpg"), withDestinationURL: root.appendingPathComponent("page.html"))
            try fm.createSymbolicLink(at: linkIn.appendingPathComponent("f1.jpg"), withDestinationURL: reel.appendingPathComponent("transcript.txt"))
            let big = root.appendingPathComponent("reels/BIGcode001", isDirectory: true)
            try fm.createDirectory(at: big, withIntermediateDirectories: true)
            try Data(count: ReelLabFiles.maxImageBytes + 1).write(to: big.appendingPathComponent("hook.jpg"))
            // The moodboard (10 Dec 2026): inspo.json and pictures in esmeworld/inspo/, plus what must be
            // refused there: a symlink out of the root, a symlink to a picture elsewhere in the root, a
            // text file, a symlink dressed as a picture to an HTML page, a picture over 2 MB, a sub-folder.
            let inspo = root.appendingPathComponent("esmeworld/inspo", isDirectory: true)
            try fm.createDirectory(at: inspo.appendingPathComponent("sub"), withIntermediateDirectories: true)
            try Data(#"{"version":1,"pins":[]}"#.utf8).write(to: root.appendingPathComponent("esmeworld/inspo.json"))
            try Data([0xFF, 0xD8, 0xFF, 0xD9]).write(to: inspo.appendingPathComponent("pin_a.jpg"))
            try Data([0x89, 0x50, 0x4E, 0x47]).write(to: inspo.appendingPathComponent("pin_b.png"))
            try Data("RIFFpretendWEBP".utf8).write(to: inspo.appendingPathComponent("pin_c.webp"))
            try Data("pretend words".utf8).write(to: inspo.appendingPathComponent("notes.txt"))
            try Data("<script>pretend</script>".utf8).write(to: inspo.appendingPathComponent("page.html"))
            try fm.createSymbolicLink(at: inspo.appendingPathComponent("out.jpg"), withDestinationURL: outside)
            try fm.createSymbolicLink(at: inspo.appendingPathComponent("reel.jpg"), withDestinationURL: reel.appendingPathComponent("hook.jpg"))
            try fm.createSymbolicLink(at: inspo.appendingPathComponent("html.png"), withDestinationURL: inspo.appendingPathComponent("page.html"))
            try Data(count: ReelLabFiles.maxImageBytes + 1).write(to: inspo.appendingPathComponent("big.png"))
            try Data([0xFF, 0xD8]).write(to: inspo.appendingPathComponent("sub/deep.jpg"))
            // Creator catalogues (10 Dec 2026): catalogues.json and sprites in esmeworld/creators/, with
            // the same refusals as the moodboard, and a second root whose catalogues.json is a symlink
            // to a text file.
            let creators = root.appendingPathComponent("esmeworld/creators", isDirectory: true)
            try fm.createDirectory(at: creators.appendingPathComponent("sub"), withIntermediateDirectories: true)
            try Data(#"{"version":1,"creators":{"pretend_a":{"sheets":1}}}"#.utf8).write(to: creators.appendingPathComponent("catalogues.json"))
            try Data([0xFF, 0xD8, 0xFF, 0xD9]).write(to: creators.appendingPathComponent("pretend_a-0.jpg"))
            try Data([0x89, 0x50, 0x4E, 0x47]).write(to: creators.appendingPathComponent("pretend_b-0.png"))
            try Data("RIFFpretendWEBP".utf8).write(to: creators.appendingPathComponent("pretend_c-0.webp"))
            try Data("pretend words".utf8).write(to: creators.appendingPathComponent("notes.txt"))
            try Data("<script>pretend</script>".utf8).write(to: creators.appendingPathComponent("page.html"))
            try fm.createSymbolicLink(at: creators.appendingPathComponent("out.jpg"), withDestinationURL: outside)
            try fm.createSymbolicLink(at: creators.appendingPathComponent("reel.jpg"), withDestinationURL: reel.appendingPathComponent("hook.jpg"))
            try fm.createSymbolicLink(at: creators.appendingPathComponent("html.png"), withDestinationURL: creators.appendingPathComponent("page.html"))
            try Data(count: ReelLabFiles.maxImageBytes + 1).write(to: creators.appendingPathComponent("big.png"))
            try Data([0xFF, 0xD8]).write(to: creators.appendingPathComponent("sub/deep.jpg"))
            let root2 = base.appendingPathComponent("library2", isDirectory: true)
            let creators2 = root2.appendingPathComponent("esmeworld/creators", isDirectory: true)
            try fm.createDirectory(at: creators2, withIntermediateDirectories: true)
            try Data(#"{"version":1,"exportedAt":"2026-12-01T00:00:00Z","reels":[]}"#.utf8).write(to: root2.appendingPathComponent("esmeworld/reels.json"))
            try Data("pretend words".utf8).write(to: creators2.appendingPathComponent("notes.txt"))
            try fm.createSymbolicLink(at: creators2.appendingPathComponent("catalogues.json"), withDestinationURL: creators2.appendingPathComponent("notes.txt"))
            let root2JS = String(data: try JSONSerialization.data(withJSONObject: [root2.path]), encoding: .utf8)!
            let missingJS = String(data: try JSONSerialization.data(withJSONObject: [base.appendingPathComponent("missing").path]), encoding: .utf8)!
            let rootJS = String(data: try JSONSerialization.data(withJSONObject: [root.path]), encoding: .utf8)!
            let r = try await js("""
            const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.\(ReelLabBridge.name);
            if (!h) return JSON.stringify({ bridge: false });
            const get = async (p) => { const x = await fetch(p, { cache: "no-store" }); return x.status + " " + (x.headers.get("content-type") || "-"); };
            const before = await get("/reel-lab-files/reels.json");
            const unchosen = await h.postMessage({ action: "status" });
            const pick = await h.postMessage({ action: "chooseRoot", selfTestRoot: "/etc" });
            const chosen = await h.postMessage({ action: "chooseRoot", selfTestRoot: \(rootJS)[0] });
            const status = await h.postMessage({ action: "status" });
            return JSON.stringify({ bridge: true, before, unchosen, pick, chosen, status,
              json: await get("/reel-lab-files/reels.json"),
              jpg: await get("/reel-lab-files/reels/FAKEcode01/hook.jpg"),
              transcript: await get("/reel-lab-files/reels/FAKEcode01/transcript.txt"),
              meta: await get("/reel-lab-files/reels/FAKEcode01/meta.json"),
              dots: await get("/reel-lab-files/reels/%2E%2E/esmeworld/reels.json"),
              up: await get("/reel-lab-files/%2E%2E/%2E%2E/outside.jpg"),
              link: await get("/reel-lab-files/reels/LINKout001/hook.jpg"),
              name: await get("/reel-lab-files/reels/FAKEcode01/other.jpg"),
              code: await get("/reel-lab-files/reels/a%2Fb/hook.jpg"),
              short: await get("/reel-lab-files/reels/abc/hook.jpg"),
              other: await get("/reel-lab-files/esmeworld/reels.json"),
              linkHtml: await get("/reel-lab-files/reels/LINKin0001/hook.jpg"),
              linkTxt: await get("/reel-lab-files/reels/LINKin0001/f1.jpg"),
              oversize: await get("/reel-lab-files/reels/BIGcode001/hook.jpg"),
              nosniff: (await fetch("/reel-lab-files/reels.json", { cache: "no-store" })).headers.get("x-content-type-options"),
              inspoJson: await get("/reel-lab-files/inspo.json"),
              inspoJpg: await get("/reel-lab-files/inspo/pin_a.jpg"),
              inspoPng: await get("/reel-lab-files/inspo/pin_b.png"),
              inspoWebp: await get("/reel-lab-files/inspo/pin_c.webp"),
              inspoTxt: await get("/reel-lab-files/inspo/notes.txt"),
              inspoHtml: await get("/reel-lab-files/inspo/page.html"),
              inspoOut: await get("/reel-lab-files/inspo/out.jpg"),
              inspoReel: await get("/reel-lab-files/inspo/reel.jpg"),
              inspoDressed: await get("/reel-lab-files/inspo/html.png"),
              inspoBig: await get("/reel-lab-files/inspo/big.png"),
              inspoDeep: await get("/reel-lab-files/inspo/sub/deep.jpg"),
              inspoDots: await get("/reel-lab-files/inspo/%2E%2E%2Freels.json"),
              inspoUp: await get("/reel-lab-files/inspo/%2E%2E/%2E%2E/outside.jpg"),
              inspoHidden: await get("/reel-lab-files/inspo/.pin_a.jpg"),
              inspoOther: await get("/reel-lab-files/esmeworld/inspo.json"),
              inspoNosniff: (await fetch("/reel-lab-files/inspo/pin_a.jpg", { cache: "no-store" })).headers.get("x-content-type-options"),
              crJson: await get("/reel-lab-files/creators/catalogues.json"),
              crJpg: await get("/reel-lab-files/creators/pretend_a-0.jpg"),
              crPng: await get("/reel-lab-files/creators/pretend_b-0.png"),
              crWebp: await get("/reel-lab-files/creators/pretend_c-0.webp"),
              crTxt: await get("/reel-lab-files/creators/notes.txt"),
              crHtml: await get("/reel-lab-files/creators/page.html"),
              crOut: await get("/reel-lab-files/creators/out.jpg"),
              crReel: await get("/reel-lab-files/creators/reel.jpg"),
              crDressed: await get("/reel-lab-files/creators/html.png"),
              crBig: await get("/reel-lab-files/creators/big.png"),
              crDeep: await get("/reel-lab-files/creators/sub/deep.jpg"),
              crDots: await get("/reel-lab-files/creators/%2E%2E%2Freels.json"),
              crUp: await get("/reel-lab-files/creators/%2E%2E/%2E%2E/outside.jpg"),
              crUpJson: await get("/reel-lab-files/creators/%2E%2E%2Finspo.json"),
              crHidden: await get("/reel-lab-files/creators/.pretend_a-0.jpg"),
              crOther: await get("/reel-lab-files/esmeworld/creators/catalogues.json"),
              crFolder: await get("/reel-lab-files/creators"),
              crNosniff: (await fetch("/reel-lab-files/creators/pretend_a-0.jpg", { cache: "no-store" })).headers.get("x-content-type-options"),
              crLinkJson: await (async () => {
                await h.postMessage({ action: "chooseRoot", selfTestRoot: \(root2JS)[0] });
                const v = await get("/reel-lab-files/creators/catalogues.json");
                await h.postMessage({ action: "chooseRoot", selfTestRoot: \(rootJS)[0] });
                return v;
              })(),
              gone: await (async () => {
                await h.postMessage({ action: "chooseRoot", selfTestRoot: \(missingJS)[0] });
                const st = await h.postMessage({ action: "status" });
                return { found: st.found, json: await get("/reel-lab-files/reels.json"), jpg: await get("/reel-lab-files/reels/FAKEcode01/hook.jpg") };
              })() });
            """)
            check(r["bridge"] as? Bool == true, "reel lab bridge exists")
            let s = { (k: String) in r[k] as? String ?? "nil" }
            say("reellab.serve before=\(s("before")) json=\(s("json")) jpg=\(s("jpg"))")
            say("reellab.refused transcript=\(s("transcript")) meta=\(s("meta")) dots=\(s("dots")) up=\(s("up")) link=\(s("link")) name=\(s("name")) code=\(s("code")) short=\(s("short")) other=\(s("other"))")
            check(s("before").hasPrefix("404"), "reel lab: nothing is served before a folder is chosen (self-test)")
            check(((r["unchosen"] as? [String: Any])?["found"] as? Bool) == false, "reel lab: status says not found before a folder is chosen")
            check(((r["pick"] as? [String: Any])?["cancelled"] as? Bool) == true, "reel lab: the self-test can't choose a folder outside the temporary folder")
            let status = r["status"] as? [String: Any] ?? [:]
            check(status["found"] as? Bool == true && status["root"] as? String == root.path && status["exportedAt"] is String,
                  "reel lab: status finds reels.json in the chosen folder")
            check(s("json").hasPrefix("200 application/json"), "reel lab: reels.json is served as JSON")
            check(s("jpg").hasPrefix("200 image/jpeg"), "reel lab: a reel's picture is served as image/jpeg")
            for k in ["transcript", "meta", "dots", "up", "link", "name", "code", "short", "other"] {
                check(s(k).hasPrefix("404"), "reel lab: \(k) is refused (404)")
            }
            say("reellab.typed linkHtml=\(s("linkHtml")) linkTxt=\(s("linkTxt")) oversize=\(s("oversize")) nosniff=\(s("nosniff"))")
            check(s("linkHtml").hasPrefix("404"), "reel lab: a symlink named hook.jpg to an .html page in the folder is refused (404), never served as HTML")
            check(s("linkTxt").hasPrefix("404"), "reel lab: a symlink named f1.jpg to a transcript is refused (404)")
            check(s("oversize").hasPrefix("404"), "reel lab: a picture over 2 MB is refused (404)")
            check(s("nosniff") == "nosniff", "reel lab: answers say nosniff")
            say("reellab.inspo json=\(s("inspoJson")) jpg=\(s("inspoJpg")) png=\(s("inspoPng")) webp=\(s("inspoWebp"))")
            say("reellab.inspo.refused txt=\(s("inspoTxt")) html=\(s("inspoHtml")) out=\(s("inspoOut")) reel=\(s("inspoReel")) dressed=\(s("inspoDressed")) big=\(s("inspoBig")) deep=\(s("inspoDeep")) dots=\(s("inspoDots")) up=\(s("inspoUp")) hidden=\(s("inspoHidden")) other=\(s("inspoOther"))")
            check(s("inspoJson").hasPrefix("200 application/json"), "moodboard: inspo.json is served as JSON")
            check(s("inspoJpg").hasPrefix("200 image/jpeg"), "moodboard: a .jpg picture is served as image/jpeg")
            check(s("inspoPng").hasPrefix("200 image/png"), "moodboard: a .png picture is served as image/png")
            check(s("inspoWebp").hasPrefix("200 image/webp"), "moodboard: a .webp picture is served as image/webp")
            check(s("inspoNosniff") == "nosniff", "moodboard: answers say nosniff")
            check(s("inspoTxt").hasPrefix("404") && s("inspoHtml").hasPrefix("404"), "moodboard: a non-picture in inspo/ (.txt, .html) is refused (404)")
            check(s("inspoOut").hasPrefix("404"), "moodboard: a symlink in inspo/ pointing out of the folder is refused (404)")
            check(s("inspoReel").hasPrefix("404"), "moodboard: a symlink in inspo/ to a picture elsewhere in the folder is refused (404)")
            check(s("inspoDressed").hasPrefix("404"), "moodboard: a symlink named .png to an HTML page is refused (404), never served as HTML")
            check(s("inspoBig").hasPrefix("404"), "moodboard: a picture over 2 MB is refused (404)")
            for k in ["inspoDeep", "inspoDots", "inspoUp", "inspoHidden", "inspoOther"] {
                check(s(k).hasPrefix("404"), "moodboard: \(k) is refused (404)")
            }
            say("reellab.creators json=\(s("crJson")) jpg=\(s("crJpg")) png=\(s("crPng")) webp=\(s("crWebp"))")
            say("reellab.creators.refused txt=\(s("crTxt")) html=\(s("crHtml")) out=\(s("crOut")) reel=\(s("crReel")) dressed=\(s("crDressed")) big=\(s("crBig")) deep=\(s("crDeep")) dots=\(s("crDots")) up=\(s("crUp")) upJson=\(s("crUpJson")) hidden=\(s("crHidden")) other=\(s("crOther")) folder=\(s("crFolder")) linkJson=\(s("crLinkJson"))")
            check(s("crJson").hasPrefix("200 application/json"), "creators: catalogues.json is served as JSON")
            check(s("crJpg").hasPrefix("200 image/jpeg"), "creators: a .jpg sprite is served as image/jpeg")
            check(s("crPng").hasPrefix("200 image/png"), "creators: a .png sprite is served as image/png")
            check(s("crWebp").hasPrefix("200 image/webp"), "creators: a .webp sprite is served as image/webp")
            check(s("crNosniff") == "nosniff", "creators: answers say nosniff")
            check(s("crTxt").hasPrefix("404") && s("crHtml").hasPrefix("404"), "creators: a non-picture in creators/ (.txt, .html) is refused (404)")
            check(s("crOut").hasPrefix("404"), "creators: a symlink in creators/ pointing out of the folder is refused (404)")
            check(s("crReel").hasPrefix("404"), "creators: a symlink in creators/ to a picture elsewhere in the folder is refused (404)")
            check(s("crDressed").hasPrefix("404"), "creators: a symlink named .png to an HTML page is refused (404), never served as HTML")
            check(s("crBig").hasPrefix("404"), "creators: a sprite over 2 MB is refused (404)")
            check(s("crLinkJson").hasPrefix("404"), "creators: catalogues.json that is a symlink to a text file is refused (404)")
            for k in ["crDeep", "crDots", "crUp", "crUpJson", "crHidden", "crOther", "crFolder"] {
                check(s(k).hasPrefix("404"), "creators: \(k) is refused (404)")
            }
            let gone = r["gone"] as? [String: Any] ?? [:]
            check(gone["found"] as? Bool == false && (gone["json"] as? String ?? "").hasPrefix("404") && (gone["jpg"] as? String ?? "").hasPrefix("404"),
                  "reel lab: a chosen folder that doesn't exist: not found, and nothing is served (404)")
        } catch {
            check(false, "reel lab: \(error.localizedDescription)")
        }
    }

    /// The Claude panel (15 Dec 2026): the bridge opens ONLY https://claude.ai/ pages, refusing
    /// anything else; the panel opens beside the app and closes; it is its own web view with its own
    /// persistent store, and none of the app's bridges or scripts reach it. claude.ai is never loaded
    /// (a local page stands in), and the self-test's panel store is never hers.
    @MainActor
    private func runClaudePanelSelfTest(_ check: (Bool, String) -> Void) async {
        let allowed = ClaudePanel.isAllowedURL
        check(allowed(URL(string: "https://claude.ai/project/pretend")) && allowed(URL(string: "https://CLAUDE.ai/new")),
              "claude panel: an https://claude.ai/ page is allowed")
        for bad in ["http://claude.ai/", "https://claude.ai.example.com/", "https://www.claude.ai/", "https://example.com/?claude.ai",
                    "https://example.com/claude.ai", "https://user@claude.ai/", "https://claude.ai:8443/", "esmeworld://app/",
                    "javascript:alert(1)", "file:///etc/hosts", "https://anthropic.com/"] {
            check(!allowed(URL(string: bad)), "claude panel: \(bad) is refused")
        }
        check(ClaudePanel.navigationChoice(url: kStartURL, isMainFrame: true, linkActivated: false) == .cancel,
              "claude panel: the app's own esmeworld:// pages never load in the panel")
        check(ClaudePanel.navigationChoice(url: URL(string: "https://example.com/x"), isMainFrame: true, linkActivated: true) == .openOutside
              && ClaudePanel.navigationChoice(url: URL(string: "https://claude.ai/chat/x"), isMainFrame: true, linkActivated: true) == .allow
              && ClaudePanel.navigationChoice(url: URL(string: "http://claude.ai/"), isMainFrame: true, linkActivated: false) == .cancel,
              "claude panel: claude.ai loads in it, other sites go to the browser, plain http never loads")
        guard #available(macOS 14.0, *) else {
            say("claudePanel=skipped (needs macOS 14)")
            return
        }
        do {
            let r = try await js("""
            const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.\(ClaudePanelBridge.name);
            if (!h) return JSON.stringify({ bridge: false });
            const ask = async (m) => { try { return JSON.stringify(await h.postMessage(m)); } catch (e) { return "refused"; } };
            const refused = {};
            for (const u of ["https://example.com/", "http://claude.ai/", "https://claude.ai.example.com/", "https://www.claude.ai/", "https://user@claude.ai/", "esmeworld://app/", "javascript:alert(1)"]) refused[u] = await ask({ url: u });
            const noUrl = await ask({});
            const notText = await ask({ url: 7 });
            const opened = await ask({ url: "https://claude.ai/project/pretend" });
            return JSON.stringify({ bridge: true, refused, noUrl, notText, opened });
            """)
            check(r["bridge"] as? Bool == true, "claude panel bridge exists")
            let refused = r["refused"] as? [String: String] ?? [:]
            check(refused.count == 7 && refused.values.allSatisfy { $0 == "refused" }, "claude panel: the bridge refuses every page that isn't https://claude.ai/ (\(refused))")
            check(r["noUrl"] as? String == "refused" && r["notText"] as? String == "refused", "claude panel: a message with no url, or a url that isn't text, is refused")
            check((r["opened"] as? String)?.contains("opened") == true, "claude panel: the bridge opens an https://claude.ai/ page")
            check(claudePanel.isOpen && claudePanel.requested?.absoluteString == "https://claude.ai/project/pretend",
                  "claude panel: the panel is open in the window with the page asked for")
            if let pw = claudePanel.webView {
                check(pw !== webView, "claude panel: its own web view")
                check(pw.configuration.websiteDataStore !== webView.configuration.websiteDataStore
                      && pw.configuration.websiteDataStore.isPersistent,
                      "claude panel: its own persistent store, never the app's")
                check(pw.configuration.userContentController.userScripts.isEmpty, "claude panel: no injected scripts")
                check(pw.configuration.urlSchemeHandler(forURLScheme: kScheme) == nil, "claude panel: no esmeworld:// handler")
                for _ in 0..<100 where pw.isLoading || pw.url == nil { try await Task.sleep(nanoseconds: 50_000_000) }
                let names = [RemindersBridge.name, DeviceOwnerBridge.name, FilesBridge.name, CalendarBridge.name,
                             ReelLabBridge.name, ClaudePanelBridge.name, ConsoleBridge.name]
                let seen: Any? = try await pw.callAsyncJavaScript("""
                const m = window.webkit && window.webkit.messageHandlers;
                return JSON.stringify(names.filter((n) => m && m[n] !== undefined));
                """, arguments: ["names": names], in: nil, contentWorld: .page)
                check((seen as? String) == "[]", "claude panel: none of the app's bridges reach it (\(String(describing: seen)))")
            } else {
                check(false, "claude panel: no web view")
            }
            // Close, as her Close button does.
            let closeButton = claudePanel.view.flatMap { findButton($0, "claude-panel-close") }
            check(closeButton != nil, "claude panel: it has a Close button")
            closeButton?.performClick(nil)
            check(!claudePanel.isOpen && claudePanel.webView == nil, "claude panel: Close closes it")
            check((window.contentView as? NSSplitView)?.arrangedSubviews.first === webView, "claude panel: the app's page is still in the window")
            say("claudePanel=ok")
        } catch {
            check(false, "claude panel: \(error.localizedDescription)")
        }
    }

    private func findButton(_ view: NSView, _ id: String) -> NSButton? {
        if let b = view as? NSButton, b.identifier?.rawValue == id { return b }
        for sub in view.subviews { if let b = findButton(sub, id) { return b } }
        return nil
    }

    /// The in-app reel player (15 Dec 2026): Instagram's embed may load in its iframe; a tap on a link
    /// inside it, or any top-level https load, goes to her browser; the app's own origin stays in.
    private func runPlayerPolicySelfTest(_ check: (Bool, String) -> Void) {
        let embed = URL(string: "https://www.instagram.com/reel/PRETEND01/embed/")
        check(AppDelegate.navigationChoice(url: embed, isMainFrame: false, linkActivated: false) == .allow,
              "player: Instagram's embed loads inside its iframe")
        check(AppDelegate.navigationChoice(url: URL(string: "https://www.instagram.com/reel/PRETEND01/"), isMainFrame: false, linkActivated: true) == .openOutside,
              "player: a link tapped inside the embed opens in the browser")
        check(AppDelegate.navigationChoice(url: embed, isMainFrame: true, linkActivated: false) == .openOutside,
              "player: a top-level https load never replaces the app")
        check(AppDelegate.navigationChoice(url: URL(string: "http://example.com/x"), isMainFrame: false, linkActivated: false) == .cancel,
              "player: plain http in a frame is never loaded")
        check(AppDelegate.navigationChoice(url: kStartURL, isMainFrame: true, linkActivated: false) == .allow
              && AppDelegate.navigationChoice(url: URL(string: "esmeworld://other/"), isMainFrame: true, linkActivated: false) == .cancel,
              "player: the app's own origin loads; another esmeworld host never does")
    }

    /// "What I did" files (FilesBridge): through the real bridge, files are COPIED into a
    /// temporary root (never her Desktop): the area and project folders are made, the source
    /// stays, a second copy is " (2)", unsafe folder names and any root outside the temporary
    /// folder (the Desktop included) are refused before any file is looked at, and nothing
    /// opens a panel or Finder. The temporary root is deleted at the end.
    /// The calendar bridge (Meetings Phase 2): every input is checked, and the self-test never asks
    /// for calendar access, never reads or writes her calendars and never opens Calendar.
    @MainActor
    private func runCalendarSelfTest(_ check: (Bool, String) -> Void) async {
        // Its checks, straight.
        check(CalendarBridge.key(of: CalendarBridge.keyURL("m-1_A")) == "m-1_A", "calendar: an Esmeworld event's URL gives its meeting back")
        check(CalendarBridge.key(of: URL(string: "https://example.org/meeting/m-1")) == nil && CalendarBridge.key(of: nil) == nil
              && CalendarBridge.key(of: URL(string: "esmeworld://app/meeting/../x")) == nil,
              "calendar: any other URL (an event she made herself) is never taken for one of ours")
        let london = CalendarBridge.pushItem(["key": "k1", "title": "Pretend", "date": "2026-12-03", "start": "10:00", "end": "10:45", "tz": "Europe/London"])
        check(london?.start == ISO8601DateFormatter().date(from: "2026-12-03T10:00:00Z") && london?.end == ISO8601DateFormatter().date(from: "2026-12-03T10:45:00Z"),
              "calendar: a pushed meeting's times are in its own zone")
        let noEnd = CalendarBridge.pushItem(["key": "k2", "title": "Pretend", "date": "2026-12-03", "start": "23:30", "tz": "UTC"])
        check(noEnd.map { $0.end.timeIntervalSince($0.start) } == 3600, "calendar: no end: an hour")
        check(CalendarBridge.day("2026-02-30") == nil && CalendarBridge.day("2026-12-03") != nil && CalendarBridge.day("26-12-03") == nil,
              "calendar: only real days")
        do {
            let r = try await js("""
            const h = window.webkit.messageHandlers.esmeworldCalendar;
            const t = async (m) => { try { return await h.postMessage(m); } catch (e) { return { thrown: String((e && e.message) || e) }; } };
            const ev = (p) => Object.assign({ key: "k1", title: "Pretend", date: "2026-12-03", start: "10:00" }, p);
            const push = (events, p) => t(Object.assign({ action: "push", from: "2026-12-01", to: "2026-12-31", events }, p || {}));
            return JSON.stringify({
              status: await t({ action: "status" }),
              ask: await t({ action: "requestAccess" }),
              cals: await t({ action: "calendars" }),
              eventsBadDay: await t({ action: "events", from: "2026-02-30", days: 5, calendars: [] }),
              eventsTooLong: await t({ action: "events", from: "2026-12-01", days: 999, calendars: [] }),
              eventsBadIds: await t({ action: "events", from: "2026-12-01", days: 5, calendars: [""] }),
              eventsOk: await t({ action: "events", from: "2026-12-01", days: 92, calendars: ["x"] }),
              pushBadKey: await push([ev({ key: "../x" })]),
              pushBadZone: await push([ev({ tz: "Not/AZone" })]),
              pushBadLink: await push([ev({ link: "http://meet.example.com/x" })]),
              pushBadEnd: await push([ev({ end: "09:00" })]),
              pushBlank: await push([ev({ title: "  " })]),
              pushTwice: await push([ev({}), ev({})]),
              pushBackwards: await push([ev({})], { from: "2026-12-31", to: "2026-12-01" }),
              pushTooFar: await push([], { to: "2031-12-31" }),
              pushBadRemove: await push([], { remove: "everything" }),
              pushRemove: await push([ev({})], { remove: ["k1", "k2", "../x"] }),
              pushOk: await push([ev({ place: "Pretend Clinic" }), ev({ key: "k2", tz: "Europe/London", end: "11:00", link: "https://meet.example.com/x" })]),
              openBad: await t({ action: "openCalendar", date: "nope" }),
              openOk: await t({ action: "openCalendar", date: "2026-12-03" }),
              unknown: await t({ action: "delete" }),
            });
            """)
            let err = { (k: String) in (r[k] as? [String: Any])?["error"] as? String }
            let field = { (k: String, f: String) in (r[k] as? [String: Any])?[f] }
            say("calendar.status=\(field("status", "access") ?? "nil")")
            check(field("status", "access") as? String == "selfTest", "calendar: the self-test's own status")
            check(field("ask", "asked") as? Bool == false, "calendar: the self-test never asks for access")
            check(field("cals", "selfTest") as? Bool == true, "calendar: the self-test never lists her calendars")
            for k in ["eventsBadDay", "eventsTooLong", "eventsBadIds", "pushBackwards", "pushTooFar", "pushBadRemove", "openBad"] {
                check(err(k) == "input", "calendar: \(k) refused")
            }
            // One meeting it can't take is skipped, never blocking the others (review M2).
            for k in ["pushBadKey", "pushBadZone", "pushBadLink", "pushBadEnd", "pushBlank", "pushTwice"] {
                check(field(k, "skipped") as? Int == 1 && field(k, "checked") as? Int == (k == "pushTwice" ? 1 : 0), "calendar: \(k) skipped alone")
            }
            check(field("pushRemove", "remove") as? Int == 1, "calendar: only valid keys of deleted meetings are removed (never a pushed one)")
            check(CalendarBridge.isCallLink("https://pretend.zoom.us/j/1") && !CalendarBridge.isCallLink("https://docs.example.com/agenda?token=x")
                  && !CalendarBridge.isCallLink("https://zoom.us.example.com/j/1"), "calendar: only known video-call links are kept")
            let st = CalendarBridge.stamps(of: CalendarBridge.keyURL("k1", content: "c1"))
            check(st.content == "c1" && CalendarBridge.key(of: CalendarBridge.keyURL("k1", content: "c1")) == "k1",
                  "calendar: an event's stamp and key read back")
            let allDay = CalendarBridge.pushItem(["key": "k3", "title": "Pretend", "date": "2026-12-03", "start": "00:00", "tz": "UTC", "allDay": true, "write": false])
            check(allDay?.allDay == true && allDay?.write == false && allDay.map { $0.end.timeIntervalSince($0.start) } == 86_400,
                  "calendar: an all-day meeting is a whole day; write=false is kept")
            check(CalendarBridge.fnv("x") == CalendarBridge.fnv("x") && CalendarBridge.fnv("x") != CalendarBridge.fnv("y"), "calendar: stamps are stable")
            check(field("eventsOk", "selfTest") as? Bool == true, "calendar: a good read is checked, then never reads her calendars")
            check(field("pushOk", "checked") as? Int == 2, "calendar: a good push is checked, then never writes")
            check(field("openOk", "selfTest") as? Bool == true, "calendar: Calendar is never opened by the self-test")
            check(((r["unknown"] as? [String: Any])?["thrown"] as? String ?? "").contains("unknown action"), "calendar: unknown actions refused")
        } catch {
            check(false, "calendar self-test: \(error)")
        }
    }

    private func runFilesSelfTest(_ check: (Bool, String) -> Void) async {
        let fm = FileManager.default
        let base = fm.temporaryDirectory.appendingPathComponent("esmeworld-selftest-files-\(UUID().uuidString)", isDirectory: true)
        defer { try? fm.removeItem(at: base) }
        do {
            try await load(kStartURL)
            let srcDir = base.appendingPathComponent("source", isDirectory: true)
            let root = base.appendingPathComponent("root", isDirectory: true)
            try fm.createDirectory(at: srcDir, withIntermediateDirectories: true)
            try fm.createDirectory(at: root, withIntermediateDirectories: true)
            let src = srcDir.appendingPathComponent("pretend plan.txt")
            try Data("pretend file for the self-test".utf8).write(to: src)
            let rootJS = String(data: try JSONSerialization.data(withJSONObject: [root.path]), encoding: .utf8)!
            let srcJS = String(data: try JSONSerialization.data(withJSONObject: [src.path]), encoding: .utf8)!
            let other = base.appendingPathComponent("not-chosen", isDirectory: true)
            try fm.createDirectory(at: other, withIntermediateDirectories: true)
            let otherJS = String(data: try JSONSerialization.data(withJSONObject: [other.path]), encoding: .utf8)!
            let r = try await js("""
            const h = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.\(FilesBridge.name);
            if (!h) return JSON.stringify({ bridge: false });
            const root = \(rootJS)[0], other = \(otherJS)[0], sources = \(srcJS);
            const before = await h.postMessage({ action: "attach", root, parts: ["Art"], selfTestSources: sources });
            const chosen = await h.postMessage({ action: "chooseRoot", selfTestRoot: root });
            const held = await h.postMessage({ action: "getRoot" });
            const one = await h.postMessage({ action: "attach", root, parts: ["Tech projects", "App- v2"], selfTestSources: sources });
            const two = await h.postMessage({ action: "attach", root, parts: ["Tech projects", "App- v2"], selfTestSources: sources });
            const unchosen = await h.postMessage({ action: "attach", root: other, parts: ["Art"], selfTestSources: sources });
            const desktop = await h.postMessage({ action: "attach", root: "~/Desktop", parts: ["Esmeworld self-test"], selfTestSources: sources });
            const dots = await h.postMessage({ action: "attach", root, parts: ["..", "x"], selfTestSources: sources });
            const slash = await h.postMessage({ action: "attach", root, parts: ["a/b"], selfTestSources: sources });
            const up = await h.postMessage({ action: "attach", root: root + "/../..", parts: ["x"], selfTestSources: sources });
            const pick = await h.postMessage({ action: "chooseRoot", selfTestRoot: "~/Desktop" });
            const shown = await h.postMessage({ action: "reveal", folder: one.saved[0].folder, name: one.saved[0].name });
            const gone = await h.postMessage({ action: "reveal", folder: one.saved[0].folder, name: "not there.txt" });
            const outsideRoot = await h.postMessage({ action: "reveal", folder: other, name: "x.txt" });
            const system = await h.postMessage({ action: "reveal", folder: "/etc", name: "hosts" });
            const reset = await h.postMessage({ action: "resetRoot" });
            const resetDesktop = await h.postMessage({ action: "attach", root: "~/Desktop", parts: ["Esmeworld self-test"], selfTestSources: sources });
            const photoDesktop = await h.postMessage({ action: "savePhoto", root: "~/Desktop", parts: ["Esmeworld self-test"], name: "pretend.jpg", data: btoa("pretend photo") });
            await h.postMessage({ action: "chooseRoot", selfTestRoot: root });
            const photo = await h.postMessage({ action: "savePhoto", root, parts: ["Art"], name: "pretend photo.jpg", data: btoa("pretend photo bytes") });
            const photo2 = await h.postMessage({ action: "savePhoto", root, parts: ["Art"], name: "pretend photo.jpg", data: btoa("pretend photo bytes") });
            const photoBadName = await h.postMessage({ action: "savePhoto", root, parts: ["Art"], name: "../up.jpg", data: btoa("x") });
            const photoBadData = await h.postMessage({ action: "savePhoto", root, parts: ["Art"], name: "x.jpg", data: "%%%" });
            const photoNotPhoto = await h.postMessage({ action: "savePhoto", root, parts: ["Art"], name: "pretend.sh", data: btoa("echo hi") });
            const photoNoExt = await h.postMessage({ action: "savePhoto", root, parts: ["Art"], name: "pretend", data: btoa("x") });
            const photoUnchosen = await h.postMessage({ action: "savePhoto", root: other, parts: ["Art"], name: "x.jpg", data: btoa("x") });
            return JSON.stringify({ bridge: true, before, chosen, held, one, two, unchosen, desktop, dots, slash, up, pick, shown, gone, outsideRoot, system, reset, resetDesktop,
              photoDesktop, photo, photo2, photoBadName, photoBadData, photoNotPhoto, photoNoExt, photoUnchosen });
            """)
            check(r["bridge"] as? Bool == true, "files bridge exists")
            let one = (r["one"] as? [String: Any])?["saved"] as? [[String: String]] ?? []
            let two = (r["two"] as? [String: Any])?["saved"] as? [[String: String]] ?? []
            let folder = root.path + "/Tech projects/App- v2"
            say("files.copy first=\(one.first?["name"] ?? "nil") second=\(two.first?["name"] ?? "nil") folder=\(one.first?["folder"] == folder)")
            check(one.count == 1 && one[0]["name"] == "pretend plan.txt" && one[0]["folder"] == folder, "files: copied into <root>/<Area>/<Project>")
            check(two.count == 1 && two[0]["name"] == "pretend plan (2).txt", "files: never overwrites (a second copy is \" (2)\")")
            let copied = root.appendingPathComponent("Tech projects/App- v2/pretend plan.txt")
            let copied2 = root.appendingPathComponent("Tech projects/App- v2/pretend plan (2).txt")
            check(fm.contents(atPath: copied.path) == Data("pretend file for the self-test".utf8)
                  && fm.fileExists(atPath: copied2.path), "files: the copies hold the file")
            check(fm.fileExists(atPath: src.path), "files: the source is never moved or deleted")
            let err = { (k: String) in (r[k] as? [String: Any])?["error"] as? String ?? "none" }
            say("files.refused before=\(err("before")) unchosen=\(err("unchosen")) desktop=\(err("desktop")) dots=\(err("dots")) slash=\(err("slash")) up=\(err("up")) resetDesktop=\(err("resetDesktop"))")
            check(err("before") == "root", "files: no root until one is chosen in the picker (self-test)")
            check((r["held"] as? [String: Any])?["root"] as? String == root.path, "files: the bridge holds the chosen root")
            check(err("unchosen") == "root", "files: a root the page sends that she didn't choose is refused (M1)")
            check(err("desktop") == "root", "files: the self-test never writes to the real Desktop (not its chosen root)")
            check((r["reset"] as? [String: Any])?["root"] as? String == "~/Desktop" && err("resetDesktop") == "selftest-root",
                  "files: reset to the Desktop is held, and the self-test still never writes there")
            check(err("dots") == "folder" && err("slash") == "folder", "files: unsafe folder names are refused")
            check(err("up") == "root", "files: a root with .. is refused")
            check((r["pick"] as? [String: Any])?["cancelled"] as? Bool == true, "files: no folder panel in the self-test, and it can't choose the Desktop")
            let refused = { (k: String) in (r[k] as? [String: Any])?["refused"] as? Bool == true }
            say("files.reveal outsideRoot=\(refused("outsideRoot")) system=\(refused("system"))")
            check(refused("outsideRoot") && refused("system"), "files: Show in Finder only inside a root she used (M2)")
            check((r["shown"] as? [String: Any])?["ok"] as? Bool == true
                  && (r["gone"] as? [String: Any])?["missing"] as? Bool == true, "files: reveal knows a kept file from a gone one (no Finder in the self-test)")
            // savePhoto (19 Nov 2026): a photo's bytes from the page, saved like an attached file.
            let photo = (r["photo"] as? [String: Any])?["saved"] as? [[String: String]] ?? []
            let photo2 = (r["photo2"] as? [String: Any])?["saved"] as? [[String: String]] ?? []
            say("files.photo first=\(photo.first?["name"] ?? "nil") second=\(photo2.first?["name"] ?? "nil") desktop=\(err("photoDesktop")) badName=\(err("photoBadName")) badData=\(err("photoBadData"))")
            check(photo.count == 1 && photo[0]["name"] == "pretend photo.jpg" && photo[0]["folder"] == root.path + "/Art"
                  && fm.contents(atPath: root.appendingPathComponent("Art/pretend photo.jpg").path) == Data("pretend photo bytes".utf8),
                  "files: a photo from the page is saved into <root>/<Area> with its bytes")
            check(photo2.count == 1 && photo2[0]["name"] == "pretend photo (2).jpg", "files: a second photo of the same name is \" (2)\"")
            check(err("photoDesktop") == "root" || err("photoDesktop") == "selftest-root", "files: the self-test never saves a photo to the real Desktop")
            check(err("photoBadName") == "photo" && err("photoBadData") == "photo", "files: an unsafe photo name or unreadable bytes are refused")
            say("files.photoRefused notPhoto=\(err("photoNotPhoto")) noExt=\(err("photoNoExt")) unchosen=\(err("photoUnchosen"))")
            check(err("photoNotPhoto") == "photo" && err("photoNoExt") == "photo", "files: savePhoto writes only photos (by extension, M4)")
            check(err("photoUnchosen") == "root", "files: savePhoto refuses a root she didn't choose (M6)")
            check(!fm.fileExists(atPath: root.appendingPathComponent("Art/pretend.sh").path), "files: the refused file was never written")
            // The size cap (M6), at a small cap so the self-test needn't send 100 MB.
            let fits = FilesBridge.photoTextFits(String(repeating: "A", count: 136), max: 100)
            let over = FilesBridge.photoTextFits(String(repeating: "A", count: 140), max: 100)
            let real = FilesBridge.photoTextFits(String(repeating: "A", count: 133_333_336))
            let realOver = FilesBridge.photoTextFits(String(repeating: "A", count: 133_333_340))
            say("files.photoCap small=\(fits)/\(over) real=\(real)/\(realOver)")
            check(fits && !over && real && !realOver, "files: savePhoto's size cap (100 MB) is checked before decoding")
        } catch {
            check(false, "files: \(error.localizedDescription)")
        }
    }

    private func waitUntil(seconds: Double, _ cond: () -> Bool) async -> Bool {
        let end = Date().addingTimeInterval(seconds)
        while Date() < end {
            if cond() { return true }
            try? await Task.sleep(nanoseconds: 50_000_000)
        }
        return cond()
    }

    private func readStatus() -> [String: Any] {
        guard let data = try? Data(contentsOf: AppVersion.statusURL),
              let obj = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return [:] }
        return obj
    }

    /// A page the app navigates away from (a load of another page, not the router) in the middle
    /// of a write must not keep that write's lock: if it did, every later save to that table would
    /// wait for ever, and so would the save-before-reload check (prepareForReload: "saving").
    /// WebKit's back/forward cache does exactly that (it keeps the page, its write suspended), so
    /// the app turns that cache off. Uses its own database, never her data.
    @MainActor
    private func runLeftPageSelfTest(_ check: (Bool, String) -> Void) async {
        let openDB = """
        const db = await new Promise((res, rej) => {
          const r = indexedDB.open("esmeworld-selftest-leftpage", 1);
          r.onupgradeneeded = () => r.result.createObjectStore("kv");
          r.onsuccess = () => res(r.result);
          r.onerror = () => rej(r.error);
        });
        """
        do {
            try await load(URL(string: "esmeworld://app/area/writing")!)
            // A write that is still going when the page is left (requests chained for 3 s).
            _ = try await js("""
            \(openDB)
            try { sessionStorage.removeItem("esmeworld.selftest.leftPersisted"); } catch {}
            addEventListener("pagehide", (e) => {
              try { sessionStorage.setItem("esmeworld.selftest.leftPersisted", String(e.persisted)); } catch {}
            });
            const st = db.transaction("kv", "readwrite").objectStore("kv");
            const until = Date.now() + 3000;
            const step = () => { st.put(Date.now(), "left").onsuccess = () => { if (Date.now() < until) step(); }; };
            step();
            return JSON.stringify({});
            """)
            try await load(URL(string: "esmeworld://app/inbox")!)
            let next = try await js("""
            \(openDB)
            const t0 = Date.now();
            let why = "";
            const saved = await Promise.race([
              new Promise((res) => {
                const tx = db.transaction("kv", "readwrite");
                tx.objectStore("kv").put(1, "next");
                tx.oncomplete = () => res(true);
                tx.onerror = () => { why = "error " + (tx.error && tx.error.name) + " " + (tx.error && tx.error.message); res(false); };
                tx.onabort = () => { why = why || "abort " + (tx.error && tx.error.name) + " " + (tx.error && tx.error.message); res(false); };
              }),
              new Promise((res) => setTimeout(() => { why = "no answer in 10 s"; res(false); }, 10000)),
            ]);
            const ms = Date.now() - t0;
            db.close();
            let persisted = null;
            try { persisted = sessionStorage.getItem("esmeworld.selftest.leftPersisted"); } catch {}
            if (saved) await new Promise((r) => { const d = indexedDB.deleteDatabase("esmeworld-selftest-leftpage"); d.onsuccess = d.onerror = d.onblocked = r; });
            return JSON.stringify({ saved, ms, persisted, why });
            """)
            say("leftPage saved=\(next["saved"] as? Bool ?? false) ms=\(next["ms"] ?? "nil") leftPageCached=\(next["persisted"] ?? "nil")\((next["why"] as? String).map { $0.isEmpty ? "" : " why=\($0)" } ?? "")")
            check(next["saved"] as? Bool == true, "a page left mid-write never blocks the next page's saves")
            check(next["persisted"] as? String == "false", "a page left is never kept in the back/forward cache")
        } catch {
            check(false, "left page: \(error.localizedDescription)")
        }
    }

    /// Never touches the bundle: the app is pointed at a copy of its Info.plist, which the test
    /// changes as an install would. Never relaunches (only that decision is checked).
    @MainActor
    private func runVersionSelfTest(_ check: (Bool, String) -> Void) async {
        let realPlist = AppVersion.infoPlistURL
        let dir = FileManager.default.temporaryDirectory
            .appendingPathComponent("esmeworld-selftest-version-\(UUID().uuidString)", isDirectory: true)
        defer {
            AppVersion.infoPlistURL = realPlist
            selfTestPretendInFront = false
            try? FileManager.default.removeItem(at: dir)
        }
        do {
            let launched = AppVersion.launched
            say("version.launched web=\(launched?.web ?? "nil") app=\(launched?.shell ?? "nil") page=\(pageWebBuild ?? "nil")")
            check(launched != nil, "build ids in Info.plist")
            check(AppVersion.onDisk() == launched, "build ids on disk match the running app")
            check(pageWebBuild != nil && pageWebBuild == launched?.web, "the page's build is recorded")

            let a = BuildID(web: "w1", shell: "s1")
            let decisions: [(AppVersion.Action, AppVersion.Action, String)] = [
                (AppVersion.decide(launched: a, page: "w1", disk: a), .none, "same"),
                (AppVersion.decide(launched: a, page: nil, disk: a), .none, "same, no page yet"),
                (AppVersion.decide(launched: a, page: "w1", disk: BuildID(web: "w2", shell: "s1")), .reload, "new web"),
                (AppVersion.decide(launched: a, page: "w2", disk: BuildID(web: "w2", shell: "s1")), .none, "already reloaded"),
                (AppVersion.decide(launched: a, page: "w1", disk: BuildID(web: "w1", shell: "s2")), .relaunch, "new app"),
                (AppVersion.decide(launched: a, page: "w1", disk: nil), .none, "unreadable on disk"),
                (AppVersion.decide(launched: nil, page: "w1", disk: a), .none, "running build has no ids"),
            ]
            let wrong = decisions.filter { $0.0 != $0.1 }.map { "\($0.2)=\($0.0.rawValue)" }
            say("version.decisions wrong=\(wrong)")
            check(wrong.isEmpty, "new-version decisions")

            // The page's hooks; a flush waits for a write still in progress; typing holds a reload.
            try await load(URL(string: "esmeworld://app/area/writing")!)
            let hooks = try await js("""
            \(Self.waitJS("typeof window.esmeworldPrepareReload === 'function'"))
            const hooks = typeof window.esmeworldFlush === "function" && typeof window.esmeworldPrepareReload === "function";
            const db = await new Promise((res, rej) => {
              const r = indexedDB.open("esmeworld-selftest-flush", 1);
              r.onupgradeneeded = () => r.result.createObjectStore("kv");
              r.onsuccess = () => res(r.result);
              r.onerror = () => rej(r.error);
            });
            let landed = false;
            const tx = db.transaction("kv", "readwrite");
            const st = tx.objectStore("kv");
            const until = Date.now() + 400;
            const step = () => { st.put(Date.now(), "t").onsuccess = () => { if (Date.now() < until) step(); }; };
            step();
            tx.oncomplete = () => { landed = true; };
            const t0 = Date.now();
            const flushed = await window.esmeworldFlush();
            const flushMs = Date.now() - t0;
            const landedAtFlush = landed;
            const t1 = Date.now();
            await new Promise((r) => setTimeout(r, 20));
            const timeout20Ms = Date.now() - t1;
            db.close();
            window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
            const typing = await window.esmeworldPrepareReload(30000);
            window.__esmeworldSelfTestMarker = 1;
            return JSON.stringify({ hooks, landedAtFlush, settled: flushed.settled, typingReady: typing.ready, typingReason: typing.reason, flushMs, timeout20Ms, vis: document.visibilityState });
            """)
            say("version.hooks=\(hooks["hooks"] as? Bool ?? false) flushWaitedForWrite=\(hooks["landedAtFlush"] as? Bool ?? false) settled=\(hooks["settled"] as? Bool ?? false) whileTyping=\(hooks["typingReason"] ?? "nil") flushMs=\(hooks["flushMs"] ?? "nil") timeout20Ms=\(hooks["timeout20Ms"] ?? "nil") visibility=\(hooks["vis"] ?? "nil")")
            check(hooks["hooks"] as? Bool == true, "the page has the flush hooks")
            check(hooks["landedAtFlush"] as? Bool == true && hooks["settled"] as? Bool == true, "a flush waits for a write in progress")
            check(hooks["typingReady"] as? Bool == false && hooks["typingReason"] as? String == "typing", "no reload while she is typing")

            // An install: a new web build on disk.
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            let copy = dir.appendingPathComponent("Info.plist")
            try FileManager.default.copyItem(at: realPlist, to: copy)
            AppVersion.infoPlistURL = copy
            let info = NSMutableDictionary(contentsOf: copy) ?? NSMutableDictionary()
            info[AppVersion.webKey] = "selftest-new-web"
            guard info.write(to: copy, atomically: true) else { throw NSError(domain: "selftest", code: 3) }
            let post = {
                DistributedNotificationCenter.default().postNotificationName(
                    AppVersion.installedNotification, object: Bundle.main.bundlePath, userInfo: nil, deliverImmediately: true)
            }

            // In front and just typed: it waits (no reload), and says so.
            selfTestPretendInFront = true
            let commitsBefore = selfTestCommits
            post()
            let waited = await waitUntil(seconds: 8) { self.readStatus()["state"] as? String == "waiting" }
            let st1 = readStatus()
            say("version.inFrontTyping state=\(st1["state"] ?? "nil") reason=\(st1["reason"] ?? "nil") diskWeb=\(st1["diskWeb"] ?? "nil") reloaded=\(selfTestCommits != commitsBefore)")
            check(waited && st1["reason"] as? String == "typing" && st1["diskWeb"] as? String == "selftest-new-web",
                  "a new version waits while she types")
            check(selfTestCommits == commitsBefore, "no reload while she types")

            // Behind other windows: it saves, then reloads onto the new files, on the same page.
            selfTestPretendInFront = false
            post()
            // Long enough for one retry (AppVersion.retryInterval): the first try can find a save
            // still landing, as the self-test page is hidden and its timers run slowly.
            let reloaded = await waitUntil(seconds: AppVersion.retryInterval + 12) {
                self.pageWebBuild == "selftest-new-web" && self.readStatus()["state"] as? String == "current"
            }
            let after = try await js("""
            \(Self.waitJS("typeof window.esmeworldPrepareReload === 'function'"))
            return JSON.stringify({ path: location.pathname, marker: window.__esmeworldSelfTestMarker === 1,
              hooks: typeof window.esmeworldPrepareReload === "function" });
            """)
            let st2 = readStatus()
            say("version.behind reloaded=\(reloaded) path=\(after["path"] ?? "nil") oldPageGone=\(after["marker"] as? Bool == false) status=\(st2["state"] ?? "nil")/\(st2["web"] ?? "nil") pid=\(st2["pid"] ?? "nil")")
            check(reloaded && after["marker"] as? Bool == false, "the page reloads onto a new version")
            check(after["path"] as? String == "/area/writing", "the reload keeps her page")
            check(st2["web"] as? String == "selftest-new-web"
                  && st2["pid"] as? Int == Int(ProcessInfo.processInfo.processIdentifier), "the status file says what is running")

            // A lazy chunk that fails to load: save and reload, but never twice in a minute.
            let c0 = selfTestCommits
            _ = try await js("""
            window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
            return JSON.stringify({});
            """)
            let chunkReload = await waitUntil(seconds: 8) { self.selfTestCommits > c0 }
            _ = try await js("""
            \(Self.waitJS("typeof window.esmeworldPrepareReload === 'function'"))
            return JSON.stringify({});
            """)
            let c1 = selfTestCommits
            _ = try await js("""
            window.dispatchEvent(new Event("vite:preloadError", { cancelable: true }));
            return JSON.stringify({});
            """)
            let again = await waitUntil(seconds: 2) { self.selfTestCommits > c1 }
            say("version.chunkError reloaded=\(chunkReload) reloadedAgainWithinAMinute=\(again)")
            check(chunkReload, "a failed chunk load reloads the page")
            check(!again, "a failed chunk load never reloads over and over")
        } catch {
            check(false, "version: \(error.localizedDescription)")
        }
    }

    @MainActor
    private func runSelfTest() async {
        var ok = true
        func check(_ cond: Bool, _ what: String) {
            if !cond { ok = false; say("FAIL \(what)") }
        }

        // Leftovers of a self-test that was killed (watchdog, timeout) go first.
        let leftover = await withCheckedContinuation { (c: CheckedContinuation<Int, Never>) in
            reminders.removeSelfTestReminders { c.resume(returning: $0) }
        }
        say("reminders.cleanedAtStart left=\(leftover)")
        check(leftover == 0, "self-test reminders cleaned up at the start")

        do {
            // (a) + (b): home page title and sidebar links. Simple sign-in (1 Dec 2026): the fresh
            // store (launch 1) opens on the Sign in screen; the self-test checks that and takes its
            // "Use without signing in", which the store keeps, so launch 2 goes straight in. The
            // self-test never signs in.
            try await load(kStartURL)
            let home = try await js("""
            const signIn = () => document.querySelector('form[aria-label="Sign in"]');
            \(Self.waitJS("document.querySelectorAll('.sidebar a').length > 0 || signIn()"))
            const gate = !!signIn();
            if (gate) {
              const skip = [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Use without signing in');
              if (skip) skip.click();
              \(Self.waitJS("document.querySelectorAll('.sidebar a').length > 0"))
            }
            return JSON.stringify({ gate, title: document.title, links: document.querySelectorAll('.sidebar a').length });
            """)
            let title = home["title"] as? String ?? ""
            let links = home["links"] as? Int ?? -1
            let gate = home["gate"] as? Bool ?? false
            say("title=\(title)")
            say("signInScreen=\(gate)")
            say("sidebarLinks=\(links)")
            check(gate == isSelfTestReset, "Sign in screen on a fresh store only (launch 1), then remembered")
            check(title == "Esmeworld", "title")
            check(links >= 13, "sidebar links")

            // Scheme handler behaviour, checked from inside the page.
            let serve = try await js("""
            const r = async (p) => { const x = await fetch(p); return x.status + " " + (x.headers.get("content-type") || "-"); };
            return JSON.stringify({
              route: await r("/inbox"),
              icon: await r("/icons/icon-192.png"),
              manifest: await r("/manifest.webmanifest"),
              missing: await r("/assets/does-not-exist.js"),
              traversal: await r("/..%2F..%2FInfo.plist"),
              cache: (await fetch("/")).headers.get("cache-control"),
            });
            """)
            for key in ["route", "icon", "manifest", "missing", "traversal", "cache"] {
                say("serve.\(key)=\(serve[key] ?? "nil")")
            }
            check((serve["route"] as? String ?? "").hasPrefix("200 text/html"), "SPA fallback")
            check((serve["icon"] as? String ?? "").hasPrefix("200 image/png"), "png mime")
            check((serve["manifest"] as? String ?? "").hasPrefix("200 application/manifest+json"), "manifest mime")
            check((serve["missing"] as? String ?? "").hasPrefix("404"), "missing file 404")
            check((serve["traversal"] as? String ?? "").hasPrefix("404"), "path traversal refused")
            check(serve["cache"] as? String == "no-cache", "cache-control")

            // Sync needs a secure context (WebCrypto, Web Locks) and CORS access to the sync server.
            let sync = try await js("""
            let health = "-";
            try { const h = await fetch("https://esmeworld-sync.esme-brain.workers.dev/v1/health", { cache: "no-store" }); health = String(h.status); }
            catch (e) { health = "error " + e; }
            return JSON.stringify({
              secure: String(window.isSecureContext),
              subtle: String(!!(globalThis.crypto && crypto.subtle)),
              locks: String(!!navigator.locks),
              health,
            });
            """)
            for key in ["secure", "subtle", "locks", "health"] {
                say("sync.\(key)=\(sync[key] ?? "nil")")
            }
            check(sync["secure"] as? String == "true", "secure context")
            check(sync["subtle"] as? String == "true", "WebCrypto available")
            check(sync["locks"] as? String == "true", "Web Locks available")
            check(sync["health"] as? String == "200", "sync server reachable (CORS)")

            // (c) a deep link loads straight into the right page.
            try await load(URL(string: "esmeworld://app/area/writing")!)
            let area = try await js("""
            \(Self.waitJS("(document.querySelector('h1')?.textContent || '').trim() === 'Writing'"))
            return JSON.stringify({ h1: (document.querySelector('h1')?.textContent || '').trim() });
            """)
            let h1 = area["h1"] as? String ?? ""
            say("h1=\(h1)")
            check(h1 == "Writing", "h1")

            // (d) IndexedDB persists across launches (in the self-test store, which the
            // reset run deleted first).
            let idb = try await js("""
            const db = await new Promise((res, rej) => {
              const r = indexedDB.open("esmeworld-selftest", 1);
              r.onupgradeneeded = () => r.result.createObjectStore("kv");
              r.onsuccess = () => res(r.result);
              r.onerror = () => rej(r.error);
            });
            const n = await new Promise((res, rej) => {
              const tx = db.transaction("kv", "readwrite");
              const st = tx.objectStore("kv");
              let v = 0;
              const g = st.get("launchCount");
              g.onsuccess = () => { v = (typeof g.result === "number" ? g.result : 0) + 1; st.put(v, "launchCount"); };
              tx.oncomplete = () => res(v);
              tx.onerror = () => rej(tx.error);
            });
            db.close();
            let persisted = "unsupported";
            try { persisted = String(await navigator.storage.persisted()); } catch (e) {}
            return JSON.stringify({ n, persisted });
            """)
            let n = idb["n"] as? Int ?? -1
            say("launchCount=\(n)")
            say("storage.persisted=\(idb["persisted"] ?? "nil")")
            check(n >= 1, "IndexedDB write")

            // (d2) A stored CryptoKey survives a relaunch, wrapped with OUR master key.
            // Launch 1 makes a non-extractable AES-GCM key, seals a value with it and
            // stores both in IndexedDB (WebKit wraps the key on write); every launch
            // then reads them back through a fresh connection (WebKit unwraps) and
            // opens the sealed value. Launch 2 must find launch 1's key. The delegate
            // count proves WebKit asked us, not the keychain, for the master key.
            let wc = try await js("""
            const PLAIN = "esmeworld-selftest-sealed-v1";
            const open = () => new Promise((res, rej) => {
              const r = indexedDB.open("esmeworld-selftest", 1);
              r.onupgradeneeded = () => r.result.createObjectStore("kv");
              r.onsuccess = () => res(r.result);
              r.onerror = () => rej(r.error);
            });
            const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
            const done = (tx) => new Promise((res, rej) => { tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error); });
            let stored = "existing", storedOnLaunch = null;
            let db = await open();
            const before = await req(db.transaction("kv").objectStore("kv").get("sealed"));
            if (!before) {
              const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
              const iv = crypto.getRandomValues(new Uint8Array(12));
              const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(PLAIN));
              const tx = db.transaction("kv", "readwrite");
              tx.objectStore("kv").put({ key, iv, ct, launch: \(n) }, "sealed");
              await done(tx);
              stored = "new";
            }
            db.close();
            db = await open();
            const rec = await req(db.transaction("kv").objectStore("kv").get("sealed"));
            db.close();
            if (!rec) return JSON.stringify({ stored, error: "record unreadable after reopen" });
            storedOnLaunch = rec.launch;
            const isKey = rec.key instanceof CryptoKey;
            let plain = "", error = "";
            try {
              plain = new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: rec.iv }, rec.key, rec.ct));
            } catch (e) { error = String(e && e.name) + ": " + String(e && e.message); }
            return JSON.stringify({
              stored, storedOnLaunch, isKey: String(isKey), extractable: isKey ? String(rec.key.extractable) : "n/a",
              decrypt: plain === PLAIN ? "ok" : "mismatch", error,
            });
            """)
            let storedOn = wc["storedOnLaunch"] as? Int ?? -1
            say("webcrypto.stored=\(wc["stored"] ?? "nil") storedOnLaunch=\(storedOn) thisLaunch=\(n)")
            say("webcrypto.cryptoKey=\(wc["isKey"] ?? "nil") extractable=\(wc["extractable"] ?? "nil")")
            let wcError = wc["error"] as? String ?? ""
            say("webcrypto.decrypt=\(wc["decrypt"] ?? "nil")\(wcError.isEmpty ? "" : " " + wcError)")
            check(wc["isKey"] as? String == "true", "stored CryptoKey read back")
            check(wc["extractable"] as? String == "false", "stored CryptoKey stays non-extractable")
            check(wc["decrypt"] as? String == "ok", "stored CryptoKey decrypts the sealed value")
            if n >= 2 { check(storedOn >= 1 && storedOn < n, "CryptoKey stored on an earlier launch survived the relaunch") }
            say("webcryptoDelegateCalled=\(masterKeyCallsSync + masterKeyCallsAsync) sync=\(masterKeyCallsSync) completionHandler=\(masterKeyCallsAsync)")
            check(masterKeyCallsSync + masterKeyCallsAsync > 0, "WebKit asked the app for the WebCrypto master key")

            // (e) service worker (informational only).
            let sw = try await js("""
            let regs = "n/a", err = "";
            try {
              if (navigator.serviceWorker) regs = String((await navigator.serviceWorker.getRegistrations()).length);
            } catch (e) { err = String(e); }
            let probe = "skipped";
            try {
              if (navigator.serviceWorker) { await navigator.serviceWorker.register("/selftest-no-such-sw.js"); probe = "registered"; }
            } catch (e) { probe = String(e && e.name) + ": " + String(e && e.message); }
            return JSON.stringify({ t: typeof navigator.serviceWorker, regs, err, probe });
            """)
            say("navigator.serviceWorker=\(sw["t"] ?? "nil")")
            say("serviceWorker.registrations=\(sw["regs"] ?? "nil") \(sw["err"] ?? "")")
            say("serviceWorker.registerProbe=\(sw["probe"] ?? "nil")")

            // Download: press the real Backup page's button; the delegate saves into a
            // temp folder made here, which is deleted afterwards.
            let dir = FileManager.default.temporaryDirectory
                .appendingPathComponent("esmeworld-selftest-\(UUID().uuidString)", isDirectory: true)
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            selfTestDownloadDir = dir
            defer {
                try? FileManager.default.removeItem(at: dir)
                selfTestDownloadDir = nil
                say("download.tempDirRemoved=\(!FileManager.default.fileExists(atPath: dir.path))")
            }
            try await load(URL(string: "esmeworld://app/backup")!)
            let clicked = try await js("""
            const find = () => [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Download backup");
            \(Self.waitJS("find()"))
            const b = find();
            if (b) b.click();
            return JSON.stringify({ clicked: !!b });
            """)
            check(clicked["clicked"] as? Bool == true, "found Download backup button")
            do {
                let file = try await waitForDownload(seconds: 20)
                let data = try Data(contentsOf: file)
                let parsed = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
                let named = file.lastPathComponent.hasPrefix("life-hub-backup-") && file.pathExtension == "json"
                say("download file=\(file.lastPathComponent) bytes=\(data.count) json=\(parsed != nil)")
                if named && parsed != nil {
                    say("download=ok")
                } else {
                    check(false, "download contents")
                }
            } catch {
                check(false, "download: \(error.localizedDescription)")
                // What the page says about it (Backup page status/alert lines).
                if let page = try? await js("""
                return JSON.stringify({ text: [...document.querySelectorAll('[role=status],[role=alert]')].map((e) => e.textContent).join(" | ") });
                """) {
                    say("download.pageSays=\(page["text"] ?? "")")
                }
            }
            // (f) Reminders: the page, the bridge, a schedule sent and held, a reminder's link.
            await runReminderSelfTest(check)
            // (g) A new version installed under the running app (bug #39).
            await runVersionSelfTest(check)
            // (h) A page left in the middle of a write never keeps that write's lock.
            await runLeftPageSelfTest(check)
            // (i) "What I did" files: copied into a temporary root, never her Desktop.
            await runFilesSelfTest(check)
            await runCalendarSelfTest(check)
            await runReelLabSelfTest(check)
            runPlayerPolicySelfTest(check)
            await runClaudePanelSelfTest(check)
        } catch {
            check(false, "error \(error.localizedDescription)")
        }
        // Through the bridge's queue, so it runs after any schedule still in flight.
        let left = await withCheckedContinuation { (c: CheckedContinuation<Int, Never>) in
            reminders.removeSelfTestReminders { c.resume(returning: $0) }
        }
        let afterCleanup = await selfTestPending()
        say("reminders.selfTestCleanedUp left=\(left) getPendingNotificationRequests=\(afterCleanup.count)")
        check(left == 0 && afterCleanup.isEmpty, "self-test reminders all removed")

        say("consoleErrors=\(console.messages.count)")
        say(ok ? "PASS" : "FAILED")
        exit(ok ? 0 : 1)
    }
}

// MARK: - Entry point

if isSelfTest {
    // Never restore (or offer to restore) windows in a self-test run: after a crash,
    // AppKit would otherwise show a modal "reopen windows?" alert at launch, which
    // nobody can answer in a headless run. Volatile, so nothing is saved.
    UserDefaults.standard.setVolatileDomain(["ApplePersistenceIgnoreState": true],
                                            forName: UserDefaults.argumentDomain)
}
MainActor.assumeIsolated {
    let app = NSApplication.shared
    let delegate = AppDelegate()
    app.delegate = delegate
    app.setActivationPolicy(.regular)
    withExtendedLifetime(delegate) {
        app.run()
    }
}
