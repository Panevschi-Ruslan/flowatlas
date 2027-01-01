import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { basePathDroppedOf, type GraphNode, type RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

/**
 * A value is known only while nothing in between can change it (P439): each
 * case with its twin that nothing changes, which must still be read.
 */

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-changed-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let made = 0;
const graphOf = (source: string, more: Record<string, string> = {}): RepoGraph => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries({ 'requirements.txt': 'pydantic==2.11.0', 'main.py': source, ...more })) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `${content}\n`);
  }
  return extractPythonRepo({ rootDir: dir, service: 'catalog' }).graph;
};

const HEAD = 'import os\nimport aiohttp\nimport httpx\nimport requests\nfrom urllib.parse import urljoin\nfrom pydantic import BaseModel, ConfigDict, Field\n';
const requestsIn = (graph: RepoGraph): readonly GraphNode[] => graph.nodes.filter(({ type }) => type === 'http_out').sort((a, b) => (a.line ?? 0) - (b.line ?? 0));

/** `GET ORDERS_URL /orders`, `?` in front of one that is a row, `~` of one that is not sure. */
const asked = (source: string, more: Record<string, string> = {}): readonly string[] => {
  const graph = graphOf(`${HEAD}${source}`, more);
  const rows = new Set(graph.unresolved.filter(({ reason }) => reason === 'dynamic-http-url').map(({ file, line }) => `${file}:${line}`));
  return requestsIn(graph).map(({ id, file, line, meta }) => {
    const isSure = graph.edges.filter(({ to }) => to === id).every(({ confidence }) => confidence === 'static');
    if (rows.has(`${file}:${line}`)) return '?';
    return `${isSure ? '' : '~'}${String(meta?.['method'])} ${String(meta?.['baseUrlEnv'] ?? meta?.['host'] ?? '-')} ${String(meta?.['path'])}`;
  });
};
const why = (source: string): string => graphOf(`${HEAD}${source}`).unresolved.map(({ message }) => message).join('\n');

describe('a body that is changed after it is written', () => {
  const MODELS = 'class Line(BaseModel):\n    sku: str\n    qty: int\nclass Basket(BaseModel):\n    line: Line\n';
  const sent = (lines: string, before = ''): unknown => {
    const body = lines.split('\n').map((each) => `    ${each}`).join('\n');
    const [node] = requestsIn(graphOf(`${HEAD}${MODELS}${before}def load(line: Line, rest):\n${body}\n    return httpx.post("http://orders:3000/orders", json=p)`));
    return node?.meta?.['bodyType'];
  };
  const DICT = 'p = {"sku": "a"}';
  const CLOSED = '{sku:string}';
  const OPEN = '{sku:string}&object';
  const MODEL = 'type:catalog#Line';

  it.each<[string, string, string | null, string?]>([
    // A dict.
    ['nothing', DICT, CLOSED],
    ['an entry set', `${DICT}\np["qty"] = 1`, OPEN],
    ['an entry set by a name nobody reads', `${DICT}\np[rest] = 1`, '{sku:unknown}&object'],
    ['update with a dict', `${DICT}\np.update({"qty": 1})`, OPEN],
    ['update with anything', `${DICT}\np.update(rest)`, '{sku:unknown}&object'],
    ['one taken out', `${DICT}\np.pop("sku")`, null],
    ['one deleted', `${DICT}\ndel p["sku"]`, null],
    ['all taken out', `${DICT}\np.clear()`, null],
    ['more joined to it', `${DICT}\np |= rest`, null],
    ['an entry inside set', 'p = {"line": {"sku": "a"}}\np["line"]["qty"] = 1', '{line:unknown}&object'],
    ['an entry inside read', 'p = {"line": {"sku": "a"}}\nprint(p["line"]["sku"])', '{line:{sku:string}}'],
    ['set under another name', `${DICT}\nq = p\nq["qty"] = 1`, OPEN],
    ['another name, only read', `${DICT}\nq = p\nprint(q["sku"])`, CLOSED],
    ['set under a name it was given in a with', `${DICT}\nfor q in [p]:\n    q["qty"] = 1`, '{sku:unknown}&object'],
    ['handed to what sets an entry', `${DICT}\nfill(p)`, OPEN, 'def fill(d):\n    d["qty"] = 1\n'],
    ['handed to what takes one out', `${DICT}\nfill(p)`, null, 'def fill(d):\n    d.pop("sku")\n'],
    ['handed to what only reads it', `${DICT}\nfill(p)`, CLOSED, 'def fill(d):\n    print(d["sku"])\n'],
    ['handed to what is not read', `${DICT}\nfill(p)`, null, 'from othertools import fill\n'],
    ['handed to a log and a dump', `${DICT}\nlogger.info("sending %s", p)\njson.dumps(p)`, CLOSED, 'import json\nimport logging\nlogger = logging.getLogger(__name__)\n'],
    ['kept in an object', `${DICT}\nrest.last = p`, null],
    // What gives back what it is handed, or what was inside it.
    ['set in what a function gives back of it', `${DICT}\nq = same(p)\nq["qty"] = 1`, OPEN, 'def same(d):\n    return d\n'],
    ['only read in what a function gives back of it', `${DICT}\nq = same(p)\nprint(q["sku"])`, CLOSED, 'def same(d):\n    return d\n'],
    ['set in what a function makes of it', `${DICT}\nq = other(p)\nq["qty"] = 1`, CLOSED, 'def other(d):\n    return {"sku": d["sku"]}\n'],
    ['set inside a copy', 'p = {"line": {"sku": "a"}}\nq = p.copy()\nq["line"]["qty"] = 1', '{line:unknown}&object'],
    ['set in a copy', 'p = {"line": {"sku": "a"}}\nq = p.copy()\nq["qty"] = 1', '{line:{sku:string}}'],
    ['set inside a dict of the same', 'p = {"line": {"sku": "a"}}\nq = {**p}\nq["line"]["qty"] = 1', '{line:unknown}&object'],
    ['set in a dict of the same', 'p = {"line": {"sku": "a"}}\nq = {**p}\nq["qty"] = 1', '{line:{sku:string}}'],
    ['set through a list of its values', 'p = {"line": {"sku": "a"}}\nfor each in list(p.values()):\n    each["qty"] = 1', '{line:unknown}&object'],
    ['read through a list of its values', 'p = {"line": {"sku": "a"}}\nfor each in list(p.values()):\n    print(each["sku"])', '{line:{sku:string}}'],
    ['set through its items, counted', 'p = {"line": {"sku": "a"}}\nfor i, (name, each) in enumerate(p.items()):\n    each["qty"] = i', '{line:unknown}&object'],
    ['read through its items, counted', 'p = {"line": {"sku": "a"}}\nfor i, (name, each) in enumerate(p.items()):\n    print(i, name, each["sku"])', '{line:{sku:string}}'],
    ['set in a comprehension', 'p = {"line": {"sku": "a"}}\n[each.update(qty=1) for each in p.values()]', '{line:unknown}&object'],
    ['set in what a comprehension gives', 'p = {"line": {"sku": "a"}}\nq = [each for each in p.values()]\nq[0]["qty"] = 1', '{line:unknown}&object'],
    ['read in a comprehension', 'p = {"line": {"sku": "a"}}\nprint([each["sku"] for each in p.values()])', '{line:{sku:string}}'],
    ['set in the first of its values', 'p = {"line": {"sku": "a"}}\nq = next(iter(p.values()))\nq["qty"] = 1', '{line:unknown}&object'],
    ['given again by a function inside', `${DICT}\ndef again():\n    nonlocal p\n    p = {"qty": 1}\nagain()`, null],
    ['read by a function inside', `${DICT}\ndef again():\n    print(p["sku"])\nagain()`, CLOSED],
    // A dump of a model.
    ['a dump and nothing', 'p = line.model_dump()', MODEL],
    ['a dump, an entry set', 'p = line.model_dump()\np["note"] = 1', `${MODEL}&object`],
    ['a dump, a field of it set again', 'p = line.model_dump()\np["qty"] = "many"', null],
    ['a dump, one taken out', 'p = line.model_dump()\np.pop("qty")', null],
    ['a dump, update with anything', 'p = line.model_dump()\np.update(rest)', null],
  ])('%s', (_, lines, expected, before) => {
    expect(sent(lines, before)).toBe(expected);
  });

  it.each<[string, string, string | null]>([
    ['is what the caller wrote where nothing changes it', 'def send(url, p):\n    return httpx.post(url, json=p)', CLOSED],
    ['is open where the function sets an entry', 'def send(url, p):\n    p["qty"] = 1\n    return httpx.post(url, json=p)', OPEN],
    ['is not claimed where the function takes one out', 'def send(url, p):\n    del p["sku"]\n    return httpx.post(url, json=p)', null],
  ])('handed to the function that sends it, it %s', (_, send, expected) => {
    const [node] = requestsIn(graphOf(`${HEAD}${send}\ndef load():\n    return send("http://orders:3000/orders", {"sku": "a"})`));
    expect(node?.meta?.['bodyType'] ?? null).toBe(expected);
  });

  it.each<[string, string, string, string | null]>([
    ['aliases where the class says so', 'model_config = ConfigDict(serialize_by_alias=True)', 'model_dump()', 'type:catalog#Named'],
    ['names where it does not', 'pass', 'model_dump()', '{unit_price:number}'],
    ['names where the call says so', 'model_config = ConfigDict(serialize_by_alias=True)', 'model_dump(by_alias=False)', '{unit_price:number}'],
    ['nothing known where the class says it in another way', 'model_config = ConfigDict(serialize_by_alias=FLAG)', 'model_dump()', null],
    ['nothing known by an option that is not read', 'pass', 'model_dump(context=1)', null],
  ])('a dump writes %s', (_, config, dump, expected) => {
    const [node] = requestsIn(graphOf(`${HEAD}FLAG = os.name == "x"\nclass Named(BaseModel):\n    ${config}\n    unit_price: int = Field(alias="unitPrice")\ndef load(line: Named):\n    return httpx.post("http://orders:3000/orders", json=line.${dump})`));
    expect(node?.meta?.['bodyType'] ?? null).toBe(expected);
  });

  it('a dump writes nothing known where a model inside says otherwise', () => {
    const source = 'class Inner(BaseModel):\n    unit_price: int = Field(alias="unitPrice")\nclass Named(BaseModel):\n    model_config = ConfigDict(serialize_by_alias=True)\n    inner: list[Inner]\ndef load(line: Named):\n    return httpx.post("http://orders:3000/orders", json=line.model_dump())';
    expect(requestsIn(graphOf(`${HEAD}${source}`))[0]?.meta?.['bodyType'] ?? null).toBeNull();
  });
});

