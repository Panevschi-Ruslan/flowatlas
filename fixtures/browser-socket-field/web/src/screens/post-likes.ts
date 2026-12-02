import { liveSocket, type CommentPosted, type LikeChanged } from '../services/live-socket';

/** Keeps a post's like count and comments live while it is on screen. */
export function watchPost(postId: string, onLikes: (delta: number) => void, onComment: (text: string) => void): () => void {
  liveSocket.connect();
  liveSocket.watchPost(postId);
  const added = (event: LikeChanged): void => {
    if (event.postId === postId) onLikes(1);
  };
  liveSocket.onLikeAdded(added);
  liveSocket.onLikeRemoved((event) => {
    if (event.postId === postId) onLikes(-1);
  });
  liveSocket.onCommentPosted((event: CommentPosted) => {
    if (event.postId === postId) onComment(event.text);
  });
  return () => liveSocket.offLikeAdded(added);
}

export function likePost(postId: string): void {
  liveSocket.addLike({ postId });
}

export function unlikePost(postId: string): void {
  liveSocket.removeLike({ postId });
}

export function typeComment(postId: string): void {
  liveSocket.startTyping(postId);
}
