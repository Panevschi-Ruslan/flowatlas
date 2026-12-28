import { Controller, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { EventPattern, Payload } from '@nestjs/microservices';

export interface Wanted {
  name: string;
  count: number;
}

/** Every event needs both fields. */
@Controller()
export class MailController {
  @EventPattern('desk.open')
  onOpen(@Payload() event: Wanted): void {
    void event;
  }

  @EventPattern('desk.wrong')
  onWrong(@Payload() event: Wanted): void {
    void event;
  }

  @EventPattern('desk.generic')
  onGeneric(@Payload() event: Wanted): void {
    void event;
  }

  @EventPattern('desk.generic-wrong')
  onGenericWrong(@Payload() event: Wanted): void {
    void event;
  }

  @EventPattern('desk.box-good')
  onBoxGood(@Payload() event: Wanted): void {
    void event;
  }

  @EventPattern('desk.box-bad')
  onBoxBad(@Payload() event: Wanted): void {
    void event;
  }

  @EventPattern('desk.error')
  onError(@Payload() event: Wanted): void {
    void event;
  }

  @EventPattern('desk.part')
  onPart(@Payload() event: Wanted): void {
    void event;
  }
}

@Module({ controllers: [MailController] })
export class AppModule {}

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  await app.listen(3001);
}

void bootstrap();
