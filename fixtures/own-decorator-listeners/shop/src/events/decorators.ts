import { applyDecorators } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';

import type { BatchEventName } from './names';

// Applies the framework's decorator there and then.
export function OnBatchEvent(event: BatchEventName): MethodDecorator {
  return (target: object, key: string | symbol, descriptor: PropertyDescriptor) => {
    OnEvent(event)(target, key, descriptor);
  };
}

// Builds the name out of what it is handed.
export function OnRecordEvent(entity: string, action: string): MethodDecorator {
  const event = `${entity}.${action}`;
  return (target: object, key: string | symbol, descriptor: PropertyDescriptor) => {
    OnEvent(event)(target, key, descriptor);
  };
}

// Hands it to applyDecorators with options of its own.
export const OnQuietEvent = (event: string) => applyDecorators(OnEvent(event, { async: true }));

// Answers it, the name second.
export const OnEventWith = (options: { async?: boolean }, event: string) => OnEvent(event, options);

// Another of the repository's own, one level further in.
export const OnAccountEvent = (event: string) => OnBatchEvent(`account.${event}` as BatchEventName);

// The decorator itself, kept under a name of its own.
export const OnStockCounted = OnEvent('stock.counted');

// Applies nothing a description knows: no listener.
export function Traced(label: string): MethodDecorator {
  return (_target: object, _key: string | symbol, descriptor: PropertyDescriptor) => {
    void label;
    return descriptor;
  };
}