describe('an answer that may be another', () => {
  const received = (body: string): unknown => {
    const [node] = requestsIn(graphOf(`${HEAD}from http import HTTPStatus\nfrom fastapi import status\nFINE = {200, 201}\nclass Order(BaseModel):\n    id: int\nclass Err(BaseModel):\n    detail: str\ndef failed(answer):\n    return answer.status_code >= 400\ndef load(flag):\n    r = httpx.get("http://orders:3000/orders/1")\n${body.split('\n').map((each) => `    ${each}`).join('\n')}`));
    return node?.meta?.['responseType'] ?? null;
  };
  const ORDER = 'type:catalog#Order';

  it.each<[string, string, string | null]>([
    ['the error in a branch', 'if r.status_code == 404:\n    raise ValueError(Err(**r.json()).detail)\nreturn r.json()', null],
    ['the error in a branch, a model after it', 'if r.status_code == 404:\n    raise ValueError(Err(**r.json()).detail)\nreturn Order(**r.json())', null],
    ['the error in a branch by its name', 'if r.status_code == status.HTTP_404_NOT_FOUND:\n    raise ValueError(Err(**r.json()).detail)\nreturn Order(**r.json())', null],
    ['a branch of what went wrong', 'if not r.is_success:\n    return Err(**r.json())\nreturn Order(**r.json())', null],
    ['a branch of what went well', 'if r.ok:\n    return Order(**r.json())\nreturn Err(**r.json())', null],
    ['what is left after a branch of what went well', 'if r.status_code == 200:\n    return r.json()\nreturn Err(**r.json())', null],
    ['a status in a variable','code = r.status_code\nif code >= 400:\n    raise ValueError(Err(**r.json()).detail)\nreturn r.json()', null],
    ['a choice in one line', 'return Order(**r.json()) if r.status_code == 200 else Err(**r.json())', null],
    ['a choice in one line, of the error alone', 'return r.json() if r.status_code == 200 else Err(**r.json())', null],
    ['a match on the status', 'match r.status_code:\n    case 200:\n        return Order(**r.json())\n    case _:\n        return Err(**r.json())', null],
    ['a match on the status, of the error alone', 'match r.status_code:\n    case 200:\n        return r.json()\n    case _:\n        return Err(**r.json())', null],
    // What is certain: one model, where every answer comes by or in the branch of a plain test for a good one, and nothing else done with it.
    ['one model, no test', 'return Order(**r.json())', ORDER],
    ['one model, by names', 'data = r.json()\norder = Order(**data)\nprint(order.id)\nreturn order', ORDER],
    ['a check that raises before it', 'r.raise_for_status()\nreturn Order(**r.json())', ORDER],
    ['a failure that raises before it', 'if r.status_code != 200:\n    raise ValueError(r.text)\nreturn Order(**r.json())', ORDER],
    ['a failure by its name that raises before it', 'if r.status_code != HTTPStatus.OK:\n    raise ValueError(r.status_code)\nreturn Order(**r.json())', ORDER],
    ['a failure that is noted and raises before it', 'if not r.is_success:\n    print(r.text)\n    raise ValueError(flag)\nreturn Order(**r.json())', ORDER],
    ['a failure of one kind, and of another', 'if r.status_code == 404:\n    raise KeyError(flag)\nif r.status_code >= 400:\n    raise ValueError(flag)\nreturn Order(**r.json())', ORDER],
    ['an error by its name in httpx', 'if r.status_code in (httpx.codes.NOT_FOUND, httpx.codes.GONE):\n    raise KeyError(flag)\nreturn Order(**r.json())', ORDER],
    ['the branch of 200', 'if r.status_code == 200:\n    data = r.json()\n    return Order(**data)\nreturn None', ORDER],
    ['the branch of 201', 'if r.status_code == httpx.codes.CREATED:\n    return Order(**r.json())\nreturn None', ORDER],
    ['the branch of either', 'if r.status_code in (200, 201):\n    return Order(**r.json())\nreturn None', ORDER],
    ['the branch of 200 by its name', 'if r.status_code == HTTPStatus.OK:\n    return Order(**r.json())\nreturn None', ORDER],
    ['the branch of 200 by its name in the framework', 'if r.status_code == status.HTTP_200_OK:\n    return Order(**r.json())\nreturn None', ORDER],
    ['the branch of a good one', 'if r.ok:\n    return Order(**r.json())\nreturn None', ORDER],
    ['the branch of a good one, inside a try', 'try:\n    if r.is_success:\n        return Order(**r.json())\nexcept ValueError:\n    return None', ORDER],
    // The same with one thing more.
    ['a failure that comes back before it', 'if r.status_code != 200:\n    return None\nreturn Order(**r.json())', null],
    ['a failure that raises, and something else', 'if r.status_code != 200:\n    raise ValueError(flag)\nelse:\n    print(r.text)\nreturn Order(**r.json())', null],
    ['a good one that raises', 'if r.ok:\n    raise ValueError(flag)\nreturn Err(**r.json())', null],
    ['the branch of 200, and the plain answer after it', 'if r.status_code == 200:\n    return Order(**r.json())\nreturn r.json()', null],
    ['the branch of 200, which raises', 'if r.status_code == 200:\n    err = Err(**r.json())\n    raise ValueError(err.detail)\nreturn None', null],
    ['the branch of 200, of another request', 'other = httpx.get("http://orders:3000/other")\nif other.status_code == 200:\n    return Err(**r.json())\nreturn None', null],
    ['the branch of 202', 'if r.status_code == 202:\n    return Err(**r.json())\nreturn None', null],
    ['the branch of 207', 'if r.status_code == HTTPStatus.MULTI_STATUS:\n    return Err(**r.json())\nreturn None', null],
    ['the branch of 200 or 202', 'if r.status_code in (200, 202):\n    return Err(**r.json())\nreturn None', null],
    ['an assert of an error', 'assert r.status_code == 404\nreturn Err(**r.json())', null],
    ['an assert of no good one', 'assert not r.ok\nreturn Err(**r.json())', null],
    ['an assert of several errors', 'assert r.status_code in (404, 422)\nreturn Err(**r.json())', null],
    ['an assert of an error by its name', 'assert r.status_code == HTTPStatus.NOT_FOUND\nreturn Err(**r.json())', null],
    ['an assert of a word in it', 'data = r.json()\nassert "detail" in data\nreturn Err(**data)', null],
    ['a match that comes back where it is good', 'match r.status_code:\n    case HTTPStatus.OK:\n        return r.json()\nreturn Err(**r.json())', null],
    ['an answer with nothing in it, before an error', 'if r.status_code == 204:\n    return None\nreturn Err(**r.json())', null],
    ['a function inside, and one outside', 'def read():\n    return Err(**r.json())\nread()\nreturn Order(**r.json())', null],
    ['a status that is no error and raises', 'if r.status_code == 202:\n    raise ValueError(flag)\nreturn Order(**r.json())', null],
    ['a lambda', 'read = lambda: Err(**r.json())\nreturn read()', null],
    ['a function inside', 'def read():\n    return Err(**r.json())\nreturn read()', null],
    ['a function inside that asks it', 'def is_bad():\n    return r.status_code > 399\nif is_bad():\n    return Err(**r.json())\nreturn None', null],
    ['an exit in the branch of a good one', 'import sys\nif r.ok:\n    print(flag)\n    sys.exit(0)\nreturn Err(**r.json())', null],
    ['a function that is not read', 'check(r)\nreturn Err(**r.json())', null],
    ['a test by a function that is not read', 'if is_bad(r):\n    return Err(**r.json())\nreturn None', null],
    ['a try of the error first', 'try:\n    return Err(**r.json())\nexcept ValueError:\n    return r.json()', null],
    ['a parameter that picks it', 'if flag:\n    return Err(**r.json())\nreturn None', null],
    ['a parameter that picks one of two', 'model = Err if flag else Order\nreturn model(**r.json())', null],
    ['a parameter that is asked first', 'if not flag:\n    return None\nreturn Err(**r.json())', null],
    ['a choice after another test', 'return Err(**r.json()) if flag else None', null],
    ['a model that is only noted', 'print(Err(**r.json()).detail)\nreturn None', null],
    ['a test in the same line', 'if (r.status_code == 200) is False:\n    return Err(**r.json())\nreturn None', null],
    ['a status compared to a name', 'if r.status_code == flag:\n    return Err(**r.json())\nreturn None', null],
    ['an answer that may be of two requests', 'if flag:\n    r = httpx.get("http://orders:3000/other")\nreturn Order(**r.json())', null],
    // A test that is not on the status itself.
    ['a word of the error in the answer', 'data = r.json()\nif "detail" in data:\n    raise ValueError(Err(**data).detail)\nreturn data', null],
    ['a word of the error in the answer, a model after it', 'data = r.json()\nif "detail" in data:\n    raise ValueError(Err(**data).detail)\nreturn Order(**data)', null],
    ['a word of the error, given back', 'data = r.json()\nif data.get("detail"):\n    return Err(**data)\nreturn data', null],
    ['a word of the error in another branch', 'data = r.json()\nif "detail" in data:\n    print(data)\nelse:\n    return Err(**data)', null],
    ['a test with a name', 'ok = r.status_code == 200\nif not ok:\n    raise ValueError(Err(**r.json()).detail)\nreturn r.json()', null],
    ['a test with a name, the error given back', 'ok = r.status_code == 200\nif not ok:\n    return Err(**r.json())\nreturn r.json()', null],
    ['a test with a name, of what went well', 'ok = r.status_code == 200\nif ok:\n    return Order(**r.json())\nreturn Err(**r.json())', null],
    ['a function that tests it', 'if failed(r):\n    return Err(**r.json())\nreturn r.json()', null],
    ['a function that tests it, what is left', 'if not failed(r):\n    return r.json()\nreturn Err(**r.json())', null],
    ['a function that tests it, of what went well', 'if not failed(r):\n    return Order(**r.json())\nreturn Err(**r.json())', null],
    ['a header', 'if r.headers.get("x-error"):\n    print(Err(**r.json()).detail)\nreturn r.json()', null],
    ['a test and a model in one', 'r.status_code == 422 and print(Err(**r.json()))\nreturn r.json()', null],
    ['the answer where it is fine, and the error after it', 'data = r.json()\nif fine(data):\n    return data\nreturn Err(**data)', null],
    ['the answer where it is fine, and a raise after it', 'data = r.json()\nif fine(data):\n    return data\nraise ValueError(Err(**data).detail)', null],
    ['the answer where it is fine, and a raise by a name', 'data = r.json()\nif fine(data):\n    return data\nerr = Err(**data)\nraise ValueError(err.detail)', null],
    ['what leads to a raise alone', 'err = Err(**r.json())\nraise ValueError(err.detail)', null],
    ['what leads to a raise in a branch, and once out of it', 'data = r.json()\nif "detail" in data:\n    err = Err(**data)\n    if err.detail == "gone":\n        return None\n    raise ValueError(err.detail)\nreturn Order(**data)', null],
    ['an except that gives the error back', 'try:\n    r.raise_for_status()\nexcept httpx.HTTPStatusError:\n    return Err(**r.json())\nreturn r.json()', null],
    ['what an assert says', 'assert r.ok, Err(**r.json()).detail\nreturn r.json()', null],
    ['an assert and a model after it', 'assert r.ok, Err(**r.json()).detail\nreturn Order(**r.json())', null],
    ['a test in the function itself', 'if (code := r.status_code) >= 400:\n    return Err(**r.json())\nreturn code', null],
    ['a test kept in an object', 'flag.ok = r.status_code == 200\nif flag.ok:\n    return r.json()\nreturn Err(**r.json())', null],
    ['a test given back with the answer', 'ok, data = split(r)\nif ok:\n    return data\nreturn Err(**r.json())', null],
    ['a raise in a branch of what went well', 'if r.ok:\n    raise ValueError(Err(**r.json()).detail)\nreturn r.json()', null],
    ['a raise, by what the function was asked', 'if flag:\n    raise ValueError(Err(**r.json()).detail)\nreturn r.json()', null],
    ['a flag of the function that says how it went', 'flag = r.status_code in KNOWN\nif flag:\n    return Err(**r.json())\nreturn r.json()', null],
    ['only whether there is an answer', 'data = r.json()\nreturn Order(**data) if data else None', null],
    ['nothing where there is none', 'data = r.json()\nif data is None:\n    return None\nreturn Order(**data)', null],
    // What is known to be of what went well.
    ['a status of what went well', 'if r.status_code == 200:\n    return Order(**r.json())\nreturn None', ORDER],
    ['one of several a module names', 'if r.status_code in FINE:\n    return Order(**r.json())\nreturn Err(**r.json())', null],
    ['one of several a module does not name', 'if r.status_code in flag:\n    return r.json()\nreturn Err(**r.json())', null],
    ['a status between two', 'if 200 <= r.status_code < 300:\n    return Order(**r.json())\nreturn None', null],
    ['a status by its hundreds', 'if r.status_code // 100 == 2:\n    return Order(**r.json())\nreturn Err(**r.json())', null],
    ['a status by its name in Python', 'if r.status_code != HTTPStatus.OK:\n    raise ValueError(Err(**r.json()).detail)\nreturn Order(**r.json())', null],
    ['a status by its name in Python, of what went well', 'if r.status_code == HTTPStatus.OK:\n    return Order(**r.json())\nreturn Err(**r.json())', null],
    ['a status by its name in Python, of an error', 'if r.status_code == HTTPStatus.NOT_FOUND:\n    return Err(**r.json())\nreturn r.json()', null],
    ['a status by its name in httpx', 'if r.status_code == httpx.codes.CREATED:\n    return Order(**r.json())\nreturn Err(**r.json())', null],
    ['a status by its name in the framework', 'if r.status_code == status.HTTP_200_OK:\n    return Order(**r.json())\nreturn Err(**r.json())', null],
    ['an answer with nothing in it', 'if r.status_code == 204:\n    return None\nreturn Order(**r.json())', null],
    ['a status of another request', 'other = httpx.get("http://orders:3000/other")\nif other.ok:\n    return Err(**r.json())\nreturn r.json()', null],
    ['one of two inside a branch of what went well', 'if r.ok:\n    if "detail" in r.json():\n        return Err(**r.json())\n    return r.json()\nreturn None', null],
    ['what is left behind a try that comes back', 'try:\n    return r.json()["id"]\nexcept KeyError:\n    pass\nreturn Err(**r.json())', null],
    ['an except', 'try:\n    r.raise_for_status()\nexcept httpx.HTTPStatusError:\n    raise ValueError(Err(**r.json()).detail)\nreturn r.json()', null],
    ['a try and a model after it', 'try:\n    r.raise_for_status()\nexcept httpx.HTTPStatusError:\n    raise ValueError(Err(**r.json()).detail)\nreturn Order(**r.json())', null],
    ['a branch on something else', 'if flag:\n    return Order(**r.json())\nreturn None', null],
    ['an answer something is put in', 'data = r.json()\ndata["id"] = 1\nreturn Order(**data)', null],
    ['an answer only read', 'data = r.json()\nprint(data["id"])\nreturn Order(**data)', null],
  ])('%s', (_, body, expected) => {
    expect(received(body)).toBe(expected);
  });

  const all = (lines: string): readonly unknown[] =>
    requestsIn(graphOf(`${HEAD}class Order(BaseModel):\n    id: int\nclass Err(BaseModel):\n    detail: str\ndef load(ids):\n${lines.split('\n').map((each) => `    ${each}`).join('\n')}`)).map(({ meta }) => meta?.['responseType']);

  it.each<[string, string, (string | null)[]]>([
    ['given a name', 'r = httpx.get("http://orders:3000/a")\nreturn Order(**r.json())', [ORDER]],
    ['given two names', 'r = one = httpx.get("http://orders:3000/a")\none.raise_for_status()\nreturn Order(**r.json())', [ORDER]],
    ['read as it comes', 'return Order(**httpx.get("http://orders:3000/a").json())', [ORDER]],
    ['whose JSON alone is given a name', 'data = httpx.get("http://orders:3000/a").json()\nreturn Order(**data)', [ORDER]],
    ['of a client that is entered', 'with httpx.stream("GET", "http://orders:3000/a") as r:\n    return Order(**r.json())', [ORDER]],
    ['of a client entered on the way', 'with httpx.Client() as c:\n    r = c.get("http://orders:3000/a")\n    r.raise_for_status()\nreturn Order(**r.json())', [ORDER]],
    ['of an answer entered on the way', 'r = httpx.get("http://orders:3000/a")\nwith r:\n    return Order(**r.json())', [ORDER]],
    ['whose check may be passed over', 'import contextlib\nr = httpx.get("http://orders:3000/a")\nwith contextlib.suppress(httpx.HTTPStatusError):\n    r.raise_for_status()\nreturn Order(**r.json())', [null]],
    ['read where an error may be passed over', 'import contextlib\nr = httpx.get("http://orders:3000/a")\nwith contextlib.suppress(ValueError):\n    return Err(**r.json())\nreturn None', [null]],
    ['made and read where an error is expected', 'import pytest\nwith pytest.raises(ValueError):\n    r = httpx.get("http://orders:3000/a")\n    one = Order(**r.json())', [null]],
    ['made in a test', 'if (r :=httpx.get("http://orders:3000/a")).is_success:\n    return None\nreturn Err(**r.json())', [null]],
    ['made in a test, after which it is read', 'print(1) if (r := httpx.get("http://orders:3000/a")).is_success else print(2)\nreturn Err(**r.json())', [null]],
    ['handed on as it is made', 'check(r := httpx.get("http://orders:3000/a"))\nreturn Err(**r.json())', [null]],
    ['kept in an object as well', 'ids.last = r = httpx.get("http://orders:3000/a")\ncheck(ids)\nreturn Err(**r.json())', [null]],
    ['a lambda from before it reads too', 'read = lambda: Err(**r.json())\nr = httpx.get("http://orders:3000/a")\nread()\nreturn Order(**r.json())', [null]],
    ['a name that held one is given another', 'r = httpx.get("http://orders:3000/a")\none = Order(**r.json())\nr = httpx.get("http://orders:3000/b")\nif r.status_code == 404:\n    return None\nreturn Err(**r.json())', [ORDER, null]],
  ])('of a request %s', (_, body, expected) => {
    expect(all(body)).toEqual(expected);
  });

  it('is read in a loop that asks again', () => {
    expect(all('for id in ids:\n    r = httpx.get("http://orders:3000/orders")\n    if r.is_success:\n        return Order(**r.json())\nraise ValueError(ids)')).toEqual([ORDER]);
    expect(all('for id in ids:\n    r = httpx.get("http://orders:3000/orders")\n    ids.add(Order(**r.json()))')).toEqual([null]);
    expect(all('for id in ids:\n    r = httpx.get("http://orders:3000/orders")\n    one = Order(**r.json())')).toEqual([null]);
    expect(all('for id in ids:\n    r = httpx.get("http://orders:3000/orders")\n    if r.is_success:\n        return r.json()\n    raise ValueError(Err(**r.json()).detail)')).toEqual([null]);
  });

  it('is read in the branch that makes the request', () => {
    expect(all('if ids.first():\n    r = httpx.get("http://orders:3000/orders")\n    return Order(**r.json())\nreturn None')).toEqual([ORDER]);
  });

  it('is told apart for each of many requests, and in time', () => {
    const lines = Array.from({ length: 400 }, (_, i) => `r = httpx.get("http://orders:3000/a${i}")\nif r.status_code != 200:\n    raise ValueError(r.text)\ndata = r.json()\n${i % 2 === 0 ? `one${i} = Order(**data)` : 'print(data)'}`).join('\n');
    const from = performance.now();
    expect(all(lines)).toEqual(Array.from({ length: 400 }, (_, i) => (i % 2 === 0 ? ORDER : null)));
    // Every check gone through for each request took minutes.
    expect(performance.now() - from).toBeLessThan(20_000);
  }, 120_000);

  it('is read behind one try inside another, and in time', () => {
    // Python itself takes no more than 20.
    const deep = 20;
    const pad = (depth: number): string => '    '.repeat(depth);
    const down = Array.from({ length: deep }, (_, i) => `${pad(i)}try:\n${pad(i + 1)}r = httpx.get("http://orders:3000/a${i}")`).join('\n');
    const up = Array.from({ length: deep }, (_, i) => `${pad(deep - 1 - i)}except KeyError:\n${pad(deep - i)}print(ids)`).join('\n');
    const from = performance.now();
    const found = all(`${down}\n${pad(deep)}if r.ok:\n${pad(deep + 1)}one = Order(**r.json())\n${up}`);
    expect(found.filter((each) => each === ORDER)).toHaveLength(1);
    expect(found.at(-1)).toBe(ORDER);
    expect(performance.now() - from).toBeLessThan(20_000);
  }, 120_000);

  it('is not read in a function past a size, and is one name before it', () => {
    const lines = (count: number): string => `r = httpx.get("http://orders:3000/a")\none = Order(**r.json())\nprint(${Array.from({ length: count }, () => 'ids').join(', ')})`;
    // `httpx`, `r`, `one`, `Order` and `print` are names as well.
    expect(all(lines(19_990))).toEqual([ORDER]);
    expect(all(lines(20_001))).toEqual([null]);
  }, 60_000);
});

