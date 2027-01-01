/**
 * What is known of other packages where nothing of theirs is read (P436):
 * which of their functions can refuse no request, and what kind of thing a
 * method is called on.
 */
import { amongOf, isPlain, type ClassInfo, type Meaning } from './meaning.js';
import type { Modules } from './modules.js';
import { lastOf } from './survey.js';

const listed = (text: string): readonly string[] => text.split(' ').filter((each) => each !== '');

/** Methods of a text, a number, a list, a dict, a date or a pattern. */
const OF_VALUE: ReadonlySet<string> = new Set(
  listed(
    'get items keys values pop update setdefault copy append extend insert remove clear sort reverse index count add discard union intersection difference ' +
      'split rsplit splitlines strip lstrip rstrip lower upper title capitalize startswith endswith replace join format encode decode find rfind partition ' +
      'rpartition isdigit isalnum isalpha zfill removeprefix removesuffix hex digest hexdigest group groups groupdict match search fullmatch sub findall ' +
      'isoformat timestamp strftime astimezone total_seconds date time now utcnow today fromtimestamp fromisoformat strptime',
  ),
);

/** Methods of a session, a statement, a column and what a query gives back. */
const OF_SQL: ReadonlySet<string> = new Set(
  listed(
    'get get_one query execute exec scalar scalars scalar_one scalar_one_or_none one one_or_none first all unique mappings tuples fetchone fetchall fetchmany ' +
      'partitions add add_all commit rollback flush refresh expunge expunge_all close begin begin_nested connection merge delete returning stream stream_scalars ' +
      'filter filter_by where select_from join outerjoin options order_by group_by having limit offset distinct subquery exists correlate label asc desc in_ not_in ' +
      'notin_ is_ is_not isnot like ilike contains any has cast with_for_update execution_options alias cte between op values on_conflict_do_update on_conflict_do_nothing ' +
      'count update set remove __call__ __enter__ __aenter__ c',
  ),
);

/** What of these gives back a thing of whoever asked, which may be an object of a class here. */
const GIVING: ReadonlySet<string> = new Set(listed('get get_one scalar scalar_one scalar_one_or_none one one_or_none first merge pop'));

const OF_LOG: ReadonlySet<string> = new Set(listed('debug info warning warn error exception critical log success trace bind opt contextualize isEnabledFor getChild'));
const OF_REQUEST: ReadonlySet<string> = new Set([...OF_VALUE, ...listed('headers cookies query_params path_params url client method json body form getlist multi_items scheme netloc path hostname host port base_url set_cookie delete_cookie')]);
const OF_PASSWORD: ReadonlySet<string> = new Set(listed('verify hash encrypt identify needs_update verify_and_update recommended'));
const OF_LOCK: ReadonlySet<string> = new Set(listed('acquire release set clear wait locked __enter__ __aenter__'));
const NONE: ReadonlySet<string> = new Set();

/**
 * Functions and classes that are known to refuse no request, each by its whole
 * path, with what may be asked of what it gives back. A package is never on
 * this list as a whole: the one that is not here may be the one that checks
 * who asks.
 */
