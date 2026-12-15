# Senza Era Dial

A Synamedia Senza demo. A launcher dial switches the **same** content library between four TV UI
generations. The point: a simple, cheap device can run anything from an SD-era grid guide to an
ultra-modern AI-native UI, because Senza renders the UI in the cloud.

| Dial      | UI                        | What it shows                                                                          |
|-----------|---------------------------|----------------------------------------------------------------------------------------|
| 2000's    | Digital Cable (c. 2004)   | 4:3 SD safe area, bevelled chrome, grid EPG, Now & Next, pay-per-view rental flow      |
| 2010's    | Smart TV (c. 2014)        | Flat metro tiles, tab bar, channel list with preview, poster grid with genre filter    |
| 2020's    | Streaming (c. 2021)       | Nav rail, dynamic billboard, rails, continue watching, My List, on-screen search       |
| Modern    | AI-native (2026)          | Ambient blurred colour, glass, "Ask Senza" prompts, mood chips, 3D carousel with a "living poster" centre card, live video previews, per-title Q&A |

There is no backend. Everything comes from static JSON files.

## Run it

Serve the folder over HTTP. `file://` does not work, because the apps `fetch()` their config.

```bash
python -m http.server 8080        # or: npx serve .
```

Then open `http://localhost:8080/`.

