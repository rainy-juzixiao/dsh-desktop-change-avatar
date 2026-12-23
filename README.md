# Desktop Change Avatar

English | [简体中文](README.zh.md)

A standalone DeepSeek Harness Desktop bundle that lets you use a **locally stored avatar** instead of the one returned by your cloud account.

Tested against DeepSeek Harness Desktop **0.3.0-rc.4** on Windows.

## What it does

- Adds **Settings → Local avatar** (账号菜单 → 设置 → 本地头像) in Desktop.
- Lets you choose a PNG, JPEG, WebP, GIF, BMP, or AVIF file from this computer, see a large preview, and save it as a square **256 × 256 PNG**.
- Stores the prepared image locally under DSH's data folder; this plugin never uploads it.
- Makes the account avatar displayed by Desktop use that local picture, even if the cloud profile later changes or clears its avatar URL.
- Lets you restore the cloud avatar at any time. Removing the local override stops the interception immediately.

![Local avatar plugin icon](icon.svg)

## Requirements

- DeepSeek Harness Desktop `0.3.0-rc.4` (the manifest accepts `^0.3.0-rc.4`).
- The plugin UI is shown only in the Desktop window. DSH's signed-out launcher has no account avatar, so the local picture appears in the account avatar surfaces once you are signed in.
- No dependencies, no install scripts, and no build step are needed at install time.

## Install

Clone the repository, then add the folder as a plugin in DeepSeek Harness Desktop:

```powershell
git clone https://github.com/rainy-juzixiao/dsh-desktop-change-avatar.git
```

1. Open **Plugins** in DSH Desktop and choose **Add plugin**.
2. Pick the cloned `dsh-desktop-change-avatar` directory.
3. Ensure **Local avatar** / **本地头像** is enabled.
4. If the Settings entry is not visible yet, refresh the Desktop page or reopen the app.

The local-directory install links this checkout into the active profile; keep the folder where it is. For an agent-driven install, call the plugin manager's `install_bundle` with the absolute directory path. After changing files in a linked checkout, re-enable the row or restart Desktop to load the new code.

## Use

1. In Desktop, open the account menu at the bottom of the sidebar → **Settings** → **Local avatar**.
2. Choose **Choose image** and pick a picture.
3. Preview the centered square crop. Choose **Change image** to pick another file, or **Save and apply**.
4. The account avatar refreshes to the local picture. The picture comes from this computer, not from the cloud URL.
5. To return to the cloud picture, choose **Restore cloud avatar** and confirm.

Accepted source files are PNG, JPEG, WebP, GIF, BMP, and AVIF up to **12 MB** and at most **8192 × 8192 px**. The renderer honors EXIF orientation, center-crops the shortest side to a square, scales it to 256 × 256, and encodes PNG. Animated GIFs become a still first frame. SVG is deliberately not accepted.

The result is stored at:

```text
%DSH_HOME%\storages\desktop-change-avatar\state.json
```

`DSH_HOME` is normally `C:\Users\<you>\.dsh`. You can change the folder with a profile patch if needed:

```yaml
- id: desktop-change-avatar
  config:
    storageDir: D:\dsh-avatar-data
```

## How it works

DSH currently has no avatar-provider extension point. The bundle therefore uses the narrowest data-level seam rather than restyling another plugin's DOM:

1. The Client half registers a Settings section and an optional navigation icon through DSH's public slots.
2. The Settings page reads and writes its state through two same-origin, authenticated routes under `/__desktop_change_avatar__/`. The browser prepares the PNG; the Host validates PNG structure, dimensions, size, media type, and origin before persisting it atomically. DSH `resource` routes accept only GET/HEAD, so the body-bearing avatar route uses a Node `handler` adapted to the same validated API.
3. The Host half temporarily wraps `deepseekAccount.getProfile` on the running account service. It keeps every cloud-supplied field except `avatarUrl`, which becomes the stored PNG data URL.
4. After a save or removal, it notifies the built-in account watcher snapshot so the sidebar refreshes through the wrapped method. The Settings page then polls a bounded override diagnostic; only after it observes the wrapper handle that follow-up account call does it report that the avatar is in use. Otherwise it asks you to reopen Settings.
5. On plugin unload, the Host restores the original method, removes both routes, and unregisters the Client slots and dictionaries. The stored file remains until you remove it or delete it yourself.

No DSH installation file, cloud credentials, or `cordis.patch.yml` is rewritten by the plugin. Local preferences and the image live only in the plugin's own storage document.

## Behavior and limitations

- **Avatar picture only.** Sign-in state, account name, contact, balance, and every cloud request still belong to the built-in account plugin. Cloud profile requests still happen for those fields.
- **Cloud outages.** If the account is signed in and a cloud profile read fails while a local avatar is active, the wrapper returns a displayable ready result with neutral identity fields so the local picture stays visible. This does not change sign-in state; name or balance may remain unavailable. When no local avatar is configured, DSH's own failure behavior is left untouched.
- **Host-wide effect.** The override is on this Desktop host's account service. A browser paired to the same Desktop host (for example through a remote-connection bundle) may receive the same overridden account profile. Only the Desktop window shows the Local avatar settings page.
- **Signed-out state.** DSH does not render an account avatar while signed out, and this bundle does not add a second avatar or replace the account launcher.
- **Keyboard and focus behavior.** The restore confirmation opens with focus on **Cancel**. Escape closes only that confirmation and returns focus to **Restore cloud avatar**; save, remove, and error feedback receives focus and is announced. Controls are 36 px high in the Desktop settings style and include visible keyboard focus outlines.
- **No drag or zoom crop.** Cropping is always centered and the 256 px output is fixed. Keep an original copy of the picture you want to edit.
- **Internal seam.** The integration relies on the `0.3.0-rc.4` account service having `getProfile` and its watcher having a snapshot notification. The `engines.dsh` range pins the tested release line; re-test after a DSH upgrade.
- **No telemetry.** The plugin makes no network request other than same-origin calls to its own DSH Host and the existing account requests of DSH.

## Data and uninstall

Disable or remove **Local avatar** in **Plugins** to unload the routes, slot entries, and account wrapper. The saved picture is not deleted automatically. To erase it, first choose **Restore cloud avatar** in the plugin, or delete `storages\desktop-change-avatar\state.json` under your `DSH_HOME` after disabling the bundle.

## Development

Requirements: Node.js 24 (the tests use only built-in modules).

```powershell
npm test
npm run validate
```

There are no runtime npm dependencies; `npm install` is not required. See [VERIFICATION.md](VERIFICATION.md) for the checks performed against the running Desktop app and for known verification limits.

## Files

- `index.js` — Host validation, atomic local store, authenticated routes, account profile override, and teardown.
- `client.js` — self-contained browser module; Settings section, image preparation, preview, and actions.
- `cordis.patch.yml` — bundle patch inserting the Host row.
- `locale/en.json`, `locale/zh.json` — Plugin Manager title and description.
- `icon.svg` — original 36 px avatar-with-local-badge artwork.
- `tests/` — Node test suite for validation, persistence, profile replacement, and API behavior.
- `scripts/validate.mjs` — static manifest, metadata, locale, artwork, and client-asset checks.

## License

MIT. The plugin icon is original artwork authored for this bundle.
