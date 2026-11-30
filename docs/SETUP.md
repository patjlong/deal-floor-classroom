# Set up The Deal Floor

[Home](../README.md) · [Player guide](HOW-TO-PLAY.md) · [Facilitator run of show](RUN-OF-SHOW.md) · [LAN and remote hosting](HOSTING.md)

## Download

1. Sign in to GitHub if the repo is private. Choose **Code → Download ZIP** on the repo home page. Extract the whole ZIP to a folder you can write to. A ZIP preview can show the files, but the launcher needs an extracted copy. Or copy the clone URL from **Code** if you use Git.
2. Install [Node.js](https://nodejs.org/en/download) **22.12 or later**. After installation, open a new terminal and check `node --version` and `npm --version` if needed. Node.js includes npm.
3. Open the extracted folder that contains `package.json`, `Launch.cmd`, and `Launch.command`. The [launchers](#launch-on-one-computer) handle npm on first run. Internet access is needed for the initial npm download.

## Launch on one computer

| Computer | First run |
| --- | --- |
| Windows | Double-click [`Launch.cmd`](../Launch.cmd) in the extracted folder. |
| macOS | Open [`Launch.command`](../Launch.command) from the extracted folder. If it does not open as a script, open Terminal in the project folder and run `node tools/launch.mjs`. |
| Linux or terminal on any platform | From the folder with `package.json`, run `node tools/launch.mjs`. |

The launcher runs `npm ci` when it needs to install the pinned dependencies. It then starts the game and opens the presenter in your default browser. Keep the launcher terminal running while you play. The next run skips installation when its dependencies and lockfile match.

If you prefer manual control, open a terminal in the project folder and run `npm ci` followed by `npm start`. Open the presenter address printed in the terminal.

1. Open [the presenter](http://127.0.0.1:8787/present/). A fresh regular launch, including `?go=1`, opens the fictional beverage story. If a saved-room choice appears, use **Resume** to recover that room or **New game** for a fresh class. Form discussion groups, take the first poll, reveal the 90-day nonexclusive pilot, take the second poll, then compare a distribution alliance, a joint venture and a merger. Phone voting is optional. Use Right/PageDown to advance and Left/PageUp to revisit the pre-poll story slides. Fizz attempts one muted pour on each entry to its slide. If playback is blocked, select **Play pour**. The 2:00 poll and 1:30 revote show a QR, its matching player URL, a countdown, and live counts and bars by choice. Right/PageDown closes voting early and the timer closes it at expiry. Use the 30-second controls to adjust the timer. Each close shows placements and counts, with ties marked and a separate no-votes message. Right from the first results shows the Insight pilot, then opens the revote. Right from the second results shows the before/after counts, then the title. Right/PageDown or **START** opens Join in the same room. Top Exit asks for confirmation and closes the room from any phase.
2. The first poll creates the room and QR even for discussion only. Join uses that same QR and room code. Voters can keep their tabs open, and other students can scan at Join. To test on the host computer, open [the player page](http://127.0.0.1:8787/play/) in a second tab and enter the four-letter code. For two simulated phones on one computer, use a separate browser profile or an incognito window to keep the devices separate.
3. For rehearsal, use the practice shortcut (`/present/?go=1&bots=1`) to open a separate room with bots, or press `D` on Join to add practice players. When exactly two phones have claimed different groups, the presenter also offers **Auto-fill on Next** to populate the remaining teams for rehearsal. Turn bots and auto-fill off for a live class.
4. End the room on Wrap with **End game & exit**, then confirm. The next class can start a fresh room. Stop the local server with `Ctrl+C` when finished for the day.

## Set up a classroom

1. Connect the host computer and phones to the same trusted network. Stop the first-run server with `Ctrl+C`. From a terminal in the extracted folder, run `node tools/launch.mjs --lan`. The launcher prints possible local IPv4 addresses. Choose the address for the network the phones are on. An operating-system firewall may ask about allowing incoming connections. Use the settings approved for the class.
2. In the host browser, open `/present/` using that LAN address and port. With the default port, the address has the form `http://<host-LAN-address>:8787/present/`. QR and player URLs use the address from this browser tab.
3. Before class, scan a practice room’s QR from a phone on the same network. If scanning is awkward, open `/play/` at the same address and enter the four-letter code. Set the projector to mirror the host display. The [run of show](RUN-OF-SHOW.md) has the speaking cues, controls and a fallback if the network blocks phone access.

For participants on a different network, see [Tailscale Serve or Funnel](HOSTING.md#remote-access-through-tailscale). GitHub Pages is optional for documentation and does not run the room server. [Hosting choices](HOSTING.md#where-github-pages-fits)

## Solve setup problems

| Symptom | What to check |
| --- | --- |
| `node` or `npm` is unknown | Install Node.js and reopen the terminal. |
| npm cannot find `package.json` | Open the terminal in the extracted project folder. |
| The port is already in use | Close an extra game window or run `node tools/launch.mjs --port 8791`. Use the same port on every URL. Combine with `--lan` for phones if needed. |
| A browser tab did not open | Copy the **Presenter on this computer** address printed by the launcher into a browser. The launcher intentionally prints addresses in LAN mode. |
| QR works on the host but not a phone | Open the presenter at the LAN address. `127.0.0.1` always means the device itself. Check firewall and Wi-Fi isolation. |
| Presenter reloads during class | Choose **Resume** and keep the phones on the current room code. |

The default server listens only on the host computer. Use `--lan` on a trusted network. Share the participant QR or `/play/` link, and use the presenter on the projected computer. See [classroom operation and privacy](../SECURITY.md).
