/**
 * How certain a guard is (P436): `guard` where a refusal certainly reaches the
 * client, `open` where everything in front was read and none of it can refuse,
 * and `maybe` or `unread` for all that is in between.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { accessOf, doubtsOf, unreadSaid, type RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-guards-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

type Files = Record<string, string>;
type Front = 'guard' | 'maybe' | 'unread' | 'open';

let made = 0;
const graphOf = (source: string | Files): RepoGraph => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries(typeof source === 'string' ? { 'main.py': source } : source)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return extractPythonRepo({ rootDir: dir, service: 'orders' }).graph;
};

/** What the first route has in front of it. Middleware of the framework is no guard, so it is left out. */
const frontOf = ({ nodes, edges }: RepoGraph): Front => {
  const entry = nodes.find(({ type }) => type === 'entry');
  const guards = edges.filter(({ type, from }) => type === 'guarded_by' && from === entry?.id);
  const isWhole = entry?.meta?.['middlewareRead'];
  if (guards.some(({ confidence }) => confidence === 'static')) return 'guard';
  // One that is not certain never leaves the front whole.
  if (guards.length > 0) return isWhole === false ? 'maybe' : 'open';
  return isWhole === true ? 'open' : 'unread';
};

const HEAD = [
  'import contextlib',
  'import http',
  'from enum import IntEnum',
  'from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Security, status',
  'from fastapi.security import HTTPBearer',
  'from starlette.exceptions import HTTPException as Base',
  '',
].join('\n');
const APP = 'app = FastAPI()\n@app.get("/x")\ndef x(it=Depends(dep)): ...\n';
const REFUSE = 'def refuse():\n    raise HTTPException(401)\n';

type Row = readonly [form: string, dep: string, front: Front];
const check = (rows: readonly Row[]): void => {
  it.each(rows)('%s', (_form, dep, front) => expect(frontOf(graphOf(`${HEAD}${dep}${APP}`))).toBe(front));
};

describe('a refusal that is caught', () => {
  const tried = (after: string): string => `${REFUSE}def dep():\n    try:\n        return refuse()\n${after}`;
  check([
    ['by its own class', tried('    except HTTPException:\n        return None\n'), 'open'],
    ['by the class it is built on', tried('    except Base:\n        return None\n'), 'open'],
    ['by Exception', tried('    except Exception:\n        return None\n'), 'open'],
    ['by anything', tried('    except:\n        return None\n'), 'open'],
    ['by one of several', tried('    except (ValueError, HTTPException):\n        return None\n'), 'open'],
    ['by the second handler', tried('    except ValueError:\n        return 1\n    except HTTPException:\n        return None\n'), 'open'],
    ['by a return in finally', tried('    finally:\n        return None\n'), 'open'],
    ['by suppress', `${REFUSE}def dep():\n    with contextlib.suppress(HTTPException):\n        refuse()\n`, 'open'],
    ['where it is raised', 'def dep():\n    try:\n        raise HTTPException(401)\n    except HTTPException:\n        return None\n', 'open'],
    ['by another class, not at all', tried('    except ValueError:\n        return None\n'), 'maybe'],
    ['and raised again', tried('    except HTTPException:\n        raise\n'), 'guard'],
    ['and raised again by its name', tried('    except HTTPException as error:\n        raise error\n'), 'guard'],
    ['and made another refusal', tried('    except Exception:\n        raise HTTPException(status_code=403)\n'), 'guard'],
    ['and made a 404', tried('    except HTTPException:\n        raise HTTPException(status_code=404)\n'), 'open'],
    ['and raised again by a condition', tried('    except HTTPException as error:\n        if strict():\n            raise\n        return None\n'), 'maybe'],
    ['by finally, not at all', tried('    finally:\n        done = True\n'), 'guard'],
    ['in the body alone, not in else', 'def dep():\n    try:\n        a = 1\n    except HTTPException:\n        return None\n    else:\n        raise HTTPException(401)\n', 'maybe'],
    ['by a manager that is not read', `from kit import quietly\n${REFUSE}def dep():\n    with quietly():\n        refuse()\n`, 'maybe'],
  ]);

  it('is no guard of the one that catches, and stays one of the other', () => {
    const graph = graphOf(`${HEAD}${tried('    except HTTPException:\n        return None\n')}app = FastAPI()\n@app.post("/a")\ndef a(it=Depends(refuse)): ...\n@app.post("/b")\ndef b(it=Depends(dep)): ...\n`);
    const guarded = graph.edges.filter(({ type }) => type === 'guarded_by').map(({ from }) => from);
    expect(guarded).toEqual(['entry:orders:http:POST:/a']);
    // Which is what lets the audit say the write is open.
    expect(graph.nodes.find(({ id }) => id === 'entry:orders:http:POST:/b')?.meta?.['middlewareRead']).toBe(true);
  });
});

describe('a user who may be nobody', () => {
  check([
    ['by a scheme that lets everyone by', 'scheme = HTTPBearer(auto_error=False)\ndef dep(token=Depends(scheme)):\n    if token is None:\n        return None\n    return token\n', 'open'],
    ['who is let by without a token', 'scheme = HTTPBearer(auto_error=False)\ndef dep(token=Depends(scheme)):\n    if not token:\n        return None\n    raise HTTPException(401)\n', 'maybe'],
    ['who is asked only with one', 'scheme = HTTPBearer(auto_error=False)\ndef dep(token=Depends(scheme)):\n    if token:\n        raise HTTPException(401)\n', 'maybe'],
    ['who is refused without one', 'scheme = HTTPBearer(auto_error=False)\ndef dep(token=Depends(scheme)):\n    if token is None:\n        raise HTTPException(401)\n    return token\n', 'guard'],
    ['by a scheme that refuses', 'scheme = HTTPBearer()\ndef dep(token=Depends(scheme)):\n    return token\n', 'guard'],
  ]);
});

describe('the status of a refusal', () => {
  const raised = (made: string, before = ''): string => `${before}def dep():\n    raise ${made}\n`;
  check([
    ['in a constant', raised('HTTPException(CODE)', 'CODE = 401\n'), 'guard'],
    ['in a constant of another number', raised('HTTPException(CODE)', 'CODE = 404\n'), 'open'],
    ['by its name in the framework', raised('HTTPException(status_code=status.HTTP_401_UNAUTHORIZED)'), 'guard'],
    ['by another name in the framework', raised('HTTPException(status_code=status.HTTP_404_NOT_FOUND)'), 'open'],
    ['by its name in Python', raised('HTTPException(http.HTTPStatus.FORBIDDEN)'), 'guard'],
    ['in an enum', raised('HTTPException(Code.NO)', 'class Code(IntEnum):\n    NO = 403\n'), 'guard'],
    ['spread', raised('HTTPException(**NO)', 'NO = {"status_code": 401, "detail": "no"}\n'), 'guard'],
    ['spread from something not read', raised('HTTPException(**made())', 'from kit import made\n'), 'unread'],
    ['one or the other', raised('HTTPException(401 if a else 403)', 'from kit import a\n'), 'guard'],
    ['one that is none by a condition', raised('HTTPException(401 if a else 404)', 'from kit import a\n'), 'maybe'],
    ['not read', raised('HTTPException(code())', 'from kit import code\n'), 'unread'],
    ['of a class of its own', raised('Denied()', 'class Denied(HTTPException):\n    def __init__(self):\n        super().__init__(status_code=403)\n'), 'guard'],
    ['handed to a class of its own', raised('Denied(401)', 'class Denied(HTTPException):\n    def __init__(self, code):\n        super().__init__(status_code=code)\n'), 'guard'],
    ['by the default of a class of its own', raised('Denied()', 'class Denied(HTTPException):\n    def __init__(self, code=401):\n        super().__init__(status_code=code)\n'), 'guard'],
    ['of another class of its own', raised('Missing()', 'class Missing(HTTPException):\n    def __init__(self):\n        super().__init__(status_code=404)\n'), 'open'],
  ]);
});

