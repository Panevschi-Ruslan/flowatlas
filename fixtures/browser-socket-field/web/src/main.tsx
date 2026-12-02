import { useEffect, useState } from 'react';

import { LatestComment } from './screens/latest-comment';
import { likePost, typeComment, watchPost } from './screens/post-likes';

/** The app's one screen: a post, its likes and its comments, live. */
export default function App() {
  const [likes, setLikes] = useState(0);
  const [comments, setComments] = useState<string[]>([]);
  useEffect(
    () =>
      watchPost(
        'post-1',
        (delta) => setLikes((count) => count + delta),
        (text) => setComments((all) => [...all, text]),
      ),
    [],
  );
  return (
    <main>
      <button onClick={() => likePost('post-1')}>Like ({likes})</button>
      <input onKeyDown={() => typeComment('post-1')} />
      <LatestComment postId="post-1" />
      <ul>
        {comments.map((text) => (
          <li key={text}>{text}</li>
        ))}
      </ul>
    </main>
  );
}
