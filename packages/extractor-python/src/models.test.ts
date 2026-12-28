/** What a model takes and gives, by every way of writing one, in both versions of Pydantic (P438). */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph, TypeEntry } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';
import { majorOfRange } from './pydantic-version.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-models-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Record<string, string>;

let made = 0;
const graphOf = (files: Files): RepoGraph => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return extractPythonRepo({ rootDir: dir, service: 'catalog' }).graph;
};

const HEAD = [
  'import enum, datetime, decimal, uuid, dataclasses',
  'from datetime import date, time, timedelta',
  'from decimal import Decimal',
  'from enum import Enum, IntEnum, StrEnum, auto',
  'from typing import Any, Annotated, ClassVar, Dict, Final, Generic, List, Literal, NewType, Optional, Sequence, Set, Tuple, TypeVar, Union',
  'from typing_extensions import NotRequired, Required, TypedDict',
  'from uuid import UUID',
  'from fastapi import FastAPI',
  'import pydantic',
  'from pydantic import *',
  '',
].join('\n');
const NAMES = (
  'BaseModel RootModel Field PrivateAttr ConfigDict AliasChoices AliasPath AliasGenerator BeforeValidator AfterValidator WrapValidator PlainSerializer Strict EmailStr AnyUrl StrictInt StrictStr conint constr conlist computed_field field_validator ' +
  'model_validator field_serializer model_serializer validator root_validator Extra Json SecretStr'
).split(' ');
const ROUTE = 'app = FastAPI()\n@app.post("/x", response_model=Item)\ndef x(item: Item): ...\n';
const IMPORTS = HEAD.replace('from pydantic import *', `from pydantic import ${NAMES.join(', ')}`);
const UNSURE = HEAD.replace('from pydantic import *', 'from pydantic import BaseModel');

const PINNED = { 1: 'pydantic==1.10.13\n', 2: 'pydantic==2.11.0\n' } as const;

/** A service with one route that takes an `Item` and answers with one. */
const itemOf = (source: string, version: 1 | 2 | 'unsaid' = 2): RepoGraph =>
  graphOf({ 'main.py': `${version === 'unsaid' ? UNSURE : IMPORTS}${source}\n${ROUTE}`, ...(version === 'unsaid' ? {} : { 'requirements.txt': PINNED[version] }) });

const shown = (entry: TypeEntry | undefined): string => {
  if (entry === undefined) return 'none';
  if (entry.kind === 'unknown') return `unread: ${String(entry.meta?.['unread'])}`;
  if (entry.members !== undefined) return `${entry.kind} ${entry.members.join(',')}`;
  const fields = (entry.fields ?? []).map(({ name, type, optional, meta }) => `${name}${optional ? '?' : ''}${meta?.['presence'] === 'unread' ? '?' : ''}: ${type.replaceAll('type:catalog#', '#')}`);
  return `${fields.join('; ')}${entry.meta?.['open'] === true ? ' …' : ''}`;
};

/** Both shapes: what is taken, and what is given, `=` where that is the same entry. */
const bothOf = ({ types, edges }: RepoGraph): [taken: string, given: string] => {
  const { meta, returns } = edges.find(({ type }) => type === 'handles') ?? {};
  const said = (ref: unknown): string => {
    if (typeof ref !== 'string') return 'none';
    return types[ref] === undefined ? ref : shown(types[ref]);
  };
  const [taken, given] = [said(meta?.['body'] ?? meta?.['bodyUnread']), said(returns ?? meta?.['returnsUnread'])];
  return [taken, returns !== undefined && returns === meta?.['body'] ? '=' : given];
};

const model = (...lines: string[]): string => `class Item(BaseModel):\n${lines.map((line) => `    ${line}\n`).join('')}`;
const rowsOf = ({ unresolved }: RepoGraph): string[] => unresolved.map(({ reason, line }) => `${reason}:${line}`);

describe('a field may be left out', () => {
  it.each<[string, string, 1 | 2 | 'unsaid', string, string]>([
    ['with none said', 'name: str', 2, 'name: string', '='],
    ['with a default', 'name: str = "a"', 2, 'name?: string', 'name: string'],
    ['with a default, in 1', 'name: str = "a"', 1, 'name?: string', 'name: string'],
    ['with a default made', 'tags: list[str] = Field(default_factory=list)', 2, 'tags?: string[]', 'tags: string[]'],
    ['with a default in Field', 'qty: int = Field(1, gt=0)', 2, 'qty?: number', 'qty: number'],
    ['with a default in Annotated', 'qty: Annotated[int, Field(default=1)]', 2, 'qty?: number', 'qty: number'],
    ['with a Field and no default', 'qty: int = Field(gt=0)', 2, 'qty: number', '='],
    ['with an ellipsis', 'qty: int = Field(..., gt=0)', 2, 'qty: number', '='],
    ['an Optional with no default', 'note: Optional[str]', 2, 'note: string|null', '='],
    ['an Optional with no default, in 1', 'note: Optional[str]', 1, 'note?: string|null', 'note: string|null'],
    ['an Optional with an ellipsis, in 1', 'note: Optional[str] = ...', 1, 'note: string|null', '='],
    ['an Optional with None', 'note: str | None = None', 2, 'note?: string|null', 'note: string|null'],
    ['an Optional where nothing says the version', 'note: Optional[str]', 'unsaid', 'note??: string|null', 'note: string|null'],
    // Version 1 takes a None there, and version 2 only gives it.
    ['a None for what is not one', 'qty: int = None', 2, 'qty?: number', 'qty: number|null'],
    ['a None for what is not one, in 1', 'qty: int = None', 1, 'qty?: number|null', 'qty: number|null'],
    ['Any, in 1', 'extra: Any', 1, 'extra?: unknown', 'extra: unknown'],
  ])('%s', (_form, line, version, taken, given) => {
    expect(bothOf(itemOf(model(line), version))).toEqual([taken, given]);
  });
});

