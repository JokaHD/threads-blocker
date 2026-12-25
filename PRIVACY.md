# Privacy Policy

**Last updated: December 25, 2026**

## Overview

Threads Blocker is a browser extension that helps you batch-block accounts on Threads. This privacy policy explains what data the extension accesses and how it is used.

## Data Collection

**Threads Blocker does not collect, transmit, or share any personal data.**

## Data Storage

The extension stores the following data locally in your browser, using Chrome's `storage.local` API and the extension's own IndexedDB database:

| Data | Purpose | Retention |
|------|---------|-----------|
| Block queue | Track pending/completed block requests | Until you clear it |
| Cooldown timer | Handle rate limiting | Temporary (expires automatically) |
| Keyword list and highlight setting | Highlight the keywords you choose in posts | Until you delete the keywords or remove the extension |
| Keyword statistics (posts seen and blocked, per keyword) | Show the counts in the keyword manager | Until you delete the keyword |
| Posts that matched a keyword (post identifier, username, matched keywords, time, whether blocked) | Count each post once and attribute blocks to keywords | Until you delete the keyword; only the most recent 5,000 posts are kept |

This data:
- Never leaves your browser, unless you export your keyword list (see below)
- Is not sent to any external servers
- Is not accessible to websites you visit
- Can be cleared at any time via the extension panel and the keyword manager

### Keyword export and import

When you choose to export, the extension saves a JSON file to your computer containing only your keywords and whether each one is enabled. It contains no statistics, usernames or post data. When you choose to import, the file you pick is read locally. Neither action sends anything to a server.

## Permissions

The extension requests the following permissions:

| Permission | Why It's Needed |
|------------|-----------------|
| `storage` | Save block queue and settings locally |
| `alarms` | Schedule cooldown timer for rate limiting |
| `host_permissions` for threads.com | Inject the blocking UI on Threads pages |

## Third-Party Services

This extension does not use any third-party analytics, tracking, or advertising services.

## Data Sharing

We do not sell, trade, or transfer any data to third parties. There is no data to share because the extension does not collect any.

## Changes to This Policy

If we make changes to this privacy policy, we will update the "Last updated" date at the top of this document.

## Contact

If you have questions about this privacy policy, please open an issue on [GitHub](https://github.com/JokaHD/threads-blocker/issues).

## Open Source

This extension is open source. You can review the complete source code at:
https://github.com/JokaHD/threads-blocker