const QUIET: ReadonlyMap<string, ReadonlySet<string>> = new Map(
  (
    [
      [
        'json.loads json.dumps time.time time.time_ns time.monotonic time.perf_counter uuid.UUID uuid.uuid1 uuid.uuid4 uuid.uuid5 os.getenv os.environ os.path.join os.path.exists ' +
          'os.path.basename os.path.dirname base64.b64decode base64.b64encode base64.urlsafe_b64decode base64.urlsafe_b64encode hashlib.md5 hashlib.sha1 hashlib.sha256 hashlib.sha512 ' +
          'hmac.new hmac.digest hmac.compare_digest secrets.compare_digest secrets.token_hex secrets.token_urlsafe secrets.token_bytes re.compile re.match re.search re.fullmatch ' +
          're.sub re.split re.findall urllib.parse.urlparse urllib.parse.urlsplit urllib.parse.quote urllib.parse.unquote urllib.parse.urlencode urllib.parse.parse_qs copy.copy copy.deepcopy ' +
          'datetime.datetime datetime.date datetime.time datetime.timedelta datetime.timezone zoneinfo.ZoneInfo decimal.Decimal ipaddress.ip_address ipaddress.ip_network math.ceil math.floor ' +
          'random.random random.randint random.choice dataclasses.asdict dataclasses.replace inspect.isawaitable inspect.iscoroutinefunction asyncio.sleep time.sleep functools.partial typing.cast ' +
          'collections.defaultdict collections.OrderedDict collections.Counter collections.deque ' +
          'jwt.decode jwt.encode jwt.get_unverified_header jose.jwt.decode jose.jwt.encode jose.jwt.get_unverified_header jose.jwt.get_unverified_claims bcrypt.checkpw bcrypt.hashpw bcrypt.gensalt ' +
          'fastapi.encoders.jsonable_encoder fastapi.security.utils.get_authorization_scheme_param pydantic.TypeAdapter pydantic.Field',
        OF_VALUE,
      ],
      [
        'sqlalchemy.orm.Session sqlalchemy.orm.session.Session sqlalchemy.orm.sessionmaker sqlalchemy.orm.scoped_session sqlalchemy.ext.asyncio.AsyncSession sqlalchemy.ext.asyncio.session.AsyncSession ' +
          'sqlalchemy.ext.asyncio.async_sessionmaker sqlalchemy.ext.asyncio.async_scoped_session sqlalchemy.ext.asyncio.AsyncConnection sqlalchemy.engine.Connection sqlmodel.Session ' +
          'sqlmodel.ext.asyncio.session.AsyncSession sqlalchemy.select sqlalchemy.insert sqlalchemy.update sqlalchemy.delete sqlalchemy.text sqlalchemy.and_ sqlalchemy.or_ sqlalchemy.not_ ' +
          'sqlalchemy.exists sqlalchemy.case sqlalchemy.literal sqlalchemy.desc sqlalchemy.asc sqlalchemy.cast sqlalchemy.union sqlalchemy.union_all sqlalchemy.future.select sqlalchemy.func.count ' +
          'sqlalchemy.func.now sqlalchemy.func.lower sqlalchemy.func.coalesce sqlalchemy.func.max sqlalchemy.func.min sqlalchemy.func.sum sqlalchemy.Column sqlalchemy.orm.mapped_column ' +
          'sqlalchemy.orm.relationship sqlalchemy.orm.selectinload sqlalchemy.orm.joinedload sqlalchemy.orm.load_only sqlalchemy.orm.contains_eager sqlalchemy.orm.aliased ' +
          'sqlmodel.select sqlmodel.col sqlmodel.and_ sqlmodel.or_ sqlmodel.delete sqlmodel.update sqlmodel.func.count sqlmodel.func.lower sqlmodel.Field sqlmodel.Relationship',
        OF_SQL,
      ],
      ['logging.getLogger loguru.logger structlog.get_logger structlog.stdlib.get_logger logging', OF_LOG],
      ['fastapi.Request fastapi.requests.Request starlette.requests.Request fastapi.requests.HTTPConnection starlette.requests.HTTPConnection fastapi.Response', OF_REQUEST],
      ['passlib.context.CryptContext pwdlib.PasswordHash', OF_PASSWORD],
      ['asyncio.Lock asyncio.Semaphore asyncio.Event asyncio.timeout threading.Lock threading.RLock', OF_LOCK],
      [
        // What these are handed is noted by itself.
        'fastapi.concurrency.run_in_threadpool starlette.concurrency.run_in_threadpool asyncio.to_thread anyio.to_thread.run_sync asyncio.gather asyncio.wait_for asyncio.shield asyncio.create_task ' +
          'contextlib.suppress fastapi.HTTPException fastapi.exceptions.HTTPException starlette.exceptions.HTTPException fastapi.WebSocketException fastapi.exceptions.WebSocketException ' +
          'starlette.exceptions.WebSocketException fastapi.exceptions.RequestValidationError fastapi.security.SecurityScopes fastapi.security.HTTPAuthorizationCredentials ' +
          'fastapi.security.HTTPBasicCredentials fastapi.security.OAuth2PasswordRequestForm fastapi.security.OAuth2PasswordRequestFormStrict fastapi.responses.Response fastapi.responses.JSONResponse fastapi.responses.RedirectResponse fastapi.responses.HTMLResponse ' +
          'fastapi.responses.PlainTextResponse starlette.responses.Response starlette.responses.JSONResponse starlette.responses.RedirectResponse',
        NONE,
      ],
    ] as const
  ).flatMap(([paths, methods]) => listed(paths).map((path) => [path, methods] as const)),
);