describe('a name in JSON is', () => {
  it.each<[string, string[], 1 | 2, string, string]>([
    ['the alias', ['unit_price: int = Field(alias="unitPrice")'], 2, 'unitPrice: number', '='],
    ['the alias, in 1', ['unit_price: int = Field(..., alias="unitPrice")'], 1, 'unitPrice: number', '='],
    ['the validation_alias where it is taken', ['unit_price: int = Field(validation_alias="price")'], 2, 'price: number', 'unit_price: number'],
    ['the serialization_alias where it is given', ['unit_price: int = Field(serialization_alias="price")'], 2, 'unit_price: number', 'price: number'],
    ['each of the two', ['unit_price: int = Field(alias="a", serialization_alias="b")'], 2, 'a: number', 'b: number'],
    ['absent from an answer that excludes it', ['name: str', 'secret: str = Field(exclude=True)'], 2, 'name: string; secret: string', 'name: string'],
    ['in camel case', ['model_config = ConfigDict(alias_generator=pydantic.alias_generators.to_camel)', 'unit_price: int', 'name: str', 'line_2_text: str'], 2, 'unitPrice: number; name: string; line2Text: string', '='],
    ['in Pascal case', ['model_config = ConfigDict(alias_generator=pydantic.alias_generators.to_pascal)', 'unit_price: int'], 2, 'UnitPrice: number', '='],
    ['in snake case', ['model_config = ConfigDict(alias_generator=pydantic.alias_generators.to_snake)', 'unitPrice: int', 'line2: int'], 2, 'unit_price: number; line_2: number', '='],
    ['its alias beside a generator', ['model_config = ConfigDict(alias_generator=pydantic.alias_generators.to_camel)', 'unit_price: int = Field(alias="cost")'], 2, 'cost: number', '='],
    ['made on one side alone', ['model_config = ConfigDict(alias_generator=AliasGenerator(serialization_alias=pydantic.alias_generators.to_camel))', 'unit_price: int'], 2, 'unit_price: number', 'unitPrice: number'],
    // `pydantic.utils.to_camel` of version 1 is what version 2 calls Pascal case.
    ['in Pascal case by the to_camel of 1', ['class Config:', '    alias_generator = pydantic.utils.to_camel', 'unit_price: int'], 1, 'UnitPrice: number', '='],
    ['in camel case by the to_lower_camel of 1', ['class Config:', '    alias_generator = pydantic.utils.to_lower_camel', 'unit_price: int'], 1, 'unitPrice: number', '='],
  ])('%s', (_form, lines, version, taken, given) => {
    expect(bothOf(itemOf(model(...lines), version))).toEqual([taken, given]);
  });

  it('kept beside the one in the source', () => {
    const { types } = itemOf(model('unit_price: int = Field(alias="unitPrice")', 'name: str'));
    expect(types['type:catalog#Item']?.fields?.map(({ meta }) => meta?.['sourceName'])).toEqual(['unit_price', undefined]);
  });

  it.each<[string, string[], 1 | 2, string[] | undefined]>([
    ['none, usually', ['unit_price: int = Field(alias="unitPrice")'], 2, undefined],
    ['the one in the source, by populate_by_name', ['model_config = ConfigDict(populate_by_name=True)', 'unit_price: int = Field(alias="unitPrice")'], 2, ['unit_price']],
    ['the one in the source, by validate_by_name', ['model_config = {"validate_by_name": True}', 'unit_price: int = Field(alias="unitPrice")'], 2, ['unit_price']],
    ['the one in the source, in 1', ['class Config:', '    allow_population_by_field_name = True', 'unit_price: int = Field(..., alias="unitPrice")'], 1, ['unit_price']],
    ['the other choices', ['unit_price: int = Field(validation_alias=AliasChoices("unitPrice", "price", "cost"))'], 2, ['price', 'cost']],
  ])('taken by another: %s', (_form, lines, version, accepted) => {
    const field = itemOf(model(...lines), version).types['type:catalog#Item']?.fields?.[0];
    expect([field?.name, field?.meta?.['acceptedNames']]).toEqual(['unitPrice', accepted]);
  });

  it.each<[string, string[], string, string]>([
    ['by a function of its own', ['model_config = ConfigDict(alias_generator=lambda name: name[1:])', 'unit_price: int'], 'unread: its names in JSON are made by a function of its own', '='],
    ['by one for answers alone', ['model_config = ConfigDict(alias_generator=AliasGenerator(serialization_alias=lambda name: name[1:]))', 'unit_price: int'], 'unit_price: number', 'unread: its names in JSON are made by a function of its own'],
    ['by a call', ['unit_price: int = Field(alias=named("price"))', 'name: str'], 'name: string …', '='],
    ['from a place inside another value', ['unit_price: int = Field(validation_alias=AliasPath("price", 0))', 'name: str'], 'name: string …', 'unit_price: number; name: string'],
  ])('not read where it is made %s, with a row', (_form, lines, taken, given) => {
    const graph = itemOf(model(...lines));
    expect(bothOf(graph)).toEqual([taken, given]);
    expect(rowsOf(graph)).toEqual([expect.stringContaining('model-alias-unread')]);
  });
});

describe('a type', () => {
  it.each<[string, string, string]>([
    ['str', 'string', '='],
    ['EmailStr', 'string', '='],
    ['AnyUrl', 'string', '='],
    ['UUID', 'string', '='],
    ['bytes', 'string', '='],
    ['constr(min_length=1)', 'string', '='],
    ['SecretStr', 'string', '='],
    ['int', 'number', '='],
    ['float', 'number', '='],
    ['conint(gt=0)', 'number', '='],
    ['bool', 'boolean', '='],
    ['datetime.datetime', 'Date', '='],
    ['date', 'Date', '='],
    ['time', 'string', '='],
    ['timedelta', 'string', '='],
    ['Decimal', 'string|number', 'string'],
    ['list[int]', 'number[]', '='],
    ['List["int"]', 'number[]', '='],
    ['set[str]', 'string[]', '='],
    ['tuple[int, ...]', 'number[]', '='],
    ['Sequence[int]', 'number[]', '='],
    ['conlist(int, min_length=1)', 'number[]', '='],
    ['list', 'unknown[]', '='],
    ['dict[str, int]', 'Record<string,number>', '='],
    ['Dict[str, list[int]]', 'Record<string,number[]>', '='],
    ['dict[str, Any]', 'object', '='],
    ['dict', 'object', '='],
    ['Literal["a", "b"]', "'a'|'b'", '='],
    ['Literal[1, "b", None]', "1|'b'|null", '='],
    ['int | str', 'number|string', '='],
    ['Union[int, None]', 'number|null', '='],
    ['Annotated[int, Field(gt=0)]', 'number', '='],
    ['"int | None"', 'number|null', '='],
    ['Price', 'number', '='],
    ['ItemId', 'number', '='],
    ['Any', 'unknown', '='],
    ['object', 'unknown', '='],
    ['T', 'unknown', '='],
    ['int | Any', 'unknown', '='],
    ['tuple[int, str]', 'unknown', '='],
    ['Json', 'unknown', '='],
    ['Plain', 'unknown', '='],
    ['np.ndarray', 'unknown', '='],
    ['Color', '#Color', '='],
    ['list[Line] | None', '#Line[]|null', '='],
  ])('%s', (annotation, taken, given) => {
    const before = [
      'import numpy as np',
      'T = TypeVar("T")',
      'Price = Annotated[int, Field(gt=0)]',
      'ItemId = NewType("ItemId", int)',
      'class Plain: ...',
      'class Color(str, Enum):\n    RED = "red"',
      'class Line(BaseModel):\n    sku: str\n',
    ].join('\n');
    const [first, second] = bothOf(itemOf(`${before}\n${model(`v: ${annotation}`)}`));
    expect([first, second]).toEqual([`v: ${taken}`, given === '=' ? '=' : `v: ${given}`]);
  });

  it.each<[string, string]>([
    ['Decimal', 'number'],
    // What the ticket had as text: `timedelta_isoformat` is asked for by an encoder, and the default is the seconds.
    ['timedelta', 'number'],
  ])('%s is given as a %s in 1', (annotation, given) => {
    expect(bothOf(itemOf(model(`v: ${annotation}`), 1))[1]).toBe(`v: ${given}`);
    expect(bothOf(itemOf(model(`v: ${annotation}`), 'unsaid'))[1]).toBe('v: unknown');
  });

  it.each<[string, string, 1 | 2, unknown]>([
    ['int', 'v: int', 2, { number: ['boolean', 'string'] }],
    ['bool', 'v: bool', 2, { boolean: ['number', 'string'] }],
    ['datetime', 'v: datetime.datetime', 2, { string: ['number'] }],
    ['str', 'v: str', 2, undefined],
    ['str, in 1', 'v: str', 1, { string: ['number'] }],
    ['StrictInt', 'v: StrictInt', 2, undefined],
    ['a strict field', 'v: int = Field(strict=True)', 2, undefined],
    ['an Annotated strict', 'v: Annotated[int, Strict()]', 2, undefined],
    ['a strict model', 'model_config = ConfigDict(strict=True)\n    v: int', 2, undefined],
    ['a list of them', 'v: list[int]', 2, { number: ['boolean', 'string'] }],
  ])('%s says what it is made from', (_form, line, version, converts) => {
    expect(itemOf(model(line), version).types['type:catalog#Item']?.fields?.[0]?.meta?.['converts']).toEqual(converts);
  });
});