describe('a refusal further in', () => {
  const chain = (length: number, last: string): string =>
    `${Array.from({ length }, (_, i) => `def f${i}():\n    f${i + 1}()\n`).join('')}def f${length}():\n    ${last}\ndef dep():\n    f0()\n`;
  check([
    ['ten calls deep', chain(10, 'raise HTTPException(401)'), 'guard'],
    ['fifty calls deep', chain(50, 'raise HTTPException(401)'), 'guard'],
    ['three hundred calls deep', chain(300, 'raise HTTPException(401)'), 'guard'],
    ['in something not read, three hundred deep', `from kit import check\n${chain(300, 'check()')}`, 'unread'],
    ['of functions that call each other', 'def a():\n    b()\ndef b():\n    a()\n    raise HTTPException(401)\ndef dep():\n    a()\n', 'guard'],
    ['of none, in functions that call each other', 'def a():\n    b()\ndef b():\n    a()\ndef dep():\n    a()\n', 'open'],
    ['in something not read, deep', `from kit import check\n${chain(10, 'check()')}`, 'unread'],
    ['in something not read, caught', 'from kit import check\ndef dep():\n    try:\n        check()\n    except Exception:\n        return None\n', 'open'],
    ['in what a request brings', 'def dep(request: Request):\n    request.state.auth.check()\n', 'unread'],
    ['in a package that answers nobody', 'import json\ndef dep():\n    json.loads("1")\n', 'open'],
    ['in a session', 'from sqlalchemy.orm import Session\ndef dep():\n    with Session() as session:\n        yield session\n', 'open'],
    ['in data of a parameter nobody describes', 'def dep(info):\n    info.get("a")\n', 'unread'],
    ['in data of a parameter', 'def dep(info: dict):\n    info.get("a")\n', 'open'],
    ['in a method of a parameter', 'def dep(auth):\n    auth.check()\n', 'unread'],
  ]);

  it('is asked of what stands in Security as of any other', () => {
    const secured = (dep: string): Front => frontOf(graphOf(`${HEAD}${dep}${APP.replace('Depends(dep)', 'Security(dep, scopes=["a"])')}`));
    expect(secured('def dep(limit: int = 10): ...\n')).toBe('open');
    expect(secured('def dep():\n    raise HTTPException(401)\n')).toBe('guard');
    expect(secured('from kit import dep\n')).toBe('maybe');
  });
});

