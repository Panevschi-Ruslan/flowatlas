import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-route-types-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

const HEAD = [
  'from enum import Enum',
  'from typing import Annotated, Any, Literal',
  'from fastapi import APIRouter, BackgroundTasks, Body, Cookie, Depends, FastAPI, File, Form, Header, Path, Query, Request, Response, UploadFile, status',
  'from fastapi.responses import HTMLResponse, JSONResponse, StreamingResponse',
  'from fastapi.security import OAuth2PasswordBearer, OAuth2PasswordRequestForm',
  'from pydantic import BaseModel, Field',
  'class Item(BaseModel):',
  '    sku: str',
  'class Line(BaseModel):',
  '    unit_price: int = Field(alias="unitPrice")',
  '    qty: int = 1',
  '    note: str | None = None',
  'class Color(str, Enum):',
  '    RED = "red"',
  'app = FastAPI()',
  '',
].join('\n');

let made = 0;
const readingOf = (source: string, more: Record<string, string> = {}): Record<string, unknown> => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries({ 'requirements.txt': 'pydantic==2.11.0\n', 'main.py': `${HEAD}${source}\n`, ...more })) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  const { graph } = extractPythonRepo({ rootDir: dir, service: 'catalog' });
  const [handles] = graph.edges.filter(({ type }) => type === 'handles');
  const { body, bodyUnread, params, query, returnsUnread } = handles?.meta ?? {};
  const said = { body, bodyUnread, params, query, returns: handles?.returns, returnsUnread };
  return Object.fromEntries(Object.entries(said).flatMap(([name, value]) => (value === undefined ? [] : [[name, String(value).replaceAll('type:catalog#', '#')]])));
};

const post = (parameters: string, path = 'x'): string => `@app.post("/${path}")\ndef x(${parameters}): ...`;