describe('an address over what a variable holds', () => {
  const U = 'URL = os.environ["ORDERS_URL"]\n';
  const by = (address: string): readonly string[] => asked(`${U}def load():\n    return requests.get(${address})`);

  it.each<[string, string, string]>([
    ['a path from the root', 'urljoin(URL, "/orders")', 'GET ORDERS_URL /orders'],
    ['a path from the root, over a slash of its own', 'urljoin(URL + "/", "/orders")', 'GET ORDERS_URL /orders'],
    ['a path behind a slash of its own', 'urljoin(URL + "/", "orders")', 'GET ORDERS_URL /orders'],
    ['a path behind the variable', 'urljoin(URL, "orders")', '~GET ORDERS_URL /orders'],
    ['a path from the root over an address', 'urljoin("http://orders:3000/api/v1/", "/orders")', 'GET orders:3000 /orders'],
    ['a path behind an address', 'urljoin("http://orders:3000/api/v1/", "orders")', 'GET orders:3000 /api/v1/orders'],
    ['a path behind one with no slash', 'urljoin("http://orders:3000/api/v1", "orders")', 'GET orders:3000 /api/orders'],
    ['a default that ends in a slash', 'urljoin(os.getenv("SHOP_URL", "http://orders:3000/api/"), "orders")', '~GET SHOP_URL /orders'],
    ['a default that does not', 'urljoin(os.getenv("SHOP_URL", "http://orders:3000/api"), "orders")', '~GET SHOP_URL /orders'],
    ['no slash twice', 'URL.rstrip("/") + "/orders"', 'GET ORDERS_URL /orders'],
    ['a slash off both ends', 'URL.strip("/") + "/" + "/orders/".strip("/")', 'GET ORDERS_URL /orders'],
    ['something else off both ends', 'URL + "/orders".strip("s")', '?'],
    ['pieces put together', '"/".join([URL, "orders", "latest"])', 'GET ORDERS_URL /orders/latest'],
    ['pieces added', 'URL + "/orders" + "/" + "latest"', 'GET ORDERS_URL /orders/latest'],
    ['pieces nobody counts', '"/".join([URL, *parts])', '?'],
    ['a step back', 'URL + "/orders/../items"', 'GET ORDERS_URL /items'],
    ['a step nowhere', 'URL + "/./orders"', 'GET ORDERS_URL /orders'],
    ['a step back out of what is known', 'URL + "/../orders"', '?'],
    ['a step back at the root of an address', '"http://orders:3000/../orders"', 'GET orders:3000 /orders'],
    ['httpx.URL with another path', 'httpx.URL("http://orders:3000/api", path="/orders")', 'GET orders:3000 /orders'],
    ['httpx.URL with another path over a variable', 'httpx.URL(URL, path="/orders")', 'GET ORDERS_URL /orders'],
    ['httpx.URL with another host', 'httpx.URL("http://orders:3000/orders", host="pricing")', '?'],
    ['copy_with another path', 'httpx.URL("http://orders:3000/api").copy_with(path="/orders")', 'GET orders:3000 /orders'],
  ])('%s', (_, address, expected) => {
    const [found] = by(address);
    // A path that is not read is one nobody can join, whether a row says so or the path itself.
    expect(found !== undefined && /\$\{…\}/.test(found) ? '?' : found).toBe(expected);
  });

  it.each<[string, string, string | undefined]>([
    ['all of its path', 'urljoin(URL, "/orders")', 'all'],
    ['all of its path, with httpx.URL', 'httpx.URL(URL, path="/orders")', 'all'],
    ['the last part of its path', 'urljoin(URL, "orders")', 'last'],
    ['the last part of a default', 'urljoin(os.getenv("SHOP_URL", "http://orders:3000/api"), "orders")', 'last'],
    ['none of it behind a slash', 'urljoin(URL + "/", "orders")', undefined],
    ['none of it in text put together', 'URL + "/orders"', undefined],
  ])('says what of the path a variable holds is dropped: %s (R248)', (_, address, dropped) => {
    const calls = requestsIn(graphOf(`${HEAD}${U}def load():\n    return requests.get(${address})`));
    expect(calls.map((call) => basePathDroppedOf(call))).toEqual([dropped]);
  });

  it.each<[string, string, string]>([
    ['a slash over a variable', 'os.environ["ORDERS_URL"]', 'GET ORDERS_URL /orders'],
    ['a slash over an address', '"http://orders:3000/api/"', 'GET orders:3000 /orders'],
  ])('aiohttp joins %s by the same rule', (_, base, expected) => {
    expect(asked(`async def load():\n    async with aiohttp.ClientSession(${base}) as s:\n        async with s.get("/orders") as r:\n            return r`)).toEqual([expected]);
  });

  it('keeps no name and no password of a host', () => {
    const [plain, holed] = requestsIn(graphOf(`${HEAD}def load(user):\n    httpx.get("http://admin:hunter2@orders:3000/orders")\n    httpx.get(f"http://{user}:hunter2@orders:3000/orders")`));
    for (const node of [plain, holed]) {
      expect(node?.meta).toMatchObject({ host: 'orders:3000', path: '/orders' });
      expect(JSON.stringify(node)).not.toContain('hunter2');
    }
  });

  it.each<[string, string, Record<string, unknown>]>([
    ['behind no scheme', '//admin:hunter2@orders:3000/orders', { url: '//orders:3000/orders', path: null }],
    ['with a slash nobody escaped', 'http://admin:hun/ter2@orders:3000/orders', { url: null, path: null }],
    ['with a question mark nobody escaped', 'http://admin:hun?ter2@orders:3000/orders', { url: null, path: null }],
    ['that begins as a number no port has', 'http://admin:99999/hunter2@orders:3000/orders', { url: null, path: null }],
    ['with a slash at its end', 'http://admin:hunter2/@orders:3000/orders', { url: null, path: null }],
    ['with another @ behind it','http://admin:hun/ter2@orders:3000/a@b', { url: null, path: null }],
    ['in front of a path with an @', 'http://admin:hunter2@orders:3000/a@b', { url: 'http://orders:3000/a@b', path: '/a@b' }],
    ['of an address alone', 'admin:hunter2@orders:3000/orders', { path: null }],
  ])('keeps no password %s', (_, address, expected) => {
    const graph = graphOf(`${HEAD}def load():\n    httpx.get("${address}")`);
    expect(requestsIn(graph)[0]?.meta).toMatchObject(expected);
    expect(JSON.stringify(graph)).not.toMatch(/hun|ter2|admin/);
  });

  it.each<[string, string, string]>([
    ['of an address', '"http://orders:3000/orders?page=1&token=hunter2"', 'http://orders:3000/orders?page=1&token=…'],
    ['of an address with a hole', 'f"http://orders:3000/orders/{id}?api_key=hunter2"', 'http://orders:3000/orders/${…}?api_key=…'],
    ['of one behind a setting', 'os.environ["ORDERS_URL"] + "/orders?access_token=hunter2"', '${ORDERS_URL}/orders?access_token=…'],
  ])('keeps no secret in the query %s', (_, address, url) => {
    const graph = graphOf(`${HEAD}import os\ndef load(id):\n    httpx.get(${address})`);
    expect(requestsIn(graph)[0]?.meta).toMatchObject({ url });
    expect(JSON.stringify(graph)).not.toContain('hunter2');
  });

  it('keeps a value of the program in the query, which gives nothing away', () => {
    expect(requestsIn(graphOf(`${HEAD}def load(token):\n    httpx.get(f"http://orders:3000/orders?token={token}")`))[0]?.meta).toMatchObject({ url: 'http://orders:3000/orders?token=${…}', path: '/orders' });
  });

  it.each<[string, string]>([
    ['http://orders:3000/@me', '/@me'],
    ['http://orders/items@latest', '/items@latest'],
    ['http://orders:3000/orders?by=a:b', '/orders'],
    ['http://orders:3000/find?mail=a@b.c', '/find'],
    ['http://orders:3000/npm/pkg@1.2.3', '/npm/pkg@1.2.3'],
    ['http://orders:3000/x@y', '/x@y'],
    ['http://[::1]:3000/x@y', '/x@y'],
  ])('takes nothing off %s, which has none', (address, path) => {
    expect(requestsIn(graphOf(`${HEAD}def load():\n    httpx.get("${address}")`))[0]?.meta).toMatchObject({ url: address, path });
  });

  it('takes nothing off one with a hole for its port, or in front of an @', () => {
    const [port, version] = requestsIn(graphOf(`${HEAD}def load(port, name):\n    httpx.get(f"http://orders:{port}/x@y")\n    httpx.get(f"http://orders:3000/{name}@latest")`));
    expect(port?.meta?.['url']).toBe('http://orders:${…}/x@y');
    expect(version?.meta).toMatchObject({ url: 'http://orders:3000/${…}@latest', host: 'orders:3000' });
  });

  it.each<[string, string, string]>([
    ['one with a path for a default', 'os.getenv("API_PREFIX", "/api/v1")', '~GET orders:3000 /api/v1/orders'],
    ['one with an address for a default', 'os.getenv("PRICING_URL", "http://pricing:3000")', 'GET PRICING_URL /orders'],
    ['one with neither', 'os.environ["API_PREFIX"]', '?'],
  ])('a variable in front of a path, on a client with a base: %s', (_, prefix, expected) => {
    expect(asked(`PREFIX = ${prefix}\nclient = httpx.Client(base_url="http://orders:3000")\ndef load():\n    return client.get(f"{PREFIX}/orders")`)).toEqual([expected]);
  });
});