describe('the shapes that refuse for certain', () => {
  const SOFT = 'scheme = HTTPBearer(auto_error=False)\n';
  const NO = '        raise HTTPException(401)\n';
  /** A dependency handed what a scheme brings, or nothing. */
  const soft = (body: string, before = ''): string => `${before}${SOFT}def dep(request: Request, token=Depends(scheme)):\n${body}`;
  const KEY = (body: string, before = ''): string => `from fastapi import Cookie, Header\n${before}def dep(request: Request, x_api_key: str = Header(None)):\n${body}`;
  const LOOKED = (gives: string): string => `def find(token):\n    if not token:\n        return ${gives}\n    return token.user\n`;
  const USER = 'def who(request: Request):\n    if request.state.tunnel:\n        return request.state.tunnel.user\n    raise HTTPException(401)\n';
  const role = (body: string): string => `${USER}def dep(user=Depends(who)):\n${body}`;
  check([
    // The list.
    ['a scheme that refuses', 'dep = HTTPBearer()\n', 'guard'],
    ['a scheme of the service that refuses', 'class Mine(HTTPBearer):\n    async def __call__(self, request: Request):\n        found = await super().__call__(request)\n        return found\ndep = Mine()\n', 'guard'],
    ['a refusal that always happens', 'def dep():\n    note = 1\n    raise HTTPException(401)\n', 'guard'],
    ['the absence of what a scheme brings', soft(`    if token is None:\n${NO}    return token\n`), 'guard'],
    ['the falsity of it', soft(`    if not token:\n${NO}    return token\n`), 'guard'],
    ['the absence of a header by its name', soft(`    token = request.headers.get("Authorization")\n    if not token:\n${NO}`), 'guard'],
    ['the absence of a cookie by its name', soft(`    if "session_id" not in request.cookies:\n${NO}`), 'guard'],
    ['the absence of a parameter by its name', KEY(`    if not x_api_key:\n${NO}`), 'guard'],
    ['an inequality with a secret', KEY(`    if x_api_key != "k":\n${NO}`), 'guard'],
    ['a secret told in constant time', KEY(`    if not hmac.compare_digest(x_api_key, "k"):\n${NO}`, 'import hmac\n'), 'guard'],
    ['a key that is none of a list', KEY(`    if x_api_key not in KEYS:\n${NO}`, 'KEYS = ["a", "b"]\n'), 'guard'],
    ['either of two', KEY(`    if x_api_key is None or x_api_key != "k":\n${NO}`), 'guard'],
    ['a lookup by it', soft(`    user = find(token)\n    if user is None:\n${NO}    return user\n`, LOOKED('None')), 'guard'],
    ['a lookup in a session', soft(`    user = session.get(User, token.credentials)\n    if not user:\n${NO}`, 'from sqlalchemy.orm import Session\nfrom kit import User\nsession = Session()\n'), 'guard'],
    ['a token that cannot be read', soft(`    try:\n        return jwt.decode(token.credentials, "k")\n    except jwt.PyJWTError:\n${NO}`, 'import jwt\n'), 'guard'],
    ['another role', role(`    if user.role != "admin":\n${NO}    return user\n`), 'maybe'],
    ['no such right', role(`    if not user.is_admin:\n${NO}    return user\n`), 'maybe'],
    ['whoever is known goes on, and the rest does not', soft('    if token:\n        return token\n    raise HTTPException(401)\n'), 'guard'],
    ['another status on the way', soft(`    if request.app.state.closed:\n        raise HTTPException(503)\n    if not token:\n${NO}`), 'guard'],
    ['any door once a test was passed', soft(`    if not token:\n${NO}    if request.method == "GET":\n        return token\n    raise HTTPException(403)\n`), 'guard'],
    ['a call that is certain', soft('    test(token)\n    return token\n', `def test(token):\n    if not token:\n${NO}`), 'guard'],
    ['a coroutine waited for', `async def test():\n    raise HTTPException(401)\nasync def dep():\n    await test()\n`, 'guard'],
    ['a dependency that is certain', 'def first():\n    raise HTTPException(401)\ndef dep(it=Depends(first)):\n    return it\n', 'guard'],
    ['a test before a yield', soft(`    if not token:\n${NO}    yield token\n`), 'guard'],
    // Somebody leaves with no test passed.
    ['a public path', soft(`    if request.url.path in PUBLIC:\n        return None\n    if not token:\n${NO}`, 'PUBLIC = ["/a"]\n'), 'maybe'],
    ['a method that is let by', soft(`    if request.method == "OPTIONS":\n        return None\n    if not token:\n${NO}`), 'maybe'],
    ['another scheme let by', KEY('    authorization = request.headers.get("Authorization", "")\n    if not authorization.startswith("Bearer "):\n        return None\n    raise HTTPException(401)\n'), 'maybe'],
    ['no token let by, in a walrus', KEY('    if (token := request.headers.get("Authorization")) is None:\n        return None\n    raise HTTPException(401)\n'), 'maybe'],
    ['refused, in a walrus', KEY(`    if (token := request.headers.get("Authorization")) is None:\n${NO}    return token\n`), 'guard'],
    ['a token that cannot be read, let by', soft(`    try:\n        payload = jwt.decode(token.credentials, "k")\n    except jwt.PyJWTError:\n        return None\n    if not payload:\n${NO}`, 'import jwt\n'), 'maybe'],
    ['no key let by, in a match', KEY('    match x_api_key:\n        case None:\n            return None\n    raise HTTPException(401)\n'), 'maybe'],
    ['nothing told by its type, let by', soft('    if isinstance(token, type(None)):\n        return None\n    raise HTTPException(401)\n'), 'maybe'],
    ['nobody told by a word for it, let by', soft('    if token.is_anonymous:\n        return None\n    raise HTTPException(401)\n'), 'maybe'],
    ['nobody told by something not read, let by', soft('    if kit.lacks(token):\n        return None\n    raise HTTPException(401)\n', 'import kit\n'), 'maybe'],
    ['a normal end in one branch', soft(`    if request.url.path != "/a":\n        if not token:\n    ${NO}`), 'maybe'],
    ['the test in a loop', soft(`    for each in request.app.state.all:\n        if not token:\n    ${NO}`), 'maybe'],
    ['the test where a manager may stop it', soft(`    with contextlib.suppress(HTTPException):\n        if not token:\n    ${NO}`, ''), 'open'],
    ['the test where a manager not read may stop it', soft(`    with quietly():\n        if not token:\n    ${NO}`, 'from kit import quietly\n'), 'maybe'],
    ['a call by a condition', soft('    if request.url.path != "/a":\n        test()\n', 'def test():\n    raise HTTPException(401)\n'), 'maybe'],
    ['a call after `and`', soft('    return token and test()\n', 'def test():\n    raise HTTPException(401)\n'), 'maybe'],
    ['a coroutine nobody waits for', 'async def test():\n    raise HTTPException(401)\nasync def dep():\n    test()\n', 'maybe'],
    // The condition is not about who asks, or takes nothing for something.
    ['a user agent', KEY(`    if "Mozilla" in request.headers.get("User-Agent", ""):\n${NO}`), 'maybe'],
    ['the absence of a header that is no credential', KEY(`    if not request.headers.get("X-Client-Kind"):\n${NO}`), 'maybe'],
    ['a token against forgery', KEY(`    if not request.headers.get("X-CSRF-Token"):\n${NO}`), 'maybe'],
    ['somebody, refused for being that', soft(`    if token:\n${NO}`), 'maybe'],
    ['both of two', soft(`    if not token and request.method == "POST":\n${NO}`), 'maybe'],
    ['a secret that is not set', KEY(`    if x_api_key != KEY:\n${NO}`, 'import os\nKEY = os.getenv("KEY")\n'), 'maybe'],
    ['a secret that must be set', KEY(`    if x_api_key != KEY:\n${NO}`, 'import os\nKEY = os.environ["KEY"]\n'), 'maybe'],
    ['a key with a value of its own', KEY(`    key = x_api_key or "guest"\n    if not key:\n${NO}`), 'maybe'],
    ['a lookup that gives somebody anyway', soft(`    user = find(token)\n    if user is None:\n${NO}`, LOOKED('GUEST')), 'maybe'],
    ['a lookup that is not read', soft(`    user = find(token)\n    if user is None:\n${NO}`, 'from kit import find\n'), 'maybe'],
    ['the role in what is sent', `from pydantic import BaseModel\nclass Form(BaseModel):\n    role: str\ndef dep(form: Form):\n    if form.role != "admin":\n${NO}`, 'maybe'],
    ['all of nothing', soft(`    if not all(each in token.scopes for each in NEEDED):\n${NO}`, 'from kit import NEEDED\n'), 'maybe'],
    ['a refusal of another status', soft('    if not token:\n        raise HTTPException(404)\n    if request.method == "GET":\n        raise HTTPException(401)\n'), 'maybe'],
    ['no length, let by', KEY('    if len(x_api_key or "") == 0:\n        return None\n    raise HTTPException(401)\n'), 'maybe'],
    ['nothing as a text, let by', KEY('    if str(x_api_key) == "None":\n        return None\n    raise HTTPException(401)\n'), 'maybe'],
    ['two of the request compared with each other', KEY(`    if x_api_key != request.cookies.get("token"):\n${NO}`), 'maybe'],
    ['a sum anybody can make of what he sends', KEY(`    if x_api_key != hashlib.sha256(request.cookies.get("token")).hexdigest():\n${NO}`, 'import hashlib\n'), 'maybe'],
    ['a constant handed to what checks a token', `def test(token):\n    if token != "k":\n${NO}def dep():\n    test("fixed")\n`, 'maybe'],
    ['the user of the framework, who is always there', `def dep(request: Request):\n    if not request.user:\n${NO}`, 'maybe'],
    ['the same, where he is not known', `def dep(request: Request):\n    if not request.user.is_authenticated:\n${NO}`, 'guard'],
    ['a role anybody has', role('    if user.role == "guest":\n        return None\n    raise HTTPException(403)\n'), 'maybe'],
    ['a role anybody has, among others', role(`    if user.role not in ("guest", "admin"):\n${NO}`), 'maybe'],
    ['a role of a user given to everybody', `def who(token=Depends(HTTPBearer(auto_error=False))):\n    if not token:\n        return User(role="admin")\n    if token.credentials != "k":\n        raise HTTPException(401)\n    return User(role="x")\ndef dep(user=Depends(who)):\n    if user.role != "admin":\n${NO}`, 'maybe'],
    ['a role of a user made for everybody', `class User:\n    def __init__(self, role):\n        self.role = role\ndef who(request: Request, role: str = "guest"):\n    if request.client.host == "a":\n        raise HTTPException(403)\n    return User(role)\ndef dep(user=Depends(who)):\n    if user.role != "admin":\n${NO}`, 'maybe'],
    ['a table that gives somebody anyway', KEY(`    user = KNOWN[x_api_key]\n    if not user:\n${NO}`, 'from collections import defaultdict\nKNOWN = defaultdict(lambda: "guest")\n'), 'maybe'],
    ['a scheme told to let by once it is made', 'dep = HTTPBearer()\ndep.auto_error = False\n', 'maybe'],
    ['a role behind a dependency that is certain', `def who(token=Depends(HTTPBearer())):\n    return token.user\ndef dep(user=Depends(who)):\n    if user.role != "admin":\n${NO}`, 'guard'],
    // One kind of nothing says nothing of another.
    ['None, where nothing is an empty text', KEY(`    token = request.headers.get("Authorization", "")\n    if token is None:\n${NO}`), 'maybe'],
    ['an empty text, where nothing is None', KEY(`    if x_api_key == "":\n${NO}`), 'maybe'],
    ['an empty list, where nothing is None', KEY(`    if x_api_key == []:\n${NO}`), 'maybe'],
    ['None, of a parameter that is an empty text', `from fastapi import Header\ndef dep(x_api_key: str = Header("")):\n    if x_api_key is None:\n${NO}`, 'maybe'],
    ['false, of a parameter that is an empty text', `from fastapi import Header\ndef dep(x_api_key: str = Header("")):\n    if not x_api_key:\n${NO}`, 'guard'],
    ['None, of a text made of None', KEY(`    token = (x_api_key or "").strip()\n    if token is None:\n${NO}`), 'maybe'],
    ['None, of nothing made an empty text', KEY(`    token = x_api_key or ""\n    if token is None:\n${NO}`), 'maybe'],
    ['None, of a lookup that gives False', soft(`    user = find(token)\n    if user is None:\n${NO}`, LOOKED('False')), 'maybe'],
    ['false, of a lookup that gives False', soft(`    user = find(token)\n    if not user:\n${NO}`, LOOKED('False')), 'guard'],
    ['None, handed on as an empty text', `def test(token):\n    if token is None:\n${NO}${''}def dep(request: Request):\n    test(request.headers.get("Authorization", ""))\n`, 'maybe'],
    // What is there whatever was asked.
    ['the result of a query', soft(`    found = session.execute(select(token.credentials))\n    if not found:\n${NO}`, 'from sqlalchemy import select\nfrom sqlalchemy.orm import Session\nsession = Session()\n'), 'maybe'],
    ['the first of it', soft(`    found = session.execute(select(token.credentials)).scalar_one_or_none()\n    if found is None:\n${NO}`, 'from sqlalchemy import select\nfrom sqlalchemy.orm import Session\nsession = Session()\n'), 'guard'],
    ['any of a credential and something else', KEY(`    if not any([x_api_key, request.method == "GET"]):\n${NO}`), 'maybe'],
    ['all of them', KEY(`    if not all([x_api_key, True]):\n${NO}`), 'maybe'],
    // A secret that may be nothing.
    ['a secret of a dict', KEY(`    if x_api_key != KEYS.get("a"):\n${NO}`, 'KEYS = {"b": "k"}\n'), 'maybe'],
    ['a secret with None for a default', KEY(`    if x_api_key != KEY:\n${NO}`, 'from kit import config\nKEY = config("KEY", default=None)\n'), 'maybe'],
    ['a setting that may be None', KEY(`    if x_api_key != settings.KEY:\n${NO}`, 'from pydantic_settings import BaseSettings\nclass Settings(BaseSettings):\n    KEY: str | None = None\nsettings = Settings()\n'), 'maybe'],
    ['a setting given what may be None', KEY(`    if x_api_key != settings.KEY:\n${NO}`, 'from kit import config\nclass Settings:\n    KEY: str = config("KEY", default=None)\nsettings = Settings()\n'), 'maybe'],
    ['a setting that must be a text', KEY(`    if x_api_key != settings.KEY:\n${NO}`, 'from pydantic_settings import BaseSettings\nclass Settings(BaseSettings):\n    KEY: str\nsettings = Settings()\n'), 'guard'],
    // Whole words of a name.
    ...['X-Token-Type', 'X-Tokenizer', 'X-Unauth', 'X-Auth-Provider', 'User-Agent', 'X-Max-Token'].map((name): Row => [`the absence of ${name}`, KEY(`    if not request.headers.get("${name}"):\n${NO}`), 'maybe']),
    ...['X-Auth-Token', 'X-API-Key', 'X-Hub-Signature-256', 'accessToken', 'Proxy-Authorization'].map((name): Row => [`the absence of ${name}`, KEY(`    if not request.headers.get("${name}"):\n${NO}`), 'guard']),
    ['the absence of a theme in a session', KEY(`    if not request.cookies.get("session_theme"):\n${NO}`), 'maybe'],
    // auto_error by its place.
    ['a scheme told by its place to let by', 'from fastapi.security import OAuth2PasswordBearer\ndep = OAuth2PasswordBearer("token", None, None, None, False)\n', 'maybe'],
    ['a scheme with an address by its place', 'from fastapi.security import OAuth2PasswordBearer\nfrom kit import URL\ndep = OAuth2PasswordBearer(URL)\n', 'guard'],
    ['a scheme of the service told by its place', 'class Mine(HTTPBearer):\n    def __init__(self, strict=True):\n        super().__init__(auto_error=strict)\ndep = Mine(False)\n', 'maybe'],
    ['what a scheme that lets by gives where it is asked', `${SOFT}async def dep(request: Request):\n    token = await scheme(request)\n    if not token:\n${NO}`, 'guard'],
    // What the object was made with is on no list.
    ['a switch of the object', 'class Auth:\n    def __init__(self, optional=False):\n        self.optional = optional\n    def __call__(self, request: Request):\n        if self.optional:\n            return None\n        raise HTTPException(401)\ndep = Auth()\n', 'maybe'],
    ['a setting', 'from kit import settings\ndef dep():\n    if not settings.AUTH:\n        return None\n    raise HTTPException(401)\n', 'maybe'],
    ['the body behind a decorator that is not read', 'from kit import wrap\n@wrap\ndef dep():\n    raise HTTPException(401)\n', 'maybe'],
    // The handler has run by then.
    ['a refusal after a yield', 'def dep():\n    yield 1\n    raise HTTPException(401)\n', 'open'],
    ['a refusal in the finally of a yield', 'def dep():\n    try:\n        yield 1\n    finally:\n        raise HTTPException(401)\n', 'open'],
    ['a refusal of what the handler raised', 'def dep():\n    try:\n        yield 1\n    except KeyError:\n        raise HTTPException(401)\n', 'open'],
    ['a refusal that may come before the yield', 'def dep(request: Request):\n    if request.method == "GET":\n        raise HTTPException(401)\n    yield 1\n', 'maybe'],
  ]);
});

