import { Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { readSharedPlacement } from './placement.js';

const WORKSPACE = '/workspace';

const projectOf = (files: Record<string, string>): Project => {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { experimentalDecorators: true } });
  for (const [path, text] of Object.entries(files)) project.createSourceFile(`${WORKSPACE}/${path}`, text);
  return project;
};

/** The placement as one application of the workspace reads it. */
const placementIn = (app: string, files: Record<string, string>) =>
  readSharedPlacement({ project: projectOf(files), rootDir: `${WORKSPACE}/apps/${app}` });

/** The line a text is first written on in a file of the library, 1-based. */
const lineIn = (text: string, needle: string): number => text.slice(0, text.indexOf(needle)).split('\n').length;

const CONSUMER = `
import { Controller, Injectable } from '@nestjs/common';
import { EventPattern } from '@nestjs/microservices';

@Controller()
export class RestockConsumer {
  @EventPattern('stock.low')
  onLow(): void {}

  static helper(): void {}
}

export class PlainHelper {
  run(): void {}
}
`;

const CATALOG_MODULE = `
import { DynamicModule, Module } from '@nestjs/common';
import { RestockConsumer } from './restock.consumer';
import { CatalogService } from './catalog.service';

@Module({})
export class CatalogModule {
  static register(options: { role: 'storefront' | 'warehouse' }): DynamicModule {
    const consumes = options.role === 'warehouse';
    return {
      module: CatalogModule,
      controllers: consumes ? [RestockConsumer] : [],
      providers: [CatalogService],
    };
  }
}
`;

const SERVICE = `
import { Injectable } from '@nestjs/common';
@Injectable()
export class CatalogService {}
`;

const library = {
  'libs/catalog/restock.consumer.ts': CONSUMER,
  'libs/catalog/catalog.module.ts': CATALOG_MODULE,
  'libs/catalog/catalog.service.ts': SERVICE,
};

const appImporting = (app: string, imports: string, extra = ''): Record<string, string> => ({
  [`apps/${app}/main.ts`]: `
    import { NestFactory } from '@nestjs/core';
    import { AppModule } from './app.module';
    async function bootstrap() { await NestFactory.create(AppModule); }
  `,
  [`apps/${app}/app.module.ts`]: `
    import { Module } from '@nestjs/common';
    import { CatalogModule } from '../../libs/catalog/catalog.module';
    ${extra}
    @Module({ imports: [${imports}] })
    export class AppModule {}
  `,
});

const CONSUMER_FILE = '../../libs/catalog/restock.consumer.ts';
const HANDLER_LINE = lineIn(CONSUMER, 'onLow');

