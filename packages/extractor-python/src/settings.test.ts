import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { RepoGraph } from '@flowatlas/core';
import { extractPythonRepo } from './index.js';

const scratch = mkdtempSync(join(tmpdir(), 'flowatlas-python-settings-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

let made = 0;
const graphOf = (files: Record<string, string>): RepoGraph => {
  made += 1;
  const dir = join(scratch, String(made));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), `${content}\n`);
  }
  return extractPythonRepo({ rootDir: dir, service: 'catalog' }).graph;
};

/** `NAME`, `NAME=default`: what a function `load` reads, and what is computed. */
const readBy = (source: string, more: Record<string, string> = {}): { readonly keys: readonly string[]; readonly rows: number } => {
  const graph = graphOf({ 'main.py': source, ...more });
  const keys = graph.edges
    .filter((each) => each.type === 'reads_config' && each.from.endsWith('main.py:load'))
    .map(({ to }) => graph.nodes.find(({ id }) => id === to))
    .map((node) => `${String(node?.meta?.['key'])}${node?.meta?.['defaultValue'] === undefined ? '' : `=${String(node.meta['defaultValue'])}`}`)
    .sort();
  return { keys, rows: graph.unresolved.filter(({ reason }) => reason === 'dynamic-config-key').length };
};

describe('a variable read by its name', () => {
  it.each<[string, string, readonly string[]]>([
    ['os.environ', 'import os\ndef load():\n    return os.environ["ORDERS_URL"]', ['ORDERS_URL']],
    ['os.environ.get', 'import os\ndef load():\n    return os.environ.get("ORDERS_URL", "http://orders:3000")', ['ORDERS_URL=http://orders:3000']],
    ['os.getenv', 'import os\ndef load():\n    return os.getenv("ORDERS_URL", "http://orders:3000")', ['ORDERS_URL=http://orders:3000']],
    ['a default by its name', 'import os\ndef load():\n    return os.getenv("ORDERS_URL", default="http://orders:3000")', ['ORDERS_URL=http://orders:3000']],
    ['environ by its own name', 'from os import environ\ndef load():\n    return environ["ORDERS_URL"]', ['ORDERS_URL']],
    ['getenv by its own name', 'from os import getenv\ndef load():\n    return getenv("ORDERS_URL")', ['ORDERS_URL']],
    ['under another name', 'from os import getenv as env\ndef load():\n    return env("ORDERS_URL")', ['ORDERS_URL']],
    ['a name kept in a constant', 'import os\nNAME = "ORDERS_URL"\ndef load():\n    return os.environ[NAME]', ['ORDERS_URL']],
    ['one where another is not set', 'import os\ndef load():\n    return os.getenv("ORDERS_URL", os.getenv("SHOP_URL", "http://shop"))', ['ORDERS_URL=http://shop', 'SHOP_URL=http://shop']],
    // https://www.starlette.io/config/: the environment, then the file, then `default`; `env_prefix` in front of the name.
    ['starlette', 'from starlette.config import Config\nconfig = Config(".env")\ndef load():\n    return config("ORDERS_URL", cast=str, default="http://orders:3000")', ['ORDERS_URL=http://orders:3000']],
    ['starlette with a prefix', 'from starlette.config import Config\nconfig = Config(env_prefix="SHOP_")\ndef load():\n    return config("ORDERS_URL")', ['SHOP_ORDERS_URL']],
    // https://pypi.org/project/python-decouple/: the environment, then a file, then `default`.
    ['decouple', 'from decouple import config\ndef load():\n    return config("ORDERS_URL", default="http://orders:3000")', ['ORDERS_URL=http://orders:3000']],
  ])('%s', (_, source, keys) => {
    expect(readBy(source)).toEqual({ keys, rows: 0 });
  });

  it('is a row where the name is computed', () => {
    expect(readBy('import os\ndef load(name):\n    return os.environ[f"{name}_URL"]')).toEqual({ keys: [], rows: 1 });
  });

  it('is not read where it is given a value', () => {
    expect(readBy('import os\ndef load():\n    os.environ["ORDERS_URL"] = "x"')).toEqual({ keys: [], rows: 0 });
  });

  it('leaves alone a get and an environ that are something else', () => {
    expect(readBy('environ = {"A": 1}\ndef load(cache):\n    cache.get("ORDERS_URL")\n    return environ["A"]')).toEqual({ keys: [], rows: 0 });
  });

  it('keeps no default of a secret', () => {
    expect(readBy('import os\ndef load():\n    return os.getenv("ORDERS_API_KEY", "s3cr3t")').keys).toEqual(['ORDERS_API_KEY']);
  });

  it('notes one read as the module is imported, with nothing to draw it from', () => {
    const graph = graphOf({ 'main.py': 'import os\nURL = os.environ["ORDERS_URL"]' });
    const [node] = graph.nodes.filter(({ type }) => type === 'config_key');
    expect(node?.meta).toMatchObject({ key: 'ORDERS_URL', moduleLevel: true });
    expect(graph.edges.filter(({ type }) => type === 'reads_config')).toEqual([]);
  });
});

