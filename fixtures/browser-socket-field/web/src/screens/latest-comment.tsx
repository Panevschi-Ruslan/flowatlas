import { Component } from 'react';
import { io, type Socket } from 'socket.io-client';
import { API_URL } from '../services/settings';
import { LIVE_EVENTS } from '../services/live-events';
import type { CommentPosted } from '../services/live-socket';

interface Props {
  postId: string;
}

interface State {
  latest: string | null;
}

/** The latest comment under a post, kept by a class component with a socket of its own, opened in its constructor. */
export class LatestComment extends Component<Props, State> {
  private readonly socket: Socket;

  constructor(props: Props) {
    super(props);
    this.state = { latest: null };
    this.socket = io(`${API_URL.replace(/\/api\/?$/, '')}/live`);
    this.socket.on(LIVE_EVENTS.COMMENT.POSTED, this.onPosted);
  }

  componentWillUnmount(): void {
    this.socket.disconnect();
  }

  private onPosted = (event: CommentPosted): void => {
    if (event.postId === this.props.postId) this.setState({ latest: event.text });
  };

  render() {
    return <p>{this.state.latest}</p>;
  }
}