describe('a validator or a serializer', () => {
  const BEFORE = 'a validator is handed the value before its type is asked';
  it.each<[string, string[], 1 | 2, string, string]>([
    ['before', ['v: int', '@field_validator("v", mode="before")', 'def f(cls, v): ...'], 2, 'v: unknown', 'v: number'],
    ['around', ['v: int', '@field_validator("v", mode="wrap")', 'def f(cls, v, handler): ...'], 2, 'v: unknown', 'v: number'],
    ['after', ['v: int', '@field_validator("v")', 'def f(cls, v): ...'], 2, 'v: number', '='],
    ['of all of them', ['v: int', 'w: int', '@field_validator("*", mode="before")', 'def f(cls, v): ...'], 2, 'v: unknown; w: unknown', 'v: number; w: number'],
    ['before, in 1', ['v: int', '@validator("v", pre=True)', 'def f(cls, v): ...'], 1, 'v: unknown', 'v: number'],
    ['after, in 1', ['v: int', '@validator("v")', 'def f(cls, v): ...'], 1, 'v: number', '='],
    ['before, in Annotated', ['v: Annotated[int, BeforeValidator(int)]'], 2, 'v: unknown', 'v: number'],
    ['before, inside a list', ['v: list[Annotated[int, BeforeValidator(int)]]'], 2, 'v: unknown[]', 'v: number[]'],
    ['after, in Annotated', ['v: Annotated[int, AfterValidator(abs)]'], 2, 'v: number', '='],
    ['before, of the model', ['v: int', '@model_validator(mode="before")', 'def f(cls, v): ...'], 2, 'unread: a validator is handed all of it before its fields are asked', 'v: number'],
    ['after, of the model', ['v: int', '@model_validator(mode="after")', 'def f(self): ...'], 2, 'v: number', '='],
    ['before, of the model, in 1', ['v: int', '@root_validator(pre=True)', 'def f(cls, v): ...'], 1, 'unread: a validator is handed all of it before its fields are asked', 'v: number'],
    ['that writes text', ['v: int', '@field_serializer("v")', 'def f(self, v) -> str: ...'], 2, 'v: number', 'v: string'],
    ['that writes text, beside a constant', ['v: int', '_A = "v"', '@field_serializer("v")', 'def f(self, v) -> str: ...'], 2, 'v: number', 'v: string'],
    ['that does not say what',['v: int', '@field_serializer("v")', 'def f(self, v): ...'], 2, 'v: number', 'v: unknown'],
    ['that leaves a None', ['v: int | None', '@field_serializer("v", when_used="unless-none")', 'def f(self, v) -> str: ...'], 2, 'v: number|null', 'v: string|null'],
    ['that writes text, in Annotated', ['v: Annotated[int, PlainSerializer(str, return_type=str)]'], 2, 'v: number', 'v: string'],
    ['of the model', ['v: int', '@model_serializer', 'def f(self): ...'], 2, 'v: number', 'unread: a serializer of its own writes it'],
    ['of the model that writes text', ['v: int', '@model_serializer', 'def f(self) -> str: ...'], 2, 'v: number', 'string'],
    ['by an encoder', ['v: datetime.datetime', 'w: int', 'class Config:', '    json_encoders = {datetime.datetime: str}'], 1, 'v: Date; w: number', 'v: unknown; w: number'],
    ['by an __init__', ['v: int', 'def __init__(self, **data): ...'], 2, 'unread: Item has a __init__ of its own', 'v: number'],
  ])('%s', (_form, lines, version, taken, given) => {
    expect(bothOf(itemOf(model(...lines), version))).toEqual([taken, given]);
  });

  const SPLIT = 'def split(v): ...\n';
  const ALL_FIRST = 'unread: a validator is handed all of it before its fields are asked';
  it.each<[string, string, 1 | 2, string, string]>([
    ['before', `${SPLIT}${model('v: list[str]', 'w: int', '_n = field_validator("v", mode="before")(split)')}`, 2, 'v: unknown; w: number', 'v: string[]; w: number'],
    ['after', `${SPLIT}${model('v: int', '_n = field_validator("v")(split)')}`, 2, 'v: number', '='],
    ['before, with a type of its own', `${SPLIT}${model('v: int', '_n: Any = field_validator("v", mode="before")(split)')}`, 2, 'v: unknown', 'v: number'],
    ['with a mode that is not written', `${SPLIT}${model('v: int', '_n = field_validator("v", **how)(split)')}`, 2, 'v: unknown', 'v: number'],
    ['of the model', `${SPLIT}${model('v: int', '_n = model_validator(mode="before")(split)')}`, 2, ALL_FIRST, 'v: number'],
    ['a serializer', `${SPLIT}${model('v: int', '_n = field_serializer("v")(split)')}`, 2, 'v: number', 'v: unknown'],
    ['a serializer that says what', `${SPLIT}${model('v: int', '_n = field_serializer("v", return_type=str)(split)')}`, 2, 'v: number', 'v: string'],
    ['a serializer of the model', `${SPLIT}${model('v: int', '_n = model_serializer(split)')}`, 2, 'v: number', 'unread: a serializer of its own writes it'],
    ['computed', `${SPLIT}${model('v: int', 'n = computed_field(property(split), return_type=int)')}`, 2, 'v: number', 'v: number; n: number'],
    ['by a name of the module', `${SPLIT}shared = field_validator("v", mode="before")(split)\n${model('v: int', '_n = shared')}`, 2, 'v: unknown', 'v: number'],
    ['a function of the module that is one', `@field_validator("v", mode="before")\n${SPLIT}${model('v: int', '_n = split')}`, 2, 'v: unknown', 'v: number'],
    ['a function that is none', `${SPLIT}${model('v: int', '_n = split')}`, 2, 'v: number', '='],
    ['before, in 1', `${SPLIT}${model('v: int', 'w: int', '_n = validator("v", pre=True, allow_reuse=True)(split)')}`, 1, 'v: unknown; w: number', 'v: number; w: number'],
    ['after, in 1', `${SPLIT}${model('v: int', '_n = validator("v", allow_reuse=True)(split)')}`, 1, 'v: number', '='],
    ['of the model, in 1', `${SPLIT}${model('v: int', '_n = root_validator(pre=True, allow_reuse=True)(split)')}`, 1, ALL_FIRST, 'v: number'],
    ['of the model at once, in 1', `${SPLIT}${model('v: int', '_n = root_validator(split, pre=True)')}`, 1, ALL_FIRST, 'v: number'],
    ['by a helper that names a field', `def trimmed(name):\n    return MAKERS[name]\n${model('v: int', 'w: int', '_n = trimmed("v")')}`, 2, 'v: unknown; w: number', '='],
    ['by a helper that names a field and is not followed', `import kit\n${model('v: int', 'w: int', '_n = kit.trimmed("v")')}`, 2, 'v: unknown; w: number', '='],
    ['by a helper that names a field in a list', `import kit\n${model('v: int', 'w: int', '_n = kit.trimmed(["v"])(int)')}`, 2, 'v: unknown; w: number', '='],
    ['by a helper that names none', `import kit\n${model('v: int', '_n = kit.trimmed()')}`, 2, 'unread: kit.trimmed(…) in its body was not read, and may change any field of it', '='],
    ['by a helper of another package', `import kit\n${model('v: int', '_n = kit.trimmed(*NAMES)')}`, 2, 'unread: kit.trimmed(…) in its body was not read, and may change any field of it', '='],
    ['by a call that keeps nothing', `import kit\n${model('v: int', 'kit.register()')}`, 2, 'unread: kit.register(…) in its body was not read, and may change any field of it', '='],
    ['by a call that keeps nothing, of a function that is read', `def register(): ...\n${model('v: int', 'register()')}`, 2, 'v: number', '='],
    ['by nothing that has a say', `import logging, functools\nclass Lock: ...\n${model('v: int', '_a = logging.getLogger("v")', '_b = PrivateAttr(1)', '_c = Lock()', '@functools.lru_cache(maxsize=1)', 'def f(self): ...')}`, 2, 'v: number', '='],
    ['in a base, under a method of its name', `class Base(BaseModel):\n    v: int\n    @field_validator("v", mode="before")\n    def f(cls, v): ...\nclass Item(Base):\n    def f(cls, v): ...`, 2, 'v: unknown', 'v: number'],
    ['under a condition', `${SPLIT}${model('v: int', 'if FLAG:', '    _n = field_validator("v", mode="before")(split)')}`, 2, 'v: unknown …', 'v: number …'],
  ])('assigned in the body: %s', (_form, source, version, taken, given) => {
    expect(bothOf(itemOf(source, version))).toEqual([taken, given]);
  });

  const FIRST_OF_V = ['v: unknown; w: number', 'v: number; w: number'] as const;
  const NOTHING = ['v: number; w: number', '='] as const;
  const lost = (what: string): readonly [string, string] => [`unread: ${what} in its body was not read, and may change any field of it`, '='];
  const under = (decorator: string, before = ''): string => `${before}${model('v: int', 'w: int', decorator, 'def f(cls, v): ...')}`;
  const OWN = 'def own(fn):\n    return field_validator("v", mode="before")(fn)\n';
  const NAMED = 'def own(name, mode="before"):\n    return field_validator(name, mode=mode)\n';
  it.each<[string, string, 1 | 2, readonly [string, string]]>([
    ['of the service, that makes a hook', under('@own', OWN), 2, FIRST_OF_V],
    ['of the service, that makes a hook, in 1', under('@own', 'def own(fn):\n    return validator("v", pre=True, allow_reuse=True)(fn)\n'), 1, FIRST_OF_V],
    ['of the service, that makes one that runs after', under('@own', OWN.replace(', mode="before"', '')), 2, NOTHING],
    ['of the service, through another', under('@own', `${OWN.replace('own', 'inner')}def own(fn):\n    return inner(fn)\n`), 2, FIRST_OF_V],
    ['a hook by a name', under('@strip', 'strip = field_validator("v", mode="before")\n'), 2, FIRST_OF_V],
    ['a hook by a name, in 1', under('@strip', 'strip = validator("v", pre=True, allow_reuse=True)\n'), 1, FIRST_OF_V],
    ['called, of the service, that names a field', under('@own("v")', NAMED), 2, FIRST_OF_V],
    ['called with a mode that runs after', under('@own("v", mode="after")', NAMED), 2, NOTHING],
    ['called with names', under('@own("v")', 'def own(*names):\n    return field_validator(*names, mode="before")\n'), 2, FIRST_OF_V],
    ['called with a list of names', under('@own(["v"])', 'def own(names):\n    return field_validator(*names, mode="before")\n'), 2, FIRST_OF_V],
    ['called, with a function in it that makes a hook', under('@own("v")', 'def own(name):\n    def inner(fn):\n        return field_validator(name, mode="before")(fn)\n    return inner\n'), 2, FIRST_OF_V],
    ['assigned what it makes', `${NAMED}def split(v): ...\n${model('v: int', 'w: int', '_n = own("v")(split)')}`, 2, FIRST_OF_V],
    ['of the service, that wraps', under('@own', 'import functools\ndef own(fn):\n    @functools.wraps(fn)\n    def inner(*args):\n        return fn(*args)\n    return inner\n'), 2, NOTHING],
    ['called, of the service, that wraps', under('@own(3)', 'import functools\ndef own(times):\n    def outer(fn):\n        @functools.wraps(fn)\n        def inner(*args):\n            return fn(*args)\n        return inner\n    return outer\n'), 2, NOTHING],
    ['of the service, that gives back what it is handed', under('@own', 'def own(fn):\n    SEEN.append(fn)\n    return fn\n'), 2, NOTHING],
    ['of the service, that chooses', under('@own', 'def own(fn):\n    return MAKERS["v"](fn) if FLAG else fn\n'), 2, lost('own')],
    ['of the service, that is made as it runs', under('@own', 'def own(fn):\n    made = MAKERS["v"]\n    return made(fn)\n'), 2, lost('own')],
    ['of the service, that hides a name of the package', under('@own(print)', 'def own(field_validator):\n    return field_validator("w")\n'), 2, lost('own(…)')],
    ['an object of the service', under('@Retry(3)', 'class Retry:\n    def __call__(self, fn): ...\n'), 2, lost('Retry(…)')],
    ['of a package apart from models', under('@cached', 'from cachetools.func import ttl_cache as cached\n'), 2, NOTHING],
    ['called, of a package apart from models', under('@retry(stop=stop_after_attempt(3))', 'from tenacity import retry, stop_after_attempt\n'), 2, NOTHING],
    ['of an object of a package apart from models', under('@tracer.start_as_current_span("v")', 'from opentelemetry import trace\ntracer = trace.get_tracer("shop")\n'), 2, NOTHING],
    ['of a package that is not known', under('@wrap', 'from kit import wrap\n'), 2, lost('wrap')],
    ['called, of a package that is not known', under('@wrap(1)', 'from kit import wrap\n'), 2, lost('wrap(…)')],
    ['of a package built on Pydantic', under('@wrap', 'from pydantic_extra_types import wrap\n'), 2, lost('wrap')],
    ['a name nothing gives', under('@nowhere'), 2, lost('nowhere')],
    ['a hook with a part put in', under('@before("v")', 'from functools import partial\nbefore = partial(field_validator, mode="before")\n'), 2, ['v: unknown; w: number', '=']],
    ['of a property', model('v: int', 'w: int', '@property', 'def f(self): ...', '@f.setter', 'def f(self, v): ...'), 2, NOTHING],
  ])('a decorator: %s', (_form, source, version, reading) => {
    expect(bothOf(itemOf(source, version))).toEqual([...reading]);
  });

  // `v: number` would be a claim: the field, or the whole model, is unread wherever a hook may have come through.
  const H = 'field_validator("v", mode="before")';
  const PIECES = 'import copy, functools, importlib, types\nfrom typing import cast\ndef split(v): ...\ndef ident(fn, name=None):\n    return fn\n';
  const inBody = (line: string, before = ''): string => `${PIECES}${before}${model('v: int', 'w: int', line)}`;
  const above = (decorator: string, before = ''): string => under(decorator, `${PIECES}${before}`);
  const helper = (...lines: string[]): string => `def own(fn):\n${lines.map((line) => `    ${line}\n`).join('')}`;
  const MADE = `made = ${H}(split)\n`;
  const NEW = `class Strip:\n    def __new__(cls, fn):\n        return ${H}(fn)\n`;
  const CALLED = `class Strip:\n    def __init__(self, name=None): ...\n    def __call__(self, fn):\n        return ${H}(fn)\n`;
  const MAKER = 'def make_hook(name):\n    return field_validator(name, mode="before")\n';
  it.each<[string, string]>([
    ['a cast by a name', above('@strip', `strip = cast(Any, ${H})\n`)],
    ['a cast', above(`@cast(Any, ${H})`)],
    ['a cast of one that is made', inBody('_n = cast(Any, made)', MADE)],
    ['a copy of one that is made', inBody('_n = copy.copy(made)', MADE)],
    ['a function of the service that gives back one that is made', inBody('_n = ident(made)', MADE)],
    ['a cast of what a helper makes', inBody('_n = cast(Any, own(split))', OWN)],
    ['a keyword', inBody(`_n = ident(fn=${H}(split))`)],
    ['a keyword beside the name of another field', inBody(`_n = kit.ident(fn=${H}(split), name="w")`)],
    ['one of two names', inBody(`_a, _b = ${H}(split), 1`)],
    ['one of two names a function gives', inBody('_a, _b = pair()', `def pair():\n    return (${H}(split), 1)\n`)],
    ['the second of two targets', inBody(`__first__ = _b = ${H}(split)`)],
    ['a cast of an object that is called', above('@strip', `${CALLED}strip = cast(Any, Strip())\n`)],
    ['a helper that runs what it is handed', inBody('_n = run(make)', `def make(name):\n    return ${H}(split)\ndef run(fn):\n    return functools.partial(fn, "v")()\n`)],
    ['a parameter that is a hook where nothing is handed, by a call', inBody('_n = own()', `def own(fn=${H}(split)):\n    return fn\n`)],
    ['what wraps one that is made in a helper', above('@own', helper(`made = ${H}(fn)`, 'return functools.wraps(fn)(made)'))],
    ['a parameter given again by a tuple', above('@own', helper(`fn, _ = ${H}(fn), 1`, 'return fn'))],
    ['a parameter given again by with', above('@own', helper(`with opened(${H}(fn)) as fn:`, '    return fn'))],
    ['a parameter given again by for', above('@own', helper(`for fn in [${H}(fn)]:`, '    pass', 'return fn'))],
    ['a parameter given again by :=', above('@own', helper(`print(fn := ${H}(fn))`, 'return fn'))],
    ['a parameter that is a hook where nothing is handed', above('@own()', `def own(fn=${H}):\n    return fn\n`)],
    ['a package handed what makes one', above('@own("v")', `${MAKER}own = functools.lru_cache(None)(make_hook)\n`)],
    ['a namespace', above('@hooks.strip', `hooks = types.SimpleNamespace(strip=${H})\n`)],
    ['a namespace filled later', above('@hooks.strip', `hooks = types.SimpleNamespace()\nhooks.strip = ${H}\n`)],
    ['a dict that is asked', above('@hooks.get("strip")', `hooks = dict(strip=${H})\n`)],
    ['a dict that is asked and filled later', above('@hooks.get("strip")', `hooks = dict()\nhooks["strip"] = ${H}\n`)],
    ['a subscript', above('@hooks["strip"]', `hooks = {"strip": ${H}}\n`)],
    ['a subscript of a list filled later', inBody('_n = hooks[0]', `hooks = []\nhooks.append(${H}(split))\n`)],
    ['the first of a list filled later', inBody('_n = next(iter(hooks))', `hooks = []\nhooks.append(${H}(split))\n`)],
    ['the first of a list', inBody(`_n = next(iter([${H}(split)]))`)],
    ['a class with a __new__', above('@Strip', NEW)],
    ['a class with a __new__ that is called', inBody('_n = Strip(split)', NEW)],
    ['a class with a __new__ in what it is built on', inBody('_n = Short(split)', `${NEW}class Short(Strip): ...\n`)],
    ['a module imported by its text', above('@hooks.strip', 'hooks = importlib.import_module("shop.hooks")\n')],
    ['the setter of an ordinary class', above('@Hooks.setter', `class Hooks:\n    setter = ${H}\n`)],
    ['a name given in a statement', inBody(`(_a := ${H}(split))`)],
    ['a name given in a call', inBody(`print(_a := ${H}(split))`)],
    ['a name of a loop', inBody(`for _a in [${H}(split)]: ...`)],
    ['a name of a with', inBody(`with opened(${H}(split)) as _a: ...`)],
    ['an import in the body', inBody('from kit import strip')],
    ['an object that is a decorator', above('@strip', `${CALLED}strip = Strip()\n`)],
    ['an object that is called', inBody('_n = Strip("v")(split)', CALLED)],
    ['one of two', above(`@(${H} if FLAG else ident)`)],
    ['a helper written twice', above('@own', `${helper('return fn')}${OWN}`)],
    ['a helper written again under a condition', above('@own', `${OWN}if FLAG:\n    def own(fn):\n        return fn\n`)],
    ['a helper of an if and an else', above('@own', `if FLAG:\n    def own(fn):\n        return ${H}(fn)\nelse:\n    def own(fn):\n        return fn\n`)],
    ['a name given twice', above('@strip', `strip = ident\nstrip = ${H}\n`)],
    ['a helper with a part put in', above('@part()', `${NAMED}part = functools.partial(own, "v")\n`)],
    ['a helper with a part put in at once', above('@functools.partial(own, "v")()', NAMED)],
    ['a lambda', above(`@(lambda fn: ${H}(fn))`)],
    ['an import inside the helper', above('@own', helper('from pydantic import field_validator as first', 'return first("v", mode="before")(fn)'))],
    ['a function of the class over one of the module', `${PIECES}def own(fn):\n    return fn\n${model('v: int', 'w: int', 'def own(fn):', `    return ${H}(fn)`, '@own', 'def f(cls, v): ...')}`],
    ['a function of the class written twice', `${PIECES}${model('v: int', 'w: int', 'def own(fn):', `    return ${H}(fn)`, '@own', 'def f(cls, v): ...', 'def own(fn):', '    return fn')}`],
    ['a field with the name of a function of the module', `${PIECES}def own(fn):\n    return fn\n${model('v: int', 'w: int', 'own: Any = kit.own', '@own', 'def f(cls, v): ...')}`],
    ['a cast of a class that holds one', above('@hooks.strip', `class Hooks:\n    strip = ${H}\nhooks = cast(Any, Hooks)\n`)],
    ['a cast of a class that makes one', above('@hooks.make("v")', `class Hooks:\n    def make(name):\n        return field_validator(name, mode="before")\nhooks = cast(Any, Hooks)\n`)],
    ['a cast of a class built on one that holds one', above('@hooks.strip', `class Hooks:\n    strip = ${H}\nclass More(Hooks): ...\nhooks = cast(Any, More)\n`)],
    ['a cast of a class that is called', above('@cast(Any, Strip)("v")', CALLED)],
    ['a cast of what an object holds', above('@strip', `class Hooks:\n    strip: Any = ${H}\nhooks = Hooks()\nstrip = cast(Any, hooks.strip)\n`)],
    ['a thing of sqlmodel', above('@wrap', 'from sqlmodel import wrap\n')],
    ['a thing of pydantic_settings', above('@wrap(1)', 'from pydantic_settings import wrap\n')],
  ])('may come through %s', (_form, source) => {
    expect(bothOf(itemOf(source))[0]).toMatch(/^(v: unknown;|unread: )/);
  });

  it.each<[string, string, string[]]>([
    ['a helper', 'own', ['@own', 'def f(cls, v): ...']],
    ['one that is made', 'made', ['_n = made']],
    ['a decorator', 'strip', ['@strip', 'def f(cls, v): ...']],
  ])('is read of another module: %s', (_form, name, lines) => {
    const hooks = `from pydantic import field_validator\ndef split(v): ...\n${OWN}strip = ${H}\n${MADE}`;
    const main = `${IMPORTS}from hooks import ${name}\n${model('v: int', 'w: int', ...lines)}${ROUTE}`;
    expect(bothOf(graphOf({ 'requirements.txt': PINNED[2], 'hooks.py': hooks, 'main.py': main }))).toEqual([...FIRST_OF_V]);
  });

  it.each<[string, string]>([
    ['retry', above('@retry(stop=3)', 'from tenacity import retry\n')],
    ['cached', above('@cached(cache={})', 'from cachetools import cached\n')],
    ['a tracer', above('@tracer.start_as_current_span("go")', 'from opentelemetry import trace\ntracer = trace.get_tracer("shop")\n')],
    ['a tracer called after its module', above('@tracer.start_as_current_span("go")', 'from opentelemetry import trace\ntracer = trace.get_tracer(__name__)\n')],
    ['a logger called after its module', inBody('_log = logging.getLogger(__name__)', 'import logging\n')],
    ['retry on an exception of Python', above('@retry(retry=retry_if_exception_type(ValueError))', 'from tenacity import retry, retry_if_exception_type\n')],
    ['retry on several', above('@retry(retry=retry_if_exception_type((TimeoutError, OSError)))', 'from tenacity import retry, retry_if_exception_type\n')],
    ['retry on an exception of the service', above('@retry(retry=retry_if_exception_type(Busy))', 'from tenacity import retry, retry_if_exception_type\nclass Known(Exception):\n    """Of this shop."""\n    status = 409\nclass Busy(Known):\n    def __init__(self, name):\n        self.name = name\n')],
    ['retry as often as a setting says', above('@retry(stop=stop_after_attempt(settings.tries))', 'from tenacity import retry, stop_after_attempt\nfrom pydantic_settings import BaseSettings\nclass Settings(BaseSettings):\n    tries: int = 3\nsettings = Settings()\n')],
    ['property', above('@property')],
    ['the setter of a property', model('v: int', 'w: int', '@property', 'def total(self): ...', '@total.setter', 'def total(self, v): ...')],
    ['lru_cache', above('@functools.lru_cache')],
    ['lru_cache that is called', above('@functools.lru_cache(maxsize=None)')],
    ['cached_property', above('@functools.cached_property')],
    ['wraps', above('@functools.wraps(split)')],
    ['a private attribute with what makes it', inBody('_a: dict = PrivateAttr(default_factory=lambda: {"v": made()})')],
    ['a property of a function', inBody('_a = property(split)')],
    ['an object of a class of the service', inBody('_a = Lock("v", [1])', 'class Lock: ...\n')],
    ['a list', inBody('_a = [made, 1]')],
    ['a method by another name', model('v: int', 'w: int', 'def f(self): ...', '_g = f')],
    ['a value made from one of the class', model('v: int', 'w: int', '_A = "v"', '_b = datetime.datetime.fromisoformat(_A)')],
  ])('does not come through %s', (_form, source) => {
    expect(bothOf(itemOf(source))).toEqual([...NOTHING]);
  });

  it('leaves its reason on the field', () => {
    const field = itemOf(model('v: int', '@field_validator("v", mode="before")', 'def f(cls, v): ...')).types['type:catalog#Item']?.fields?.[0];
    expect(field?.meta?.['unread']).toBe(BEFORE);
  });
});

