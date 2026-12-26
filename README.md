# PinVault — Pinterest Board Downloader for Chrome and Brave

Download the pins on a Pinterest board as a **ZIP**, save them as a **PDF**, or copy a **moodboard to Figma**. PinVault finds the board in your current tab and collects the pins Pinterest makes available to your browser.

**[Download PinVault 1.0.0](https://github.com/ShivaPrasadRaju/pinvault/releases/download/v1.0.0/PinVault-1.0.0.zip)** · [Installation guide](https://shivaprasadraju.github.io/pinvault/#install) · [All releases](https://github.com/ShivaPrasadRaju/pinvault/releases)

Free to use, with no PinVault account, ads, tracking, subscriptions or daily download limits. Your browser builds the files locally.

<p align="center">
  <img src="https://raw.githubusercontent.com/ShivaPrasadRaju/pinvault/main/docs/pinvault-popup.png" width="432" alt="PinVault popup showing a sample board and the Copy to Figma, Download ZIP and Download PDF buttons">
</p>

## Install PinVault in Chrome or Brave

1. [Download **PinVault-1.0.0.zip**](https://github.com/ShivaPrasadRaju/pinvault/releases/download/v1.0.0/PinVault-1.0.0.zip). On the Releases page, choose the file named **PinVault-1.0.0.zip** under **Assets**.
2. **Extract the ZIP** to a folder you can keep on your computer. Open the folder and locate `manifest.json`.
3. Type `chrome://extensions` in the Chrome address bar or `brave://extensions` in Brave. Press Enter.
4. Turn on **Developer mode** and click **Load unpacked**.
5. Select the extracted **folder containing `manifest.json`**. Keep the folder in place after installation.
6. Open the browser’s **Extensions** menu and pin **PinVault** to the toolbar.

Use desktop Chrome 116 or later, or a corresponding Brave release. No build step is required.

## How to download a Pinterest board as a ZIP

1. Open a Pinterest board you have permission to download.
2. Click **PinVault** in the toolbar. Keep the board tab open while PinVault scrolls automatically and collects unique pins. It restores your scroll position afterward.
3. Check the pin count, then click **Download ZIP**. You can close the popup while the download runs. Keep your browser open and reopen PinVault on that board to check progress.
4. Find the archive in your browser’s **Downloads** folder. A board named *Travel* produces `Travel.zip` with numbered files such as `001.jpg`, `002.webp` and `003.mp4`.

## Other ways to save pins

| Goal | Steps |
| --- | --- |
| Save selected pins | Click **Pick specific pins**, tick the pins on the board, then click **Download selected**. Press Escape or **Cancel** to exit. |
| Export a Pinterest board to PDF | Click **Download PDF**. Each pin gets its own page using the image’s aspect ratio. Videos and GIFs appear as still images. |
| Copy a moodboard to Figma | Click **Copy to Figma**, wait for the confirmation, then paste with **Ctrl+V** or **Cmd+V**. Multiple pins become one PNG. |
| Use only a selection for PDF or Figma | Make your selection and leave the picker open. Reopen PinVault and choose **Download PDF** or **Copy to Figma**. |
| Refresh a board | Click **Extract again** after adding pins or changing Pinterest access. This clears the previous scan and retry list. |

## Troubleshooting

**Why do I see “Partial board” or “Unverified”?**

Pinterest sometimes shows fewer pins to signed-out visitors. Check that you can see the missing pins in the same browser, then click **Extract again**. You can still export the pins already collected. A private board requires a Pinterest session with access to that board.

“Unverified” means Pinterest provided no reliable total or the counts disagree. The green badge means the number of unique pins with media links matches Pinterest’s total. PinVault checks the files themselves during export.

**What if a download fails?**

PinVault retries temporary failures automatically. If some pins still fail, click **Retry Failed**. The retry ZIP keeps the original file numbers so you can fill the gaps in the first download.

**Does PinVault download original images and videos?**

PinVault tries original images first, then lower available resolutions. For videos it prefers the largest available direct MP4. ZIP export preserves the received JPG, PNG, WebP, GIF, AVIF and MP4 bytes. A video with no direct MP4 may yield only a poster image. PinVault saves the main media of a multi-page pin.

**How do I update or remove the extension?**

For an update, extract the new release into the existing extension folder, then click **Reload** on the PinVault card in your browser’s extensions page. To uninstall it, click **Remove** there.

## Privacy and permissions

PinVault has no backend. The extension fetches board data from Pinterest and media from Pinterest’s CDN. It never reads your passwords or cookies. It does not bypass Pinterest’s sign-in requirements, access controls or rate limits.

| Permission or local store | Purpose |
| --- | --- |
| `activeTab`, `scripting` | Read and scroll the board you open and show the temporary picker. |
| `https://*.pinimg.com/*` | Fetch media directly from Pinterest’s CDN. |
| `storage`, IndexedDB | Keep scan progress, media links and temporary export data locally. Closing the tab clears the scan. Running exports keep their own copy until completion. |
| `offscreen`, `downloads` | Build files in the background and save them with the browser’s download manager. |
| `clipboardWrite` | Copy the requested PNG. PinVault does not read your clipboard. |

## Development and testing

Clone the project and load its root folder using **Load unpacked**. The Manifest V3 extension uses vanilla JavaScript and bundled dependencies. Run the checks with Node.js 22 or later.

```sh
git clone https://github.com/ShivaPrasadRaju/pinvault.git
cd pinvault
node --test tests/extension.test.cjs
```

No npm install is needed. The checks cover the manifest, URLs, filenames, pin deduplication, media ordering and ZIP integrity. The public download page lives in `docs/` and is excluded from the extension release.

ZIP export uses four concurrent media requests. Device memory, free disk space, browser storage and file format limits still apply. A single media file must fit in an ArrayBuffer and a classic ZIP entry. Large PDFs and clipboard images need additional memory.

PinVault bundles JSZip 3.10.2 (MIT), jsPDF 4.2.1 (MIT) and Space Grotesk from Fontsource 6.0.0 (SIL Open Font License). Their licenses are in `vendor/`.

PinVault is an independent project. It is not affiliated with Pinterest, Figma, Google or Brave. Please download only content you have permission to use. [Report an issue](https://github.com/ShivaPrasadRaju/pinvault/issues) without sharing private board URLs or credentials.
