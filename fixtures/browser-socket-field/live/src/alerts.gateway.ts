import { MessageBody, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'socket.io';

@WebSocketGateway({ namespace: '/alerts' })
export class AlertsGateway {
  @WebSocketServer()
  server: Server;

  @SubscribeMessage('alert:ack')
  acknowledge(@MessageBody() data: { id: string }): void {
    this.server.emit('alert:cleared', { id: data.id });
  }

  raise(id: string, text: string): void {
    this.server.emit('alert:raised', { id, text });
  }
}