describe('what a route takes', () => {
  it.each<[string, string, Record<string, string>]>([
    ['a name in the path', post('item_id: int', '{item_id}'), { params: '{item_id:number}' }],
    ['a name in the path that takes the rest', post('rest: str', '{rest:path}'), { params: '{rest:string}' }],
    ['a plain type', post('q: str, page: int = 1'), { query: '{q:string;page?:number}' }],
    ['one with no type', post('q=None'), { query: '{q?:unknown}' }],
    ['a set of values', post('color: Color'), { query: '{color:#Color}' }],
    ['a model', post('item: Item'), { body: '#Item' }],
    ['a list of models', post('items: list[Item]'), { body: '#Item[]' }],
    ['a model that may be nothing', post('item: Item | None = None'), { body: '#Item|null' }],
    ['a dict', post('items: dict[str, int]'), { body: 'Record<string,number>' }],
    ['two models', post('item: Item, line: Line'), { body: '{item:#Item;line:#Line}' }],
    ['a model and a value beside it', post('item: Item, qty: Annotated[int, Body()] = 1'), { body: '{item:#Item;qty?:number}' }],
    ['one value of a body', post('qty: int = Body()'), { body: 'number' }],
    ['one that is embedded', post('item: Annotated[Item, Body(embed=True)]'), { body: '{item:#Item}' }],
    ['a list in the address', post('tag: list[str] = Query()'), { query: '{tag:string[]}' }],
    ['a query under another name', post('q: Annotated[str, Query(alias="search")]'), { query: '{search:string}' }],
    ['a model in the address', post('item: Annotated[Item, Query()]'), { query: '#Item' }],
    ['a header and a cookie', post('a: Annotated[str, Header()], b: str = Cookie()'), {}],
    ['what the framework hands over', post('request: Request, response: Response, tasks: BackgroundTasks, item: Item'), { body: '#Item' }],
    ['a form', post('name: Annotated[str, Form()]'), { bodyUnread: 'it takes a form, which is no JSON' }],
    ['a file', post('file: UploadFile'), { bodyUnread: 'it takes a form, which is no JSON' }],
    ['a form of the framework', post('form: OAuth2PasswordRequestForm = Depends()'), { bodyUnread: 'it takes a form, which is no JSON' }],
    ['what a dependency takes', `def page(size: int = 1): ...\n${post('item: Item, p=Depends(page)')}`, { body: '#Item', query: '{size?:number}' }],
    ['a body of a dependency', `def line(line: Line): ...\n${post('item: Item, p=Depends(line)')}`, { body: '{item:#Item;line:#Line}' }],
    ['a scheme of the framework', `scheme = OAuth2PasswordBearer(tokenUrl="t")\n${post('item: Item, t=Depends(scheme)')}`, { body: '#Item' }],
    ['a dependency that a function makes', `def by(role: str):\n    def check(line: Line): ...\n    return check\n${post('item: Item, t=Depends(by("a"))')}`, { body: '{item:#Item;line:#Line}' }],
    ['one of two functions, by what another is handed', `def a(): ...\ndef b(): ...\ndef pick(*, needed=True):\n    return a if needed else b\n${post('item: Item, u=Depends(pick())')}`, { body: '#Item' }],
    ['one of two, of which one asks for more', `def a(line: Line): ...\ndef b(): ...\ndef pick(*, needed=True):\n    return a if needed else b\n${post('item: Item, u=Depends(pick())')}`, { bodyUnread: 'a dependency asks for part of it in one of its forms' }],
    ['a scheme of its own', `from fastapi.security import APIKeyHeader\nclass Own(APIKeyHeader):\n    async def __call__(self, request: Request):\n        return await super().__call__(request)\ndef a(key: str = Depends(Own(name="k"))): ...\n${post('item: Item, u=Depends(a)')}`, { body: '#Item' }],
    ['a function made for a class', `def connection(request: Request): ...\ndef repository(kind):\n    def make(at=Depends(connection)): ...\n    return make\n${post('item: Item, u=Depends(repository(int))')}`, { body: '#Item' }],
    ['a request by the name of its module', `from starlette import requests\ndef a(request: requests.Request): ...\n${post('item: Item, u=Depends(a)')}`, { body: '#Item' }],
    ['a function that is kept', `from functools import lru_cache\n@lru_cache\ndef a(): ...\n${post('item: Item, u=Depends(a)')}`, { body: '#Item' }],
    ['a function that asks for one another makes', `def a(): ...\ndef pick(*, needed=True):\n    return a if needed else a\ndef user(token=Depends(pick())): ...\n${post('item: Item, u=Depends(user)')}`, { body: '#Item' }],
    ['one of two that each ask for one of two', `def a(): ...\ndef b(): ...\ndef pick(*, needed=True):\n    return a if needed else b\ndef user(token=Depends(pick())): ...\ndef perhaps(token=Depends(pick(needed=False))): ...\ndef either(*, needed=True):\n    return user if needed else perhaps\n${post('item: Item, u=Depends(either())')}`, { body: '#Item' }],
    ['a dependency that is not found', `from kit import user\n${post('item: Item, t=Depends(user)')}`, { bodyUnread: 'what user asks for was not read' }],
    ['a dependency in a list of the route', '@app.post("/x", dependencies=[Depends(lost)])\ndef x(item: Item): ...', { bodyUnread: 'what lost asks for was not read' }],
    ['a parameter whose class is not found', `from kit import Lost\n${post('item: Item, other: Lost')}`, { bodyUnread: expect.stringContaining('the parameter other was not read') as unknown as string }],
  ])('%s', (_form, source, reading) => {
    expect(readingOf(source)).toEqual(reading);
  });

  it('a dependency of the router', () => {
    const source = 'def line(line: Line): ...\nrouter = APIRouter(dependencies=[Depends(line)])\n@router.post("/x")\ndef x(item: Item): ...\napp.include_router(router)';
    expect(readingOf(source)).toEqual({ body: '{item:#Item;line:#Line}' });
  });
});

const get = (answer: string, options = '', body = '...'): string => `@app.get("/x"${options})\ndef x()${answer}:\n    ${body}`;

