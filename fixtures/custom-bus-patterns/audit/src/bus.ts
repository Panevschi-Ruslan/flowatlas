/** The project's own bus, which subscribes by a pattern of `:`-separated segments. */
export declare class EventBus {
  publish(channel: string, payload: unknown): void;
  subscribe(channel: string, handler: (payload: unknown) => void): void;
}

/** A second bus of the project's own, whose names are names. */
export declare class LedgerBus {
  publish(channel: string, payload: unknown): void;
  subscribe(channel: string, handler: (payload: unknown) => void): void;
}