describe('a route that is open', () => {
  const OWN = (body: string): string => `class Box:\n${body}box = Box()\n`;
  const REFUSING = '        raise HTTPException(401)\n';
  const runs = (method: string, use: string, args = 'self'): [string, 'maybe'] => [`${OWN(`    ${method.startsWith('@') ? `${method}\n    def held` : `def ${method}`}(${args}):\n${REFUSING}`)}def dep():\n    ${use}\n`, 'maybe'];
  check([
    ['with nothing in it', 'def dep(limit: int = 10):\n    return {"limit": limit}\n', 'open'],
    ['with an object of the service that does nothing by itself', `${OWN('    def held(self): ...\n')}def dep():\n    if box:\n        return box\n`, 'open'],
    ['not where a property refuses', ...runs('@property', 'return box.held')],
    ['not where a property refuses that is called', ...runs('@property', 'return box.held()')],
    ['not where [] does', ...runs('__getitem__', 'return box["a"]', 'self, key')],
    ['not where []= does', ...runs('__setitem__', 'box["a"] = 1', 'self, key, value')],
    ['not where a test does', ...runs('__bool__', 'return 1 if box else 2')],
    ['not where a loop does', ...runs('__iter__', 'return [each for each in box]')],
    ['not where `in` does', ...runs('__contains__', 'return "a" in box', 'self, key')],
    ['not where == does', ...runs('__eq__', 'return box == 1', 'self, other')],
    ['not where a field nobody wrote does', ...runs('__getattr__', 'return box.anything', 'self, name')],
    ['not where a text of it does', ...runs('__str__', 'return f"{box}"')],
    ['not where a with does', ...runs('__enter__', 'with box: pass')],
    ['and is where only making another does', `${OWN(`    def __contains__(self, key):\n        return True\n`)}def dep():\n    return "a" in box\n`, 'open'],
    ['not where an operator calls what is not read', `from kit import test\n${OWN('    def __bool__(self):\n        return test()\n')}def dep():\n    return not box\n`, 'unread'],
    ['not where a property may be of anything', `${OWN(`    @property\n    def held(self):\n${REFUSING}`)}def dep(it):\n    return it.held\n`, 'unread'],
    ['not where a property with a setter does', `${OWN(`    @property\n    def held(self):\n${REFUSING}    @held.setter\n    def held(self, value): ...\n`)}def dep():\n    return box.held\n`, 'maybe'],
    ['not where the setter does', `${OWN(`    @property\n    def held(self): ...\n    @held.setter\n    def held(self, value):\n${REFUSING}`)}def dep():\n    box.held = 1\n`, 'maybe'],
    ['not where what a loop goes over does', `class Each:\n    def __next__(self):\n${REFUSING}${OWN('    def __iter__(self):\n        return Each()\n')}def dep():\n    for each in box: pass\n`, 'unread'],
    ['not where a list of them does', `class Each:\n    def __next__(self):\n${REFUSING}${OWN('    def __iter__(self):\n        return Each()\n')}def dep():\n    return list(box)\n`, 'unread'],
    ['not where looking for one of them does', `class Each:\n    def __next__(self):\n${REFUSING}${OWN('    def __iter__(self):\n        return Each()\n')}def dep():\n    return 1 in box\n`, 'unread'],
    ['and is where those rows do nothing', `class Each:\n    def __next__(self):\n        return 1\n${OWN('    def __iter__(self):\n        return Each()\n')}def dep():\n    return [1 for _ in box]\n`, 'open'],
    ['not where the rows it is made of do', `class Each:\n    def __next__(self):\n${REFUSING}${OWN('    def __iter__(self):\n        return Each()\n')}def dep():\n    return [1 for _ in box]\n`, 'unread'],
    ['not where a class is made by another', `from kit import Meta\nclass Mine(metaclass=Meta): ...\ndef dep():\n    Mine()\n`, 'unread'],
    ['not where a class is behind a decorator that is not read', `from kit import wrap\n@wrap\nclass Mine: ...\ndef dep():\n    Mine()\n`, 'unread'],
    ['not where a model it takes refuses', `from pydantic import BaseModel, field_validator\nclass Form(BaseModel):\n    a: str\n    @field_validator("a")\n    def check(cls, value):\n${REFUSING}def dep(form: Form):\n    return 1\n`, 'unread'],
    ['not where a loop refuses', 'def dep(request: Request):\n    for each in request.headers:\n        raise HTTPException(401)\n', 'maybe'],
    ['not where a comprehension does', 'def refuse(it):\n    raise HTTPException(401)\ndef dep(request: Request):\n    return [refuse(each) for each in request.headers]\n', 'maybe'],
    ['not where a key of a sort does', 'def refuse(it):\n    raise HTTPException(401)\ndef dep(request: Request):\n    return sorted(request.headers, key=refuse)\n', 'maybe'],
    ['not where a class is built on what is not read', 'from kit import Checker\nclass Mine(Checker):\n    def __init__(self):\n        self.a = 1\ndep = Mine\n', 'unread'],
    ['and is behind a 404', 'def dep(request: Request):\n    if request.method == "GET":\n        raise HTTPException(404)\n', 'open'],
  ]);

  const QUIET = `${HEAD}def dep(x: str = "a"):\n    return x\n${APP}`;
  it.each<[string, string, Front]>([
    ...['KeyError', 'LookupError', 'ValueError', 'AssertionError', 'Exception', 'RequestValidationError', 'ValidationError', 'kit.Fault'].map((fault): [string, string, Front] => [
      `a handler makes a 401 of ${fault}`,
      `import kit\nfrom fastapi.exceptions import RequestValidationError\nfrom pydantic import ValidationError\n@app.exception_handler(${fault})\ndef said(request, error):\n    return Reply(status_code=401)\n`,
      'unread',
    ]),
    ['a handler was not read', 'from kit import said\napp.add_exception_handler(KeyError, said)\n', 'unread'],
    ['a handler makes a 500 of it', '@app.exception_handler(Exception)\ndef said(request, error):\n    return Reply(status_code=500)\n', 'open'],
    ['a handler puts another face on a 401', '@app.exception_handler(401)\ndef said(request, error):\n    return Reply(status_code=401)\n', 'open'],
    ['a handler is of the exception of the framework', '@app.exception_handler(HTTPException)\ndef said(request, error):\n    return Reply(status_code=401 if error.status_code == 401 else 400)\n', 'open'],
    ['a handler is of an exception of the service nothing raises', 'class Denied(Exception): ...\n@app.exception_handler(Denied)\ndef said(request, error):\n    return Reply(status_code=401)\n', 'open'],
  ])('with nothing in it, where %s', (_form, after, front) => expect(frontOf(graphOf(`${QUIET}${after}`))).toBe(front));

  const FORM = (check: string): string => `from typing import Annotated\nfrom pydantic import AfterValidator, BaseModel, field_validator\n${check}@app.post("/x")\ndef x(form: list[Form]): ...\n`;
  it.each<[string, string, Front]>([
    ['by a mark', 'class Form(BaseModel):\n    a: str\n    @field_validator("a")\n    def check(cls, value):\n        raise HTTPException(401)\n', 'unread'],
    ['in a function a type names', 'def check(value):\n    raise HTTPException(403)\nclass Form(BaseModel):\n    a: Annotated[str, AfterValidator(check)]\n', 'unread'],
    ['once it is made', 'class Form(BaseModel):\n    a: str\n    def model_post_init(self, context):\n        raise HTTPException(401)\n', 'unread'],
    ['with a ValueError, which is a 422', 'class Form(BaseModel):\n    a: str\n    @field_validator("a")\n    def check(cls, value):\n        raise ValueError("no")\n', 'open'],
  ])('with a model that checks itself %s', (_form, model, front) => expect(frontOf(graphOf(`${HEAD}app = FastAPI()\n${FORM(model)}`))).toBe(front));
});

