# Thunderbird Companion

Show Thunderbird unread mail in the Noctalia bar and open a compact recent-mail
panel without configuring IMAP or SMTP twice. Thunderbird remains responsible
for accounts, credentials, synchronization, composing, and message storage.

## Plugin

| Field | Value |
| --- | --- |
| ID | `mdj2812/thunderbird-companion` |
| Entries | Bar widget: `mail`; panel: `inbox`; service: `bridge` |

## Requirements

- `thunderbird` 128 or newer provides the mailbox and companion MailExtension
  APIs.
- `python3` builds the bundled MailExtension, runs the bundled
  native-messaging host, and installs the bridge when you select **Set up bridge**.
- `xdg-open` opens the generated extension package directory on request.

The bridge currently targets a native Linux Thunderbird installation. Sandboxed
Flatpak and Snap builds may not be able to launch host native-messaging
applications.

## Setup

1. Enable the plugin's `bridge` service entry and open the panel.
2. Select **Set up bridge**. No terminal interaction is required: the plugin
   validates the bundled bridge against `bridge-version.json`, installs the
   native host, builds the XPI from the readable bundled source, and shows the
   manual extension-installation actions in the panel. It does not open
   external windows automatically.
   Specifically, the setup:
   - installs the native host, release marker, and XPI under
     `$XDG_DATA_HOME/noctalia-thunderbird-companion/` (under
     `~/.local/share/` when `XDG_DATA_HOME` is unset);
   - registers it in `~/.mozilla/native-messaging-hosts/`; and
   - keeps the generated package as `thunderbird-companion.xpi` in that data
     directory.
3. Select **Open Add-ons** and **Open package folder** in the panel, then drag
   `thunderbird-companion.xpi` into Thunderbird Add-ons and approve its
   account/message/native-messaging permissions.

Thunderbird deliberately has no unprivileged command-line API for silently
installing an extension. The final drag and permission approval are therefore
kept as the one required security confirmation; setup automates everything
around it. The bridge connects automatically after installation.

The bridge does not use an independent update channel. Its readable source and
compatibility metadata ship with the plugin. When a plugin update requires a
different bridge version or protocol, the panel reports **Companion update
required** and rebuilds both local components from that plugin revision.

Thunderbird must be running for live mailbox state and message actions. The
panel keeps the last snapshot when Thunderbird is closed.

## Usage

Add the **Thunderbird Companion** `mail` widget to the bar. It displays the
unread count; click it to open the recent unread-message panel. Right-click the
widget to compose a message.

The panel can also be opened with:

```sh
noctalia msg panel-toggle mdj2812/thunderbird-companion:inbox
```

Select a message to open it in Thunderbird. The row actions mark it as read or
archive it according to Thunderbird's account settings, or open a reply compose
window. The panel provides compose, mark-all-read, refresh, launch, setup, and
close actions as appropriate.

Click the message text to open it even if the Open button is hidden. Each
button can be toggled independently. To keep four buttons, turn off Open
and enable Move to Trash. This moves unread mail to the account’s unique
Trash folder and never calls permanent delete. If the destination is missing
or ambiguous, the action fails. Cached rows are read-only while disconnected.

After upgrading, select **Update companion** to install the native host, then
install the rebuilt XPI in the mail client. Protocol 2 uses a separate `v2/`
directory. The old snapshot and queue remain on disk but are not imported.

## Settings

| Setting | Type | Default | Description |
| --- | --- | --- | --- |
| `show_open_message`, `show_reply`, `show_mark_read`, `show_archive` | `bool` | `true` | Show each message button independently. |
| `show_trash` | `bool` | `false` | Enable Move to Trash. |
| `notify_new` | `bool` | `false` | Show Noctalia notifications for newly reported unread messages. |
| `max_messages` | `int` | `20` | Recent unread rows shown in the panel (5–50). |
| `thunderbird_command` | `string` | `thunderbird` | Command used for launch and fallback compose actions. |
| Widget `glyph` | `glyph` | `mail` | Bar icon. |

## IPC

```sh
noctalia msg plugin mdj2812/thunderbird-companion:bridge all refresh
noctalia msg plugin mdj2812/thunderbird-companion:bridge all compose
noctalia msg plugin mdj2812/thunderbird-companion:bridge all launch
noctalia msg plugin mdj2812/thunderbird-companion:bridge all setup
noctalia msg plugin mdj2812/thunderbird-companion:bridge all cmd '{"op":"mark_read","id":123,"session":"SESSION"}'
```

`cmd` accepts `open_message`, `mark_read`, `archive`, and `reply` operations
with a numeric message `id`, plus `mark_all_read` without an ID. The optional
`trash` command requires `show_trash` and an ID visible in the panel.

**IPC change:** All of these operations now require the current `session`.
Replace `SESSION` and `123` above with the session and message ID from the
same `snapshot.json` in the state directory below. IDs can be reused after
a restart. Pending actions expire after 15 seconds or a disconnect. A mail
operation already handed to the client can still finish. Marking all messages
as read works in batches, so some may remain unread if the action expires.

## Notes

- The MailExtension requests access to account/folder metadata, message
  headers, read-state updates, archiving, compose windows, and native messaging.
  It does not read or export message bodies.
- Snapshot files contain sender, subject, date, account, folder, and unread
  state. They are stored with user-only permissions under
  `$XDG_STATE_HOME/noctalia/thunderbird-companion/v2/` (or
  `~/.local/state/noctalia/thunderbird-companion/v2/`).
- Connected status comes from the native host's short-lived heartbeat, not from
  the cached snapshot. Removing the extension or closing Thunderbird therefore
  changes the plugin to offline while retaining cached messages. Only one native
  host owns the state directory at a time. The extension retries after a
  disconnect. A host waiting for input exits after 15 seconds of silence.
  A suspended host retains its lock. Resume it and allow up to 15 seconds
  for idle recovery. If necessary, close the owning client and verify that
  the host has exited before reopening. Never remove a live state directory.
- Setup copies the bundled native host, builds the bundled MailExtension, and
  writes the per-user native-host registration and XPI paths documented above.
  Panel buttons launch `thunderbird about:addons` or `xdg-open` only when
  selected.
- No mail-server credentials are exposed to Noctalia or the native host.
- The native host accepts messages only from the bundled extension ID and only
  exchanges snapshots and a small fixed command set.
