# Threads Blocker

[![Test](https://github.com/JokaHD/threads-blocker/actions/workflows/test.yml/badge.svg)](https://github.com/JokaHD/threads-blocker/actions/workflows/test.yml)

A Chrome extension for batch-blocking accounts on Threads (threads.com), with keyword highlighting to help you find them.

## Features

- **Block Mode** - Click comments to select multiple users for blocking
- **Batch Processing** - Queue multiple blocks and process them automatically
- **Rate Limit Handling** - Pauses for 24 hours when Threads limits your requests, then resumes (or retry sooner yourself)
- **Progress Panel** - Track blocking progress in real-time
- **Undo Support** - Unblock users directly from the panel
- **Keyword Highlighting** - Highlight your own keywords in posts, and see how many posts matched and how many of their authors you blocked
- **Keyword Export / Import** - Back up your keyword list or move it to another browser as a JSON file

## Installation

### From Chrome Web Store

[Install Threads Blocker from the Chrome Web Store](https://chromewebstore.google.com/detail/threads-blocker/ckbpamhmgfoahmcmcejcmfnljcngpchf)

### Manual Installation (Developer Mode)

1. Clone this repository:
   ```bash
   git clone https://github.com/JokaHD/threads-blocker.git
   cd threads-blocker
   ```

2. Install dependencies and build:
   ```bash
   npm install
   npm run build
   ```

3. Load in Chrome (version 120 or later):
   - Open `chrome://extensions/`
   - Enable "Developer mode" (top right)
   - Click "Load unpacked"
   - Select the `dist/` folder

## Usage

1. Navigate to any page on [threads.com](https://www.threads.com/)
2. Click the **Block** button (shield icon) near the bottom right, beside the posts
3. Click on comments to select users you want to block
4. Click **Block** in the control card that appears
5. Monitor progress in the panel

### Keywords

1. In block mode, click the settings icon next to **標示關鍵字** in the control card to open the keyword manager
2. Add keywords there, or drag over text in a post while in block mode and click **＋ 加入關鍵字**
3. Use **匯出** (export) and **匯入** (import) at the bottom of the keyword manager to back up or move the list. Importing adds to your list and never changes keywords you already have

Keywords can be up to 30 characters each, 200 in total. They are stored per browser profile, and removing the extension deletes them, so export them first.

### Mouse Shortcuts

- **Click** - Toggle selection on a comment
- **Shift+Click** - Select range of comments

## Development

Requires Node.js 20.19 or later.

```bash
# Install dependencies
npm install

# Build extension
npm run build

# Watch mode (auto-rebuild on changes)
npm run watch

# Run unit tests (Jest + jsdom)
npm test

# Run tests with coverage
npm run test:coverage

# Run E2E tests (Playwright + Chromium)
# First-time setup: install browser binaries
npx playwright install chromium
# Run tests (opens a Chromium window)
npm run test:e2e
# Run all tests (unit + e2e)
npm run test:all
```

> **Note:** E2E tests run with `headless: false` by default — a Chromium browser window will open during the test run. On headless Linux (CI, WSL without display), set `DISPLAY` or use xvfb.

## Project Structure

```
src/
├── background/       # Service worker (queue management, persistence)
├── content/          # Content script (UI, DOM observation, API)
│   └── ui/           # UI components (FAB, card, panel, shadow host)
└── shared/           # Shared constants and message types

tests/
├── unit/             # Unit tests (Jest)
└── e2e/              # E2E tests (Playwright)
```

## Privacy

This extension:
- Does **not** send any data to the developer or to analytics services
- Only makes requests to Threads itself, to block and unblock the accounts you choose
- Stores the block queue, keywords and keyword statistics locally in your browser

See [PRIVACY.md](PRIVACY.md) for details.

## Disclaimer

This extension is provided "as is" for personal use. It is not affiliated with, endorsed by, or associated with Meta or Threads.

Use of automation tools may violate the Terms of Service of certain platforms. By using this extension, you acknowledge that:
- You use it at your own risk
- The developers are not responsible for any consequences, including account restrictions
- You should review the [Threads Terms of Use](https://help.instagram.com/769983657850450) before use

## License

[MIT](LICENSE)
