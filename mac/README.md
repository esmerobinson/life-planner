# Esmeworld for Mac

A small native Mac app that runs the Esmeworld web app (`hub/`) in its own
window, with its own Dock icon. It is a thin AppKit + WKWebView shell: the built
web app (`hub/dist`) is copied inside the app and served to the web view from
the address `esmeworld://app/`. No network and no server are involved.

Version 0.1.0. Needs macOS 13 or later.

## Build

    mac/build.sh              # builds the web app, the Mac app, then self-tests it
    mac/build.sh --skip-web   # reuse the current hub/dist instead of rebuilding it

The result is `mac/build/Esmeworld.app` (ignored by git). The script:

1. runs `npm run build` in `hub/` (unless `--skip-web`)
2. makes a fresh bundle skeleton in `mac/build/`
3. makes `AppIcon.icns` from `hub/public/icons/icon-512.png` with `sips` and
   `iconutil`. The largest slot (512@2x, 1024px) is an upscale of the 512px
   source, so it is slightly soft on the largest Finder icon sizes. A 1024px
   source would fix that.
4. compiles `mac/Esmeworld/main.swift` with `swiftc -O`
5. writes `Info.plist` (bundle id `world.esme.esmeworld`) and copies `hub/dist`
   into `Contents/Resources/web/`
6. signs it: with `$ESMEWORLD_SIGN_IDENTITY` if that is set, otherwise with
   the "Esmeworld Local Signing" certificate if it is in your login keychain,
   otherwise ad hoc (`codesign --sign -`). Ad hoc is fine: see "Signing" below.
7. runs the self-test twice (see below)

## Install

    mac/build.sh --install
    open ~/Applications/Esmeworld.app

This copies the app to `~/Applications` (your own Applications folder, never
`/Applications`). Rebuilding with `--install` replaces the app but not your data.
It is safe to install while Esmeworld is open: the new copy is made next to the
old one and then swapped in all at once.

### An open Esmeworld moves onto the new version by itself

An open window used to keep running the old version in memory until it was
quit, so fixes never reached it (bug #39); worse, its old page could load new
files from the new copy. Now:

- Every build writes two ids into `Info.plist`: `EsmeworldWebBuild` (a hash of
  the web files) and `EsmeworldShellBuild` (a hash of the app's source, compiler,
  flags and `Info.plist`). Rebuilding the same thing gives the same ids.
- The open app compares them with the copy on disk when she comes back to it,
  when she leaves it, every 2 minutes, and at once when `build.sh --install`
  tells it (a distributed notification, `world.esme.esmeworld.newVersionInstalled`).
- First it asks the page to save: `window.esmeworldPrepareReload` runs the same
  saves as switching away from the app and waits until they are written. Then a
  new web build reloads the page from the new files, on the same page; a new app
  build quits and reopens the app, on the same page (behind her other windows if
  she was in another app).
- Never while she is typing. With the window in front it waits until nothing
  has been typed for 30 seconds (and nothing is being composed); with another
  app in front, or the window hidden or minimized, it goes straight away.
  Until then it checks again every 10 seconds.
- A part of the page that loads later and fails to load (an old page asking for
  files the install replaced) saves and reloads too, at most once a minute.
- Quitting (Cmd+Q, Quit, closing the window) saves the page first.
- Nothing is shown on screen apart from the reload itself.

`build.sh --install` then says plainly what happened (`mac/tell-running-app.sh`
reads back `~/Library/Application Support/Esmeworld/running-build.json`, which
the app keeps up to date): **UPDATED**, **WAITING** (it will change over as
soon as she stops typing or switches app), **NOT UPDATED** (an open app from
before this version, which can't do any of this: quit it with Cmd+Q, after a
few seconds without typing, and open it again; needed once), or not open. It
never kills or quits the app.
Because the app is built on this Mac, macOS normally opens it without a
warning. If it does refuse, right-click the app in Finder and choose Open.

## No keychain password box

Esmeworld never uses your login keychain. Earlier versions did: WebKit kept the
key that protects the journal key in a keychain item called "Esmeworld
WebCrypto Master Key", and because every build has a new ad hoc signature,
macOS asked for your login keychain password after each update.

Now the app gives WebKit its own key instead. It is made once, the first time
you open this version, and kept in

    ~/Library/Application Support/Esmeworld/webcrypto-master.key

(readable only by you; the folder too). Updates keep using the same file, so
there is no box after an update, whatever the signature. The old keychain item
is left where it is, unused. You can leave it.

**Once, after the first update to this version:** your journal key was stored
with the old keychain key, so the Journal can't read it and asks you to
**Unlock your journal once more with your passphrase.** Type your sync
passphrase (or scan a pairing code) and it opens. Nothing is lost: your entries
are untouched and sync keeps working throughout (the sync token is stored as
an ordinary string, not as a WebCrypto key, so it never depended on the
keychain).

Don't delete `webcrypto-master.key`. If it is ever lost, the same thing
happens once more: unlock the journal again with your passphrase. It is not in
backups, and doesn't need to be.

## Signing

Ad hoc signing (the default) is fine. To sign every build with a certificate
of your own instead, set its name when you build:

    ESMEWORLD_SIGN_IDENTITY="Some Name" mac/build.sh --install

or make a code-signing certificate named exactly `Esmeworld Local Signing` in
your login keychain, which the build picks up by itself. Neither is needed for
anything today.

## Your data: read this

Your tasks live in the app's own web storage (IndexedDB) under
`~/Library/WebKit/world.esme.esmeworld/`. WebKit files that storage by the
page's address, which is `esmeworld://app`.

- **The address `esmeworld://app` must never change.** If a future version used
  a different scheme or host (or a different bundle id), the app would open
  empty. Your data would not be deleted, but it would sit under the old address
  where the new app cannot see it.
- The Mac app's data is separate from the browser copies (Safari, Chrome, the
  installed PWA on `127.0.0.1`) until sync exists. Each has its own tasks.
