# Genie Link in Partloom

[Open the public studio](https://3d.akeyo.io/). The public page runs the templates, STL viewer, local export and sample catalog. Pair a trusted device to use a private workshop. The host must stay online and awake. A green Genie Link dot indicates a workshop connection. Check the P2S bridge separately.

## Start the Mac host

Use a signed-in Codex CLI with app-server support, Node.js 22.16 or later and Python 3.11 or later. The optional direct chat route uses the local Codex control socket on macOS. For a first installation run these commands from the project directory.

```sh
npm ci
npm run build
python3 -m venv .venv
. .venv/bin/activate
python3 -m pip install -r server/requirements.txt
npm run linked
```

The host listens on loopback. The Python process connects over Iroh. To select an interpreter, set `PARTLOOM_PYTHON`. If an ordinary local server is already running on port 4317, stop that server before starting the linked one. Keep the linked process open. Use Ctrl+C to stop it.

To route owner messages to a specific existing Desktop conversation, set `PARTLOOM_THREAD_ID` to that thread's UUID before starting the host. Alternatively, store only that UUID in the host's private `.data/thread.id` file. On a configured Mac, `Start.command` starts linked mode when this file exists. Without a thread ID you can still generate designs.

## Connect devices

1. Open [the local host](http://127.0.0.1:4317/) on the Mac and click **Genie Link**.
2. Choose **פתיחת האתר כבעלים** to open the public domain in your personal browser. Use **חיבור טלפון אישי כבעלים** only for your own phone. Owner access allows sending instructions with the permissions of the selected Desktop conversation. Protect this device like the Mac.
3. Use **יצירת קוד לסדנה** for a trusted collaborator. They can generate designs using the host's Codex account, view, upload and remove workshop files, and submit or cancel print jobs. They cannot send messages to the owner's Desktop chat, read its private request cards or issue invitations.
4. An invitation expires in five minutes and can be used once. The browser removes the fragment from the address bar and stores a device identity for that origin. Never publish an invite, screenshot a QR code or commit the data folder. Only use a deployment whose publisher you trust. A future script on that origin could access the browser's identity.
5. **ניתוק הדפדפן** forgets a browser locally. Use **ביטול גישה לכל המכשירים** on the host to invalidate every remote device and unused invitation. This does not delete local downloads or requests already sent to Codex.

## Workflows

- **Genie** sends your text and optional reference image or four video frames to a separate Codex session on the host account. Requests and returned models are shared in the paired workshop. The signed-in account's usage limits apply. A local Manifold worker builds a single solid from up to 48 operations on boxes, cylinders, frustums, ellipsoids and hexagonal prisms. Models outside this range require other design work. Verify dimensions, clearances, strength, orientation, support, licensing and intended use before printing.
- The activity log records streamed feature names, actual geometry operations and validation. A bar has no percentage until there is a known operation count. For N features the denominator is N feature specifications, N solid operations and one final check. The percentage counts work units. Stop cancels an ongoing design. A cancelled request can still incur usage.
- Choose **בקשות → פתיחה בסטודיו** to review. **בקשת שינוי** uses the previous construction plan. Switch between versions while keeping the camera view. The change summary compares the original mesh bounds and solid volumes, independent of preview scale. A slicer estimates filament use separately. Approval for printing is separate.
- **צ׳אט** submits an owner-only text message to the configured Desktop thread. The host matches the specific turn and displays only public assistant updates and the final answer. It does not copy the rest of the conversation into the site. If another process owns the conversation, this route uses its shared queue. Keep Desktop open and signed in. If the message stays queued, open the target conversation and check its queue. Automatic wake depends on the owning client. Check Desktop before retrying an interrupted request. Removing a card does not retract a queued message or stop a Desktop turn. The assistant can return an STL via `npm run desk -- deliver ID model.stl "Review this design"`.
- **תבנית** uses the existing template interpreter. Unpaired use stays local. For paired users messages are saved in the workshop, with separate opt-in analysis if an API model is configured.

## Deployment

GitHub Pages publishes only the generated public files in `docs/` from main. Run `npm run pages` after editing the frontend and commit the generated files too. Review changes before pushing. The browser loads the [Genie Assistant](https://github.com/fire17/Genie-Assistant) Iroh module and [license](docs/link/LICENSE.txt) from the same origin on demand. Partloom uses its own `genie/partloom/1` application protocol. It has no public HTTP endpoint for the private host. Desktop and print-bridge keys stay on the host. The SQLite databases, pairing identity and local thread configuration are excluded from Git and source archives.

The test suite covers solid construction, size and connectivity failures, pairing expiry metadata, revocation, device access, local requests and file delivery. Standard CI does not contact a real Codex account, relay private data or run a printer.