/** Classes to build on that put nothing in front of a request. */
const BASES: ReadonlySet<string> = new Set(
  listed(
    'abc.ABC typing.Generic typing.Protocol typing.NamedTuple typing.TypedDict typing_extensions.TypedDict typing_extensions.Protocol enum.Enum enum.IntEnum enum.StrEnum enum.Flag ' +
      'pydantic.BaseModel pydantic_settings.BaseSettings pydantic.BaseSettings pydantic.v1.BaseModel pydantic.v1.BaseSettings sqlalchemy.orm.DeclarativeBase sqlalchemy.ext.asyncio.AsyncAttrs sqlmodel.SQLModel ' +
      'fastapi.HTTPException fastapi.exceptions.HTTPException starlette.exceptions.HTTPException fastapi.WebSocketException fastapi.exceptions.WebSocketException starlette.exceptions.WebSocketException',
  ),
);

/** Decorators that hand back what they are put on, or what runs it as it is. */
const PLAIN_WRAPPERS: ReadonlySet<string> = new Set(
  listed('functools.lru_cache functools.cache functools.cached_property functools.wraps contextlib.contextmanager contextlib.asynccontextmanager typing.overload typing_extensions.deprecated warnings.deprecated'),
);

/** The same, of a class. */
const PLAIN_OF_CLASS: ReadonlySet<string> = new Set(['dataclass', 'final', 'total_ordering', 'runtime_checkable', 'unique', 'deprecated']);

/** What an application is handed to, and puts nothing in front of it that could refuse. */
const WATCHES: ReadonlySet<string> = new Set(
  listed(
    'uvicorn.run uvicorn.Config uvicorn.Server mangum.Mangum fastapi.testclient.TestClient starlette.testclient.TestClient fastapi_pagination.add_pagination ' +
      'prometheus_fastapi_instrumentator.Instrumentator.instrument prometheus_fastapi_instrumentator.Instrumentator.expose prometheus_fastapi_instrumentator.Instrumentator.instrument.expose ' +
      'opentelemetry.instrumentation.fastapi.FastAPIInstrumentor.instrument_app logfire.instrument_fastapi sqladmin.Admin',
  ),
);

/**
 * Packages whose things are not objects of a class of the service, however
 * like one the name of a method is: for whether an unread call is worth a row.
 */
const FOREIGN: ReadonlySet<string> = new Set(
  (
    // Python's own.
    'abc argparse array ast asyncio atexit base64 binascii bisect builtins bz2 calendar codecs collections concurrent configparser contextlib ' +
    'contextvars copy csv ctypes dataclasses datetime decimal difflib email enum errno fnmatch fractions functools gc getpass glob gzip hashlib ' +
    'heapq hmac html http importlib inspect io ipaddress itertools json keyword linecache locale logging lzma math mimetypes multiprocessing ' +
    'numbers operator os pathlib pickle platform pprint queue random re resource sched secrets select shelve shlex shutil signal smtplib socket ' +
    'sqlite3 ssl stat statistics string struct subprocess sys tempfile textwrap threading time timeit tokenize traceback types typing unicodedata ' +
    'unittest urllib uuid warnings weakref xml zipfile zlib zoneinfo ' +
    // The framework.
    'fastapi starlette pydantic pydantic_core pydantic_settings pydantic_extra_types annotated_types typing_extensions uvicorn gunicorn hypercorn mangum ' +
    // Data, and what carries it.
    'aio_pika aioboto3 aiobotocore aiocache aiofiles aiohttp aiokafka aiomysql aioredis aiosql aiosqlite alembic anyio arq asyncpg azure bcrypt beanie boto3 ' +
    'botocore bson bs4 cachetools celery certifi chardet click clickhouse_connect confluent_kafka cryptography dateutil diskcache dns dotenv dramatiq ' +
    'elasticsearch email_validator emails fastapi_pagination filelock google greenlet h11 httpcore httpx humanize idna itsdangerous jinja2 jose jsonschema jwt ' +
    'kafka kombu logfire loguru lxml magic markdown markupsafe minio mongoengine motor msgpack multipart mypy_extensions mysql nats networkx numpy odmantic openai ' +
    'opensearchpy opentelemetry orjson packaging pandas passlib peewee pendulum phonenumbers PIL pika pottery prometheus_client psutil psycopg psycopg2 pwdlib ' +
    'pycountry pymongo pymysql pypika pytz qdrant_client redis regex requests rich rq saq sendgrid sentry_sdk simplejson slugify sniffio snowflake sqlalchemy sqlalchemy_utils ' +
    'sqlmodel statsd stripe structlog taskiq tenacity tiktoken toml tomli tortoise tqdm twilio tzdata tzlocal ujson ulid urllib3 validators watchfiles websockets ' +
    'xmltodict yaml yarl zmq zstandard ' +
    // Given an application.
    'asgi_correlation_id prometheus_fastapi_instrumentator sqladmin sse_starlette starlette_exporter'
  ).split(' '),
);

