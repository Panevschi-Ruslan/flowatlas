import { Inject, Injectable } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';

export interface InvoiceCreated {
  invoiceId: string;
  total: number;
}

@Injectable()
export class InvoicesService {
  constructor(
    @Inject('MATH') private readonly math: ClientProxy,
    @Inject('EVENTS') private readonly events: ClientProxy,
  ) {}

  // A request by a record pattern, answered by the calculator's @MessagePattern({ cmd: 'sum' }).
  async total(lines: number[]): Promise<number> {
    return firstValueFrom(this.math.send<number, number[]>({ cmd: 'sum' }, lines));
  }

  // An event by name, on the client registered with no transport.
  created(invoice: InvoiceCreated): void {
    this.events.emit('invoice_created', invoice);
  }
}
