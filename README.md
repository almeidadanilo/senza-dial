# Senza Era Dial

A Synamedia Senza demo. A launcher dial switches the **same** content library between four TV UI
generations. The point: a simple, cheap device can run anything from an SD-era grid guide to an
ultra-modern AI-native UI, because Senza renders the UI in the cloud.

| Dial      | UI                        | What it shows                                                                          |
|-----------|---------------------------|----------------------------------------------------------------------------------------|
| 2000's    | Digital Cable (c. 2004)   | 4:3 SD safe area, bevelled chrome, grid EPG, Now & Next, pay-per-view rental flow      |
| 2010's    | Smart TV (c. 2014)        | Flat metro tiles, tab bar, channel list with preview, poster grid with genre filter    |
| 2020's    | Streaming (c. 2021)       | Nav rail, dynamic billboard, rails, continue watching, My List, on-screen search       |
| Modern    | AI-native (2026)          | Ambient blurred colour, glass, "Ask Senza" prompts, mood chips, 3D carousel, live video previews, per-title Q&A |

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
  - `?era=2000s|2010s|2020s|modern` launches an era directly.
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

- When the OSD hides, the player calls `lifecycle.moveToBackground()` and the video streams straight to the device.
- Any key press brings the UI back (`moveToForeground()`) and shows the OSD.
- On desktop it uses shaka-player, lazy-loaded from jsDelivr, for HLS/DASH, and native `<video>` for MP4.

> Desktop behaviour has been tested in headless Chrome with the real SDK (v4.5.9, local-browser mode).
> The E2E path (background mode on a real device) still needs a run on Senza hardware or the simulator.

## Architecture

```
index.html            launcher shell: dial overlay + full-screen <iframe id="app"> + shared player
shell/                dial rendering (SVG), era switching, Senza SDK init, key routing
shared/core.js        stage scaling, key mapping, spatial navigation, catalog/EPG helpers, storage
shared/player.js/css  full-screen player with one OSD skin per era
eras/<era>/           index.html + app.js + style.css for each UI
config/launcher.json  dial options (label, angle, colour, URL, blurb), SDK + player settings
config/catalog.json   VOD, collections, moods, channels + EPG patterns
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