describe('a field is', () => {
  it.each<[string, string, string, string]>([
    ['no ClassVar', model('a: ClassVar[int] = 1', 'b: int'), 'b: number', '='],
    ['no private attribute', model('_a: int = 1', 'c: int = PrivateAttr(1)', 'b: int'), 'b: number', '='],
    ['no model_config', model('model_config = {}', 'b: int'), 'b: number', '='],
    ['computed, in answers alone', model('b: int', '@computed_field', '@property', 'def total(self) -> int: ...'), 'b: number', 'b: number; total: number'],
    ['inherited, and comes first', `class Base(BaseModel):\n    id: int\n    name: str\n${model('b: int', 'name: int').replace('BaseModel', 'Base')}`, 'id: number; name: number; b: number', '='],
    ['of the base further left', `class A(BaseModel):\n    v: int\nclass B(BaseModel):\n    v: str\n${model('w: int').replace('BaseModel', 'A, B')}`, 'v: number; w: number', '='],
    ['of a mixin', `class M:\n    v: int\n${model('w: int').replace('BaseModel', 'M, BaseModel')}`, 'v: number; w: number', '='],
    ['perhaps there under a condition', model('b: int', 'if FLAG:', '    c: int'), 'b: number …', '='],
    ['perhaps another thing where a call made it', `def made(): ...\n${model('b: int', 'c: int = made()')}`, 'b: number …', '='],
    ['one of many with extra allowed', model('model_config = ConfigDict(extra="allow")', 'b: int'), 'b: number …', '='],
  ])('%s', (_form, source, taken, given) => {
    expect(bothOf(itemOf(source))).toEqual([taken, given]);
  });

  const MIXED = `class M:\n    v: int\n${model('w: int').replace('BaseModel', 'M, BaseModel')}`;
  const over = (mixin: string, base: string, own: string, order: string): string => `class M:\n    ${mixin}\nclass Base(BaseModel):\n    ${base}\n${model(own).replace('BaseModel', order)}`;
  it.each<[string, string, 1 | 2 | 'unsaid', string]>([
    ['of a plain class mixed in, in 2', MIXED, 2, 'v: number; w: number'],
    ['of no plain class mixed in, in 1', MIXED, 1, 'w: number'],
    ['of one perhaps, where nothing says the version', MIXED, 'unsaid', 'w: number …'],
    ['of a model mixed in, in 1', MIXED.replace('class M:', 'class M(BaseModel):').replace('M, BaseModel', 'M'), 1, 'v: number; w: number'],
    ['of a mixin of a base, in 1', `class M:\n    v: int\nclass Base(M, BaseModel):\n    u: int\n${model('w: int').replace('BaseModel', 'Base')}`, 1, 'u: number; w: number'],
    ['of a mixin and a base, in 2', over('v: str', 'v: int', 'w: int', 'M, Base'), 2, 'w: number …'],
    ['of a mixin and the class itself, in 2', over('v: str', 'u: int', 'v: int', 'M, Base'), 2, 'u: number; v: number'],
    ['with the value of a mixin, in 2', over('v = 5', 'u: int', 'v: int', 'M, Base'), 2, 'u: number …'],
    ['with the value of a mixin, which is none in 1', over('v = 5', 'u: int', 'v: int', 'M, Base'), 1, 'u: number; v: number'],
    ['of no plain class a dataclass is built on', '@dataclasses.dataclass\nclass Item(M):\n    w: int'.replace('@', 'class M:\n    v: int\n@'), 2, 'w: number'],
    ['of a dataclass a dataclass is built on', '@dataclasses.dataclass\nclass M:\n    v: int\n@dataclasses.dataclass\nclass Item(M):\n    w: int', 2, 'v: number; w: number'],
    ['of a TypedDict one is built on', 'class M(TypedDict):\n    v: int\nclass Item(M):\n    w: int', 2, 'v: number; w: number'],
  ])('%s', (_form, source, version, taken) => {
    expect(bothOf(itemOf(source, version))[0]).toBe(taken);
  });

  it('taken from the value where none is written, in 1', () => {
    expect(bothOf(itemOf(model('a = "x"', 'b = 1'), 1))[0]).toBe('a?: string; b?: number');
    // A name nothing gives may be a validator too.
    expect(bothOf(itemOf(model('a = "x"', 'c = made'), 1))[0]).toBe('unread: made in its body was not read, and may change any field of it');
  });

  it.each<[string, string, 1 | 2, string]>([
    ['a function', 'helper = split', 1, 'b: number'],
    ['a function, in 2', 'helper = split', 2, 'b: number'],
    ['a lambda', 'helper = lambda self: 1', 1, 'b: number'],
    ['a property', 'helper = property(split)', 1, 'b: number'],
    ['a property, in 2', 'helper = property(split)', 2, 'b: number'],
    ['a classmethod', 'helper = classmethod(split)', 1, 'b: number'],
    ['a staticmethod', 'helper = staticmethod(split)', 1, 'b: number'],
    ['a class', 'helper = Kind', 1, 'b: number'],
    ['a validator', 'helper = validator("b", allow_reuse=True)(split)', 1, 'b: number'],
    ['perhaps a thing of another package', 'helper = kit.thing', 1, 'b: number …'],
  ])('not made of %s that is given a name', (_form, line, version, taken) => {
    // What another package gives may be a hook too, which is asked of an underscore name alone here.
    const [read] = bothOf(itemOf(`import math as kit\ndef split(v): ...\nclass Kind: ...\n${model('b: int', line)}`, version));
    expect(read).toBe(taken);
  });

  it('refused where it is not declared', () => {
    expect(itemOf(model('model_config = ConfigDict(extra="forbid")', 'b: int')).types['type:catalog#Item']?.meta?.['refusesUndeclared']).toBe(true);
    expect(itemOf(model('b: int', 'class Config:', '    extra = Extra.forbid'), 1).types['type:catalog#Item']?.meta?.['refusesUndeclared']).toBe(true);
  });
});