describe('a dependency another may be put in the place of', () => {
  const CERTAIN = 'def who():\n    raise HTTPException(401)\ndef dep(it=Depends(who)):\n    return it\n';
  const replaced = (main: string, after: string, file = 'main.py'): Front => frontOf(graphOf(file === 'main.py' ? `${HEAD}${main}${APP}${after}` : { 'main.py': `${HEAD}${main}${APP}`, [file]: `from main import app, dep, who\n${after}` }));
  it.each<[string, string, string, Front, string?]>([
    ['itself', CERTAIN, 'app.dependency_overrides[dep] = other\n', 'maybe'],
    ['one it rests on', CERTAIN, 'app.dependency_overrides[who] = other\n', 'maybe'],
    ['by an update', CERTAIN, 'app.dependency_overrides.update({who: other})\n', 'maybe'],
    ['by another table', CERTAIN, 'app.dependency_overrides = {who: other}\n', 'maybe'],
    ['from another module', CERTAIN, 'app.dependency_overrides[who] = other\n', 'maybe', 'setup.py'],
    ['by a table that is not read', CERTAIN, 'app.dependency_overrides.update(table)\n', 'maybe'],
    ['a scheme', 'dep = HTTPBearer()\n', 'app.dependency_overrides[dep] = other\n', 'maybe'],
    ['a dependency that lets everybody by', 'def dep(): ...\n', 'app.dependency_overrides[dep] = other\n', 'unread'],
    ['not another one', CERTAIN, 'def third(): ...\napp.dependency_overrides[third] = other\n', 'guard'],
    ['not in what sets tests up', CERTAIN, 'app.dependency_overrides[who] = other\n', 'guard', 'conftest.py'],
    ['not in a test', CERTAIN, 'app.dependency_overrides[who] = other\n', 'guard', 'test_orders.py'],
  ])('%s', (_form, main, after, front, file) => expect(replaced(main, after, file)).toBe(front));
});