describe('which ways in of shared code an application runs (R190)', () => {
  it('runs a handler where a configuring call registers it, and not where the same call leaves it out', () => {
    const warehouse = placementIn('warehouse', { ...library, ...appImporting('warehouse', `CatalogModule.register({ role: 'warehouse' })`) });
    const storefront = placementIn('storefront', { ...library, ...appImporting('storefront', `CatalogModule.register({ role: 'storefront' })`) });
    expect(warehouse?.judge(CONSUMER_FILE, HANDLER_LINE, 'handler')).toBe('run');
    expect(storefront?.judge(CONSUMER_FILE, HANDLER_LINE, 'handler')).toBe('not-run');
    expect(storefront?.unreadAt()).toBeUndefined();
  });

  it('takes both branches of a condition nothing decides', () => {
    const placement = placementIn('any', {
      ...library,
      ...appImporting('any', `CatalogModule.register({ role: process.env.ROLE as 'warehouse' })`),
    });
    expect(placement?.judge(CONSUMER_FILE, HANDLER_LINE, 'handler')).toBe('run');
  });

  it('reads a root a standalone application context is created from, through what its configuring method returns in any branch', () => {
    const placement = placementIn('worker', {
      ...library,
      'apps/worker/main.ts': `
        import { NestFactory } from '@nestjs/core';
        import { WorkerModule } from './worker.module';
        async function bootstrap() { await NestFactory.createApplicationContext(WorkerModule.forRoot()); }
      `,
      'apps/worker/worker.module.ts': `
        import { DynamicModule, Module } from '@nestjs/common';
        import { CatalogModule } from '../../libs/catalog/catalog.module';
        const role = (): string => process.env.ROLE ?? 'jobs';
        @Module({})
        export class WorkerModule {
          static forRoot(): DynamicModule {
            const base = [CatalogModule.register({ role: 'storefront' })];
            if (role() === 'jobs') {
              return { module: WorkerModule, imports: [...base, CatalogModule.register({ role: 'warehouse' })] };
            }
            return { module: WorkerModule, imports: base };
          }
        }
      `,
    });
    expect(placement?.judge(CONSUMER_FILE, HANDLER_LINE, 'handler')).toBe('run');
  });

  it('follows what is pushed onto a list a configuring method returns', () => {
    const placement = placementIn('jobs', {
      ...library,
      'libs/catalog/jobs.module.ts': `
        import { DynamicModule, Module } from '@nestjs/common';
        import { RestockConsumer } from './restock.consumer';
        @Module({})
        export class JobsModule {
          static forRoot(): DynamicModule {
            const controllers = [];
            if (process.env.CONSUME === 'true') controllers.push(RestockConsumer);
            return { module: JobsModule, controllers };
          }
        }
      `,
      ...appImporting('jobs', 'JobsModule.forRoot()', `import { JobsModule } from '../../libs/catalog/jobs.module';`),
    });
    expect(placement?.judge(CONSUMER_FILE, HANDLER_LINE, 'handler')).toBe('run');
  });

  it('follows a list of providers a file exports as its default', () => {
    const placement = placementIn('jobs', {
      ...library,
      'libs/catalog/providers.ts': `
        import { RestockConsumer } from './restock.consumer';
        export default [RestockConsumer];
      `,
      'libs/catalog/jobs.module.ts': `
        import { Module } from '@nestjs/common';
        import providers from './providers';
        @Module({ providers: [...providers] })
        export class JobsModule {}
      `,
      ...appImporting('jobs', 'JobsModule', `import { JobsModule } from '../../libs/catalog/jobs.module';`),
    });
    expect(placement?.judge(CONSUMER_FILE, HANDLER_LINE, 'handler')).toBe('run');
  });

  it('reads the modules an installed module is configured to import', () => {
    const placement = placementIn('jobs', {
      ...library,
      'libs/catalog/jobs.module.ts': `
        import { Module } from '@nestjs/common';
        import { RestockConsumer } from './restock.consumer';
        @Module({ controllers: [RestockConsumer] })
        export class JobsModule {}
      `,
      ...appImporting(
        'jobs',
        `TokensModule.registerAsync({ imports: [JobsModule], useFactory: () => ({}) })`,
        `import { TokensModule } from '@nestjs/jwt';\nimport { JobsModule } from '../../libs/catalog/jobs.module';`,
      ),
    });
    expect(placement?.judge(CONSUMER_FILE, HANDLER_LINE, 'handler')).toBe('run');
    expect(placement?.unreadAt()).toBeUndefined();
  });

  it('places a handler a base class declares where a subclass of it is registered', () => {
    const placement = placementIn('jobs', {
      ...library,
      'libs/catalog/nightly.consumer.ts': `
        import { Injectable } from '@nestjs/common';
        import { RestockConsumer } from './restock.consumer';
        @Injectable()
        export class NightlyRestock extends RestockConsumer {}
      `,
      'apps/jobs/main.ts': appImporting('jobs', '')['apps/jobs/main.ts'] as string,
      'apps/jobs/app.module.ts': `
        import { Module } from '@nestjs/common';
        import { NightlyRestock } from '../../libs/catalog/nightly.consumer';
        @Module({ providers: [{ provide: 'RESTOCK', useClass: NightlyRestock }] })
        export class AppModule {}
      `,
    });
    expect(placement?.judge(CONSUMER_FILE, HANDLER_LINE, 'handler')).toBe('run');
  });

  it('keeps what nothing was seen to register where a root module is not read, and says where', () => {
    const placement = placementIn('reports', {
      ...library,
      'apps/reports/main.ts': `
        import { NestFactory } from '@nestjs/core';
        const roots = {};
        async function bootstrap() { await NestFactory.create(roots[process.env.MODE]); }
      `,
    });
    expect(placement?.judge(CONSUMER_FILE, HANDLER_LINE, 'handler')).toBe('unread');
    expect(placement?.unreadAt()).toMatchObject({ file: 'main.ts', line: 4 });
  });

  it('keeps what nothing was seen to register where a part of a tree is not read, and still runs what was seen', () => {
    const files = {
      ...library,
      'libs/catalog/other.consumer.ts': `
        import { Controller } from '@nestjs/common';
        import { EventPattern } from '@nestjs/microservices';
        @Controller()
        export class OtherConsumer {
          @EventPattern('other')
          onOther(): void {}
        }
      `,
      ...appImporting('jobs', `CatalogModule.register({ role: 'warehouse' }), modules[process.env.EXTRA]`, 'const modules = {};'),
    };
    const placement = placementIn('jobs', files);
    expect(placement?.judge(CONSUMER_FILE, HANDLER_LINE, 'handler')).toBe('run');
    expect(placement?.judge('../../libs/catalog/other.consumer.ts', 6, 'handler')).toBe('unread');
    expect(placement?.unreadAt()?.text).toContain('modules[process.env.EXTRA]');
  });

  it('keeps what nothing was seen to register where the service loads a module lazily, and names the load', () => {
    const files = {
      ...library,
      ...appImporting('storefront', `CatalogModule.register({ role: 'storefront' })`),
      'apps/storefront/plugins.ts': `
        import { Injectable } from '@nestjs/common';
        import { LazyModuleLoader } from '@nestjs/core';
        @Injectable()
        export class Plugins {
          constructor(private readonly loader: LazyModuleLoader) {}
          async open(path: string) {
            const { PluginModule } = await import(path);
            return this.loader.load(() => PluginModule);
          }
        }
      `,
    };
    const placement = placementIn('storefront', files);
    expect(placement?.judge(CONSUMER_FILE, HANDLER_LINE, 'handler')).toBe('unread');
    expect(placement?.unreadAt()).toMatchObject({ file: 'plugins.ts', line: 9 });
    expect(placement?.unreadAt()?.text).toContain('this.loader.load(');
  });

  it('counts a lazy load written in the shared code the service reads, and a loader only handed on', () => {
    const placement = placementIn('storefront', {
      ...library,
      ...appImporting('storefront', `CatalogModule.register({ role: 'storefront' })`),
      'libs/catalog/plugins.ts': `
        import { LazyModuleLoader } from '@nestjs/core';
        export const openPlugins = (loader: LazyModuleLoader, open: (loader: LazyModuleLoader) => void) => open(loader);
      `,
    });
    expect(placement?.judge(CONSUMER_FILE, HANDLER_LINE, 'handler')).toBe('unread');
    expect(placement?.unreadAt()).toMatchObject({ file: '../../libs/catalog/plugins.ts', line: 3, text: 'LazyModuleLoader' });
  });

  it('judges a publish by the class whose instance makes it, where the container makes that class', () => {
    const NOTIFIER = `
import { Injectable } from '@nestjs/common';
import { Entity } from 'typeorm';

@Injectable()
export class RestockNotifier {
  notify(emitter: { emit(name: string): void }): void {
    emitter.emit('stock.restocked');
  }

  static announce(emitter: { emit(name: string): void }): void {
    emitter.emit('stock.announced');
  }
}

@Entity()
export class StockRow {
  save(emitter: { emit(name: string): void }): void {
    emitter.emit('stock.saved');
  }
}

export class AuditTrail {
  record(emitter: { emit(name: string): void }): void {
    emitter.emit('stock.audited');
  }
}
`;
    const files = (role: string) => ({
      ...library,
      'libs/catalog/restock.notifier.ts': NOTIFIER,
      'libs/catalog/notify.module.ts': `
        import { DynamicModule, Module } from '@nestjs/common';
        import { RestockNotifier } from './restock.notifier';
        @Module({})
        export class NotifyModule {
          static register(options: { role: string }): DynamicModule {
            return { module: NotifyModule, providers: options.role === 'warehouse' ? [RestockNotifier] : [] };
          }
        }
      `,
      'libs/catalog/audit.module.ts': `
        import { Module } from '@nestjs/common';
        import { AuditTrail } from './restock.notifier';
        @Module({ providers: [AuditTrail] })
        export class AuditModule {}
      `,
      ...appImporting(role, `NotifyModule.register({ role: '${role}' })`, `import { NotifyModule } from '../../libs/catalog/notify.module';`),
    });
    const file = '../../libs/catalog/restock.notifier.ts';
    const warehouse = placementIn('warehouse', files('warehouse'));
    const storefront = placementIn('storefront', files('storefront'));
    expect(warehouse?.judge(file, lineIn(NOTIFIER, "emit('stock.restocked')"), 'body')).toBe('run');
    expect(storefront?.judge(file, lineIn(NOTIFIER, "emit('stock.restocked')"), 'body')).toBe('not-run');
    // A static member runs with no instance, and an entity is made with `new`: neither is judged.
    expect(storefront?.judge(file, lineIn(NOTIFIER, "emit('stock.announced')"), 'body')).toBeUndefined();
    expect(storefront?.judge(file, lineIn(NOTIFIER, "emit('stock.saved')"), 'body')).toBeUndefined();
    // A class with no decorator of its own that a module lists is made by the container all the same.
    expect(storefront?.judge(file, lineIn(NOTIFIER, "emit('stock.audited')"), 'body')).toBe('not-run');
    // Asked as a handler, an undecorated method is no way in.
    expect(storefront?.judge(file, lineIn(NOTIFIER, "emit('stock.restocked')"), 'handler')).toBeUndefined();
  });

  it('judges nothing that is not a handler of a class the container makes', () => {
    const placement = placementIn('storefront', { ...library, ...appImporting('storefront', `CatalogModule.register({ role: 'storefront' })`) });
    expect(placement?.judge(CONSUMER_FILE, lineIn(CONSUMER, 'static helper'), 'handler')).toBeUndefined();
    expect(placement?.judge(CONSUMER_FILE, lineIn(CONSUMER, 'run(): void'), 'handler')).toBeUndefined();
    // The service's own code is never judged.
    expect(placement?.judge('app.module.ts', 3, 'handler')).toBeUndefined();
  });

  it('asks nothing of a service that creates no application in its own files', () => {
    const placement = placementIn('scripts', {
      ...library,
      'apps/scripts/run.ts': `import { CatalogService } from '../../libs/catalog/catalog.service'; new CatalogService();`,
    });
    expect(placement).toBeUndefined();
  });
});
