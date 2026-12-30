# Epix Mail

Encrypted peer-to-peer mail on [EpixNet](https://epixnet.io), with a Gmail-style interface and group conversations. The connected EpixNet node encrypts and decrypts messages; use a node you trust.

Mail requires the xID Xite to open your inbox. If xID is missing, EpixNet
asks before downloading it. Choose **Try again** to resume after declining or
losing the connection. Epix Lockr remains optional for PDF previews.

## Features

- Message encryption through the EpixNet node’s channel API
- Group conversations: send to many recipients, replies go to every member (reply-all), the whole thread is readable by the whole group
- Gmail-style layout: conversation list, thread view with inline reply, folders
- Folders include Inbox, Starred, Archived, Junk, Sent and Outbox
- Junk: mark a sender as spam and their current and future conversations move to Junk
- Search over the connected node’s decrypted mail index (subject, body, participants)
- Contacts page with per-person message button and spam toggle
- Live updates: new mail appears as it syncs, no refresh needed
- xID names and profile picture references from the chain
- Markdown in message bodies
- Deep link: `?to=<name>` opens the composer prefilled (used by the Epix Post profile Message button)
- Responsive: desktop rail, icon rail on narrow windows, top bar + bottom nav + FAB on mobile; light and dark themes
- 10 language translations, resolved client-side

## Structure

```
epix1pvta40a8d944w3npr9ztqrfh3wec53hh2je4fa/
├── index.html
├── content.json
├── LICENSE                # MIT
├── css/
│   └── all.css            # Token-based stylesheet (Epix UI kit, indigo accent)
├── img/
│   └── logo.svg
├── js/
│   ├── EpixMail.js        # Main app: routing, settings, live updates
│   ├── Shell.js           # Rail / top bar / bottom nav / account block
│   ├── StartScreen.js     # Onboarding (choose xID, generate keys)
│   ├── User.js            # Identity and mailbox state
│   ├── Channel.js         # Node channel API calls
│   ├── ThreadStore.js     # Loads and presents threads from the node
│   ├── Message.js         # Conversation list row
│   ├── MessageList.js     # Generic folder view (full reconcile by key)
│   ├── MessageListThreads.js  # Inbox/Starred/Archived/Junk filters
│   ├── MessageListSent.js # Sent and Outbox views
│   ├── MessageLists.js    # Folder registry + search state
│   ├── MessageThread.js   # Thread view with inline reply-all
│   ├── MessageCreate.js   # Compose modal with recipient chips
│   ├── SearchBar.js
│   ├── ContactsPage.js
│   ├── lib/               # Maquette, EpixFrame, marked
│   └── utils/             # Crypto, Animation, Menu, Translate, SearchIndex, ...
├── languages/             # es, fa, it, nl, pl, pt-br, sk, sl, zh, zh-tw
└── data-default/
    └── users/
        └── content-default.json
```

## Message processing and privacy

`js/Channel.js` calls the connected node's `channelSessionInfo`, `channelSend`,
`channelThreads`, `channelConversation`, and `channelSearch` commands. The node
handles message encryption, decryption, indexing, and search. This replaces the
legacy per-user mail-file architecture described in earlier versions of this README.

The inbox listens for `channelEvent` and reads the private channel index
again when the wrapper reconnects. EpixFrame's `watchDbQuery` reads shared
Xite tables. Mail keeps conversation and identity data out of those queries.

Each device displays the messages in its own channel index. The node stores a
sent message on the sending device and delivers it to the recipient's linked
devices. A second device linked to the sender can therefore show the incoming
replies while missing messages sent from the first device.

Message content is plaintext in the mail UI and in the node while being processed.
The node maintains a local decrypted index. Its optional `channel_encrypt_at_rest`
setting is off by default in the current node source; do not assume that message
content or local files are always encrypted at rest. Device access, recipients,
and the operator of a remote node remain trust considerations. Encryption does
not prevent a recipient from copying or sharing a message.

When a contact with a public xID Lockr picture appears on screen, EpixNet
requests that signed image on demand and can seed it to peers. Peers serving
an image may see which picture was requested. If the picture is missing,
Mail shows the contact's initial. Existing web avatars use their original hosts.

xID integration and peer networking use supporting network infrastructure.
The application does not provide a guarantee of anonymity or delivery.

## Share files and films

Choose **Attach from Lockr** in the editor to select existing files. You
can also drop files or paste a screenshot into the draft. Choose the
destination in Lockr and review the file permissions before uploading.
When the links appear, review the draft before sending the message.
Cancel a pending attachment to keep editing without it.

Thumbnail creation is off by default. In **Review attachments**, check
**Create thumbnails for these images and videos** for this batch only.
For a shared public file, choose **…** then **Show thumbnail** to view
the small image or video poster. Unlock private thumbnails in Lockr.

Paste a copied xID picture or Lockr file address into a message or reply.
Mail converts the body link to `epix://` before encryption. The subject stays
unchanged. Only opening a message can load its inline pictures. Mail keeps
external Markdown images as text. Sharing a link does not give recipients
access to an encrypted file.

The reader uses their own EpixNet port. Signed xID pictures load on demand
and stay pinned to the copied revision. Code examples and other URLs keep
their original text.

For other Lockr files, **Show** requests read permission for the source
Lockr. After approval, the viewer checks the manifest, catalog and selected
public file. It supports images, audio, video and PDFs. Use **Open in Lockr**
for encrypted files. Keep password links private and send the password
separately.

Paste a DeFlix film link (`epix://<address>/?Watch/<id>`) or a signed
media link from another Xite (`epix://<address>/<path>?sha512=<digest>`).
You can also paste the local URL from your browser. Choose **Show** and
approve the source Xite to start streaming. For a film link,
**Open source Xite** takes you to the original film page.

The [EpixFiles viewer](https://github.com/EpixZone/epixframe) reopens
visible previews when the read grant, file and any required viewer are
already on the node. Missing files stay behind **Show**. Reopening never
downloads missing content or asks for access. Only the configured xID
photo slot can load without a grant.
See `js/utils/SharedFiles.js` for the integration.

Choose **Show** for images, audio, video and PDFs. **Download** saves a ZIP
through the browser. For a Lockr ID, a filename in the Markdown link title
can suggest an icon before access is granted. The signed catalog determines
the file type. Opening the page never saves an archive.

Choose **…** then **Open source lockr** to open that file in the owner's
Lockr. A personal Lockr is an independent clone of the template. Only the
owner sees file management controls. For ordinary signed paths and user
slots, **Open source Xite** opens the publishing Xite.

**×** closes the preview. For optional downloads, EpixNet asks before
removing the local copy. Dismiss the prompt to keep it. Leaving the page
keeps your downloads.

Select the signal bars on an audio or video player to see downloaded
chunks, buffering, speed and peer details.

Include `js/lib/epix-files.js`, `js/utils/SharedFiles.js` and
`lockr-worker.js` when signing a release. Keep the worker local so it
can serve ranges from this Xite. Only PDFs need the optional Epix Lockr
Xite declared in `content.json`. EpixNet asks before downloading it.
The viewer loads three [pinned scripts from Epix Lockr](https://github.com/EpixZone/EpixLockr-Xite/blob/3d73aba10d6df2527fcb6f74e19415023ac2f9f8/docs/shared-viewer.md)
from the installed copy. Update the address and all three hashes together
when changing releases.

## Tech stack

- Vanilla ES6 JavaScript (no build step)
- Maquette virtual DOM
- EpixFrame WebSocket bridge
- Channel encryption and storage via the EpixNet node
- All JS wrapped in IIFEs

## Outbox

Open **Outbox** below **Sent** to see your pending messages. The badge
counts each message once, even when it goes to multiple devices or waits
for several people's keys. Select a message to open its conversation.
When a message needs to be sent again, open it in **Sent**.

Mail shows linked-device sync separately. Sync copies and automatic key
updates never increase the badge. A message leaves Outbox when a peer
stores the outgoing records and no recipients are still waiting for keys,
or when sending stops. This does not confirm that anyone read it.

The folder requires a node that supports `channelOutbox`. On older nodes
Mail links to Sent and explains why a separate count is unavailable.

## Background alerts on Android and iOS

In Epix Mail, open **Settings** and turn on **Background alerts on this
device**. Confirm the request in EpixNet. Set a nonzero background sync
interval in **EpixNet Config** and allow notifications in your phone’s
settings. The OS decides when checks run. Alerts omit the sender and
message content.

This grant applies to the current mail xite on this device. Turning off
**New-mail notifications** also revokes the device grant. Turning the
master switch back on leaves background alerts off until you approve
them again. **Browser pop-ups** apply while Mail is open and can include
a preview. Desktop and older nodes keep their existing pop-up controls.

## Tests

Run `node --test .github/tests/*.test.cjs` for the unit tests. With Playwright
and Chromium installed, run `node --test .github/tests/private-channel.browser.cjs`
to check incoming mail, identity filtering and reconnects using sample data.

## Release steps (site owner)

1. Validate the xite against the target EpixNet node version and its channel API.
2. Sign the changed xite content and publish it using the owner's signing workflow.
   Source changes alone do not update signed content already distributed to peers.

## License

MIT
