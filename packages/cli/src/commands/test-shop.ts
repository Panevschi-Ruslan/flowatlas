import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/**
 * Two services where one asks the other through a package it does not have
 * (R265), and its lockfile lists: `billing` posts to `orders`, and leaves out
 * the field the body needs. Each is a git repository of its own.
 */
export const write = (path: string, text: string): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
export const manifest = (name: string, more: object = {}): string => JSON.stringify({ name, version: '1.0.0', ...more });

export interface Shop {
  config: string;
  /** Where the missing package belongs. */
  axios: string;
  /** The file of `billing` that asks. */
  caller: string;
  git: (service: string, ...args: string[]) => void;
  install: (at?: string) => void;
  uninstall: () => void;
}

export const makeShop = (root: string): Shop => {
  const config = join(root, 'flowatlas.config.json');
  const axios = join(root, 'billing/node_modules/@nestjs/axios');
  const caller = join(root, 'billing/src/billing.controller.ts');
  const git = (service: string, ...args: string[]): void => {
    execFileSync('git', ['-c', 'user.email=t@t', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: join(root, service), stdio: 'pipe' });
  };
  write(config, JSON.stringify({ services: ['orders', 'billing'].map((name) => ({ name, repo: `./${name}`, type: 'nestjs' })) }));
  for (const name of ['orders', 'billing']) {
    write(join(root, name, 'package.json'), manifest(name, { dependencies: { '@nestjs/common': '^11', '@nestjs/core': '^11', '@nestjs/axios': '^4' } }));
    write(join(root, name, 'tsconfig.json'), JSON.stringify({ compilerOptions: { experimentalDecorators: true, strict: true, strictPropertyInitialization: false, moduleResolution: 'node' }, include: ['src'] }));
    write(join(root, name, '.gitignore'), 'node_modules\n');
    write(join(root, name, 'src/main.ts'), "import { NestFactory } from '@nestjs/core';\nimport { AppModule } from './app.module';\nvoid NestFactory.create(AppModule).then((app) => app.listen(3000));\n");
  }
  write(join(root, 'orders/src/app.module.ts'), "import { Module } from '@nestjs/common';\nimport { OrdersController } from './orders.controller';\n@Module({ controllers: [OrdersController] })\nexport class AppModule {}\n");
  write(
    join(root, 'orders/src/orders.controller.ts'),
    "import { Body, Controller, Post } from '@nestjs/common';\n\nexport class NewOrder {\n  channel: string;\n}\n\n@Controller('orders')\nexport class OrdersController {\n  @Post()\n  create(@Body() body: NewOrder): string {\n    return body.channel;\n  }\n}\n",
  );
  write(join(root, 'billing/src/app.module.ts'), "import { Module } from '@nestjs/common';\nimport { BillingController } from './billing.controller';\n@Module({ controllers: [BillingController] })\nexport class AppModule {}\n");
  write(
    caller,
    "import { Controller, Post } from '@nestjs/common';\nimport { HttpService } from '@nestjs/axios';\n@Controller('bills')\nexport class BillingController {\n  constructor(private readonly http: HttpService) {}\n\n  @Post()\n  pay() {\n    return this.http.post('http://orders/orders', { total: 1 });\n  }\n}\n",
  );
  write(join(root, 'billing/package-lock.json'), JSON.stringify({ lockfileVersion: 3, packages: { 'node_modules/@nestjs/axios': { version: '4.0.0' } } }));
  // An install is there, and the package is not in it.
  write(join(root, 'billing/node_modules/tslib/package.json'), manifest('tslib'));
  for (const name of ['orders', 'billing']) {
    git(name, 'init', '-q', '-b', 'main');
    git(name, 'add', '-A');
    git(name, 'commit', '-qm', 'base');
  }
  return {
    config,
    axios,
    caller,
    git,
    install: (at = axios) => {
      write(join(at, 'package.json'), manifest('@nestjs/axios', { types: 'index.d.ts' }));
      write(join(at, 'index.d.ts'), 'export declare class HttpService { post(url: string, data?: unknown): unknown; }\n');
    },
    uninstall: () => rmSync(axios, { recursive: true, force: true }),
  };
};