describe('of two settings the one that holds is', () => {
  const refuses = (source: string, version: 1 | 2 | 'unsaid' = 2): string => {
    const [entry] = Object.entries(itemOf(source, version).types).flatMap(([id, each]) => (id === 'type:catalog#Item' ? [each] : []));
    if (entry?.kind === 'unknown') return String(entry.meta?.['unread']);
    return entry?.meta?.['refusesUndeclared'] === true ? 'forbid' : entry?.meta?.['open'] === true ? 'allow' : 'ignore';
  };
  const second = (name: string, bases: string, extra?: string): string => `class ${name}(${bases}):\n    v: int\n${extra === undefined ? '' : `    model_config = ConfigDict(extra="${extra}")\n`}`;
  const first = (name: string, bases: string, extra?: string): string => `class ${name}(${bases}):\n    v: int\n${extra === undefined ? '' : `    class Config:\n        extra = "${extra}"\n`}`;
  const two = (make: typeof first): string => `${make('A', 'BaseModel', 'forbid')}${make('B', 'BaseModel', 'allow')}`;
  const diamond = (make: typeof first): string => `${make('Root', 'BaseModel', 'ignore')}${make('A', 'Root', 'forbid')}${make('B', 'Root')}`;

  it.each<[string, string, 1 | 2 | 'unsaid', string]>([
    ['of the base furthest right, in 2', `${two(second)}${second('Item', 'A, B')}`, 2, 'allow'],
    ['of the base furthest left, in 1', `${two(first)}${first('Item', 'A, B')}`, 1, 'forbid'],
    ['its own, in 2', `${two(second)}${second('Item', 'A, B', 'ignore')}`, 2, 'ignore'],
    ['its own, in 1', `${two(first)}${first('Item', 'A, B', 'ignore')}`, 1, 'ignore'],
    ['what the base furthest right was given itself, in 2', `${diamond(second)}${second('Item', 'A, B')}`, 2, 'ignore'],
    ['of the nearer class, in 1', `${diamond(first)}${first('Item', 'B, A')}`, 1, 'forbid'],
    ['of the nearer class by its keyword, in 1', `class Root(BaseModel, extra="ignore"): ...\nclass A(Root, extra="forbid"): ...\nclass B(Root): ...\n${first('Item', 'B, A')}`, 1, 'forbid'],
    ['the keyword of the class over its body, in 2', 'class Item(BaseModel, extra="forbid"):\n    model_config = ConfigDict(extra="allow")\n    v: int', 2, 'forbid'],
    ['no model_config, in 1', second('Item', 'BaseModel', 'forbid'), 1, 'ignore'],
    ['the model_config of a plain class, in 2', `class M:\n    model_config = ConfigDict(extra="forbid")\n${second('Item', 'BaseModel, M')}`, 2, 'forbid'],
    ['no Config of a plain class', `class M:\n    class Config:\n        extra = "forbid"\n${first('Item', 'M, BaseModel')}`, 1, 'ignore'],
    ['of the class between, over the Config it is built on, in 1', `${first('Root', 'BaseModel', 'forbid')}${first('A', 'Root', 'ignore')}class Item(A):\n    v: int\n    class Config(Root.Config):\n        title = "x"`, 1, 'ignore'],
    ['not known where nothing says the version', `${two(first)}${first('Item', 'A, B')}`, 'unsaid', 'which extra it has depends on the version of Pydantic, which nothing says'],
    ['known where both versions agree', `${first('A', 'BaseModel', 'forbid')}${first('B', 'BaseModel')}${first('Item', 'A, B')}`, 'unsaid', 'forbid'],
    ['not known where the version is asked as it runs', 'class Item(BaseModel):\n    v: int\n    if SECOND:\n        model_config = ConfigDict(extra="forbid")\n    else:\n        class Config:\n            extra = "forbid"', 2, 'its settings are of one version of Pydantic or the other'],
  ])('%s', (_form, source, version, extra) => {
    expect(refuses(source, version)).toBe(extra);
  });
});

