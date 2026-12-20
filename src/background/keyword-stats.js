/**
 * Keyword stats — the only writer of `keywordStats` ({since, perKeyword},
 * read by the keyword manager) and of the hit-post table (IndexedDB, see
 * keyword-post-store.js).
 *
 * A post counts once per keyword (deduped by post key). When a user is
 * blocked through the queue, every hit post of theirs not yet attributed is
 * marked blocked. Unblocking never takes a count back: the stat means
 * "was blocked after showing this keyword".
 */

import { KeywordStorageKey, KeywordLimits } from '../shared/keywords.js';
import { createPostStore } from './keyword-post-store.js';

const KEY = KeywordStorageKey.STATS;

export class KeywordStats {
  /**
   * @param {{now?: () => number, postStore?: ReturnType<typeof createPostStore>}} [options]
   */
  constructor({ now = () => Date.now(), postStore = createPostStore() } = {}) {
    this._now = now;
    this._posts = postStore;
    this._chain = Promise.resolve();
  }

  /**
   * @param {Array<{postKey: string, username: string, keywordIds: string[]}>} hits
   */
  recordHits(hits) {
    return this._update((stats, liveIds) => {
      let changed = false;
      for (const { postKey, username, keywordIds: sent } of hits) {
        // A tab may still send hits for a keyword deleted meanwhile; recording
        // them would bring back stats removeKeywords already cleared
        const keywordIds = sent?.filter((id) => liveIds.has(id));
        if (!postKey || !username || !keywordIds?.length) continue;
        stats.posts[postKey] ??= { username, keywordIds: [], ts: this._now(), blocked: false };
        const post = stats.posts[postKey];
        for (const id of keywordIds) {
          if (post.keywordIds.includes(id)) continue;
          post.keywordIds.push(id);
          const counts = countsFor(stats, id);
          counts.hits += 1;
          if (post.blocked) counts.blocked += 1;
          changed = true;
        }
      }
      if (changed) prunePosts(stats);
      return changed;
    });
  }

  /** A block of `username` succeeded */
  onBlocked(username) {
    return this._update((stats) => {
      let changed = false;
      for (const post of Object.values(stats.posts)) {
        if (post.username !== username || post.blocked) continue;
        post.blocked = true;
        for (const id of post.keywordIds) countsFor(stats, id).blocked += 1;
        changed = true;
      }
      return changed;
    });
  }

  /** Keywords deleted in the keyword manager take their stats with them */
  removeKeywords(ids) {
    const gone = new Set(ids);
    return this._update((stats) => {
      let changed = false;
      for (const id of gone) {
        if (!stats.perKeyword[id]) continue;
        delete stats.perKeyword[id];
        changed = true;
      }
      for (const [key, post] of Object.entries(stats.posts)) {
        const kept = post.keywordIds.filter((id) => !gone.has(id));
        if (kept.length === post.keywordIds.length) continue;
        changed = true;
        if (kept.length > 0) post.keywordIds = kept;
        else delete stats.posts[key];
      }
      return changed;
    });
  }

  /**
   * Read-modify-write, serialized so overlapping messages in this service
   * worker can't drop each other's update. Never rejects: a failed write is
   * logged and the next update starts from storage again.
   *
   * @param {(stats: object, liveIds: Set<string>) => boolean} mutate - gets the
   *   ids currently in the keyword list; returns whether to save
   */
  _update(mutate) {
    this._chain = this._chain
      .then(async () => {
        const result = await chrome.storage.local.get([KEY, KeywordStorageKey.KEYWORDS]);
        const stored = result[KEY];
        const stats = {
          since: stored?.since ?? this._now(),
          perKeyword: stored?.perKeyword ?? {},
          // Earlier builds kept the table inside keywordStats; it moves out
          // on the first save
          posts: (await this._posts.load()) ?? stored?.posts ?? {},
        };
        const liveIds = new Set((result[KeywordStorageKey.KEYWORDS] ?? []).map((k) => k.id));
        if (!mutate(stats, liveIds)) return;
        // Posts first: if the totals write then fails, a re-sent hit is
        // deduped (counted short) rather than counted twice
        await this._posts.save(stats.posts);
        await chrome.storage.local.set({
          [KEY]: { since: stats.since, perKeyword: stats.perKeyword },
        });
      })
      .catch((err) => console.error('[ThreadBlocker] Keyword stats update failed:', err));
    return this._chain;
  }
}

function countsFor(stats, id) {
  stats.perKeyword[id] ??= { hits: 0, blocked: 0 };
  return stats.perKeyword[id];
}

function prunePosts(stats) {
  const keys = Object.keys(stats.posts);
  const excess = keys.length - KeywordLimits.MAX_POSTS;
  if (excess <= 0) return;
  keys.sort((a, b) => stats.posts[a].ts - stats.posts[b].ts);
  for (const key of keys.slice(0, excess)) delete stats.posts[key];
}
