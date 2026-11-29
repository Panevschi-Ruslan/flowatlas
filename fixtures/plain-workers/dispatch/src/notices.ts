import { JSONCodec, type NatsConnection } from 'nats';

/** What a shipment notice carries. */
export interface ShipmentNotice {
  orderId: string;
}

const codec = JSONCodec<ShipmentNotice>();

/** A shipment running late. */
export const announceDelay = (nc: NatsConnection, notice: ShipmentNotice): void => {
  nc.publish('shipment.delayed', codec.encode(notice));
};

/** A shipment lost on the way. */
export const announceLoss = (nc: NatsConnection, notice: ShipmentNotice): void => {
  nc.publish('shipment.stranded', codec.encode(notice));
};

/** A shipment sent back. */
export const announceReturn = (nc: NatsConnection, notice: ShipmentNotice): void => {
  nc.publish('shipment.returned', codec.encode(notice));
};

/** A shipment handed over. */
export const announceDelivery = (nc: NatsConnection, notice: ShipmentNotice): void => {
  nc.publish('shipment.delivered', codec.encode(notice));
};

/** A shipment someone should be paged about. */
export const announcePage = (nc: NatsConnection, notice: ShipmentNotice): void => {
  nc.publish('shipment.paged', codec.encode(notice));
};