/** Those of them that are Pydantic, are built on it, or hand it on. */
const OF_MODELS: ReadonlySet<string> = new Set('fastapi starlette pydantic pydantic_core pydantic_settings pydantic_extra_types fastapi_pagination sqlmodel beanie odmantic openai'.split(' '));

/** Whether what a package does is known, Python's own among them. */
export const isForeign = (name: string): boolean => FOREIGN.has(name);

/** Whether a package has nothing to do with what the field of a model is (P438). */
export const isApartFromModels = (name: string): boolean => FOREIGN.has(name) && !OF_MODELS.has(name);

/** Known packages that ask another service by an address they are handed. */
const ASKS: ReadonlySet<string> = new Set(['http', 'httpcore', 'urllib', 'urllib3']);

/** Whether a thing of a package is known to be no client of HTTP (P439): `redis.Redis`, a `dict`, a session of a database. */
export const isNoClient = (path: string): boolean => FOREIGN.has(topOf(path)) && !ASKS.has(topOf(path)) && !KEEPS.test(path);

/** Methods of a text, a list, a dict, a query, a session, a log, a file, a reply or a model: what they are called on is data. */
const OF_DATA: ReadonlySet<string> = new Set(
  (
    'get items keys values pop update setdefault copy append extend insert remove clear sort reverse index count add discard union intersection difference ' +
    'split rsplit splitlines strip lstrip rstrip lower upper title capitalize startswith endswith replace join format encode decode find rfind partition ' +
    'rpartition isdigit isalnum isalpha zfill removeprefix removesuffix hex digest hexdigest ' +
    'query filter filter_by where select_from options order_by group_by having limit offset distinct outerjoin subquery exists correlate label asc desc in_ ' +
    'not_in notin_ is_ is_not isnot like ilike contains any has cast scalar scalars scalar_one scalar_one_or_none one one_or_none first all unique mappings ' +
    'tuples fetchone fetchall fetchmany fetchrow fetchval fetch execute stream commit rollback flush refresh expunge close begin begin_nested connection ' +
    'merge delete returning on_conflict_do_update on_conflict_do_nothing with_for_update execution_options alias cte between op ' +
    'model_dump model_dump_json model_validate model_validate_json model_copy dict json parse_obj parse_raw from_orm ' +
    'debug info warning error exception critical log bind isoformat timestamp strftime astimezone total_seconds date time ' +
    'read write readline readlines seek tell text result group groups set'
  ).split(' '),
);

const BUILT_IN: ReadonlySet<string> = new Set(
  (
    'object dict list set frozenset tuple str bytes int float bool type property Exception BaseException ValueError TypeError KeyError RuntimeError LookupError ' +
    'IndexError AttributeError PermissionError OSError IOError ConnectionError TimeoutError NotImplementedError ArithmeticError StopIteration AssertionError UnicodeError'
  ).split(' '),
);

/** What an application or a request keeps for whoever put it there. */
const KEEPS = /^(fastapi|starlette)\.(.*\.)?(state|app|scope)(\.|$)/;

const SECURITY = /^fastapi\.security\.\w+$/;
const DECLARATIVE = /^sqlalchemy\.(orm|ext\.declarative)\.declarative_base$/;

const topOf = (path: string): string => path.split('.')[0] ?? path;

/** Whether what an application is handed to only watches or serves it. */
export const onlyWatches = (path: string): boolean => WATCHES.has(path);

export const isPlainWrapper = (path: string): boolean => PLAIN_WRAPPERS.has(path);

export const isOfData = (method: string): boolean => OF_DATA.has(method);

/** What a method is called on: plain data; a thing of another package that is none of the service; an object of a class here, all of which is read; or anything. */
export type Receiver = 'plain' | 'foreign' | 'ours' | 'unread';

/** Whether a function of a package is known to refuse nobody; `giving` where that rests on what it was asked for not being an object of a class here. */
export type Quiet = 'yes' | 'giving' | 'no';

export class Packages {
  readonly #quiet = new Map<string, boolean>();

  constructor(private readonly modules: Modules) {}