describe('an attribute another place sets', () => {
  const MAKER = 'class Remote:\n    def __init__(self, base):\n        self.base = base\n    def load(self):\n        return httpx.get(f"{self.base}/orders")\n';
  const BASE = 'class Remote:\n    base = "http://orders:3000"\n    def load(self):\n        return httpx.get(f"{self.base}/orders")\n';
  const HERE = 'GET orders:3000 /orders';
  const THERE = 'GET billing:3001 /orders';

  it.each<[string, string, string]>([
    ['nothing does', `${BASE}def go():\n    return Remote().load()`, HERE],
    ['a class built on it', `${BASE}class Billing(Remote):\n    base = "http://billing:3001"\ndef go():\n    return Billing().load()`, THERE],
    ['a class built on it that nobody makes', `${BASE}class Billing(Remote):\n    base = "http://billing:3001"\ndef go():\n    return Remote().load()`, HERE],
    ['a class built on it with nothing of its own', `${BASE}class Billing(Remote):\n    pass\ndef go():\n    return Billing().load()`, HERE],
    ['a class built on one that only names it', 'class Remote:\n    base: str\n    def load(self):\n        return httpx.get(f"{self.base}/orders")\nclass Billing(Remote):\n    base = "http://billing:3001"\ndef go():\n    return Billing().load()', THERE],
    ['a property of one built on it','class Remote:\n    @property\n    def base(self):\n        return "http://orders:3000"\n    def load(self):\n        return httpx.get(f"{self.base}/orders")\nclass Billing(Remote):\n    @property\n    def base(self):\n        return "http://billing:3001"\ndef go():\n    return Billing().load()', THERE],
    ['a method of one built on it', 'class Remote:\n    def base(self):\n        return "http://orders:3000"\n    def load(self):\n        return httpx.get(f"{self.base()}/orders")\nclass Billing(Remote):\n    def base(self):\n        return "http://billing:3001"\ndef go():\n    return Billing().load()', THERE],
    ['the __init__ of one built on it', 'class Remote:\n    def __init__(self):\n        self.base = "http://orders:3000"\n    def load(self):\n        return httpx.get(f"{self.base}/orders")\nclass Billing(Remote):\n    def __init__(self):\n        super().__init__()\n        self.base = "http://billing:3001"\ndef go():\n    return Billing().load()', THERE],
    ['a plain object, from outside', `${BASE}one = Remote()\none.base = "http://billing:3001"\ndef go():\n    return one.load()`, '?'],
    ['an object, by setattr', `${BASE}one = Remote()\nsetattr(one, "base", "http://billing:3001")\ndef go():\n    return one.load()`, '?'],
    ['an object, to the same thing', `${BASE}one = Remote()\none.base = "http://orders:3000"\ndef go():\n    return one.load()`, HERE],
    ['an object of another class', `${BASE}class Other:\n    base = "x"\nother = Other()\nother.base = "http://billing:3001"\ndef go():\n    return Remote().load()`, HERE],
    ['a function it is handed to', `${BASE}def point(remote):\n    remote.base = "http://billing:3001"\ndef go():\n    one = Remote()\n    point(one)\n    return one.load()`, '?'],
    // By the order Python looks a name up in.
    ['another class it is built on, first', `class Mix:\n    base = "http://billing:3001"\n${BASE}class Both(Mix, Remote):\n    pass\ndef go():\n    return Both().load()`, THERE],
    ['another class it is built on, second', `class Mix:\n    base = "http://billing:3001"\n${BASE}class Both(Remote, Mix):\n    pass\ndef go():\n    return Both().load()`, HERE],
    ['the second of two built on it', `${BASE}class A(Remote):\n    pass\nclass B(Remote):\n    base = "http://billing:3001"\nclass C(A, B):\n    pass\ndef go():\n    return C().load()`, THERE],
    ['the second of two built on it, in its maker', 'class Remote:\n    def __init__(self):\n        self.base = "http://orders:3000"\n    def load(self):\n        return httpx.get(f"{self.base}/orders")\nclass A(Remote):\n    pass\nclass B(Remote):\n    def __init__(self):\n        super().__init__()\n        self.base = "http://billing:3001"\nclass C(A, B):\n    pass\ndef go():\n    return C().load()', THERE],
    ['the second of two built on it, by a method', 'class Remote:\n    def base(self):\n        return "http://orders:3000"\n    def load(self):\n        return httpx.get(f"{self.base()}/orders")\nclass A(Remote):\n    pass\nclass B(Remote):\n    def base(self):\n        return "http://billing:3001"\nclass C(A, B):\n    pass\ndef go():\n    return C().load()', THERE],
    ['one of two in an order there is none of', `${BASE}class A(Remote):\n    pass\nclass B(Remote, A):\n    pass\ndef go():\n    return B().load()`, '?'],
    ['a maker that hands on all it is handed', `${MAKER}class Log:\n    def __init__(self, *args, **kwargs):\n        super().__init__(*args, **kwargs)\nclass Both(Log, Remote):\n    pass\ndef go():\n    return Both("http://billing:3001").load()`, `~${THERE}`],
    ['a maker that hands on all it is handed by name', `${MAKER}class Log:\n    def __init__(self, **kwargs):\n        super().__init__(**kwargs)\nclass Both(Log, Remote):\n    pass\ndef go():\n    return Both(base="http://billing:3001").load()`, `~${THERE}`],
    ['a maker that changes what it hands on', `${MAKER}class Log:\n    def __init__(self, *args, **kwargs):\n        kwargs["base"] = "http://orders:3000"\n        super().__init__(*args, **kwargs)\nclass Both(Log, Remote):\n    pass\ndef go():\n    return Both(base="http://billing:3001").load()`, '?'],
    // Several calls of the one it is built on, and what comes after what.
    ...([
      ['two in two branches', 'if old:\n    super().__init__("http://billing:3001")\nelse:\n    super().__init__("http://orders:3000")', '?'],
      ['two in two branches, the same', 'if old:\n    super().__init__("http://orders:3000")\nelse:\n    super().__init__("http://orders:3000")', HERE],
      ['two of the environment', 'if old:\n    super().__init__(os.environ["SANDBOX_URL"])\nelse:\n    super().__init__(os.environ["ORDERS_URL"])', '?'],
      ['one of the environment', 'super().__init__(os.environ["ORDERS_URL"])', 'GET ORDERS_URL /orders'],
      ['two in a try', 'try:\n    super().__init__(os.environ["SANDBOX_URL"])\nexcept KeyError:\n    super().__init__("http://orders:3000")', '?'],
      ['one in a try', 'try:\n    super().__init__("http://orders:3000")\nexcept KeyError:\n    raise', HERE],
      ['one in a branch', 'if old:\n    super().__init__("http://orders:3000")', '?'],
      ['one behind a way back', 'if old:\n    return\nsuper().__init__("http://orders:3000")', '?'],
      ['one behind an error', 'if old:\n    raise ValueError(old)\nsuper().__init__("http://orders:3000")', HERE],
      ['one after its own', 'self.base = "http://billing:3001"\nsuper().__init__("http://orders:3000")', '?'],
      ['one after its own, the same', 'self.base = "http://orders:3000"\nsuper().__init__("http://orders:3000")', HERE],
      ['one before its own', 'super().__init__("http://billing:3001")\nself.base = "http://orders:3000"', HERE],
      ['one that goes back before its own', 'if old:\n    super().__init__("http://billing:3001")\n    return\nself.base = "http://orders:3000"', '?'],
      ['one or its own', 'if old:\n    super().__init__("http://billing:3001")\nelse:\n    self.base = "http://orders:3000"', '?'],
    ].map(([title, body = '', expected]) => [
      `a maker that calls ${title}`,
      `class Remote:\n    base = "http://billing:3001"\n    def __init__(self, base):\n        self.base = base\n    def load(self):\n        return httpx.get(f"{self.base}/orders")\nclass Mine(Remote):\n    def __init__(self, old):\n${body.split('\n').map((each) => `        ${each}`).join('\n')}\ndef go(old):\n    return Mine(old).load()`,
      expected,
    ]) as [string, string, string][]),
    // Every value it can have when it is read: what the maker may leave, and what a method may set.
    ...([
      ['its maker, in a branch', 'base = "http://orders:3000"\ndef __init__(self, old=False):\n    if old:\n        self.base = "http://billing:3001"', '?'],
      ['its maker, in a branch, to the same', 'base = "http://orders:3000"\ndef __init__(self, old=False):\n    if old:\n        self.base = "http://orders:3000"', HERE],
      ['its maker, in both branches the same', 'base = "http://billing:3001"\ndef __init__(self, old=False):\n    if old:\n        self.base = "http://orders:3000"\n    else:\n        self.base = "http://orders:3000"', HERE],
      ['its maker, where it is handed one', 'base = "http://orders:3000"\ndef __init__(self, url="http://billing:3001"):\n    if url:\n        self.base = url', '?'],
      ['its maker, where it is handed none', 'base = "http://orders:3000"\ndef __init__(self, url=None):\n    if url:\n        self.base = url', HERE],
      ['its maker, in a try', 'base = "http://orders:3000"\ndef __init__(self):\n    try:\n        self.base = os.environ["SANDBOX_URL"]\n    except KeyError:\n        pass', '?'],
      ['its maker, in a loop', 'base = "http://orders:3000"\ndef __init__(self):\n    for one in os.listdir():\n        self.base = "http://billing:3001"', '?'],
      ['its maker, in a with', 'base = "http://orders:3000"\ndef __init__(self):\n    with contextlib.suppress(KeyError):\n        self.base = "http://billing:3001"', '?'],
      ['its maker, behind a way back', 'base = "http://billing:3001"\ndef __init__(self, old=False):\n    if old:\n        return\n    self.base = "http://orders:3000"', '?'],
      ['its maker, two at once', 'base = "http://billing:3001"\ndef __init__(self):\n    self.base, self.other = "http://orders:3000", 1', HERE],
      ['a function in its maker', 'base = "http://orders:3000"\ndef __init__(self):\n    def later():\n        self.base = "http://billing:3001"\n    atexit.register(later)', '?'],
      ['a method', 'base = "http://orders:3000"\ndef use_old(self):\n    self.base = "http://billing:3001"\n    return self', '?'],
      ['a method, to the same', 'base = "http://orders:3000"\ndef use_new(self):\n    self.base = "http://orders:3000"', HERE],
      ['a method, over its maker', 'def __init__(self):\n    self.base = "http://orders:3000"\ndef use_old(self):\n    self.base = "http://billing:3001"', '?'],
      ['a method, over settings', 'def __init__(self):\n    self.base = os.environ["ORDERS_URL"]\ndef use_old(self):\n    self.base = os.environ["SANDBOX_URL"]', '?'],
      ['a method, over nothing in the class', 'base = None\ndef connect(self):\n    self.base = "http://orders:3000"', HERE],
      ['a method, over nothing in its maker', 'def __init__(self):\n    self.base = None\ndef connect(self):\n    self.base = "http://orders:3000"\ndef close(self):\n    self.base = None', HERE],
      ['a method, over an empty text in the class', 'base = ""\ndef connect(self):\n    self.base = "http://orders:3000"', HERE],
      ['a method, over an empty text in its maker', 'def __init__(self):\n    self.base = ""\ndef connect(self):\n    self.base = "http://orders:3000"', '?'],
    ].map(([title, body = '', expected]) => [`${title} (all it can be)`, `import atexit\nimport contextlib\nclass Api:\n${body.split('\n').map((each) => `    ${each}`).join('\n')}\n    def load(self):\n        return httpx.get(f"{self.base}/orders")\ndef go():\n    return Api().load()`, expected]) as [string, string, string][]),
    ['a method of a class built on it, over its maker', `${MAKER}class Mine(Remote):\n    def use_old(self):\n        self.base = "http://billing:3001"\ndef go():\n    return Mine("http://orders:3000").load()`, '?'],
    ['a method of a class built on it, over its class', `${BASE}class Mine(Remote):\n    def use_old(self):\n        self.base = "http://billing:3001"\ndef go():\n    return Mine().load()`, '?'],
    ['a method of the one it is built on', `${BASE}    def use_old(self):\n        self.base = "http://billing:3001"\nclass Mine(Remote):\n    pass\ndef go():\n    return Mine().load()`, '?'],
    ['a method another stands in for', `${BASE}    def use(self):\n        self.base = "http://billing:3001"\nclass Mine(Remote):\n    def use(self):\n        return self\ndef go():\n    return Mine().load()`, HERE],
    ['a method another stands in for, and calls', `${BASE}    def use(self):\n        self.base = "http://billing:3001"\nclass Mine(Remote):\n    def use(self):\n        super().use()\ndef go():\n    return Mine().load()`, '?'],
    ['its maker, after a client is made with it', 'class Remote:\n    def __init__(self, base):\n        self.base = base\n        self.client = httpx.Client(base_url=self.base)\n    def load(self):\n        return self.client.get("/orders")\nclass Mine(Remote):\n    def __init__(self):\n        super().__init__("http://billing:3001")\n        self.base = "http://orders:3000"\ndef go():\n    return Mine().load()', '?'],
    ['its maker, after a client is made with what the class has', 'class Remote:\n    base = "http://billing:3001"\n    def __init__(self):\n        self.client = httpx.Client(base_url=self.base)\n        self.base = "http://orders:3000"\n    def load(self):\n        return self.client.get("/orders")\ndef go():\n    return Remote().load()', '?'],
    ['a class built on it that is made with another', `${MAKER}class Mine(Remote):\n    pass\ndef first():\n    return Remote("http://orders:3000")\ndef go():\n    return Mine("http://billing:3001").load()`, `~${THERE}`],
    ['a class built on it that is made with another, for a client in it', 'class Remote:\n    def __init__(self, base):\n        self.client = httpx.Client(base_url=base)\n    def load(self):\n        return self.client.get("/orders")\nclass Mine(Remote):\n    pass\ndef first():\n    return Remote("http://orders:3000")\ndef go():\n    return Mine("http://billing:3001").load()', THERE],
    ['a class built on a client that is made with another', 'class Remote(httpx.Client):\n    def load(self):\n        return self.get("/orders")\nclass Mine(Remote):\n    pass\ndef first():\n    return Remote(base_url="http://orders:3000")\ndef go():\n    return Mine(base_url="http://billing:3001").load()', THERE],
    ['a function in the maker of a client','class Mine(httpx.Client):\n    def __init__(self):\n        super().__init__(base_url="http://orders:3000")\n        def later():\n            self.base_url = "http://billing:3001"\n        os.register_at_fork(before=later)\ndef go():\n    return Mine().get("/orders")', '?'],
    ['a method of a client','class Mine(httpx.Client):\n    def __init__(self):\n        super().__init__(base_url="http://orders:3000")\n    def use_old(self):\n        self.base_url = "http://billing:3001"\ndef go():\n    return Mine().get("/orders")', '?'],
    ['a method of a client that has none before', 'class Mine(httpx.Client):\n    def connect(self):\n        self.base_url = "http://orders:3000"\ndef go():\n    return Mine().get("/orders")', HERE],
    ['a class built on a client, asked by a method of the one it is built on', 'class Remote(httpx.Client):\n    def __init__(self):\n        super().__init__(base_url="http://billing:3001")\n    def load(self):\n        return self.get("/orders")\nclass Mine(Remote):\n    def __init__(self):\n        super().__init__()\n        self.base_url = "http://orders:3000"\ndef go():\n    return Mine().load()', HERE],
    ['a class built on a client, with a maker of the one it is built on', 'class Remote(httpx.Client):\n    def __init__(self, url):\n        super().__init__(base_url=url)\nclass Mine(Remote):\n    pass\ndef go():\n    return Mine("http://orders:3000").get("/orders")', HERE],
    ['a maker that calls one in a branch, where there is no other value',`${MAKER}class Mine(Remote):\n    def __init__(self, old):\n        if old:\n            super().__init__("http://orders:3000")\ndef go(old):\n    return Mine(old).load()`, HERE],
    ['a client made in two ways', 'class Mine(httpx.Client):\n    def __init__(self, old):\n        if old:\n            super().__init__(base_url="http://billing:3001")\n        else:\n            super().__init__(base_url="http://orders:3000")\ndef go(old):\n    return Mine(old).get("/orders")', '?'],
    ['a client made in one', 'class Mine(httpx.Client):\n    def __init__(self, old):\n        super().__init__(base_url="http://orders:3000")\ndef go(old):\n    return Mine(old).get("/orders")', HERE],
    ['a client with an address of its own before it is made', 'class Mine(httpx.Client):\n    def __init__(self):\n        self.base_url = "http://billing:3001"\n        super().__init__(base_url="http://orders:3000")\ndef go():\n    return Mine().get("/orders")', '?'],
    ['a client with an address of its own after it is made', 'class Mine(httpx.Client):\n    def __init__(self):\n        super().__init__(base_url="http://billing:3001")\n        self.base_url = "http://orders:3000"\ndef go():\n    return Mine().get("/orders")', HERE],
    ['a maker that hands on a part',`${MAKER}class Log:\n    def __init__(self, *args, **kwargs):\n        super().__init__(**kwargs)\nclass Both(Log, Remote):\n    pass\ndef go():\n    return Both("http://billing:3001").load()`, '?'],
    // By a name that is worked out.
    ['its maker, by names nobody reads', 'class Remote:\n    base = "http://orders:3000"\n    def __init__(self, **options):\n        for name, value in options.items():\n            setattr(self, name, value)\n    def load(self):\n        return httpx.get(f"{self.base}/orders")\ndef go():\n    return Remote().load()', '?'],
    ['its maker, by names that are written out', 'class Remote:\n    base = "http://orders:3000"\n    def __init__(self, seconds):\n        for name, value in {"timeout": seconds, "retries": 3}.items():\n            setattr(self, name, value)\n    def load(self):\n        return httpx.get(f"{self.base}/orders")\ndef go():\n    return Remote(1).load()', HERE],
    ['its maker, by names that are written out, this one among them', 'class Remote:\n    base = "http://orders:3000"\n    def __init__(self, url):\n        for name, value in {"timeout": 1, "base": url}.items():\n            setattr(self, name, value)\n    def load(self):\n        return httpx.get(f"{self.base}/orders")\ndef go(url):\n    return Remote(url).load()', '?'],
    ['an object, by a name nobody reads', `${BASE}one = Remote()\ndef point(name, value):\n    setattr(one, name, value)\ndef go():\n    return one.load()`, '?'],
    ['an object of another class, by a name nobody reads', `${BASE}class Other:\n    pass\nother = Other()\ndef point(name, value):\n    setattr(other, name, value)\ndef go():\n    return Remote().load()`, HERE],
    ['an object, by its dict', `${BASE}one = Remote()\ndef point(more):\n    one.__dict__.update(more)\ndef go():\n    return one.load()`, '?'],
    ['an object, by its dict and other names', `${BASE}one = Remote()\none.__dict__.update(retries=3)\ndef go():\n    return one.load()`, HERE],
    ['an object, by vars', `${BASE}one = Remote()\ndef point(more):\n    vars(one).update(more)\ndef go():\n    return one.load()`, '?'],
    ['an object, by vars that are read', `${BASE}one = Remote()\ndef point():\n    print(vars(one))\ndef go():\n    return one.load()`, HERE],
  ])('%s', (_, source, expected) => {
    expect(asked(source)).toEqual([expected]);
  });

  it('is known where a name is given once, and not where a function inside gives it again', () => {
    const source = (inner: string): string => `def go():\n    url = "http://orders:3000"\n    def move():\n        ${inner}\n    move()\n    return httpx.get(url + "/orders")`;
    expect(asked(source('print(url)'))).toEqual([HERE]);
    expect(asked(source('url = "http://billing:3001"'))).toEqual([HERE]);
    expect(asked(source('nonlocal url\n        url = "http://billing:3001"'))).toEqual(['?']);
    expect(asked('URL = "http://orders:3000"\ndef move():\n    global URL\n    URL = "http://billing:3001"\ndef go():\n    return httpx.get(URL + "/orders")')).toEqual(['?']);
    expect(asked('URL = "http://orders:3000"\ndef move():\n    URL = "http://billing:3001"\ndef go():\n    return httpx.get(URL + "/orders")')).toEqual([HERE]);
  });

  it('is each of two where both are made and called', () => {
    expect(asked(`${BASE}class Billing(Remote):\n    base = "http://billing:3001"\ndef go():\n    Remote().load()\n    return Billing().load()`)).toEqual([`~${HERE}`, `~${THERE}`]);
  });

  it('is either, as a guess, where both are made and nobody says which is called', () => {
    expect(asked(`${BASE}class Billing(Remote):\n    base = "http://billing:3001"\nALL = [Remote(), Billing()]\ndef go(one: Remote):\n    return one.load()`)).toEqual([`~${HERE}`, `~${THERE}`]);
  });

  const SETTINGS = 'from pydantic_settings import BaseSettings\nclass Settings(BaseSettings):\n    base: str = "http://orders:3000"\nsettings = Settings()\n';
  it.each<[string, string, string]>([
    ['settings nobody sets', `${SETTINGS}def load():\n    return httpx.get(f"{settings.base}/orders")`, 'GET BASE /orders'],
    ['settings set from outside', `${SETTINGS}settings.base = "http://billing:3001"\ndef load():\n    return httpx.get(f"{settings.base}/orders")`, '?'],
    ['settings set by names nobody reads', `${SETTINGS}def point(more):\n    for name, value in more.items():\n        setattr(settings, name, value)\ndef load():\n    return httpx.get(f"{settings.base}/orders")`, '?'],
  ])('%s', (_, source, expected) => {
    expect(asked(source)).toEqual([expected]);
  });

  it.each<[string, string, string]>([
    ['nobody', '', HERE],
    ['another module', 'import config\ndef point():\n    config.URL = "http://billing:3001"', '?'],
  ])('a name of a module, set by %s', (_, other, expected) => {
    expect(asked('import config\ndef load():\n    return httpx.get(f"{config.URL}/orders")', { 'config.py': 'URL = "http://orders:3000"', 'other.py': other })).toEqual([expected]);
  });

  it.each<[string, string, string]>([
    ['is read where nothing sets it', '', HERE],
    ['is not where an entry is set', 'HOSTS["orders"] = "http://billing:3001"\n', '?'],
    ['is not where a function it is handed to sets one', 'def fill(hosts):\n    hosts["orders"] = "http://billing:3001"\nfill(HOSTS)\n', '?'],
    ['is not where that function hands it on', 'def fill(hosts):\n    hosts["orders"] = "http://billing:3001"\ndef start(hosts):\n    fill(hosts)\nstart(HOSTS)\n', '?'],
    ['is where that function only reads it', 'def show(hosts):\n    print(hosts["orders"])\nshow(HOSTS)\n', HERE],
  ])('an entry of a dict %s', (_, change, expected) => {
    expect(asked(`HOSTS = {"orders": "http://orders:3000"}\n${change}def load():\n    return httpx.get(HOSTS["orders"] + "/orders")`)).toEqual([expected]);
  });
});

