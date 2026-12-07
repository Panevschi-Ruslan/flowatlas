import { WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'socket.io';

@WebSocketGateway({ namespace: '/inbox' })
export class InboxGateway {
  @WebSocketServer()
  server: Server;

  delivered(userId: string, messageId: string): void {
    this.server.to(`user:${userId}`).emit('message:received', { messageId });
  }
}