  /** The whole path of a thing of another package: `sqlalchemy.orm.Session.get`, for that of a session. */
  pathOf(meaning: Meaning, steps = 24): string | undefined {
    if (steps === 0) return undefined;
    const found = this.modules.follow(meaning);
    switch (found.kind) {
      case 'import':
        return this.modules.isOutside(found) ? found.path : undefined;
      case 'instance':
        return this.pathOf(found.of, steps - 1);
      case 'method': {
        const on = this.pathOf(found.on, steps - 1);
        return on === undefined ? undefined : `${on}.${found.name}`;
      }
      case 'registration': {
        const on = this.pathOf(found.registration.on, steps - 1);
        return on === undefined ? undefined : `${on}.${found.registration.method}`;
      }
      default:
        return undefined;
    }
  }

  /** Whether a function of a package is on the list. */
  isListed(path: string | undefined): boolean {
    return path !== undefined && this.isQuiet(path) !== 'no';
  }

  /** Whether a call of this is one of a function on the list. */
  isQuiet(path: string): Quiet {
    if (KEEPS.test(path)) return 'no';
    for (let end = path.length; end > 0; end = path.lastIndexOf('.', end - 1)) {
      const methods = QUIET.get(path.slice(0, end));
      if (methods === undefined) continue;
      const asked = path.slice(end + 1).split('.').filter((each) => each !== '');
      if (!asked.every((each) => methods.has(each))) return 'no';
      return methods !== OF_REQUEST && asked.slice(0, -1).some((each) => GIVING.has(each)) ? 'giving' : 'yes';
    }
    return 'no';
  }

  /** Whether everything a class is built on is read, or known to put nothing in front of a request. */
  isQuietClass(info: ClassInfo): boolean {
    const known = this.#quiet.get(info.id);
    if (known !== undefined) return known;
    // One built on itself is built on nothing else that way round.
    this.#quiet.set(info.id, true);
    const isQuiet = this.#hasQuietBases(info);
    this.#quiet.set(info.id, isQuiet);
    return isQuiet;
  }

  #hasQuietBases(info: ClassInfo): boolean {
    const { decorators, keywords } = info.statement;
    // What makes the class, and what is put around it, may put anything in its place.
    if (keywords.some(({ name, value }) => name === undefined || (name === 'metaclass' && lastOf(value) !== 'ABCMeta'))) return false;
    if (!decorators.every((each) => PLAIN_OF_CLASS.has(lastOf(each.kind === 'call' ? each.callee : each)))) return false;
    return info.statement.bases.every((written, i) => {
      const base = this.modules.follow(info.bases[i] ?? { kind: 'unread' });
      if (base.kind === 'class') return this.isQuietClass(base.info);
      if (base.kind === 'import') return BASES.has(base.path) || SECURITY.test(base.path);
      // `Base = declarative_base()`.
      if (base.kind === 'instance') return DECLARATIVE.test(this.pathOf(base) ?? '');
      // `Exception`, `dict`: no import, and Python's own.
      return written.kind === 'name' && BUILT_IN.has(written.id);
    });
  }

  receiver(on: Meaning, steps = 6): Receiver {
    const found = this.modules.follow(on);
    const among = amongOf(found);
    if (steps === 0) return 'unread';
    if (among.length > 1) {
      const all = among.map((each) => this.receiver(each, steps - 1));
      return (['unread', 'ours', 'foreign', 'plain'] as const).find((each) => all.includes(each)) ?? 'unread';
    }
    if (isPlain(found)) return 'plain';
    switch (found.kind) {
      // `request.headers.get("x").strip()`: a `get` that registers nothing.
      case 'registration':
        return this.receiver(found.registration.on, steps - 1);
      case 'method':
        return this.receiver(found.on, steps - 1);
      case 'import':
        return FOREIGN.has(topOf(found.path)) && !KEEPS.test(found.path) ? 'foreign' : 'unread';
      case 'instance':
        return this.receiver(found.of, steps - 1);
      case 'class':
        return this.#isKnown(found.info) ? 'ours' : 'unread';
      case 'super':
        return this.#isKnown(found.of) ? 'ours' : 'unread';
      default:
        return 'unread';
    }
  }

  /** Whether every method of a class is one of the service, or of a package that has none of them. */
  #isKnown(info: ClassInfo, steps = 8): boolean {
    return (
      steps > 0 &&
      info.statement.bases.every((written, i) => {
        const base = this.modules.follow(info.bases[i] ?? { kind: 'unread' });
        if (base.kind === 'class') return this.#isKnown(base.info, steps - 1);
        if (base.kind === 'import') return FOREIGN.has(topOf(base.path));
        return written.kind === 'name' && BUILT_IN.has(written.id);
      })
    );
  }
}
