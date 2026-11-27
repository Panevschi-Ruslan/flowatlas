import { Controller } from '@nestjs/common';
import { EventPattern, Payload } from '@nestjs/microservices';

interface Notice {
  orderId: string;
  text: string;
}

/** Handlers of the RMQ microservice, whose server has `wildcards` on. */
@Controller()
export class NoticesController {
  // One word after `notice.`: hears `notice.created`, not `notice.eu.sent`.
  @EventPattern('notice.*')
  onNotice(@Payload() notice: Notice): void {
    void notice.text;
  }

  // The rest of the key: hears both.
  @EventPattern('notice.#')
  onAnyNotice(@Payload() notice: Notice): void {
    void notice.orderId;
  }
}
