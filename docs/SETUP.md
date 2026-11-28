# Set up The Deal Floor

[Home](../README.md) · [Player guide](HOW-TO-PLAY.md) · [Facilitator run of show](RUN-OF-SHOW.md)

## Download

1. On the GitHub repository home page, choose **Code → Download ZIP**, then extract the ZIP. If you use Git, copy the repository URL from the same **Code** menu and clone it instead.
2. Install [Node.js](https://nodejs.org/en/download) **22.12 or later**. In Windows Terminal, macOS Terminal, or your Linux terminal, run `node --version` and `npm --version` to confirm both are available.
3. Open a terminal in the extracted folder. You should see `package.json` at that level. Run `npm ci` once per download to install dependencies and build the browser files. This first step uses internet access to reach the public npm registry. The game then runs locally.

## Launch on one computer

```sh
npm start
```

1. Leave the terminal running and open [the presenter](http://127.0.0.1:8787/present/). Click **Start**. When prompted, choose a new game for a different class or **Resume** to recover the current room.
2. Open [the player page](http://127.0.0.1:8787/play/) in a second tab and enter the four-letter code. For two simulated phones on one computer, use a separate browser profile or an incognito window to keep the second device separate.
3. In the presenter, press `D` on Join to add practice players. When exactly two phones have claimed different groups, the presenter also offers **Auto-fill on Next** to populate the remaining teams for rehearsal. Turn bots and auto-fill off for a live class.
4. End the room on Wrap with **End game & exit**, then confirm. The next class can start a fresh room. Stop the local server with `Ctrl+C` when finished for the day.

## Set up a classroom

1. Connect the host computer and phones to the same trusted network. Find the host's local IPv4 address in its network settings. Start the game with `npm start -- --lan`. An operating-system firewall may ask about allowing incoming connections. Use the network and access settings approved for the class.
2. In the host browser, open `/present/` using that LAN address and port. For example, if your host address is `192.168.1.40`, open `http://192.168.1.40:8787/present/`. Use the address for your actual computer. QR and player URLs use the address from this browser tab.
3. Before projecting, scan from a phone on the same network. If scanning is awkward, open `/play/` at the same address and enter the four-letter code. Set the projector to mirror the host display. The [run of show](RUN-OF-SHOW.md) has the speaking cues, controls and a fallback if the network blocks phone access.

## Solve setup problems

| Symptom | What to check |
| --- | --- |
| `node` or `npm` is unknown | Install Node.js and reopen the terminal. |
| npm cannot find `package.json` | Open the terminal in the extracted project folder. |
| The port is already in use | Stop the other service or run `npm start -- --port 8791`. Use the same port on every URL. Combine with `--lan` for phones if needed. |
| QR works on the host but not a phone | Open the presenter at the LAN address. `127.0.0.1` always means the device itself. Check firewall and Wi-Fi isolation. |
| Presenter reloads during class | Choose **Resume** and keep the phones on the current room code. |

The default server listens only on the host computer. Use `--lan` on a trusted network. Share the participant QR or `/play/` link, and use the presenter on the projected computer. See [classroom operation and privacy](../SECURITY.md).
