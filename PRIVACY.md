# Privacy Policy

**Last updated: December 26, 2026**

## Overview

Threads Blocker is a browser extension that helps you batch-block accounts on Threads and highlight keywords you choose. This privacy policy explains what data the extension handles, where it is kept, and what is sent to Threads.

## Summary

- The developer does not receive any of your data. There is no developer server, analytics, tracking or advertising.
- The extension's data is stored in your browser.
- The extension only makes requests to `www.threads.com`, to do the blocking and unblocking you ask for.

## Data Stored in Your Browser

The extension stores the following data on your device, using Chrome's `storage.local` API and the extension's own IndexedDB database:

| Data | Purpose | Retention |
|------|---------|-----------|
| Block queue (usernames, user IDs and the status of each request) | Process block and unblock requests and show progress | Until you clear it in the progress panel |
| Cooldown timer | Pause after Threads limits your requests | Until the pause ends, or you retry or clear the queue |
| Keyword list and highlight setting | Highlight your keywords in posts | Keywords: until you delete them. Setting: until you remove the extension |
| Keyword statistics (posts seen and blocked per keyword, and the date counting started) | Show the counts in the keyword manager | Counts: until you delete the keyword. Start date: until you remove the extension |
| Posts that matched a keyword (post identifier, author's username, matched keywords, time, and whether the author was blocked) | Count each post once and update the statistics when you block its author | Until you delete the matched keywords; at most 5,000 posts are kept, oldest removed first |

The text of posts is checked for your keywords on your device and is not stored. Statistics are counted even while highlighting is switched off.

Removing the extension from Chrome deletes all of this data.

## Data Read From and Sent to Threads

The extension works inside the Threads page, using your existing login session:

- **Page content**: it reads the usernames, links and text of the posts shown, to let you select accounts and to find your keywords.
- **Security tokens**: to block or unblock an account, it reads the request tokens that Threads puts in its page and cookies. They are kept in memory only, and are sent only to `www.threads.com`.
- **Requests**: when you block or unblock accounts, it sends each account's user ID to Threads. If the ID is not in the page, it first loads that account's profile page from Threads.

Your keywords, statistics and queue are never sent to Threads by the extension. Threads handles the requests it receives under its own privacy policy.

Websites cannot read the extension's storage. However, highlights and selections are drawn on the Threads page itself, so code running on that page could detect which text is highlighted or which posts are selected.

## Keyword Export and Import

When you choose to export, the extension saves a JSON file to your computer containing only your keywords and whether each one is enabled. It contains no statistics, usernames or post data. When you choose to import, the file you pick is read on your device. Neither action sends anything over the network.

## Permissions

The extension requests the following permissions:

| Permission | Why It's Needed |
|------------|-----------------|
| `storage` | Save the block queue, keywords, statistics and settings on your device |
| `alarms` | Resume the queue when the pause after a rate limit ends |
| Access to `www.threads.com` | Show the extension's controls and highlights on Threads pages, and send block and unblock requests |

## Data Sharing

We do not sell, trade or transfer your data to third parties. The only requests the extension makes are the ones to Threads described above.

## Changes to This Policy

If we make changes to this privacy policy, we will update the "Last updated" date at the top of this document.

## Contact

If you have questions about this privacy policy, please open an issue on [GitHub](https://github.com/JokaHD/threads-blocker/issues).

## Open Source

This extension is open source. You can review the complete source code at:
https://github.com/JokaHD/threads-blocker
