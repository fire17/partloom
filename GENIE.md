# Genie Link in Partloom

[Open the public studio](https://3d.akeyo.io/). The public page runs the templates, STL viewer, local export and sample catalog. The site automatically finds the shared workshop. The host must stay online and awake. A green Genie Link dot indicates a workshop connection. Check the P2S bridge separately.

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

## Invite the team

1. In an owner browser open **Genie Link → העתקת קישור לצוות**. Share the same link privately with your two collaborators. Each opens it once and enters the room automatically. The link admits the first two new browser identities within seven days. Opening it again on a device that already has access uses no slots. A fresh link replaces the previous one. You can also cancel an unused link.
2. Anyone opening [the plain studio URL](https://3d.akeyo.io/) is automatically detected while the host is online. The owner can see new browsers in **Genie Link** and tap **אישור** once for each device. Confirm who is joining before granting access. A display name identifies a browser in the list but proves nothing about its owner. A waiting browser can still use local tools. It has no access to the shared workshop or the host account.
3. A member can rename their device in **Genie Link**, use the host's Codex account to design models, see shared requests and files, and manage the print queue. Only owners can invite others or use the separate Desktop chat. Browser identities are remembered on that device. Clearing site data or switching browsers creates a fresh identity.
4. For first-time owner setup, open [the local host](http://127.0.0.1:4317/) on the Mac. Choose **Genie Link → פתיחת האתר כבעלים**. To give your personal phone owner access, admit it first and select **מכשיר שלי** on the Mac. Owner access allows sending instructions with the permissions of the selected Desktop conversation. Keep it to your own trusted browsers.
5. Use **הסרה** for an individual member or **ביטול גישה לכל המכשירים** on the host to revoke every device and link. Revocation does not delete previously downloaded files or retract a task already sent to Codex. The browser removes invitation fragments from the address bar and stores its identity locally. Treat a team link as private until used or cancelled. Only deploy code you trust to this origin.

## Live updates and reliability

Opening the site sends the device's public identity and a short display name to the host. Room events prompt live updates of progress and results on each connected browser. Background tabs may be suspended by the device. Work continues on the Mac. Each request stores the sender's display name at submission.

Up to three shared Genie requests run at once. Further requests wait in a persistent queue. The host records each submission ID so a retry does not start another copy. When browser storage is available, Genie keeps unsent requests and attachments in IndexedDB until the host acknowledges them. Reopen the same browser profile after losing a connection. A request already running when the host shuts down is marked interrupted on restart, so check its status before sending it again. Print queue operations are separate from automatic retries.

## Workflows

- **Genie** sends your text and optional reference image or four video frames to a separate Codex session on the host account. Requests and returned models are shared in the shared workshop. The signed-in account's usage limits apply. A local Manifold worker builds a single solid from up to 48 operations on boxes, cylinders, frustums, ellipsoids and hexagonal prisms. Models outside this range require other design work. Verify dimensions, clearances, strength, orientation, support, licensing and intended use before printing.
- Stay in the studio after submitting a Genie design. The host builds each complete operation as it arrives. Your tab follows your submission and keeps your camera and color. Teammates can choose **צפייה בסטודיו** in Requests. **חזרה למודל הקודם** leaves the build running. **עצירת התכנון** cancels it and can still incur usage. Selecting another model detaches the preview.
- The activity log and bar use the current pass’s actual feature count, solid operations and geometry check. While no total is known, including during visual review, the bar is indeterminate. On slow links the browser skips intermediate snapshots. Live previews stop above 40,000 triangles for responsiveness. Full results support up to 250,000 triangles. Interim geometry stays in memory on the host and cannot be queued from the studio.
- On each successful build the geometry worker renders the binary STL from two opposing oblique views, above and in front. The same isolated Codex session receives that PNG, measured bounds, volume, triangle count and current plan. It compares these to the request and any references, then accepts the design, proposes edits or describes remaining limitations. Each edit is rebuilt and reviewed. Failed geometry checks can also use a pass for repairs. The limit is three builds and 180 seconds per request. An unresolved reviewed model is marked as a draft. An unreviewed model cannot be marked ready. A visual check does not prove a safe fit or successful print.
- The final design opens automatically. **ארבע זוויות** shows the exact saved image and public finding from each visual pass. **בקשת שינוי** creates a revision from the prior plan. For text-only designs **בדיקה חזותית** or **בדיקה נוספת** starts a fresh review as a new revision. Use **קישור למודל** to copy a link for existing workshop members. The link works within the latest 100 requests and grants no access by itself. The version comparison uses original bounds and solid volume independent of preview scale.
- **צ׳אט** submits an owner-only text message to the configured Desktop thread. The host matches the specific turn and displays only public assistant updates and the final answer. It does not copy the rest of the conversation into the site. If another process owns the conversation, this route uses its shared queue. Keep Desktop open and signed in. If the message stays queued, open the target conversation and check its queue. Automatic wake depends on the owning client. Check Desktop before retrying an interrupted request. Removing a card does not retract a queued message or stop a Desktop turn. The assistant can return an STL via `npm run desk -- deliver ID model.stl "Review this design"`.
- **תבנית** uses the existing template interpreter. Unpaired use stays local. For paired users messages are saved in the workshop, with separate opt-in analysis if an API model is configured.

## Deployment

GitHub Pages publishes only the generated public files in `docs/` from main. Run `npm run pages` after editing the frontend and commit the generated files too. Review changes before pushing. For a new host, run `node scripts/discovery.js` while it is running and deploy the updated `docs/room.json`. This file contains only the public Iroh address. It does not grant membership. The browser loads the [Genie Assistant](https://github.com/fire17/Genie-Assistant) Iroh module and [license](docs/link/LICENSE.txt) from the same origin on demand. Partloom uses its own `genie/partloom/1` application protocol. It has no public HTTP endpoint for the private host. Desktop and print-bridge keys stay on the host. The SQLite databases, pairing identity and local thread configuration are excluded from Git and source archives.

The test suite covers solid construction, size and connectivity failures, pairing expiry metadata, revocation, device access, local requests and file delivery. Standard CI does not contact a real Codex account, relay private data or run a printer.