describe('a client given to a name more than once', () => {
  const [A, B] = ['httpx.Client(base_url="http://orders:3000")', 'httpx.Client(base_url="http://billing:3001")'];
  it.each<[string, string, readonly string[]]>([
    ['twice', `client = ${A}\nclient = ${B}\n`, ['GET billing:3001 /orders']],
    ['in a branch each', `if os.name == "x":\n    client = ${A}\nelse:\n    client = ${B}\n`, ['?']],
    ['in a branch each, to the same', `if os.name == "x":\n    client = ${A}\nelse:\n    client = ${A}\n`, ['GET orders:3000 /orders']],
    ['once', `client = ${A}\n`, ['GET orders:3000 /orders']],
  ])('%s', (_, client, expected) => {
    expect(asked(`${client}def load():\n    return client.get("/orders")`)).toEqual(expected);
  });

  it('is told apart from another entered with it', () => {
    const source = 'async def load():\n    async with httpx.AsyncClient(base_url="http://orders:3000") as one, httpx.AsyncClient(base_url="http://billing:3001") as two:\n        await one.get("/a")\n        await two.get("/b")';
    expect(asked(source)).toEqual(['GET orders:3000 /a', 'GET billing:3001 /b']);
  });

  it('is not known by its base where that is moved', () => {
    expect(asked(`def make():\n    return ${A}\ndef load():\n    client = make()\n    client.base_url = "http://billing:3001"\n    return client.get("/orders")`)).toEqual(['?']);
    expect(asked(`client = ${A}\nother = ${B}\ndef point(other):\n    client = other\n    client.base_url = "http://pricing:3000"\ndef load():\n    point(other)\n    return client.get("/orders")`)).toEqual(['GET orders:3000 /orders']);
    expect(asked(`class Own(httpx.Client):\n    pass\nown = Own(base_url="http://orders:3000")\nown.base_url = "http://billing:3001"\ndef load():\n    return own.get("/orders")`)).toEqual(['?']);
    expect(asked(`client = ${A}\ndef point():\n    client.base_url = "http://billing:3001"\ndef load():\n    return client.get("/orders")`)).toEqual(['?']);
  });
});