describe('a dependency that is only listed', () => {
  const listed = (dep: string): Front => frontOf(graphOf(`${HEAD}${dep}app = FastAPI()\n@app.get("/x", dependencies=[Depends(dep)])\ndef x(): ...\n`));
  it.each<[string, string, Front]>([
    ['is no guard for a 404 of its own', 'from kit import flags\ndef dep():\n    if not flags.on():\n        raise HTTPException(404)\n', 'unread'],
    ['may be one for a call that is not read', 'from kit import flags\ndef dep():\n    flags.on()\n', 'maybe'],
    ['is one for a 401', 'def dep():\n    raise HTTPException(401)\n', 'guard'],
  ])('%s', (_form, dep, front) => expect(listed(dep)).toBe(front));
});

describe('a call nobody can say anything of', () => {
  check([
    ['of a function half called, that refuses', 'from functools import partial\ndef test(role, x: str = "a"):\n    if role != x:\n        raise HTTPException(403)\ndep = partial(test, "admin")\n', 'maybe'],
    ['of a function half called with what lets by', 'from functools import partial\ndef test(lets):\n    if lets:\n        return\n    raise HTTPException(403)\ndep = partial(test, True)\n', 'maybe'],
    ['of a function half called, that is not read', 'from functools import partial\nfrom kit import test\ndep = partial(test, "admin")\n', 'unread'],
    ['get, of an object that is not read', 'from kit import Client\ndef dep(x: str = "a"):\n    return Client().get(x)\n', 'unread'],
    ['get, of what an application keeps', 'def dep(request: Request):\n    return request.app.state.auth.get(request)\n', 'unread'],
    ['get, of a header', 'def dep(request: Request):\n    return request.headers.get("x").strip().lower()\n', 'open'],
    ['in a package some of which is known', 'import json\ndef dep():\n    json.load(open("x"))\n', 'unread'],
    ['of a token', 'import jwt\ndef dep(x: str = "a"):\n    return jwt.decode(x, "k")\n', 'open'],
    ['of a token whose fault a handler answers', 'import jwt\ndef dep(x: str = "a"):\n    return jwt.decode(x, "k")\ndef said(r, e):\n    return Reply(status_code=401)\napp = FastAPI(exception_handlers={jwt.PyJWTError: said})\n@app.get("/first")\ndef first(it=Depends(dep)): ...\n', 'unread'],
    ['of a session', 'from sqlalchemy.orm import sessionmaker\nmake = sessionmaker()\ndef dep():\n    session = make()\n    try:\n        yield session\n    finally:\n        session.close()\n', 'open'],
    ['of what a session gave', 'from sqlalchemy.orm import Session\ndef dep(session: Session = Depends(Session)):\n    session.get(1, 2).check()\n', 'unread'],
    ['handed over to be called', 'def dep(x: str = "a"):\n    list(map(refuse, [x]))\ndef refuse(x):\n    raise HTTPException(401)\n', 'unread'],
    ['on the way into a with', 'class Only:\n    def __enter__(self):\n        raise HTTPException(401)\n    def __exit__(self, *all): ...\ndef dep():\n    with Only():\n        pass\n', 'maybe'],
  ]);

  it.each<[string, string, Front]>([
    ['one that says 401', '    return Reply(status_code=401)\n', 'unread'],
    ['one that says nothing of it', '    ...\n', 'unread'],
    ['one that says 422', '    return Reply(status_code=422)\n', 'open'],
  ])('and a fault of Python with a handler, %s', (_form, body, front) => {
    const dep = 'def dep(x: str = "a"):\n    if x != "k":\n        raise ConnectionRefusedError("x")\n';
    expect(frontOf(graphOf(`${HEAD}${dep}${APP}@app.exception_handler(ConnectionError)\ndef said(request, error):\n${body}`))).toBe(front);
  });
});

describe('a decorator of a handler', () => {
  const OWN = (test: string): string =>
    `import functools\ndef checked(role=None):\n    def around(run):\n        @functools.wraps(run)\n        async def inner(*args, **kwargs):\n${test}            return await run(*args, **kwargs)\n        return inner\n    return around\n`;
  const REFUSES = OWN('            if role != "admin":\n                raise HTTPException(403)\n');
  it.each<[string, string, string, Front]>([
    ['of Starlette', 'from starlette.authentication import requires\n', '@app.get("/x")\n@requires("authenticated")\n', 'guard'],
    ['of Starlette, with somewhere to go', 'from starlette.authentication import requires\n', '@app.get("/x")\n@requires(["a"], redirect="login")\n', 'guard'],
    ['of Starlette, for no scope', 'from starlette.authentication import requires\n', '@app.get("/x")\n@requires([])\n', 'open'],
    ['of Starlette, for scopes not read', 'from starlette.authentication import requires\nfrom kit import SCOPES\n', '@app.get("/x")\n@requires(SCOPES)\n', 'maybe'],
    ['above the route, which is around nothing', 'from starlette.authentication import requires\n', '@requires("authenticated")\n@app.get("/x")\n', 'open'],
    ['of the service, that refuses', REFUSES, '@app.get("/x")\n@checked("user")\n', 'maybe'],
    ['of the service, that refuses whoever brings nothing', OWN('            if not kwargs["request"].headers.get("Authorization"):\n                raise HTTPException(401)\n').replace('*args, **kwargs):', 'request: Request, *args, **kwargs):').replace('kwargs["request"]', 'request'), '@app.get("/x")\n@checked()\n', 'guard'],
    ['of the service, that refuses once the handler has run', OWN('            await run()\n            raise HTTPException(401)\n'), '@app.get("/x")\n@checked()\n', 'maybe'],
    ['of the service, that refuses nobody', OWN('            print(role)\n'), '@app.get("/x")\n@checked()\n', 'open'],
    ['of the service, that calls what is not read', `from kit import test\n${OWN('            test(role)\n')}`, '@app.get("/x")\n@checked()\n', 'unread'],
    ['that is not read', 'from kit import checked\n', '@app.get("/x")\n@checked\n', 'unread'],
    ['that keeps the answer', 'import functools\n', '@app.get("/x")\n@functools.cache\n', 'open'],
    ['that is another route', '', '@app.get("/x")\n@app.get("/y")\n', 'open'],
  ])('%s', (_form, before, above, front) => expect(frontOf(graphOf(`${HEAD}${before}app = FastAPI()\n${above}async def x(request: Request): ...\n`))).toBe(front));
});