describe('a row about a name is where the name is written', () => {
  const files = (base: string, item: string): Files => ({
    'requirements.txt': PINNED[2],
    'kit.py': '',
    'base.py': `${IMPORTS}\n\n\n\n\n${base}`,
    'main.py': `from fastapi import FastAPI\nfrom base import *\nfrom base import Base\n${item}\n${ROUTE}`,
  });
  const lineOf = (text: string, part: string): number => text.split('\n').findIndex((line) => line.includes(part)) + 1;
  it.each<[string, string, string, string]>([
    ['an alias of a base', 'class Base(BaseModel):\n    v: int = Field(alias=made())\n', 'class Item(Base):\n    w: int', 'alias=made()'],
    ['a generator of a base', 'class Base(BaseModel):\n    model_config = ConfigDict(alias_generator=lambda name: name[1:])\n    v: int\n', 'class Item(Base):\n    w: int', 'lambda'],
    ['a generator shared by a name', 'SHARED = ConfigDict(alias_generator=lambda name: name[1:])\nclass Base(BaseModel):\n    model_config = SHARED\n    v: int\n', 'class Item(Base):\n    w: int', 'lambda'],
    ['a type of a base', 'from kit import Lost\nclass Base(BaseModel):\n    v: Lost\n', 'class Item(Base):\n    w: int', 'v: Lost'],
    ['a type of a base in a text', 'from kit import Lost\nclass Base(BaseModel):\n    v: "list[Lost]"\n', 'class Item(Base):\n    w: int', 'list[Lost]'],
  ])('%s', (_form, base, item, part) => {
    const all = files(base, item);
    const rows = graphOf(all).unresolved.filter(({ reason }) => reason === 'model-alias-unread' || reason === 'type-unresolved');
    expect(rows.map(({ file, line }) => `${file}:${line}`)).toEqual([`base.py:${lineOf(all['base.py'] ?? '', part)}`]);
  });

  it('once for all the models a base gives its names to', () => {
    const base = 'class Base(BaseModel):\n    model_config = ConfigDict(alias_generator=lambda name: name[1:])\n    v: int\n';
    const main = `${IMPORTS}${base}class Other(Base): ...\nclass Item(Base): ...\n${ROUTE}@app.post("/y")\ndef y(other: Other): ...\n`;
    const { unresolved } = graphOf({ 'requirements.txt': PINNED[2], 'main.py': main });
    expect(unresolved.map(({ message }) => message)).toEqual(['the names Item, Other have in JSON are made by a function of their own, so none of their fields is compared.']);
  });

  it('of the value a class below gives a field, in 1', () => {
    const source = `class Base(BaseModel):\n    v: int\n${model('v = Field(1, alias=made())').replace('BaseModel', 'Base')}`;
    expect(rowsOf(itemOf(source, 1))).toEqual([`model-alias-unread:${lineOf(`${IMPORTS}${source}`, 'alias=made()')}`]);
  });
});

