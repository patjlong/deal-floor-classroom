# Host The Deal Floor for other players

[Home](../README.md) · [First-time setup](SETUP.md) · [Architecture](ARCHITECTURE.md)

The included Node.js server serves the player, the presenter, and the room API from the same address. One computer runs the server. Players open the QR link in a browser.

| Situation | Use | What participants need |
| --- | --- | --- |
| Test alone or rehearse on one computer | The default loopback address | A browser tab for the player and a tab for the presenter. |
| Phones share a trusted and reachable local network | `--lan` and the host's LAN IP | A browser and a network that allows devices to reach each other. |
| Devices already have access to the same Tailscale network | Tailscale **Serve** | Tailscale access on participating devices. |
| Participants are off-network or cannot join the tailnet | Tailscale **Funnel**, when internet access is approved | The server's HTTPS address. Player devices only need a browser. |

```mermaid
flowchart LR
  P[Presenter browser] --> A[One shared game address]
  M[Player phones] --> A
  A -->|Same trusted LAN| H[Node game host]
  A -->|Optional remote HTTPS access| T[Tailscale Serve or Funnel]
  T --> H
  H --> R[Room state and game assets]
```

## Same-room Wi-Fi

1. Install and test the game once using [first-time setup](SETUP.md). Stop the local test server when finished.
2. Open a terminal in the project folder and run `node tools/launch.mjs --lan`. The launcher prints possible host addresses. Pick the IPv4 address for the host network the phones can reach.
3. Open that address followed by `/present/`, such as `http://<lan-address>:8787/present/`. The presenter builds its QR from the browser address. A QR using `127.0.0.1` works only on the device where it was opened.
4. Scan from a separate phone and confirm that the correct room loads. Join a group, pick a company, and check that it appears on the projector. Use the four-letter code on the player page if scanning is awkward.

Guest or campus Wi-Fi can isolate peers. If the host page works and the phones cannot reach the address, check that everyone is on the same network and that the firewall allows incoming connections on port 8787. Use an approved alternate network or the facilitator guide's spoken fallback if peer traffic remains blocked.

## Remote access through Tailscale

1. [Install Tailscale](https://tailscale.com/download) on the host, then sign in and confirm that the Tailscale CLI works. On macOS, follow the [Tailscale CLI notes](https://tailscale.com/docs/reference/tailscale-cli) for the installed variant. If the tool asks you to enable HTTPS, follow [Tailscale's HTTPS setup](https://tailscale.com/docs/how-to/set-up-https-certificates) using your own tailnet settings.
2. In the game folder, run your first local setup if you have not already. Stop the local test and start the host with `npm start`. Keep the default loopback binding for either Tailscale option.
3. Choose one sharing option in a second terminal on that host.

### Serve · devices on your tailnet

```sh
tailscale serve --bg --https=443 http://127.0.0.1:8787
tailscale serve status
```

Use the HTTPS address printed by Tailscale. Participants' devices must be able to reach the host through your tailnet's access rules. [Tailscale Serve reference](https://tailscale.com/docs/reference/tailscale-cli/serve)

### Funnel · browsers on the public internet

Use this option when you have permission to expose the classroom app and need players outside the tailnet. Follow [Funnel's requirements](https://tailscale.com/docs/features/tailscale-funnel), including MagicDNS, HTTPS, supported clients, and the tailnet's Funnel permission. Funnel exposes the game host over the public internet. Use a short-lived classroom session and stop sharing after play.

```sh
tailscale funnel --bg --https=8443 http://127.0.0.1:8787
tailscale funnel status
```

Tailscale reports the address and port. Use the exact printed address in the presenter. If serving both games from one host at the same time, use separate HTTPS listener ports. Funnel allows 443, 8443, and 10000. Serve and Funnel cannot share the same listener port on the same host. [Tailscale Funnel reference](https://tailscale.com/docs/reference/tailscale-cli/funnel)

### Test and close

1. Open the chosen HTTPS address plus `/present/` in your browser. Open the QR from a second device on the intended connection. Check that joining and choosing a company updates the board. End the test room and verify that the phone sees **Game ended**.
2. Show only the QR or player link (`/play/`) to participants. The browser running the presenter keeps the control credential for its own room.
3. When finished, disable the exact proxy you enabled, then stop the Node process. Run only the command for the sharing mode you used.

```sh
tailscale serve --bg --https=443 http://127.0.0.1:8787 off
tailscale funnel --bg --https=8443 http://127.0.0.1:8787 off
```

## Where GitHub Pages fits

[GitHub Pages](https://docs.github.com/en/pages/getting-started-with-github-pages/about-github-pages) serves static files. You can use it for a project overview, screenshots, or a link to the game host. The full classroom game needs the included Node server to handle rooms and live results. Keep the player and presenter on that host's address. There is no mandatory Pages deploy, second repository, or relay to install.

See [classroom operation and privacy](../SECURITY.md) before exposing a host and [architecture](ARCHITECTURE.md) for the runtime boundaries.