describe('an exception of the service with a status of its own', () => {
  const FAULT = (status: string): string => `class Fault(Exception):\n    status_code = 500\nclass Denied(Fault):\n    status_code = ${status}\ndef dep():\n    raise Denied()\n`;
  const HANDLER = (of: string): string => `@app.exception_handler(${of})\ndef said(request, error):\n    return Reply(status_code=error.status_code)\n`;
  const MADE = 'class Fault(Exception):\n    def __init__(self, text, status_code=500):\n        self.status_code = status_code\nclass Denied(Fault):\n    def __init__(self):\n        super().__init__("no", 401)\ndef dep():\n    raise Denied()\n';
  it.each<[string, string, string, Front]>([
    ['answered by a handler', FAULT('401'), HANDLER('Denied'), 'maybe'],
    ['answered by a handler of what it is built on', FAULT('403'), HANDLER('Fault'), 'maybe'],
    ['answered by a handler of anything', FAULT('403'), HANDLER('Exception'), 'maybe'],
    ['handed on to what it is built on', MADE, HANDLER('Fault'), 'maybe'],
    ['answered by nothing', FAULT('401'), '', 'unread'],
    ['answered by a handler of another', FAULT('401'), HANDLER('KeyError'), 'unread'],
    ['that is no refusal', FAULT('404'), HANDLER('Fault'), 'open'],
  ])('%s', (_form, dep, handler, front) => expect(frontOf(graphOf(`${HEAD}${dep}${APP}${handler}`))).toBe(front));
});

describe('a guard there by a condition', () => {
  const HERE = `${HEAD}from kit import on\ndef dep():\n    raise HTTPException(401)\ndef none(): ...\nrouter = APIRouter()\n@router.get("/x")\ndef x(): ...\napp = FastAPI()\n`;
  const MIDDLEWARE = 'class Auth:\n    def __init__(self, app): ...\n    async def __call__(self, scope, receive, send): ...\n';
  it.each<[string, string, Front]>([
    ['in one of two inclusions', 'if on:\n    app.include_router(router, dependencies=[Depends(dep)])\nelse:\n    app.include_router(router)\n', 'maybe'],
    ['in both', 'if on:\n    app.include_router(router, dependencies=[Depends(dep)])\nelse:\n    app.include_router(router, dependencies=[Depends(dep)])\n', 'guard'],
    ['in none, with one that is not read', 'if on:\n    app.include_router(router, dependencies=[*MORE])\nelse:\n    app.include_router(router)\n', 'unread'],
    ['in the list', 'app.include_router(router, dependencies=[Depends(dep)] if on else [])\n', 'maybe'],
    ['by which one is meant', 'who = dep if on else none\napp.include_router(router, dependencies=[Depends(who)])\n', 'maybe'],
    ['as middleware', `${MIDDLEWARE}app.include_router(router)\nif on:\n    app.add_middleware(Auth)\n`, 'maybe'],
    ['by none', 'app.include_router(router, dependencies=[Depends(dep)])\n', 'guard'],
  ])('%s', (_form, source, front) => expect(frontOf(graphOf(`${HERE}${source}`))).toBe(front));

  it('is said, where it chooses the dependency', () => {
    const { unresolved } = graphOf(`${HERE}who = dep if on else none\napp.include_router(router, dependencies=[Depends(who)])\n`);
    expect(unresolved).toMatchObject([{ reason: 'route-dependency-chosen', level: 'info' }]);
    expect(unresolved[0]?.message).toContain('who is chosen by a condition or given more than once, dep or none');
  });
});

describe('middleware there by a condition', () => {
  it('is one row, with every way in it may be in front of', () => {
    const more = '@app.get("/a")\ndef a(): ...\n@app.get("/b")\ndef b(): ...\nif on:\n    app.add_middleware(Auth)\n    app.add_middleware(Log)\n';
    const { unresolved, nodes } = graphOf(`from fastapi import FastAPI\nfrom kit import Auth, Log, on\napp = FastAPI()\n${more}`);
    expect(unresolved.map(({ reason, symbol, level, sites, meta }) => ({ reason, symbol, level, sites, ways: meta?.['ways'] }))).toEqual(
      ['Auth', 'Log'].map((symbol) => ({ reason: 'route-middleware-conditional', symbol, level: 'info', sites: 1, ways: ['entry:orders:http:GET:/a', 'entry:orders:http:GET:/b'] })),
    );
    expect(nodes.filter(({ type }) => type === 'entry').map(({ meta }) => meta?.['middlewareRead'])).toEqual([false, false]);
  });

  it('is one row where the application is made twice', () => {
    const { unresolved } = graphOf('from fastapi import FastAPI\nfrom kit import Auth, on\ndef made():\n    app = FastAPI()\n    if on:\n        app.add_middleware(Auth)\n    return app\napp = made()\n@app.get("/a")\ndef a(): ...\nother = made()\n@other.get("/b")\ndef b(): ...\n');
    expect(unresolved.map(({ reason, meta }) => ({ reason, ways: meta?.['ways'] }))).toEqual([{ reason: 'route-middleware-conditional', ways: ['entry:orders:http:GET:/a', 'entry:orders:http:GET:/b'] }]);
  });

  it('is none where it is always there', () => {
    expect(graphOf('from fastapi import FastAPI\nfrom kit import Auth\napp = FastAPI()\napp.add_middleware(Auth)\n@app.get("/a")\ndef a(): ...\n').unresolved).toEqual([]);
  });
});

describe('a router nothing includes', () => {
  const LONE = 'from fastapi import APIRouter, FastAPI\nimport kit\nrouter = APIRouter()\n@router.get("/x")\ndef x(): ...\napp = FastAPI()\n';
  const reasonsOf = (source: string): string[] => graphOf(source).unresolved.map(({ reason }) => reason);
  it.each<[string, string, string]>([
    ['is a finding', LONE, 'router-not-included'],
    ['is not known where a call not read has it', `${LONE}kit.install(app, router)\n`, 'router-include-unread'],
    ['is not known where a call not read has it by a name', `${LONE}kit.install(app, router=router)\n`, 'router-include-unread'],
    ['is not known where a call not read has the one around it', `${LONE}outer = APIRouter()\nouter.include_router(router)\nkit.install(outer)\n`, 'router-include-unread'],
  ])('%s', (_form, source, reason) => expect(reasonsOf(source)).toEqual([reason]));
});