- **Keyboard:** arrow keys move, **Enter** is OK, **Esc**/**Backspace** is Back, **1–4** jump straight to an era on the dial. The mouse also works.
- **USB volume knob (booth dial):** **Vol+** = Up, **Vol−** = Down, **Mute** = OK. On the dial, turning right/left steps through the eras and pressing launches one. Works in a desktop browser or the simulator; the OS may also change the PC volume.
- **URL parameters:**
  - `?source=mock|go` skips the content-source screen.
  - `?go=signout` forgets the stored GO login (or, on the source screen, hold ◀ ▶ or keep pressing them for 5 seconds; on a keyboard, **0** with GO selected also works).
  - `?era=2000s|2010s|2020s|modern` launches an era directly (with no `?source`, the demo library is used).
  - `?senza=0` skips loading the SDK.
  - `?keylog=1` shows the last key presses on screen (key, code, keyCode and what they map to). Use it to check what a new remote or dial sends.
  - `?preview=0` (Modern only, on the era page) turns off the live video previews.
- Each era also runs standalone, e.g. `/eras/modern/index.html`. It then uses its own player and Back does nothing at its root.

## On Senza

Set the Senza app URL to the hosted `index.html`. The viewport is fixed at 1920×1080, which is what every page is designed for.

The shell (`shell/shell.js`):

1. Loads `senza-sdk` from the URL in `config/launcher.json` (`senza.sdk`).
2. Runs `await senza.init()`, configures `lifecycle.autoBackground`, then calls `senza.uiReady()`.
3. If `isRunningE2E()` is false (a desktop browser), it falls back to plain browser playback. The badge in the top-right corner of the dial shows which mode is active.

Playback (`shared/player.js`) uses `senza.ShakaPlayer`. This is the drop-in Shaka subclass that mirrors load/play/seek to the cloud Remote Player.

- When the OSD hides, the player calls `lifecycle.moveToBackground()` and the video streams straight to the device. The OSD only stays up while the viewer has paused with OK (on Senza the local video element can report "paused" while the Remote Player plays).
- Any key press brings the UI back (`moveToForeground()`) and shows the OSD.
- **4:3 in the 2000s era:** CSS only shapes the local video; in background the Remote Player shows the stream full screen. `config/launcher.json` → `player.frameMode` picks one of three behaviours:
  - `"videoRect"` (default): calls `remotePlayer.setVideoRect()` with the 4:3 area before going to background. This method is in the SDK but not in the public docs, so it is a best effort; look for `[Player] setVideoRect` in the console.
  - `"foreground"`: the 2000s player never goes to background, so the UI keeps rendering the 4:3 picture.
  - `"off"`: always full screen.
- **DRM licences on Senza:** Senza plays protected content twice, in the cloud browser and on the device's Remote Player, and each asks for its own licence. GO's mDRM accepts only one Widevine device per session; the second gets `403 · 8023 DRM Device ID mismatch`. `player.drmLicence` picks who may ask:
  - `"remoteOnly"` (default): protected content plays on the device's Remote Player **only** ("direct remote mode": no local copy). The app answers the Remote Player's `license-request` events itself, sending the GO token. A local copy that can't decrypt would stall, and Senza mirrors its playhead nudges to the device as an endless pause/seek/play loop. Senza stops the Remote Player while the UI is in the foreground, so the OSD shows over black. Don't combine this with `frameMode: "foreground"`.
  - `"both"`: both ask. Use this only if the licence server accepts two devices per session.
- **Fast start for protected content on Senza:** with `remoteOnly`, the app moves to background as soon as the Remote Player fires `playing`, after the banner has shown for at least `Player.osdMinMs` (1.2 s). Later OSDs over the black local picture last `Player.osdBlackMs` (2.5 s). Each start logs `[Player] start-up ms: {playSession, localLoad, remotePlaying}` to show where the time goes.
- On desktop it uses shaka-player, lazy-loaded from jsDelivr, for HLS/DASH, and native `<video>` for MP4.

**UI release (long playback in background).** After a while in background, Senza shuts the browser down but keeps the video playing. The next key press starts the app again with `lifecycle.connectReason === "ui_release"`. The shell handles this as follows:

- It saves the current source, era and playing item to `sessionStorage`. This happens on every move to background, and on `beforestatechange` → suspended. The GO catalog is saved there too.
- On a `ui_release` start, it rebuilds that screen and plays the item again:
  - A live channel is re-tuned.
  - VOD resumes from its saved progress.
  - With GO, a new API session is started, and the play session left by the old page is deleted.
- It then calls `uiReady()` and `moveToForeground()`. The key that woke the app only brings the UI back; OK does not pause.
- If nothing was saved, the source screen comes up in foreground.

Look for `[Shell] connectReason:` and `[Shell] lifecycle …` in the console (remote debugging) to see what happened.

> Desktop behaviour has been tested in headless Chrome with the real SDK (v4.5.9, local-browser mode).
> The E2E path (background mode on a real device) still needs a run on Senza hardware or the simulator.

## Content source: demo library or Synamedia GO

On start the shell shows a short **Choose the content** screen. **Back** on the dial always returns to it; Back there goes back to the dial, and OK on the running era resumes it. Switching source closes the running era.

- **Demo library**: the mocked `config/catalog.json`, unchanged.
- **Synamedia GO**: settings are in `config/go.json` (`shared/go.js` does the work).
  1. **Sign-in, no typing.** Uses the OAuth device-code flow: the TV shows a QR code and a short code. The user approves on a phone, and the TV polls `/token`.
     - The `client_id` from `/register` and the rotating refresh token are kept in `localStorage`, so later starts sign in silently.
  2. **Boot.** Household and device registration, then `sessionobject/init` (header mode), then `resources/initial` (client token, API cache, mDRM config).
  3. **Catalog.** `categories/Home` + `shared/bulkContent/Home` (rails), `channels` and `shared/grid` (EPG). The result is adapted into the same schema as `catalog.json`, so every era works unchanged.
     - Only standalone titles are used; shows and box sets are skipped.
     - The category tree depends on the device type. The app reads `shared/categories` and uses `homeCategory`, then each top-level page. If the tree is empty (as for a Senza app type with no VOD configured), it falls back to `shared/content?source=vod` plus `agg/recommendations/topList`.
     - Settings (2000s): read-only Preferences, Manage Devices and My Device (including household, profile and device IDs; on a Senza device the Device ID comes from `senza.deviceManager.deviceInfo`) from `userProfiles/me/settings`, `household/me/quotaInformation`, `household/me/diskQuota` and `resources/initial`. The demo library shows sample values.
  4. **Playback.** `POST devices/me/playsessions` returns the DASH URL and the Widevine licence URL and token. The player keeps the session alive and deletes it on stop or zap.

**Requirements.** The GO tenant must allow the app's origin (e.g. `https://senza-dial.irisdemo.app`) in its CORS allowlist for:
- the API;
- the identity endpoints (`/register`, `/device_authorization`, `/token`);
- the mDRM licence server.

`softwareId` should be an application type of your own that allows the `device_code` grant.

**Forcing a device type.** GO derives the device type, and with it the category tree and VOD catalog, from the application ID the app signs in with.
- `deviceTypes` in `config/go.json` names the known application types; `"forceDeviceType": "browser"` (or `"androidtv"`) signs in as that type instead of `softwareId`. Set it to `""` to use `softwareId`.
- Changing it forgets the stored login, so the QR sign-in appears again.
- Settings → My Device shows the GO device type in use.
- A forced type signs in through the proxy automatically, because the sign-in service only accepts the site's origin for application types that list it.
- The forced application type must allow the **device_code** grant (QR sign-in). In the wzlbynyu tenant only the Senza type does; the browser and Android TV types allow only `authorization_code`/`refresh_token`. The app shows a clear error when the grant is missing.
- The identity endpoints accept origins listed as **Redirect URIs** on the Application Type in the GO console.
- The API host has its own CORS allowlist, which the GO team manages.

**Proxy (`"proxy": true` in `config/go.json`).** Until the API allows the site's origin, calls can go through the site itself.
- [`_worker.js`](_worker.js) is a Cloudflare Pages advanced-mode worker. It forwards `/goapi/<host>/<path>` to `https://<host>/<path>`.
- It only forwards hosts matching `*.go.synamedia.com`, so it is not an open proxy.
- It strips CORS headers and re-scopes GO cookies to `/goapi/`.
- Every other path is served as the static site.
- With the proxy on, `shared/go.js` rewrites the API, licence and certificate URLs whose host matches `proxyHosts`. Sign-in still goes straight to client-identity, and video goes straight to the CDN.
- Set `"proxy": false` once GO allows the origin.
- **Check the worker is live:** open `/goapi/example.com/`. It should answer **403 Host not allowed**. If you get the app or a 404 instead, the upload did not pick up `_worker.js`; deploy with `.\deploy.ps1` (Wrangler) instead.

## Architecture

```
index.html            launcher shell: dial overlay + full-screen <iframe id="app"> + shared player
shell/                dial rendering (SVG), era switching, Senza SDK init, key routing
shared/core.js        stage scaling, key mapping, spatial navigation, catalog/EPG helpers, storage
shared/player.js/css  full-screen player with one OSD skin per era
eras/<era>/           index.html + app.js + style.css for each UI
config/launcher.json  dial options (label, angle, colour, URL, blurb), SDK + player settings
config/catalog.json   VOD, collections, moods, channels + EPG patterns
config/go.json        Synamedia GO tenant, identity and device settings
shared/go.js          GO client: device-code login, boot, catalog adapter, play sessions
_worker.js            Cloudflare worker: optional same-origin proxy to GO (/goapi/*), static site otherwise
```

- **Key routing.** The shell sees every key, whether it was pressed in the shell or inside the app iframe. Player first, then the dial if it is open, then the active app (`Core.dispatch`). Back at an app's root opens the dial over the running app.
- **Navigation.** Navigation is geometric: elements with `data-focus` are candidates. A `data-memory` container restores its last focused child. A `data-scroll="x|y"` track scrolls to keep the focused item visible.
- **State.** Continue watching, My List, rentals and reminders are kept in `localStorage`. All eras share them.

## Editing content (`config/catalog.json`)

- **VOD item.** Fields:
  - `id`, `title`, `year`, `genres[]`, `rating`, `runtime` (minutes), `synopsis`
  - `stream`: HLS, DASH or MP4
  - `image`: optional. Without one, the item gets a generated gradient poster from `art: [from, to]`.
  - `artTitle: true`: draws the title over a generic photo.
  - `preview`: a short MP4 that Modern plays in the carousel.
  - `price`: used by the 2000s rental flow.
  - `moods[]`, `match`, `aiBlurb`: used by Modern.

Modern's **"Ask about this title"** answers are written locally, with no AI or GO call. They are built from `genres`, `rating` (GO's `13+`/`8+`/`ALL`/`NR`, or G/PG/PG-13/R) and `runtime`. "What's the vibe?" combines a mood line for the main genre, a phrase for the second genre, an audience line, a when-to-watch line and two similar titles. Long synopses are trimmed with "…": two lines on the Modern home screen, and to fit the panel on the 2000s Movies screen (`Core.fitText`).
  - `isNew`, `trending`, `featured`
- **Collection.** `{ id, title, items: [vod ids], layout? }`. These are the 2020s rails, 2010s recommendations, and so on.
  - `layout: "poster"` draws the rail as vertical 2:3 covers (`must-watch`).
  - `layout: "ranked"` draws vertical covers with big Top-10 numerals beside them (`top10`; the first 10 items, in order). Change its `title` to name your region, e.g. "Top 10 in Portugal Today".
  - Vertical covers use an item's optional `poster` image (portrait) when set, otherwise its `image`, centre-cropped.
- **Channel.** Fields:
  - `number`, `name`, `short`, `color`, `stream`, `image`
  - `schedule`: a pattern of `{ title, dur, genre, desc }`, repeated from local midnight and shifted by `offset` minutes. This is how the EPG is generated, with no EPG backend.
  - Looping VOD streams join at a wall-clock-derived position so they feel live. Set `trueLive: true` for real live streams.

The bundled media are public test streams: Mux, Unified Streaming, the Shaka demo assets, Apple bip-bop, Blender open movies and test-videos.co.uk. They are fine for a demo, but swap in your own CDN assets before showing it to customers. The `picsum.photos` images are generic placeholders.

## Adding another era

1. Copy an `eras/<x>/` folder.
2. Set `data-era` on its `<html>`.
3. Add an entry to `config/launcher.json` → `eras` with an `angle` (degrees from vertical; negative is left).
4. Optionally add a `.theme-<id>` OSD skin to `shared/player.css`.
