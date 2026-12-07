/** The token the framework's MQTT client is provided under. */
export const READINGS = 'READINGS';

export interface OrderReading {
  orderId: string;
  region: string;
}