describe('what a route leaves out by name', () => {
  const FIRST = { 'requirements.txt': 'pydantic==1.10.13\n' };
  const UNSAID = { 'requirements.txt': '' };
  const ROWS = 'class Row(BaseModel):\n    sku: str\n    qty: int\nclass Order(BaseModel):\n    id: int\n    row: Row\n    rows: list[Row]\nclass Rows(RootModel[list[Row]]): ...\nclass Plain(TypedDict):\n    row: Row\n';
  const HEADS = `from pydantic import RootModel\nfrom typing_extensions import TypedDict\n${ROWS}`;
  const [ROW, SHORT] = ['{sku:string;qty:number}', '{sku:string}'];
  const [EMPTY, VERSION, UNEVEN] = ['is every item of a list or a dict in it', 'depends on the version of Pydantic', 'of one item of its answer and not of the others'];
  it.each<[string, string, string, Record<string, string>, string]>([
    ['names on a list leave nothing out in 2', 'list[Row]', 'exclude={"qty"}', {}, `${ROW}[]`],
    ['names on a list are of its items in 1', 'list[Row]', 'exclude={"qty"}', FIRST, `${SHORT}[]`],
    ['names on a list are not known without a version', 'list[Row]', 'exclude={"qty"}', UNSAID, VERSION],
    ['names asked for of a list leave no item in 2', 'list[Row]', 'include={"sku"}', {}, EMPTY],
    ['names asked for of a list are of its items in 1', 'list[Row]', 'include={"sku"}', FIRST, `${SHORT}[]`],
    ['names for every item, in 2', 'list[Row]', 'exclude={"__all__": {"qty"}}', {}, `${SHORT}[]`],
    ['names asked for of every item, in 2', 'list[Row]', 'include={"__all__": {"sku"}}', {}, `${SHORT}[]`],
    ['names for every item are of nothing in 1', 'list[Row]', 'exclude={"__all__": {"qty"}}', FIRST, `${ROW}[]`],
    ['every item', 'list[Row]', 'exclude={"__all__"}', {}, EMPTY],
    ['names on a list that may be nothing', 'list[Row] | None', 'exclude={"qty"}', {}, `${ROW}[]|null`],
    ['names on a set', 'set[Row]', 'exclude={"qty"}', {}, 'which nothing promises to work'],
    ['names on a dict are its keys', 'dict[str, Row]', 'exclude={"qty"}', {}, `Record<string,${ROW}>`],
    ['names on a dict are its keys in 1', 'dict[str, Row]', 'exclude={"qty"}', FIRST, `Record<string,${ROW}>`],
    ['names for every value of a dict, in 2', 'dict[str, Row]', 'exclude={"__all__": {"qty"}}', {}, `Record<string,${SHORT}>`],
    ['names for every value of a dict are of nothing in 1', 'dict[str, Row]', 'exclude={"__all__": {"qty"}}', FIRST, `Record<string,${ROW}>`],
    ['names for one value of a dict', 'dict[str, Row]', 'exclude={"a": {"qty"}}', {}, UNEVEN],
    ['names inside a field', 'Order', 'exclude={"row": {"qty"}, "rows": True}', {}, `{id:number;row:${SHORT}}`],
    ['names inside a field, in 1', 'Order', 'exclude={"row": {"qty"}, "rows": ...}', FIRST, `{id:number;row:${SHORT}}`],
    ['names asked for inside a field', 'Order', 'include={"row": {"sku"}}', {}, `{row:${SHORT}}`],
    ['names inside a list of a field, in 2', 'Order', 'exclude={"row": True, "rows": {"qty"}}', {}, `{id:number;rows:${ROW}[]}`],
    ['names inside a list of a field, which 1 refuses', 'Order', 'exclude={"rows": {"qty"}}', FIRST, 'which version 1 of Pydantic refuses'],
    ['names for every item of a field', 'Order', 'exclude={"row": True, "rows": {"__all__": {"qty"}}}', {}, `{id:number;rows:${SHORT}[]}`],
    ['names for every item of a field, in 1', 'Order', 'exclude={"row": True, "rows": {"__all__": {"qty"}}}', FIRST, `{id:number;rows:${SHORT}[]}`],
    ['every name of a model', 'Row', 'exclude={"__all__"}', {}, 'by __all__, where there is no list'],
    ['names on a model that is a list, in 2', 'Rows', 'exclude={"qty"}', {}, `${ROW}[]`],
    ['names inside a field of a TypedDict, in 1', 'Plain', 'exclude={"row": {"qty"}}', FIRST, 'inside a field of what is no model'],
    ['a value that is not written', 'Row', 'exclude={"qty": flag}', {}, 'worked out as the program runs'],
    ['one item by its number', 'list[Row]', 'exclude={0: {"qty"}}', {}, 'worked out as the program runs'],
  ])('%s', (_form, answer, option, more, reading) => {
    // RootModel alone would say that the version is 2.
    const head = more === UNSAID ? HEADS.replace('from pydantic import RootModel\n', '').replace('class Rows(RootModel[list[Row]]): ...\n', '') : HEADS;
    const { returns, returnsUnread } = readingOf(`${head}${get(` -> ${answer}`, `, response_model_${option}`)}`, more);
    if (reading.startsWith('{') || reading.startsWith('Record')) expect(returns).toBe(reading);
    else expect(returnsUnread).toContain(reading);
  });
});

