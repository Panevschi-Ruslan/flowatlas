import { z } from 'zod';

const KafkaModel = z.object({
  ORDERS_TOPIC: z.string(),
  AUDIT_TOPIC: z.string().default('orders.audit'),
});

const BaseModel = z.object({ REGION: z.string().optional() });

// Parsed once, each parse saying whether it passed.
const configs = {
  kafka: KafkaModel.safeParse(process.env),
  base: BaseModel.safeParse(process.env),
};

function extract<T>(result: { success: boolean; data?: T }): T {
  if (!result.success) throw new Error('the environment is not valid');
  return result.data as T;
}

const kafka = extract(configs.kafka);
const base = extract(configs.base);

const topicFor = (region: string | undefined): string => `orders.${region ?? 'eu'}`;

export const settings = {
  region: base.REGION,
  kafka: {
    topic: kafka.ORDERS_TOPIC,
    audit: kafka.AUDIT_TOPIC,
    regional: topicFor(base.REGION),
  },
} as const;
