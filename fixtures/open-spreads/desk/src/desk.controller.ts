import { Body, Controller, Get, Post } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';

import type { Box, Branch, Counts, Failed, Listed, Noted, Outer, Page, Wanted } from './dto';

/** Every body needs both fields of `Wanted`. */
@Controller()
export class DeskController {
  constructor(private readonly events: ClientProxy) {}

  @Post('open/object') openObject(@Body() body: Wanted): void { void body; }
  @Post('open/beside-object') openBesideObject(@Body() body: Wanted): void { void body; }
  @Post('open/before-object') openBeforeObject(@Body() body: Wanted): void { void body; }
  @Post('open/any') openAny(@Body() body: Wanted): void { void body; }
  @Post('open/unknown') openUnknown(@Body() body: Wanted): void { void body; }
  @Post('open/record') openRecord(@Body() body: Wanted): void { void body; }
  @Post('open/bag') openBag(@Body() body: Wanted): void { void body; }
  @Post('open/parameter') openParameter(@Body() body: Wanted): void { void body; }
  @Post('open/union') openUnion(@Body() body: Wanted): void { void body; }
  @Post('open/assign') openAssign(@Body() body: Wanted): void { void body; }
  @Post('open/rest') openRest(@Body() body: Wanted): void { void body; }
  @Post('open/by-name') openByName(@Body() body: Wanted): void { void body; }
  @Post('open/through-name') openThroughName(@Body() body: Wanted): void { void body; }
  @Post('open/inside') openInside(@Body() body: Outer): void { void body; }
  @Post('open/perhaps') openPerhaps(@Body() body: Wanted): void { void body; }
  @Post('open/declared') openDeclared(@Body() body: Wanted): void { void body; }
  @Post('open/replaced') openReplaced(@Body() body: Wanted): void { void body; }
  @Post('open/replaced-assign') openReplacedAssign(@Body() body: Wanted): void { void body; }
  @Post('open/both') openBoth(@Body() body: Wanted): void { void body; }

  @Post('wrong/after') wrongAfter(@Body() body: Wanted): void { void body; }
  @Post('wrong/inside') wrongInside(@Body() body: Outer): void { void body; }
  @Post('wrong/record') wrongRecord(@Body() body: Wanted): void { void body; }
  @Post('wrong/parameter') wrongParameter(@Body() body: Wanted): void { void body; }
  @Post('wrong/assign') wrongAssign(@Body() body: Wanted): void { void body; }

  @Post('known/all') knownAll(@Body() body: Wanted): void { void body; }
  @Post('known/part') knownPart(@Body() body: Wanted): void { void body; }
  @Post('known/extra') knownExtra(@Body() body: Wanted): void { void body; }
  @Post('known/perhaps') knownPerhaps(@Body() body: Wanted): void { void body; }
  @Post('known/assign') knownAssign(@Body() body: Wanted): void { void body; }
  @Post('known/replaced') knownReplaced(@Body() body: Wanted): void { void body; }
  @Post('known/rest') knownRest(@Body() body: Wanted): void { void body; }

  @Post('generic/plain') genericPlain(@Body() body: Wanted): void { void body; }
  @Post('generic/spread') genericSpread(@Body() body: Wanted): void { void body; }
  @Post('generic/object') genericObject(@Body() body: Wanted): void { void body; }
  @Post('generic/inside') genericInside(@Body() body: Outer): void { void body; }
  @Post('generic/list') genericList(@Body() body: Wanted[]): void { void body; }
  @Post('generic/partial') genericPartial(@Body() body: Wanted): void { void body; }
  @Post('generic/condition') genericCondition(@Body() body: Wanted): void { void body; }
  @Post('generic/key') genericKey(@Body() body: Wanted): void { void body; }
  @Post('generic/class') genericClass(@Body() body: Wanted): void { void body; }
  @Post('generic/named') genericNamed(@Body() body: Wanted): void { void body; }
  @Post('generic/named-partial') genericNamedPartial(@Body() body: Wanted): void { void body; }
  @Post('generic/wrong') genericWrong(@Body() body: Wanted): void { void body; }
  @Post('generic/picked') genericPicked(@Body() body: Wanted): void { void body; }