/**
 * https://pydantic.dev/docs/validation/latest/concepts/pydantic_settings/:
 * the name of the field, behind `env_prefix`, in any case; an alias in place
 * of both; the first of `AliasChoices` that is found; a model inside behind
 * the delimiter.
 */
describe('a class of settings', () => {
  const settings = (body: string, use = 'settings.orders_url'): string =>
    `from pydantic import AliasChoices, BaseModel, Field\nfrom pydantic_settings import BaseSettings, SettingsConfigDict\n${body}\nsettings = Settings()\ndef load():\n    return ${use}`;

  it.each<[string, string, readonly string[]]>([
    ['the name of the field', settings('class Settings(BaseSettings):\n    orders_url: str'), ['ORDERS_URL']],
    ['a default', settings('class Settings(BaseSettings):\n    orders_url: str = "http://orders:3000"'), ['ORDERS_URL=http://orders:3000']],
    ['a default in Field', settings('class Settings(BaseSettings):\n    orders_url: str = Field(default="http://orders:3000")'), ['ORDERS_URL=http://orders:3000']],
    ['required by Field', settings('class Settings(BaseSettings):\n    orders_url: str = Field(...)'), ['ORDERS_URL']],
    ['a prefix', settings('class Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix="shop_")\n    orders_url: str'), ['SHOP_ORDERS_URL']],
    ['a prefix in a dict', settings('class Settings(BaseSettings):\n    model_config = {"env_prefix": "shop_"}\n    orders_url: str'), ['SHOP_ORDERS_URL']],
    ['a prefix of the base', settings('class Base(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix="SHOP_")\nclass Settings(Base):\n    orders_url: str'), ['SHOP_ORDERS_URL']],
    ['an alias, prefix aside', settings('class Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix="SHOP_")\n    orders_url: str = Field(validation_alias="orders_base")'), ['ORDERS_BASE']],
    ['the older alias', settings('class Settings(BaseSettings):\n    orders_url: str = Field(alias="ORDERS_BASE")'), ['ORDERS_BASE']],
    ['the first of several', settings('class Settings(BaseSettings):\n    orders_url: str = Field(validation_alias=AliasChoices("ORDERS_BASE", "SHOP_URL"))'), ['ORDERS_BASE', 'SHOP_URL']],
    ['case that matters', settings('class Settings(BaseSettings):\n    model_config = SettingsConfigDict(case_sensitive=True)\n    orders_url: str'), ['orders_url']],
    ['a model inside', settings('class Orders(BaseModel):\n    url: str = "http://orders:3000"\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_nested_delimiter="__")\n    orders: Orders', 'settings.orders.url'), ['ORDERS__URL=http://orders:3000']],
    ['a model inside, given as an object', settings('class Orders(BaseModel):\n    url: str = "http://orders:3000"\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_nested_delimiter="__")\n    orders: Orders = Orders(url="http://billing:3001")', 'settings.orders.url'), ['ORDERS__URL=http://billing:3001']],
    ['a model inside, given as an object that says nothing of it', settings('class Orders(BaseModel):\n    url: str = "http://orders:3000"\n    name: str = "o"\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_nested_delimiter="__")\n    orders: Orders = Orders(name="b")', 'settings.orders.url'), ['ORDERS__URL=http://orders:3000']],
    ['a model inside, given by its class', settings('class Orders(BaseModel):\n    url: str = "http://orders:3000"\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_nested_delimiter="__")\n    orders: Orders = Field(default_factory=Orders)', 'settings.orders.url'), ['ORDERS__URL=http://orders:3000']],
    ['a model inside, given by something else', settings('def make():\n    return Orders(url="http://billing:3001")\nclass Orders(BaseModel):\n    url: str = "http://orders:3000"\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_nested_delimiter="__")\n    orders: Orders = Field(default_factory=make)', 'settings.orders.url'), ['ORDERS__URL']],
    ['an alias inside a model inside', settings('class Orders(BaseModel):\n    url: str = Field(alias="base")\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix="SHOP_", env_nested_delimiter="__")\n    orders: Orders', 'settings.orders.url'), ['SHOP_ORDERS__BASE']],
    ['a model inside a model, split as often as that takes', settings('class Remote(BaseModel):\n    url: str\nclass Orders(BaseModel):\n    remote: Remote\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_nested_delimiter="_", env_nested_max_split=2)\n    orders: Orders', 'settings.orders.remote.url'), ['ORDERS_REMOTE_URL']],
    ['a model inside a model, split once', settings('class Remote(BaseModel):\n    url: str\nclass Orders(BaseModel):\n    remote: Remote\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_nested_delimiter="_", env_nested_max_split=1)\n    orders: Orders', 'settings.orders.remote'), ['ORDERS_REMOTE']],
    ['a prefix in front of an alias too', settings('class Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix="SHOP_", env_prefix_target="all")\n    orders_url: str = Field(alias="ORDERS_BASE")'), ['SHOP_ORDERS_BASE']],
    ['a prefix in front of aliases alone', settings('class Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix="SHOP_", env_prefix_target="alias")\n    orders_url: str'), ['ORDERS_URL']],
    ['a lambda that makes its alias', settings('class Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix="SHOP_", alias_generator=lambda name: "x_" + name)\n    orders_url: str'), ['X_ORDERS_URL']],
    ['a function that makes its alias', settings('def named(name: str) -> str:\n    """The name outside."""\n    return f"x_{name.replace(\'_url\', \'\')}"\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(alias_generator=named)\n    orders_url: str'), ['X_ORDERS']],
    ['a maker of aliases that comes with pydantic', settings('from pydantic.alias_generators import to_camel\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(alias_generator=to_camel)\n    orders_url: str'), ['ORDERSURL']],
    ['a pair of makers', settings('from pydantic import AliasGenerator\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(alias_generator=AliasGenerator(validation_alias=lambda name: "x_" + name, serialization_alias=str.upper))\n    orders_url: str'), ['X_ORDERS_URL']],
    ['an alias of its own before one that is made', settings('class Settings(BaseSettings):\n    model_config = SettingsConfigDict(alias_generator=lambda name: "x_" + name)\n    orders_url: str = Field(alias="ORDERS_BASE")'), ['ORDERS_BASE']],
    ['an alias that gives way to one that is made', settings('class Settings(BaseSettings):\n    model_config = SettingsConfigDict(alias_generator=lambda name: "x_" + name)\n    orders_url: str = Field(alias="ORDERS_BASE", alias_priority=1)'), ['X_ORDERS_URL']],
    ['an alias that does not give way', settings('class Settings(BaseSettings):\n    model_config = SettingsConfigDict(alias_generator=lambda name: "x_" + name)\n    orders_url: str = Field(alias="ORDERS_BASE", alias_priority=2)'), ['ORDERS_BASE']],
    ['an alias with nothing to give way to', settings('class Settings(BaseSettings):\n    orders_url: str = Field(alias="ORDERS_BASE", alias_priority=1)'), ['ORDERS_BASE']],
    ['a maker of names for what goes out alone', settings('from pydantic import AliasGenerator\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix="SHOP_", alias_generator=AliasGenerator(serialization_alias=str.upper))\n    orders_url: str'), ['SHOP_ORDERS_URL']],
    ['a maker of both, by its place', settings('from pydantic import AliasGenerator\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix="SHOP_", alias_generator=AliasGenerator(lambda name: "x_" + name))\n    orders_url: str'), ['X_ORDERS_URL']],
    ['a prefix one of two classes it is built on says', settings('class Base(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix="SHOP_")\nclass Other(BaseSettings):\n    pass\nclass Settings(Base, Other):\n    orders_url: str'), ['SHOP_ORDERS_URL']],
    ['one of an enumeration', settings('from enum import Enum\nclass Stage(str, Enum):\n    dev = "dev"\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_nested_delimiter="__")\n    stage: Stage = Stage.dev', 'settings.stage'), ['STAGE']],
    ['a model held whole', settings('class Orders(BaseModel):\n    url: str\nclass Settings(BaseSettings):\n    orders: Orders', 'settings.orders'), ['ORDERS']],
    ['a property over two of them', settings('class Settings(BaseSettings):\n    host: str\n    @property\n    def orders_url(self):\n        return self.host'), []],
  ])('%s', (_, source, keys) => {
    expect(readBy(source)).toEqual({ keys, rows: 0 });
  });

  it('reads the field of a property where the property reads it', () => {
    const graph = graphOf({ 'main.py': settings('class Settings(BaseSettings):\n    host: str\n    @property\n    def orders_url(self):\n        return self.host') });
    expect(graph.edges.filter(({ type }) => type === 'reads_config').map(({ from, to }) => [from.split(':').at(-1), to.split('#').at(-1)])).toEqual([['Settings.orders_url', 'HOST']]);
  });

  it('takes the first version by its own rules', () => {
    const first = (body: string): string => `from pydantic import BaseSettings, Field\nclass Settings(BaseSettings):\n${body}\nsettings = Settings()\ndef load():\n    return settings.orders_url`;
    expect(readBy(first('    orders_url: str = Field("http://orders:3000", env="ORDERS_BASE")')).keys).toEqual(['ORDERS_BASE=http://orders:3000']);
    expect(readBy(first('    orders_url: str\n    class Config:\n        env_prefix = "shop_"')).keys).toEqual(['SHOP_ORDERS_URL']);
    // https://pydantic.dev/docs/validation/1.10/concepts/settings/: aliases are "ignored when building the environment variable name", `env` and `Config.fields` are not.
    expect(readBy(first('    orders_url: str\n    class Config:\n        env_prefix = "shop_"\n        fields = {"orders_url": {"env": ["ORDERS_BASE", "SHOP_URL"]}}')).keys).toEqual(['ORDERS_BASE', 'SHOP_URL']);
    expect(readBy(first('    orders_url: str = Field(alias="ordersUrl")')).keys).toEqual(['ORDERS_URL']);
  });

  it('is what it is made with, where that is said', () => {
    expect(readBy('from pydantic_settings import BaseSettings\nclass Settings(BaseSettings):\n    orders_url: str\nsettings = Settings(orders_url="http://orders:3000")\ndef load():\n    return settings.orders_url')).toEqual({ keys: [], rows: 0 });
  });

  it.each<[string, string]>([
    ['a maker of aliases that is not one line', 'def named(name):\n    if name == "a":\n        return "b"\n    return name\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(alias_generator=named)\n    orders_url: str'],
    ['a maker of aliases of another package', 'from othernames import shout\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(alias_generator=shout)\n    orders_url: str'],
    ['two prefixes of two classes it is built on', 'class Base(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix="SHOP_")\nclass Other(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix="STORE_")\nclass Settings(Base, Other):\n    orders_url: str'],
    ['an alias whose priority is computed', 'import sys\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(alias_generator=lambda name: "x_" + name)\n    orders_url: str = Field(alias="ORDERS_BASE", alias_priority=len(sys.argv))'],
    ['a place for the prefix that is computed', 'import sys\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix="SHOP_", env_prefix_target=sys.argv[1])\n    orders_url: str'],
  ])('is a row where it has %s', (_, body) => {
    expect(readBy(settings(body))).toEqual({ keys: [], rows: 1 });
  });

  it('is a row where the prefix is computed', () => {
    expect(readBy(settings('import sys\nclass Settings(BaseSettings):\n    model_config = SettingsConfigDict(env_prefix=sys.argv[1])\n    orders_url: str'))).toEqual({ keys: [], rows: 1 });
  });

  const SETTINGS = 'from functools import lru_cache\nfrom pydantic_settings import BaseSettings\nclass Settings(BaseSettings):\n    orders_url: str\n@lru_cache\ndef get_settings():\n    return Settings()\ndef plain():\n    return Settings()\nsettings = Settings()';
  it.each<[string, string]>([
    ['an import', 'from config import settings\ndef load():\n    return settings.orders_url'],
    ['the module', 'import config\ndef load():\n    return config.settings.orders_url'],
    ['a function that keeps it', 'from config import get_settings\ndef load():\n    return get_settings().orders_url'],
    ['a function that does not', 'from config import plain\ndef load():\n    settings = plain()\n    return settings.orders_url'],
    ['a dependency', 'from fastapi import Depends\nfrom config import get_settings\ndef load(settings=Depends(get_settings)):\n    return settings.orders_url'],
    ['a dependency in the annotation', 'from typing import Annotated\nfrom fastapi import Depends\nfrom config import Settings, get_settings\ndef load(settings: Annotated[Settings, Depends(get_settings)]):\n    return settings.orders_url'],
    ['an annotation alone', 'from config import Settings\ndef load(settings: Settings):\n    return settings.orders_url'],
  ])('is followed through %s', (_, source) => {
    expect(readBy(source, { 'config.py': SETTINGS })).toEqual({ keys: ['ORDERS_URL'], rows: 0 });
  });
});
