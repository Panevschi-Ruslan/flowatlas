import { ConnectedSocket, MessageBody, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { LIVE_EVENTS } from './live-events.js';

interface PostRef {
  postId: string;
}

@WebSocketGateway({ namespace: 'live', cors: { origin: '*' } })
export class LiveGateway {
  @WebSocketServer()
  server: Server;

  @SubscribeMessage(LIVE_EVENTS.LIKE.ADD)
  addLike(@MessageBody() data: PostRef): void {
    this.server.to(`post:${data.postId}`).emit(LIVE_EVENTS.LIKE.ADDED, { postId: data.postId });
  }

  @SubscribeMessage(LIVE_EVENTS.LIKE.REMOVE)
  removeLike(@MessageBody() data: PostRef): void {
    this.server.to(`post:${data.postId}`).emit(LIVE_EVENTS.LIKE.REMOVED, { postId: data.postId });
  }

  @SubscribeMessage(LIVE_EVENTS.COMMENT.TYPING)
  typing(@ConnectedSocket() client: Socket, @MessageBody() data: PostRef): void {
    client.to(`post:${data.postId}`).emit(LIVE_EVENTS.COMMENT.USER_TYPING, { postId: data.postId });
  }

  @SubscribeMessage(LIVE_EVENTS.POST.WATCH)
  watch(@ConnectedSocket() client: Socket, @MessageBody() data: PostRef): void {
    void client.join(`post:${data.postId}`);
  }

  commentPosted(postId: string, text: string): void {
    this.server.to(`post:${postId}`).emit(LIVE_EVENTS.COMMENT.POSTED, { postId, text });
  }
}