  @Post('filled/box-good') filledBoxGood(@Body() body: Wanted): void { void body; }
  @Post('filled/box-bad') filledBoxBad(@Body() body: Wanted): void { void body; }
  @Post('filled/box-default') filledBoxDefault(@Body() body: Wanted): void { void body; }
  @Post('filled/box-inside') filledBoxInside(@Body() body: Outer): void { void body; }
  @Post('filled/holder-good') filledHolderGood(@Body() body: Outer): void { void body; }
  @Post('filled/holder-bad') filledHolderBad(@Body() body: Outer): void { void body; }
  @Post('filled/page-good') filledPageGood(@Body() body: Listed): void { void body; }
  @Post('filled/page-bad') filledPageBad(@Body() body: Listed): void { void body; }
  @Post('filled/crate-good') filledCrateGood(@Body() body: Wanted): void { void body; }
  @Post('filled/crate-bad') filledCrateBad(@Body() body: Wanted): void { void body; }
  @Post('filled/tree-good') filledTreeGood(@Body() body: Branch): void { void body; }
  @Post('filled/tree-bad') filledTreeBad(@Body() body: Branch): void { void body; }
  @Post('filled/box-unfilled') filledBoxUnfilled(@Body() body: Wanted): void { void body; }
  @Post('filled/failure-good') filledFailureGood(@Body() body: Failed): void { void body; }
  @Post('platform/error') platformError(@Body() body: Failed): void { void body; }
  @Post('platform/errors') platformErrors(@Body() body: { errors: string[] }): void { void body; }
  @Post('platform/alone') platformAlone(@Body() body: Wanted): void { void body; }
  @Post('platform/url') platformUrl(@Body() body: Failed): void { void body; }
  @Post('platform/number') platformNumber(@Body() body: Wanted): void { void body; }
  @Post('platform/number-good') platformNumberGood(@Body() body: Wanted): void { void body; }

  @Post('harder/swapped-good') harderSwappedGood(@Body() body: Wanted): void { void body; }
  @Post('harder/swapped-bad') harderSwappedBad(@Body() body: Wanted): void { void body; }
  @Post('harder/turned-good') harderTurnedGood(@Body() body: Outer): void { void body; }
  @Post('harder/turned-bad') harderTurnedBad(@Body() body: Outer): void { void body; }
  @Post('harder/default-good') harderDefaultGood(@Body() body: Noted): void { void body; }
  @Post('harder/default-bad') harderDefaultBad(@Body() body: Noted): void { void body; }
  @Post('harder/shadow-good') harderShadowGood(@Body() body: Wanted): void { void body; }
  @Post('harder/shadow-bad') harderShadowBad(@Body() body: Wanted): void { void body; }
  @Post('harder/alias-good') harderAliasGood(@Body() body: Wanted): void { void body; }
  @Post('harder/alias-bad') harderAliasBad(@Body() body: Wanted): void { void body; }
  @Post('harder/alias-number') harderAliasNumber(@Body() body: Wanted): void { void body; }
  @Post('harder/sub-good') harderSubGood(@Body() body: Wanted): void { void body; }
  @Post('harder/sub-bad') harderSubBad(@Body() body: Wanted): void { void body; }
  @Post('harder/either-bad') harderEitherBad(@Body() body: Wanted): void { void body; }
  @Post('harder/mixed-bad') harderMixedBad(@Body() body: Wanted): void { void body; }
  @Post('harder/record-good') harderRecordGood(@Body() body: Counts): void { void body; }
  @Post('harder/record-bad') harderRecordBad(@Body() body: Counts): void { void body; }
  @Post('harder/package') harderPackage(@Body() body: Wanted): void { void body; }

  @Get('filled/answers-good') filledAnswersGood(): Box<string> { return { name: 'a', count: 1 }; }
  @Get('filled/answers-bad') filledAnswersBad(): Box<number> { return { name: 1, count: 1 }; }
  @Get('filled/answers-page-good') filledAnswersPageGood(): Page<Box<string>> { return { items: [] }; }
  @Get('filled/answers-page-bad') filledAnswersPageBad(): Page<Box<number>> { return { items: [] }; }
  @Get('platform/answers') platformAnswers(): { error: Error } { return { error: new Error('a') }; }

  @Post('publish-filled')
  publishFilled(good: Box<string>, bad: Box<number>, error: Error): void {
    this.events.emit('desk.box-good', good);
    this.events.emit('desk.box-bad', bad);
    this.events.emit('desk.error', { name: error, count: 1 });
  }

  @Get('answers/generic')
  answersGeneric(): { note: string } {
    return { note: 'a' };
  }

  @Get('answers/open')
  answersOpen() {
    return { ...this.stored(), name: 'a' };
  }

  @Get('answers/wrong')
  answersWrong() {
    return { ...this.stored(), name: 1 };
  }

  @Get('answers/part')
  answersPart() {
    return { ...this.part(), note: 'a' };
  }

  @Get('answers/later')
  async answersLater() {
    const found = this.stored();
    return { ...found };
  }

  @Post('publish')
  publish(): void {
    this.events.emit('desk.open', { ...this.stored(), name: 'a' });
    this.events.emit('desk.wrong', { ...this.stored(), name: 1 });
    this.events.emit('desk.part', { ...this.part() });
  }

  @Post('publish-generic')
  publishGeneric(): void {
    this.tell({ name: 'a' });
    this.tellNamed({ name: 1 });
  }

  /** What `T` is, is said by who calls this. */
  private tell<T>(event: T): void {
    this.events.emit('desk.generic', event);
  }

  private tellNamed<T extends { name: number }>(event: T): void {
    this.events.emit('desk.generic-wrong', { ...event });
  }

  private stored(): object {
    return {};
  }

  private part(): { name: string } {
    return { name: 'a' };
  }
}
