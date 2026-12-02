export const LIVE_EVENTS = {
  LIKE: {
    ADD: 'like_add',
    REMOVE: 'like_remove',
    ADDED: 'like_added',
    REMOVED: 'like_removed',
  },
  COMMENT: {
    TYPING: 'comment_typing',
    USER_TYPING: 'user_typing',
    POSTED: 'comment_posted',
  },
  POST: {
    WATCH: 'post_watch',
  },
} as const;
