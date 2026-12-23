# Netflix 雙字幕

[English](README.md) · 繁體中文

在 Netflix 播放器上同時顯示兩種語言的字幕。可以在原本的音訊與字幕選單選擇主字幕和副字幕，也可以調整副字幕的字體大小、垂直位置和黑色底框的透明度。

## 安裝到 Chrome

### 方式一：從 GitHub Releases 下載

到 GitHub 的 **Releases** 頁面，在 **Assets** 下載 `netflix-dual-subtitles-chrome.zip` 並解壓縮。這個版本已經建置完成，可直接進行下方的 Chrome 載入步驟。

### 方式二：從原始碼建置

先安裝 Git 和 Node.js，再執行以下指令。

```sh
git clone https://github.com/yeeecheng/Netflix_Dual_Subtitles.git
cd Netflix_Dual_Subtitles
npm ci
npm run build
```

建置完成後，擴充功能位於 `.output/chrome-mv3`。若在 macOS 的選取視窗看不到 `.output`，按 **Command + Shift + .** 顯示隱藏項目。

### 載入擴充功能

1. 在平常使用的 Chrome 開啟 `chrome://extensions`，啟用右上角的「開發人員模式」。
2. 點「載入未封裝項目」。使用 Release ZIP 時，選取解壓後含有 `manifest.json` 的資料夾。從原始碼建置時，選取 `.output/chrome-mv3`。
3. 回到 Netflix。如果播放頁已經開著，重新整理一次。

可以沿用已登入的 Netflix 帳號。安裝後請保留 Chrome 載入的資料夾。

## 選擇雙字幕

1. 開始播放影片，打開播放器的「音訊與字幕」選單。
2. 在「主字幕」選擇第一種語言，在「副字幕」選擇第二種語言。
3. 想只看一種字幕時，在副字幕欄選「關閉」。

副字幕清單依目前影片提供的語言而定。切換影片或集數時，如果新影片支援目前選擇的副字幕，就會沿用。如果確認新影片沒有該語言，副字幕會切到「關閉」。

## 調整副字幕外觀

點 Chrome 工具列的擴充功能圖示，再選「Netflix 雙字幕」。如果常用，可以用圖釘把它固定在工具列。

- **字體大小**可縮小或放大副字幕。
- **垂直位置**可讓副字幕靠上或靠下。
- **黑色底框透明度**從 0% 的純黑底到 100% 的完全透明。

調整會即時套用到播放頁，設定會保存在 Chrome 本機。介面支援繁體中文和英文，並依 Chrome 的介面語言切換。

## 更新

如果你是從原始碼安裝，下載或拉取新版後，在原本的專案資料夾重新執行 `npm ci` 和 `npm run build`。如果你是用打包好的擴充功能安裝，把新版解壓到原本載入的位置。接著到 `chrome://extensions` 點擴充功能卡片上的重新載入按鈕，再重新整理 Netflix 播放頁。
