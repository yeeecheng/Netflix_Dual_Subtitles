# Netflix Dual Subtitles

English · [繁體中文](README.zh-TW.md)

Show two subtitle languages at once on Netflix. Choose primary and secondary subtitles from the player's Audio & Subtitles menu, and adjust the secondary subtitle size, vertical position, and background transparency.

## Install in Chrome

### Option 1. Download a release

On GitHub, open **Releases** and download `netflix-dual-subtitles-chrome.zip` from the release's **Assets**. Extract the ZIP and follow the Chrome steps below.

### Option 2. Build from source

Install Git and Node.js, then run the following commands.

```sh
git clone https://github.com/yeeecheng/Netflix_Dual_Subtitles.git
cd Netflix_Dual_Subtitles
npm ci
npm run build
```

The build is in `.output/chrome-mv3`. On macOS, press **Command + Shift + .** in the folder picker to show hidden folders.

### Load the extension

1. Open `chrome://extensions` in the Chrome profile you normally use and turn on **Developer mode**.
2. Click **Load unpacked**. For a release, select the extracted folder containing `manifest.json`. For a source build, select `.output/chrome-mv3`.
3. Open Netflix, or refresh the player page if it is already open.

You can keep using your existing Netflix session. Keep the folder you loaded so Chrome can continue to use the extension.

## Use dual subtitles

1. Start playing a video and open **Audio & Subtitles**.
2. Choose one language under **Primary subtitles** and another under **Secondary subtitles**.
3. To turn off the secondary subtitles, choose **Off** in the secondary column.

Available languages depend on the video. Your secondary language carries over to the next episode or title when available. If the new video does not offer that language, the secondary selection switches to **Off**.

## Adjust secondary subtitles

From Chrome's **Extensions** menu, open **Netflix Dual Subtitles**. You can pin it to the toolbar for easier access.

- **Font size** adjusts the size of the secondary subtitles.
- **Vertical position** moves the subtitles up or down.
- **Background transparency** ranges from solid black at 0% to fully transparent at 100%.

Changes apply immediately and are saved locally in Chrome. The extension supports English and Traditional Chinese and follows Chrome's display language.

## Update

For a release installation, extract the new release into the folder you originally loaded. For a source installation, pull the latest changes, then run `npm ci` and `npm run build` again.

Open `chrome://extensions`, click the reload button on the extension's card, and refresh Netflix.
