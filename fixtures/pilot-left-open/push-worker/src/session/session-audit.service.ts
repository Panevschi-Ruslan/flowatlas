import { Injectable } from '@nestjs/common';
import type { OnModuleInit } from '@nestjs/common';

import { TenantBus } from '../bus/tenant-bus.service';

/** Records every message on the session channels, whatever its type: a reader of no field. */
@Injectable()
export class SessionAudit implements OnModuleInit {
  /** Whose channels these are: worked out when the service runs, so the name has a part not read, spelled as the publish's (R183). */
  private scope!: string;

  readonly seen: string[] = [];

  constructor(private readonly bus: TenantBus) {}

  onModuleInit(): void {
    this.bus.subscribe(`session:${this.scope}:closed`, (raw: string) => this.record(raw));
    this.bus.subscribe(`session:${this.scope}:paid`, (raw: string) => this.record(raw));
    this.bus.subscribe(`session:${this.scope}:split`, (raw: string) => this.record(raw));
  }

  record(raw: string): void {
    this.seen.push(raw);
  }
}
