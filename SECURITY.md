# Classroom operation and privacy

- The local host listens on loopback by default. Use `--lan` for a trusted classroom network. Use a dedicated host or network with appropriate access controls if adapting it for a wider audience.
- The personal classroom host, access credentials, environment files, old room state and class records are outside this repository. The local installation uses no external credentials, analytics or tally service.
- Each fresh room generates a server-issued presenter key. Keep the presenter browser and its storage private. Share the player URL or QR, which carries the room code. Ending the game stops that room's interaction.
- Room state is stored under `.local-state/` by default. Keep this folder out of commits or transfers. The game uses anonymous device identifiers and group numbers. Avoid asking students to enter personal data through adaptations.
- For suspected exposure, stop the host, end the affected room if possible, then start a fresh room. Report reproducible security issues privately through GitHub's private vulnerability reporting if enabled. Use test room codes in reports.