describe('a class is a model', () => {
  it.each<[string, string, string, string]>([
    ['by a name of the package', 'class Item(pydantic.BaseModel):\n    v: int', 'v: number', '='],
    ['by RootModel', 'class Line(BaseModel):\n    sku: str\nclass Item(RootModel[list[Line]]): ...', '#Line[]', '='],
    ['by RootModel with a root', 'class Item(RootModel):\n    root: dict[str, int]', 'Record<string,number>', '='],
    ['by dataclass', '@dataclasses.dataclass\nclass Item:\n    v: int\n    w: int = 1', 'v: number; w?: number', 'v: number; w: number'],
    ['by the dataclass of Pydantic', '@pydantic.dataclasses.dataclass\nclass Item:\n    v: Optional[int]', 'v: number|null', '='],
    ['by TypedDict', 'class Item(TypedDict):\n    v: int\n    w: NotRequired[int]', 'v: number; w?: number', '='],
    ['by a TypedDict of which not all is needed', 'class Item(TypedDict, total=False):\n    v: int\n    w: Required[int]', 'v?: number; w: number', '='],
    ['by Enum', 'class Item(Enum):\n    A = "a"\n    B = "b"', 'enum a,b', '='],
    ['by StrEnum with auto', 'class Item(StrEnum):\n    RED = auto()\n    BLUE = auto()', 'enum red,blue', '='],
    ['by IntEnum', 'class Item(IntEnum):\n    A = 1\n    B = 2', 'enum 1,2', '='],
    ['by an Enum of texts that look like numbers', 'class Item(str, Enum):\n    A = "1"', "union '1'", '='],
  ])('%s', (_form, source, taken, given) => {
    const [first, second] = bothOf(itemOf(source));
    // A set of values is looked for in the address, and only what is answered shows it.
    expect(source.includes('Enum)') ? [second] : [first.replaceAll('type:catalog#', '#'), second]).toEqual(source.includes('Enum)') ? [taken] : [taken, given]);
  });

  it('by SQLModel, with its table and without its relations', () => {
    const graph = graphOf({
      'requirements.txt': PINNED[2],
      'main.py': 'from fastapi import FastAPI\nfrom sqlmodel import Field, Relationship, SQLModel\nclass Item(SQLModel, table=True):\n    id: int | None = Field(default=None, primary_key=True)\n    name: str\n    lines: list["Line"] = Relationship()\n' + ROUTE,
    });
    expect(bothOf(graph)).toEqual(['id?: number|null; name: string', 'id: number|null; name: string']);
  });

  it.each<[string, string, string]>([
    ['a base of another package', 'from kit import Base\nclass Item(Base, BaseModel):\n    v: int', 'its base Base is of another package'],
    ['a decorator that is not known', 'from kit import wrap\n@wrap\nclass Item(BaseModel):\n    v: int', 'a decorator on Item may change it'],
    ['a metaclass', 'class Item(BaseModel, metaclass=Meta):\n    v: int', 'Item is made by a metaclass'],
    ['a schema of its own', 'class Item(BaseModel):\n    v: int\n    def __get_pydantic_core_schema__(self): ...', 'Item has a __get_pydantic_core_schema__ of its own'],
    ['a setting that was not read', 'from kit import SHARED\nclass Item(BaseModel):\n    model_config = SHARED\n    v: int', 'a setting of its model_config was not read'],
    ['a setting that is not known', 'class Item(BaseModel):\n    model_config = ConfigDict(rename_all="kebab")\n    v: int', 'the setting rename_all is not one this knows'],
  ])('and is not read with %s', (_form, source, why) => {
    expect(bothOf(itemOf(source))).toEqual([`unread: ${why}`, '=']);
  });

  it('and a setting shared by its name is read', () => {
    expect(bothOf(itemOf(`SHARED = ConfigDict(alias_generator=pydantic.alias_generators.to_camel)\n${model('model_config = SHARED', 'unit_price: int')}`))[0]).toBe('unitPrice: number');
  });
});

