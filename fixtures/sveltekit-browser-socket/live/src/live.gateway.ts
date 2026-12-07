import { Injectable } from '@nestjs/common';
import { MessageBody, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Server } from 'socket.io';

/** What one instance of this server tells the others, over the cluster's adapter. */
export const clusterEvents = ['CacheFlush', 'ConfigReload'] as const;
export type ClusterEvent = (typeof clusterEvents)[number];

@WebSocketGateway({ cors: true, path: '/api/socket.io', transports: ['websocket'] })
@Injectable()
export class LiveGateway {
  @WebSocketServer()
  private server?: Server;

  afterInit(server: Server): void {
    for (const event of clusterEvents) {
      server.on(event, (...args: unknown[]) => this.onClusterEvent(event, args));
    }
  }

  @SubscribeMessage('order_watch')
  watch(@MessageBody() orderId: string): string {
    return orderId;
  }

  orderDeleted(id: string, owner: string): void {
    this.server?.to(owner).emit('on_order_delete', id);
  }

  orderUpdated(order: { id: string; status: string }): void {
    this.server?.emit('on_order_update', order);
  }

  clusterSend<T extends ClusterEvent>(event: T, ...args: unknown[]): void {
    this.server?.serverSideEmit(event, ...args);
  }

  flushCaches(): void {
    this.clusterSend('CacheFlush');
  }

  private onClusterEvent(event: ClusterEvent, args: unknown[]): void {
    void event;
    void args;
  }
}
