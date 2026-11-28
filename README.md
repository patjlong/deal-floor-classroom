# The Deal Floor

The Deal Floor is a 15–20 minute simulation created for a JMU strategic management class. Students scan a QR code, take a role in a company, negotiate one deal and watch the results on a shared projector. A final individual drill asks them to compare an acquisition, a merger and an alliance before choosing a path.

## Download and run

1. In this repository, select **Code → Download ZIP**. Extract it and open a terminal in the folder containing `package.json`. Installing [Node.js](https://nodejs.org/en/download) **22.12 or newer** gives you both `node` and `npm`.
2. Run these commands. The initial install downloads the dependencies. After that, the game serves its scripts, images and game traffic locally.

   ```sh
   npm ci
   npm start
   ```

3. Open **http://127.0.0.1:8787/present/**. Click **Start**. Open the QR destination in a second browser tab to test the phone side on the same computer.
4. Stop the server with **Ctrl+C** when finished. **End game & exit** ends the room for its phones while leaving the server running for another group.

Git users can clone the repository instead of downloading the ZIP. If port 8787 is occupied, use `npm start -- --port 8791` and use 8791 in the URLs below.

### Run it with student phones

1. Put the host computer and students' phones on a trusted network that permits devices to reach each other. Get the host computer's LAN IPv4 address from its Wi-Fi or network settings.
2. Start the server with `npm start -- --lan`. Open the presenter using **the LAN address**, such as `http://192.168.1.40:8787/present/`. The QR uses the address you opened, so a QR made from `127.0.0.1` only works on the host computer.
3. Scan from a second device before class. If scanning is awkward, open `/play/` at the same host and port and type the four-letter room code. If campus Wi-Fi prevents device-to-device access, use an approved shared network, share a working device or use the spoken fallback in the guide.

The default server listens only on the host computer. `--lan` makes the classroom server accessible on the local network. Keep this classroom instance on a trusted network. Publishing the source on GitHub provides the download and docs. Live play needs the included server.

## Play

1. **Join.** Scan once. Select your discussion-group number. The first participant in the group chooses a company. Everyone keeps the same tab open. Tap **Show my intel**.
2. **Share information.** The CEO sees strategy, the CFO sees cost, Due Diligence checks risk, Integration sees fit, and the Board sees regulatory warnings. With fewer phones, roles are combined. Speak up with one useful fact from your screen.
3. **Trade.** Tap **Make an offer**, select a target and choose **Buy**, **Merge** or **Team up**. Each structure changes cost, potential benefits and risk. Your group votes first and a claimed target votes to accept. A free Computer company can accept an eligible offer. Each company can close one deal.
4. **Watch the reveal.** The projector shows fit, price, risks and the outcome. Your phone shows the result once your deal is revealed. Scores are a teaching model.
5. **Take the individual drill.** Pick a reason for and against each of Acquire, Merge and Ally. Tap a final choice to submit. The presenter reveals the announced real-world choice. Green indicates a match and red indicates a different choice. The reasons are discussion prompts.

## The facilitator's guide

- [Run of show](docs/RUN-OF-SHOW.md) includes the setup, speaking script, projector controls, phone support and shutdown. [Printable PDF](docs/RUN-OF-SHOW.pdf)
- [One-page classroom cues](docs/CHEAT-SHEET.md) follows the same sequence at a glance. [Printable PDF](docs/CHEAT-SHEET.pdf)
- [How it was built](docs/HOW-IT-WAS-BUILT.md) describes content, code, visuals and testing.
- [Asset credits and permissions](docs/ASSET-CREDITS.md) documents the source and scope of branded media.

## Develop and test

Edit source under `play/`, `present/`, `shared/` or `assets/`, then run `npm run build` to refresh the served files. Worker changes take effect after restarting the server. `npm test` checks the engine, room and client. With the server running, `npm run e2e` exercises a complete room through the API. For browser tests, run `npx playwright install chromium webkit` and then `npm run e2e:browser`.

The live backend generates one presenter key per room. No external API key, account, school login or preconfigured relay is needed. The key stays in the presenter's browser. Share the player link or QR with students.

The original source code is available under [MIT](LICENSE). Company logos and branded product artwork retain their own terms. See the asset credits before redistributing or reusing them.