describe('an id', () => {
  const PAGE = 'T = TypeVar("T")\nclass Line(BaseModel):\n    sku: str\n    qty: int = 1\nclass Page(BaseModel, Generic[T]):\n    items: list[T]\n    first: T | None\n';

  it('is one for a model with one shape, and two where they differ', () => {
    expect(Object.keys(itemOf(model('v: int')).types)).toEqual(['type:catalog#Item']);
    expect(Object.keys(itemOf(model('v: int = 1')).types)).toEqual(['type:catalog#Item', 'type:catalog#Item.sent']);
  });

  it('is two for a model that holds one with two', () => {
    const { types } = itemOf(`class Line(BaseModel):\n    qty: int = 1\n${model('line: Line')}`);
    expect(Object.keys(types).sort()).toEqual(['type:catalog#Item', 'type:catalog#Item.sent', 'type:catalog#Line', 'type:catalog#Line.sent']);
    expect(types['type:catalog#Item.sent']?.fields?.[0]?.type).toBe('type:catalog#Line.sent');
  });

  it('is found for models that hold each other', () => {
    const { types } = itemOf(`class Line(BaseModel):\n    item: "Item | None" = None\n${model('lines: list[Line]')}`);
    expect(Object.keys(types).sort()).toEqual(['type:catalog#Item', 'type:catalog#Item.sent', 'type:catalog#Line', 'type:catalog#Line.sent']);
  });

  it('has the argument of a generic filled in', () => {
    const { types, edges } = graphOf({ 'requirements.txt': PINNED[2], 'main.py': `${IMPORTS}${PAGE}app = FastAPI()\n@app.get("/x")\ndef x() -> Page[Line]: ...\n` });
    expect(edges.find(({ type }) => type === 'handles')?.returns).toBe('type:catalog#Page.sent<type:catalog#Line.sent>');
    expect(shown(types['type:catalog#Page.sent<type:catalog#Line.sent>'])).toBe('items: #Line.sent[]; first: #Line.sent|null');
    expect(types['type:catalog#Page.sent']).toMatchObject({ kind: 'generic', typeParams: ['T'] });
  });

  it('has the argument of a generic base filled in', () => {
    expect(bothOf(itemOf(`${PAGE}class Item(Page[Line]):\n    total: int`))[0]).toBe('items: #Line[]; first: #Line|null; total: number');
  });

  it('reads a generic with its parameters after the name', () => {
    expect(bothOf(itemOf('class Page[T](BaseModel):\n    items: list[T]\nclass Item(Page[int]): ...'))[0]).toBe('items: number[]');
  });

  it('has its file for the second class of a name, whichever is reached first', () => {
    const files = {
      'requirements.txt': PINNED[2],
      'a.py': 'from pydantic import BaseModel\nclass Item(BaseModel):\n    a: int\n',
      'b.py': 'from pydantic import BaseModel\nclass Item(BaseModel):\n    b: int = 1\n',
      'main.py': 'from fastapi import FastAPI\nimport a, b\napp = FastAPI()\n@app.post("/b", response_model=b.Item)\ndef f(item: b.Item): ...\n@app.post("/a")\ndef g(item: a.Item): ...\n',
    };
    expect(Object.keys(graphOf(files).types)).toEqual(['type:catalog#Item', 'type:catalog#Item.sent@b.py', 'type:catalog#Item@b.py']);
  });
});

describe('the name of an entry', () => {
  it('tells what is sent from what is received', () => {
    const { types } = itemOf(model('v: int = 1'));
    expect(Object.entries(types).map(([id, { name }]) => [id, name])).toEqual([
      ['type:catalog#Item', 'Item'],
      ['type:catalog#Item.sent', 'Item.sent'],
    ]);
  });
});

describe('a class that is not found', () => {
  it('has a row', () => {
    const graph = graphOf({ 'requirements.txt': PINNED[2], 'kit.py': '', 'main.py': 'from fastapi import FastAPI\nfrom pydantic import BaseModel\nfrom kit import Lost\nclass Item(BaseModel):\n    v: Lost\n    w: int\n' + ROUTE });
    expect(bothOf(graph)).toEqual(['v: unknown; w: number', '=']);
    expect(rowsOf(graph)).toEqual(['type-unresolved:5']);
  });
});

describe('the version of Pydantic', () => {
  const OPTIONAL = 'from fastapi import FastAPI\nfrom typing import Optional\nfrom pydantic import BaseModel\nclass Item(BaseModel):\n    v: Optional[int]\n';
  const [FIRST, SECOND, UNSURE] = ['v?: number|null', 'v: number|null', 'v??: number|null'];
  it.each<[string, Files, string]>([
    ['uv.lock', { 'uv.lock': '[[package]]\nname = "pydantic"\nversion = "1.10.2"\n', 'pyproject.toml': '[project]\ndependencies = ["pydantic>=2"]\n' }, FIRST],
    ['poetry.lock', { 'poetry.lock': '[[package]]\nname = "pydantic"\nversion = "2.4.2"\n' }, SECOND],
    ['Pipfile.lock', { 'Pipfile.lock': '{"default": {"pydantic": {"version": "==1.9.0"}}}' }, FIRST],
    ['a range of a project', { 'pyproject.toml': '[project]\ndependencies = [\n  "pydantic[email]>=1.8,<2",\n]\n' }, FIRST],
    ['a range of poetry', { 'pyproject.toml': '[tool.poetry.dependencies]\npydantic = { version = "^1.10", extras = ["email"] }\n' }, FIRST],
    ['a range of both', { 'pyproject.toml': '[project]\ndependencies = ["pydantic>=1.8"]\n' }, UNSURE],
    ['requirements', { 'requirements.txt': 'pydantic~=1.10\n' }, FIRST],
    ['requirements with another case', { 'requirements.txt': 'Pydantic==1.10.2\n' }, FIRST],
    ['requirements with a range in brackets', { 'requirements.txt': 'pydantic (>=2.4,<3)\n' }, SECOND],
    ['a range of a project in brackets', { 'pyproject.toml': '[project]\ndependencies = [\n  "pydantic (>=2.4,<3)",\n]\n' }, SECOND],
    ['a range of a project with extras in brackets', { 'pyproject.toml': '[project]\ndependencies = ["Pydantic[email] (>=1.10,<2) ; python_version > \'3.8\'"]\n' }, FIRST],
    ['a range of a project in single quotes', { 'pyproject.toml': "[project]\ndependencies = ['pydantic<2']\n" }, FIRST],
    ['a range of poetry with another case', { 'pyproject.toml': '[tool.poetry.dependencies]\nPydantic = "^1.10"\n' }, FIRST],
    ['another package of the name', { 'requirements.txt': 'pydantic-settings==1.0\n' }, UNSURE],
    ['the code, by a name of 2', { 'other.py': 'from pydantic import field_validator\n' }, SECOND],
    ['the code, by a name of 1', { 'other.py': 'from pydantic import validator\n' }, FIRST],
    ['the code, by orm_mode', { 'other.py': 'from pydantic import BaseModel\nclass Row(BaseModel):\n    class Config:\n        orm_mode = True\n' }, FIRST],
    ['nothing', {}, UNSURE],
  ])('is read from %s', (_from, files, taken) => {
    expect(bothOf(graphOf({ ...files, 'main.py': `${OPTIONAL}${ROUTE}` }))[0]).toBe(taken);
  });

  it('is 1 for what is imported from pydantic.v1', () => {
    expect(bothOf(graphOf({ 'requirements.txt': PINNED[2], 'main.py': `${OPTIONAL.replace('from pydantic', 'from pydantic.v1')}${ROUTE}` }))[0]).toBe(FIRST);
  });

  it.each<[string, 1 | 2 | undefined]>([
    ['^1.10', 1],
    ['>=1.10,<3', undefined],
    ['>=1.10,<2.0.0', 1],
    ['<=2.1', undefined],
    ['==2.*', 2],
    ['!=1.8', undefined],
    ['>2', 2],
  ])('%s is %s', (range, major) => {
    expect(majorOfRange(range)).toBe(major);
  });
});