describe('what a route answers', () => {
  it.each<[string, string, Record<string, string>]>([
    ['its response_model', get('', ', response_model=Item'), { returns: '#Item' }],
    ['its return annotation', get(' -> Item'), { returns: '#Item' }],
    ['its response_model before its annotation', get(' -> Line', ', response_model=Item'), { returns: '#Item' }],
    ['a list', get(' -> list[Line]'), { returns: '#Line.sent[]' }],
    ['nothing it says', get(''), {}],
    ['nothing, by response_model=None', get(' -> Item', ', response_model=None'), {}],
    ['a response of the framework', get(' -> JSONResponse'), {}],
    ['a response or a model', get(' -> Item | Response', ', response_model=None'), {}],
    ['None', get(' -> None'), {}],
    ['no content', get(' -> Item', ', status_code=204'), {}],
    ['no content, by its name', get(' -> Item', ', status_code=status.HTTP_204_NO_CONTENT'), {}],
    ['a value', get(' -> int'), { returns: 'number' }],
    ['what may be left out, by exclude_unset', get(' -> Line', ', response_model_exclude_unset=True'), { returns: '{unitPrice:number;qty?:number;note?:string|null}' }],
    ['what may be left out, by exclude_defaults', get(' -> Line', ', response_model_exclude_defaults=True'), { returns: '{unitPrice:number;qty?:number;note?:string|null}' }],
    ['what may be left out, by exclude_none', get(' -> Line', ', response_model_exclude_none=True'), { returns: '{unitPrice:number;qty:number;note?:string}' }],
    ['by the names in the source', get(' -> Line', ', response_model_by_alias=False'), { returns: '{unit_price:number;qty:number;note:string|null}' }],
    ['without what it excludes', get(' -> Line', ', response_model_exclude={"note"}'), { returns: '{unitPrice:number;qty:number}' }],
    ['with what it includes', get(' -> Line', ', response_model_include={"qty", "note"}'), { returns: '{qty:number;note:string|null}' }],
    ['what is excluded by a name', get(' -> Line', ', response_model_exclude=hidden()'), { returnsUnread: 'what the route leaves out of its answer is worked out as the program runs' }],
    ['a page', get(' -> Item', ', response_class=HTMLResponse'), { returnsUnread: 'it answers with HTMLResponse' }],
    ['a response of its own', get(' -> Item', '', 'return JSONResponse({"a": 1})'), { returnsUnread: 'it makes a response of its own, which is sent as it is' }],
    ['a response of its own that says it failed', get(' -> Item', '', 'return JSONResponse({"a": 1}, status_code=404)'), { returns: '#Item' }],
    ['one piece after another', get(' -> Item', '', 'yield 1'), { returnsUnread: 'it answers with one piece after another' }],
    ['with options that are not written', get(' -> Item', ', **options'), { bodyUnread: 'what app.get depends on was not read', returnsUnread: 'what the route is registered with is not all written' }],
  ])('%s', (_form, source, reading) => {
    expect(readingOf(source)).toEqual(reading);
  });

  it('with a route class of its own', () => {
    const source = 'from fastapi.routing import APIRoute\nclass Own(APIRoute): ...\nrouter = APIRouter(route_class=Own)\n@router.post("/x")\ndef x(item: Item) -> Item: ...\napp.include_router(router)';
    const why = 'a route class of its own handles the request and the answer';
    expect(readingOf(source)).toEqual({ bodyUnread: why, returnsUnread: why });
  });

  it('with the class an application answers with', () => {
    expect(readingOf('app = FastAPI(default_response_class=HTMLResponse)\n' + get(' -> Item'))).toEqual({ returnsUnread: 'it answers with HTMLResponse' });
  });
});