- To move tasks between them, use the **Backup** page: Download backup in one,
  then in the other choose the file and restore with **Merge** (adds only what is
  missing, never changes what is there). This is also the escape hatch if the
  app ever opens empty.
- Download backups regularly and keep them outside the app.
- The key that protects the stored journal key is in
  `~/Library/Application Support/Esmeworld/webcrypto-master.key` (see "No
  keychain password box"). Keep it; losing it only means unlocking the journal
  once more with your passphrase.

## What works

- The whole web app, including deep links such as `/area/writing` (any path
  with no file extension is answered with the app page).
- File pickers (Backup restore, Inbox import) use the standard Open panel.
- Download backup uses the standard Save panel. If you save over an existing
  file, the old one goes to the Trash rather than being deleted.
- `alert`, `confirm` and `prompt` from the page appear as standard dialogs.
- Links to websites open in your default browser, never inside the app.
- Menus: Esmeworld (About, Hide, Quit), Edit (Undo, Redo, Cut, Copy, Paste,
  Select All), View (Reload, Actual Size, Zoom In, Zoom Out), Window (Minimize,
  Zoom, Close). The window remembers its size and position. Closing the window
  quits the app. Quitting saves the page first.
- Web Inspector, for debugging only: start the app with `ESMEWORLD_DEBUG=1`, or
  run `defaults write world.esme.esmeworld EsmeworldDebug -bool YES` and reopen
  it. Then right-click > Inspect Element, or Safari > Develop.

- Reminders (Reminders page, in the sidebar footer): the web app works out the
  reminders ahead, soonest first, up to 60 (Apple keeps at most 64 per app),
  and hands the whole list to the app (`esmeworldReminders` message handler),
  which replaces every pending Esmeworld notification with it. They are
  scheduled local notifications, so they pop up with the app closed, for as
  far ahead as the page says ("planned up to …", usually weeks). Days are
  Esme's 3am-to-3am days. macOS asks once whether Esmeworld may send
  notifications, when the Reminders page is first opened (never at launch).
  Clicking one opens Esmeworld on that page. A reminder for something already
  done that day drops out the next time the app recomputes (launch, any change
  or sync, the 3am day change), and one already shown leaves Notification
  Center: if it was done on the phone while the Mac app was not running, the
  Mac may still remind once.

- Reel Lab (the Content area's Reel Lab tab, on the Mac): the page reads Reel Lab's export and pictures from her
  Documents through the same origin, `esmeworld://app/reel-lab-files/…`. Only an allowlist is
  served: `reels.json` (from `<folder>/esmeworld/reels.json`, written by
  `video-library/tools/export_reel_lab.py`) and `reels/<code>/{hook,f1,f2,f3,strip,sheet}.jpg`;
  anything else (transcripts, `meta.json`, `..`, symlinks out of the folder) is 404. The type comes
  from the real file after any symlink: only a real `.jpg`/`.jpeg` (at most 2 MB) for a picture and
  a real `.json` (at most 5 MB) for `reels.json`, sent with `X-Content-Type-Options: nosniff`; a
  symlink named `hook.jpg` that leads to an `.html` page or a transcript is 404. The folder
  (`~/Documents/content-research/video-library` by default) is held by the app
  (`ReelLabBridge`, `esmeworldReelLab`, UserDefaults `EsmeworldReelLabRoot`), only set through
  the Mac's folder picker. macOS asks once before the app reads Documents.
  The moodboard (Content > Style, 10 Dec 2026) adds two more, nothing else: `inspo.json` (from
  `<folder>/esmeworld/inspo.json`) and `inspo/<file>` (from `<folder>/esmeworld/inspo/<file>`, a
  plain file name ending `.jpg`/`.jpeg`/`.png`/`.webp`, served as image/jpeg, image/png or
  image/webp by the real file's extension, at most 2 MB). A moodboard picture must resolve inside
  `esmeworld/inspo/` itself; a symlink out, a sub-folder or a non-picture there is 404.
  Creator catalogues (10 Dec 2026) add two more, same rules: `creators/catalogues.json` (from
  `<folder>/esmeworld/creators/catalogues.json`, JSON, at most 5 MB) and `creators/<file>` (a sprite
  from `<folder>/esmeworld/creators/<file>`, same name and type rules as `inspo/`, at most 2 MB).
  Both must resolve inside `esmeworld/creators/` itself; anything else there is 404.

- "What I did" files (the sheet after ticking a to-do, its side panel section):
  **Attach files** opens the standard Open panel and COPIES each chosen file (never
  moves or deletes it) into `~/Desktop/<Area>/` or `~/Desktop/<Area>/<Project>/`
  (`FilesBridge`, `esmeworldFiles`), making the folders when missing and never
  overwriting (`plan (2).pdf`). Only the saved names and folders go back to the page.
  The folder (`~/Desktop`) can be changed on the What I did page ("Where files go").
  The app holds it itself (UserDefaults `EsmeworldFilesRoot`), only ever set through the
  Mac's own folder picker, and refuses any other folder the page names. Show in Finder
  only opens files inside the Desktop or a folder she chose. Clicking a kept file shows it in Finder. The app is
  not sandboxed, so no entitlement is needed, but macOS guards the Desktop: the first
  time, it asks whether Esmeworld may use it (choose Allow). If that was refused, the
  page says how to allow it: System Settings, Privacy & Security, Files and Folders,
  Esmeworld. With an ad hoc signature macOS may ask again after an update (see Signing).

The web app's offline service worker is bundled but has no job here (the files
are already inside the app); its "new version" prompt will not appear in the Mac
app. A new version arrives by rebuilding and reinstalling.

## Not included yet

- Automatic updates from anywhere but this Mac (an open app does pick up a
  new local install by itself; see Install)
- A menu-bar item
- Sync between the Mac app, browsers and phone
- Signing with a Developer ID, and notarisation (needed to share the app with
  other Macs without warnings)

## Self-test

`mac/build.sh` launches the built app twice with `ESMEWORLD_SELFTEST=1` (no
window is shown). Each run loads the app in a real WKWebView, checks the title
is `Esmeworld`, the sidebar has 13 links and `/area/writing` shows `Writing`,
checks the file server (deep-link fallback, file types, 404 for missing files,
refusal of `..` paths, `Cache-Control: no-cache`), presses the real Download
backup button and checks a valid JSON file was saved (into a temporary folder
that is then deleted), and prints any `console.error` from the page.

The self-test never opens your real data. It runs against its own separate,
persistent web data store (`WKWebsiteDataStore(forIdentifier:)` with a fixed
id, kept in `~/Library/WebKit/world.esme.esmeworld/WebsiteDataStore/5e1f7e57-…`;
your data is in `…/WebsiteData`). So it works while Esmeworld is open, and can't
block on, or change, anything the real app is using. It does not restore or
save window positions either.

New versions (see "An open Esmeworld moves onto the new version by itself"):
it checks the build ids are in `Info.plist` and match the page, the reload
decisions (same, new web build, new app build, unreadable ids), that the page
has its hooks, that a flush waits for a write still in progress, and that a
reload is refused while typing. Then it points the app at a copy of its
`Info.plist` (the bundle itself is never changed), puts a new web build id in
it and posts the install notification to itself: pretending the window is in
front just after typing, it must wait (`running-build-selftest.json` says
`waiting`, no reload); behind other windows it must save and reload onto the
new id, on the same page. A failed lazy load must reload once and not again.
It never relaunches (only that decision is checked), and its status file is
its own, never `running-build.json`.

It counts launches in a database in that store. The first run deletes the
self-test store (only that one) and must print `launchCount=1`; the second must
print `launchCount=2`, which proves IndexedDB survives quitting and relaunching.

It also checks the WebCrypto master key (see "No keychain password box"), with
its own key file, `webcrypto-master-selftest.key` next to yours, which it never
reads or writes. The first run deletes that self-test file and must print
`masterKey=created`, the second `masterKey=loaded`. The first run stores a
non-extractable AES-GCM key and a value sealed with it in IndexedDB; each run
reads them back and opens the value, and the second run must open the key the
first one stored (`webcrypto.stored=existing storedOnLaunch=1 thisLaunch=2`,
`webcrypto.decrypt=ok`). `webcryptoDelegateCalled=` counts how often WebKit
asked the app for the master key; 0 is a failure, because then WebKit would
be using the keychain.

Reminders: it opens the Reminders page, checks the bridge answers (status, and
a permission request that the self-test answers without ever asking, so no
prompt appears), sends a pretend probe schedule (2 valid entries among bad
dates, a bad path and a non-object) and, only if notifications are already
allowed for Esmeworld, checks the system holds exactly the 2
(`getPendingNotificationRequests`); otherwise it prints
`reminders.schedule=skipped`. It also checks a malformed list is refused and
a reminder's link opens its page. The self-test binary has the same bundle id
as the real app, so it shares its notification settings and its 64 pending
slots: its reminders use their own identifier prefix (`esmeworld-selftest.`)
and never touch yours; the page's own scheduler is ignored during a self-test
(only the 2-entry probe is ever scheduled, so yours keep their room); and the
self-test's reminders are removed at the start (leftovers of a killed run)
and at the end, through the bridge's queue, then checked to be 0. It never
takes notification clicks (no delegate in self-test mode).

Reel Lab files: a temporary folder with a made-up `esmeworld/reels.json`, a picture, a
transcript, `meta.json` and a symlink pointing out of the folder. Nothing is served before a
folder is chosen; then `reels.json` (application/json) and the `.jpg` (image/jpeg) load, and
`transcript.txt`, `meta.json`, `..`, the symlink, an unknown picture name and a code that isn't
one are all 404. So are symlinks inside the folder named like pictures that lead to an `.html` page
or a transcript, and a picture over 2 MB; answers say `nosniff`; a chosen folder that doesn't
exist is "not found" and serves nothing. The moodboard: `inspo.json` and a `.jpg`, `.png` and `.webp`
in `esmeworld/inspo/` load with their types; a `.txt` and an `.html` there, a symlink out of the
folder, a symlink to a reel's picture, a symlink named `.png` to an HTML page, a picture over 2 MB,
a sub-folder's picture, `..`, a hidden name and `esmeworld/inspo.json` asked for directly are 404. The same
set for `creators/` (`catalogues.json` and sprites), plus a `catalogues.json` that is a symlink to a
text file, which is 404.

"What I did" files: through the real bridge, two copies of a made-up file go into a
temporary root (never your Desktop): the area and project folders are made, the source
stays, the second copy is `pretend plan (2).txt`. Nothing is accepted before a root is
chosen; a root the page names that wasn't chosen (another temporary folder, the Desktop)
is refused; unsafe folder names, a root with `..` and any root outside the temporary
folder are refused before any file is looked at. Show in Finder refuses a folder outside
the chosen roots (`/etc`). The self-test's root lives in memory: your setting is never
read or changed. No Open panel, folder panel or Finder window is ever shown in the
self-test. The temporary root is deleted afterwards.

Needs macOS 14 or later (the app itself still runs on macOS 13).

Run it by hand:

    ESMEWORLD_SELFTEST=1 mac/build/Esmeworld.app/Contents/MacOS/Esmeworld

Every output line starts with `SELFTEST `; the exit status is 0 on PASS, 1 on
failure. Full logs of the build's runs are in `mac/build/selftest-1.log` and
`selftest-2.log`.