describe('an address resting on a setting', () => {
  const SETTINGS = (more = '', name = 'PREFIX: str = "/api"'): string =>
    `from fastapi import FastAPI\nfrom pydantic import Field\nfrom pydantic_settings import BaseSettings\nclass Settings(BaseSettings):\n    ${name}\n${more}settings = Settings()\napp = FastAPI()\n@app.get(settings.PREFIX + "/x")\ndef x(): ...\n`;
  const messageOf = (files: Files): string => graphOf(files).unresolved.find(({ reason }) => reason === 'route-path-dynamic')?.message ?? '';

  it.each<[string, Files, string]>([
    ['with no file', { 'main.py': SETTINGS() }, '"/api", was read.'],
    ['given in an example', { 'main.py': SETTINGS(), '.env.example': 'PREFIX=/v2\n' }, 'was read; its value is "/v2" in .env.example.'],
    ['given in .env, whose values are secret', { 'main.py': SETTINGS(), '.env': 'PREFIX=/v3\n' }, 'was read; it is set in .env, whose values are never read.'],
    ['given in both', { 'main.py': SETTINGS(), '.env': 'PREFIX=/v3\n', '.env.example': 'PREFIX="/v2"\n' }, 'its value is "/v2" in .env.example. It is set in .env, whose values are never read.'],
    ['given the same', { 'main.py': SETTINGS(), '.env.example': 'PREFIX=/api\n' }, '"/api", was read.'],
    ['given by the prefix of the class', { 'main.py': SETTINGS('    model_config = {"env_prefix": "SHOP_"}\n'), '.env.example': 'PREFIX=/no\nSHOP_PREFIX=/v4\n' }, 'its value is "/v4"'],
    ['given by an alias', { 'main.py': SETTINGS('', 'PREFIX: str = Field("/api", alias="ROOT")'), '.env.example': 'ROOT=/v5\n' }, 'its value is "/v5"'],
  ])('%s', (_form, files, said) => {
    const graph = graphOf(files);
    expect(graph.nodes.find(({ type }) => type === 'entry')).toMatchObject({ label: 'GET /api/x' });
    expect(messageOf(files)).toContain(said);
    expect(messageOf(files)).not.toContain('/v3');
  });

  it('is said of each way in under it', () => {
    const [row, ...more] = graphOf(`${SETTINGS()}@app.get(settings.PREFIX + "/y")\ndef y(): ...\n`).unresolved;
    // One setting is one place in the code, however many ways in are under it.
    expect(row).toMatchObject({ sites: 1, meta: { ways: ['entry:orders:http:GET:/api/x', 'entry:orders:http:GET:/api/y'] } });
    expect(more).toEqual([]);
  });
});

/** What `meta.access` says of the first route: each check with why it is only probable, and what was not read. */
const accessSaid = (graph: RepoGraph): { guards: string[]; unread: string[] } => {
  const access = accessOf(graph.nodes.find(({ type }) => type === 'entry'));
  return {
    guards: (access?.guards ?? []).map((guard) => [`${guard.name} by ${guard.via} (${guard.where})`, ...(doubtsOf(guard) ?? [])].join('; ')),
    unread: (access?.unread ?? []).map(unreadSaid),
  };
};

describe('the reasons a check is only probable (P439)', () => {
  const MAY_PASS = 'a 401 or a 403 may come out of it, and a way past that was seen or could not be ruled out';
  const NOT_READ = 'no 401 or 403 was seen in it, and not all of what it runs was read';
  const said = (source: string) => accessSaid(graphOf(`${HEAD}${source}`));
  const LINE = HEAD.split('\n').length;

  it('says nothing beside one that is certain, and nothing at all where nothing stands in front', () => {
    expect(said(`def dep():\n    raise HTTPException(401)\n${APP}`)).toEqual({ guards: ['dep by Depends (route)'], unread: [] });
    expect(accessOf(graphOf(`${HEAD}def dep():\n    return 1\n${APP}`).nodes.find(({ type }) => type === 'entry'))).toBeUndefined();
  });

  it('says that a way past the refusal is there, and where', () => {
    expect(said(`def dep(it=None):\n    if it:\n        raise HTTPException(401)\n${APP}`).guards).toEqual([`dep by Depends (route); ${MAY_PASS} (main.py:${LINE})`]);
  });

  it('says what was not read, and is not listed among the checks', () => {
    expect(said(`from kit import look\ndef dep():\n    return look()\n${APP}`)).toEqual({ guards: [], unread: [`dep at main.py:${LINE + 1}: ${NOT_READ}`] });
  });

  it('names the class where Depends is handed nothing', () => {
    const { unread } = said('from kit import look\nclass Page:\n    def __init__(self):\n        look()\napp = FastAPI()\n@app.get("/x")\ndef x(page: Page = Depends()): ...\n');
    expect(unread).toEqual([`Page at main.py:${LINE + 2}: ${NOT_READ}`]);
  });

  it('says that a condition chooses it, and among what', () => {
    const { guards } = said(`import os\ndef one():\n    raise HTTPException(401)\ndef two():\n    return 1\ndep = one if os.getenv("A") else two\n${APP}`);
    expect(guards).toHaveLength(1);
    expect(guards[0]).toContain('it is chosen by a condition or given more than once: one or two');
  });

  it('says that a list of dependencies was not read', () => {
    const { unread } = said('from kit import checks\napp = FastAPI(dependencies=checks())\n@app.get("/x")\ndef x(): ...\n');
    expect(unread).toEqual([`the dependencies of app at main.py:${LINE + 1}: the list was not read`]);
  });

  it('says that a condition installs a middleware', () => {
    const { guards } = said('import os\nfrom starlette.middleware.gzip import GZipMiddleware\napp = FastAPI()\nif os.getenv("A"):\n    app.add_middleware(GZipMiddleware)\n@app.get("/x")\ndef x(): ...\n');
    expect(guards).toEqual([`GZipMiddleware by app.add_middleware (global); it is installed by a condition (main.py:${LINE + 4})`]);
  });

  it('says a reason wherever it says that not all was read', () => {
    for (const source of [
      `from kit import look\ndef dep():\n    return look()\n${APP}`,
      `from kit import dep\n${APP}`,
      `def dep(): ...\n@app.exception_handler(Exception)\ndef all(a, b): ...\n${APP}`,
      `from kit import wrap\napp = FastAPI()\n@app.get("/x")\n@wrap\ndef x(): ...\n`,
    ]) {
      const graph = graphOf(`${HEAD}${source}`);
      const entry = graph.nodes.find(({ type }) => type === 'entry');
      const { guards, unread } = accessSaid(graph);
      const doubts = unread.length + guards.filter((each) => each.includes('; ')).length;
      expect([source, entry?.meta?.['middlewareRead'], doubts > 0]).toEqual([source, doubts === 0, doubts > 0]);
    }
  });
});