describe('what sends no request', () => {
  const AT = '"https://shop.example/orders"';
  it.each<[string, string]>([
    ['a dict', `def load():\n    seen = {}\n    return seen.get(${AT})`],
    ['a dict it is handed', `def load(seen: dict):\n    return seen.get(${AT})`],
    ['a dict of its class', `class Kept:\n    seen: dict[str, str] = {}\n    def load(self):\n        return self.seen.get(${AT})`],
    ['a dict in self', `class Kept:\n    def __init__(self):\n        self.seen = {}\n    def load(self):\n        return self.seen.get(${AT})`],
    ['redis', `import redis\nstore = redis.Redis()\ndef load():\n    return store.get(${AT})`],
    ['redis, by its type', `from redis.asyncio import Redis\nasync def load(store: Redis):\n    return await store.get(${AT})`],
    ['a cache', `from cachetools import TTLCache\nseen = TTLCache(10, 10)\ndef load():\n    return seen.get(${AT})`],
    ['a session of a database', `from sqlalchemy.orm import Session\ndef load(session: Session):\n    return session.get(${AT})`],
    ['a session nothing is known of', 'async def load(session, id):\n    return await session.get("/orders", id)'],
    ['the headers of an answer', 'def load():\n    r = httpx.Response(200)\n    return r.headers.get("https://shop.example")'],
    ['the headers of a session', `def load():\n    s = requests.Session()\n    return s.headers.get(${AT})`],
    ['the JSON of an answer', `def load(r: httpx.Response):\n    return r.json().get(${AT})`],
    ['the environment', `def load():\n    return os.environ.get(${AT})`],
    ['a cache nothing is known of, by a path', 'async def load(cache, id):\n    return await cache.get(f"/orders/{id}")'],
  ])('%s', (_, source) => {
    expect(requestsIn(graphOf(`${HEAD}${source}`))).toEqual([]);
    expect(why(source)).not.toContain('asks for was not read');
  });

  it('is a row where nothing is known of it and it is handed an address', () => {
    expect(asked(`def load(thing):\n    return thing.get(${AT})`)).toEqual(['?']);
  });
});

it('says how many callers were left out', () => {
  const calls = (count: number): string => Array.from({ length: count }, (_, i) => `def f${i}():\n    return send("/a${i}")`).join('\n');
  const source = (count: number): string => `def send(path):\n    return httpx.get("http://orders:3000" + path)\n${calls(count)}`;
  expect(why(source(200))).not.toContain('left out');
  expect(why(source(203))).toContain('send is called in 203 places, and httpx.get(…) in it was read for the first 200 of them alone: the other 3 were left out.');
}, 60_000);
