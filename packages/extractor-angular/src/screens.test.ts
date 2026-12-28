import {
  GraphBuilder,
  noAdapters,
  parseConfig,
  silentLogger,
  type ExtractContext,
  type RepoGraph,
} from '@flowatlas/core';
import { Project } from 'ts-morph';
import { describe, expect, it } from 'vitest';
import { extractAngular } from './extract-repo.js';

const CORE = `
export interface ComponentMetadata { selector?: string; template?: string; templateUrl?: string; standalone?: boolean }
export declare function Component(metadata: ComponentMetadata): ClassDecorator;
export interface NgModuleMetadata { declarations?: unknown[]; imports?: unknown[]; providers?: unknown[] }
export declare function NgModule(metadata: NgModuleMetadata): ClassDecorator;
export declare function Injectable(metadata?: { providedIn?: string }): ClassDecorator;
`;

const ROUTER = `
export interface Route {
  path?: string;
  pathMatch?: string;
  component?: unknown;
  loadComponent?: () => unknown;
  loadChildren?: () => unknown;
  children?: Route[];
  redirectTo?: string;
  providers?: unknown[];
  canActivate?: unknown[];
  data?: unknown;
}
export type Routes = Route[];
export declare const RouterModule: { forRoot(routes: Routes): unknown; forChild(routes: Routes): unknown };
export declare function provideRouter(routes: Routes): unknown;
`;

/** One in-memory repository, read the way the command reads a real one. */
const extract = (files: Record<string, string>): RepoGraph => {
  const project = new Project({ useInMemoryFileSystem: true });
  project.createSourceFile('node_modules/@angular/core/index.d.ts', CORE);
  project.createSourceFile('node_modules/@angular/core/package.json', '{"name":"@angular/core"}');
  project.createSourceFile('node_modules/@angular/router/index.d.ts', ROUTER);
  project.createSourceFile('node_modules/@angular/router/package.json', '{"name":"@angular/router"}');
  for (const [path, text] of Object.entries(files)) project.createSourceFile(path, text);

  const builder = new GraphBuilder({ repo: 'web', generatedAt: '2026-01-01T00:00:00.000Z' });
  const base: ExtractContext = {
    repo: 'web',
    repoDir: '/',
    service: { name: 'web', repo: '.', type: 'angular' },
    config: parseConfig({}),
    pkg: {},
    project,
    checker: project.getTypeChecker(),
    builder,
    adapters: noAdapters,
    logger: silentLogger,
  };
  extractAngular(base);
  return builder.build();
};

/** The label of every screen a link in a template was joined to. */
const opened = (graph: RepoGraph): string[] => {
  const byId = new Map(graph.nodes.map((node) => [node.id, node]));
  return graph.edges
    .filter((edge) => edge.type === 'triggers')
    .map((edge) => {
      const link = byId.get(edge.from);
      const screen = byId.get(edge.to);
      return `${String(link?.meta?.['route'])} -> ${String(screen?.label)}`;
    })
    .sort();
};

const reasons = (graph: RepoGraph): string[] => graph.unresolved.map((row) => row.reason).sort();

const rows = (graph: RepoGraph, reason: string) =>
  graph.unresolved.filter((row) => row.reason === reason);

/** A screen with nothing in it, for a route to name. */
const screen = (name: string): string =>
  `import { Component } from '@angular/core';
@Component({ selector: 'x-${name.toLowerCase()}', template: '<i></i>' })
export class ${name} {}
`;

/** The one component whose template holds the links under test. */
const shell = (links: readonly string[]): string =>
  `import { Component } from '@angular/core';
@Component({
  selector: 'app-shell',
  template: \`${links.map((link) => `<a routerLink="${link}">go</a>`).join('')}\`,
})
export class ShellComponent {}
`;

describe('what a link opens', () => {
  it('reads a route array exported as a default, with no type annotation', () => {
    const graph = extract({
      'plugins.component.ts': screen('PluginsComponent'),
      'admin.routes.ts': `import { PluginsComponent } from './plugins.component';
export default [{ path: 'plugins', component: PluginsComponent }];
`,
      'shell.component.ts': shell(['/plugins']),
    });
    expect(opened(graph)).toEqual(['/plugins -> PluginsComponent']);
  });

  it('follows a loadChildren to the array the module default-exports, under its prefix', () => {
    const graph = extract({
      'plugins.component.ts': screen('PluginsComponent'),
      'admin.routes.ts': `import { PluginsComponent } from './plugins.component';
export default [{ path: 'plugins', component: PluginsComponent }];
`,
      'main.ts': `import { provideRouter } from '@angular/router';
const routes = [{ path: 'admin', loadChildren: () => import('./admin.routes') }];
provideRouter(routes);
`,
      'shell.component.ts': shell(['/admin/plugins']),
    });
    expect(opened(graph)).toEqual(['/admin/plugins -> PluginsComponent']);
    // And never at the root it would have had if nothing mounted it.
    expect(reasons(graph)).not.toContain('route-target-unresolved');
  });

  it('reads the path a route was spread from', () => {
    const graph = extract({
      'admin.component.ts': screen('AdminComponent'),
      'main.ts': `import { provideRouter } from '@angular/router';
import { AdminComponent } from './admin.component';
const common = { path: 'admin', providers: [] };
provideRouter([{ ...common, component: AdminComponent }]);
`,
      'shell.component.ts': shell(['/admin']),
    });
    expect(opened(graph)).toEqual(['/admin -> AdminComponent']);
  });

  it('splices in an array spread into a list of children', () => {
    const graph = extract({
      'list.component.ts': screen('ListComponent'),
      'plugins.routes.ts': `import { Routes } from '@angular/router';
import { ListComponent } from './list.component';
export const pluginsRoutes: Routes = [{ path: 'plugins', component: ListComponent }];
`,
      'main.ts': `import { provideRouter } from '@angular/router';
import { pluginsRoutes } from './plugins.routes';
provideRouter([{ path: 'settings', children: [...pluginsRoutes] }]);
`,
      'shell.component.ts': shell(['/settings/plugins']),
    });
    expect(opened(graph)).toEqual(['/settings/plugins -> ListComponent']);
  });

  it('gives a forChild array the prefix of the loader that mounts its module', () => {
    const graph = extract({
      'reports.component.ts': screen('ReportsComponent'),
      'reports.module.ts': `import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { ReportsComponent } from './reports.component';
const routes: Routes = [{ path: 'weekly', component: ReportsComponent }];
@NgModule({ imports: [RouterModule.forChild(routes)] })
export class ReportsModule {}
`,
      'main.ts': `import { provideRouter } from '@angular/router';
provideRouter([
  { path: 'reports', loadChildren: () => import('./reports.module').then((m) => m.ReportsModule) },
]);
`,
      'shell.component.ts': shell(['/reports/weekly']),
    });
    expect(opened(graph)).toEqual(['/reports/weekly -> ReportsComponent']);
  });

  it('reports a configuration it genuinely could not read, rather than dropping it', () => {
    const graph = extract({
      'main.ts': `import { provideRouter } from '@angular/router';
const which = (name: string): string => \`./\${name}.routes\`;
provideRouter([{ path: 'admin', loadChildren: () => import(which('admin')) }]);
`,
      'shell.component.ts': shell(['/admin/plugins']),
    });
    expect(rows(graph, 'route-config-unread')).toHaveLength(1);
    expect(rows(graph, 'route-config-unread')[0]?.symbol).toBe('/admin');
    // The link is still reported: the route exists, what it mounts does not.
    expect(reasons(graph)).toContain('route-target-unresolved');
  });

  it('leaves an array that is not a route table alone', () => {
    const graph = extract({
      'admin.component.ts': screen('AdminComponent'),
      'menu.ts': `export default [{ path: '/admin', label: 'Admin', icon: 'gear' }];`,
      'main.ts': `import { provideRouter } from '@angular/router';
import { AdminComponent } from './admin.component';
provideRouter([{ path: 'admin', component: AdminComponent }]);
`,
      'shell.component.ts': shell(['/admin']),
    });
    expect(opened(graph)).toEqual(['/admin -> AdminComponent']);
    expect(reasons(graph)).not.toContain('route-path-dynamic');
  });
});

describe('what a binding in a template reaches', () => {
  it('does not report a name the template bound as a method the component lacks', () => {
    const graph = extract({
      'modal.component.ts': `import { Component } from '@angular/core';
@Component({
  selector: 'app-modal',
  template: \`
    <ng-template #modal let-hide="close">
      <button (click)="hide()">Close</button>
    </ng-template>
    <button (click)="modal.open()">Open</button>
    @for (order of orders; track order.id) { <b (click)="order.pick()">pick</b> }
    @let total = 1;
    <i (click)="total.toFixed()">total</i>
  \`,
})
export class ModalComponent {
  orders: { id: string }[] = [];
}
`,
    });
    expect(rows(graph, 'handler-not-found')).toEqual([]);
    // Four bindings, one row: a `nothing` row is folded to one per reason, and
    // `sites` is where the four went.
    const [folded] = rows(graph, 'handler-not-a-method');
    expect(folded?.sites).toBe(4);
    // Each names what it bound, and no one of them is said for the four (R255).
    expect(folded?.hint).toBe('What to do differs from place to place, and no place is listed here.');
  });

  it('still reports a binding that names a method the component does not declare', () => {
    const graph = extract({
      'gone.component.ts': `import { Component } from '@angular/core';
@Component({ selector: 'app-gone', template: '<button (click)="save()">save</button>' })
export class GoneComponent {}
`,
    });
    expect(rows(graph, 'handler-not-found')).toHaveLength(1);
    expect(rows(graph, 'handler-not-found')[0]?.hint).toContain('No method named save');
  });
});

describe("a class's navigations through the router (P276)", () => {
  const files = {
    'app.routes.ts': `import { provideRouter } from '@angular/router';
import { ListComponent } from './list.component';
import { ItemComponent } from './item.component';
export const config = provideRouter([
  { path: 'invoices', component: ListComponent },
  { path: 'invoices/:id', component: ItemComponent },
]);
`,
    'list.component.ts': `import { Component } from '@angular/core';
import { Router } from '@angular/router';
@Component({ selector: 'app-list', template: '<ul></ul>' })
export class ListComponent {
  constructor(private readonly router: Router) {}
  open(id: string) { this.router.navigate(['/invoices', id]); }
  leave() { this.router.navigateByUrl('https://pay.example.com'); }
  lost() { this.router.navigateByUrl('/archive'); }
  sibling(id: string) { this.router.navigate([id], { relativeTo: this }); }
}
`,
    'item.component.ts': `import { Component, inject } from '@angular/core';
import { Router } from '@angular/router';
@Component({ selector: 'app-item', template: '<p></p>' })
export class ItemComponent {
  private readonly router = inject(Router);
  back() { this.router.navigateByUrl('/invoices'); }
}
`,
  };

  it('joins `navigate([...])` and `navigateByUrl(...)` to the screen the route shows, and says the rest', () => {
    const graph = extract(files);
    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    const drawn = graph.edges
      .filter((edge) => edge.type === 'calls' && edge.meta?.['navigates'] !== undefined)
      .map((edge) => `${String(byId.get(edge.from)?.label)} -> ${String(byId.get(edge.to)?.label)} (${String(edge.meta?.['navigates'])})`)
      .sort();
    expect(drawn).toEqual(['ItemComponent.back -> ListComponent (/invoices)', 'ListComponent.open -> ItemComponent (/invoices/:param)']);
    expect(reasons(graph).filter((reason) => reason.startsWith('navigation-'))).toEqual(['navigation-external', 'navigation-unresolved', 'navigation-unresolved']);
    const why = rows(graph, 'navigation-unresolved').map((row) => row.meta?.['why']).sort();
    expect(why).toEqual(['dynamic', 'missing']);
  });
});

describe("a template's and a guard's navigations (P288)", () => {
  const files = {
    'app.routes.ts': `import { provideRouter } from '@angular/router';
import { authGuard } from './auth.guard';
import { StartComponent } from './start.component';
import { LoginComponent } from './login.component';
import { QueueComponent } from './queue.component';
export const config = provideRouter([
  { path: '', component: StartComponent },
  { path: 'login', component: LoginComponent },
  { path: 'queue', component: QueueComponent, canActivate: [authGuard] },
]);
`,
    'auth.guard.ts': `import { inject } from '@angular/core';
import { Router } from '@angular/router';
export const authGuard = () => {
  const router = inject(Router);
  return localStorage.getItem('session') !== null ? true : router.createUrlTree(['/login']);
};
export function endedGuard() {
  return inject(Router).parseUrl('/');
}
`,
    'start.component.ts': `import { Component } from '@angular/core';
import { Router } from '@angular/router';
@Component({
  selector: 'app-start',
  template: '<button (click)="router.navigate([\\'/queue\\'])">Q</button><button (click)="router.navigateByUrl(\\'/login\\')">L</button><button (click)="router.navigate([\\'/archive\\'])">A</button>',
})
export class StartComponent {
  constructor(public readonly router: Router) {}
}
`,
    'login.component.ts': `import { Component } from '@angular/core';
@Component({ selector: 'app-login', template: '<form></form>' })
export class LoginComponent {}
`,
    'queue.component.ts': `import { Component } from '@angular/core';
@Component({ selector: 'app-queue', template: '<ul></ul>' })
export class QueueComponent {}
`,
  };

  it("joins a click's `navigate` to the screen it shows, and a functional guard's `createUrlTree` and `parseUrl` as redirects", () => {
    const graph = extract(files);
    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    const clicks = graph.edges
      .filter((edge) => edge.type === 'triggers' && edge.meta?.['navigates'] !== undefined)
      .map((edge) => `${String(edge.meta?.['navigates'])} -> ${String(byId.get(edge.to)?.label)}`)
      .sort();
    expect(clicks).toEqual(['/login -> LoginComponent', '/queue -> QueueComponent']);
    const guards = graph.edges
      .filter((edge) => edge.type === 'calls' && edge.meta?.['navigates'] !== undefined)
      .map((edge) => `${String(byId.get(edge.from)?.label)} -> ${String(byId.get(edge.to)?.label)} (${String(edge.meta?.['redirects'])})`)
      .sort();
    expect(guards).toEqual(['authGuard -> LoginComponent (true)', 'endedGuard -> StartComponent (true)']);
    expect(rows(graph, 'navigation-unresolved').map((row) => row.symbol)).toEqual(['StartComponent (click) navigates to /archive']);
    expect(reasons(graph)).not.toContain('handler-not-a-method');
  });
});

describe('a component a template renders by its tag (P370)', () => {
  const files = {
    'app.routes.ts': `import { provideRouter } from '@angular/router';
import { PageComponent } from './page.component';
export const config = provideRouter([{ path: 'page', component: PageComponent }]);
`,
    'page.component.ts': `import { Component } from '@angular/core';
@Component({
  selector: 'app-page',
  template: '@if (ready) { <app-card></app-card> } <div appTip class="x"></div> <app-page></app-page>',
})
export class PageComponent { ready = true; }
`,
    'card.component.ts': `import { Component } from '@angular/core';
@Component({ selector: 'app-card', template: '<p>card</p>' })
export class CardComponent {}
`,
    'tip.directive.ts': `import { Directive } from '@angular/core';
@Directive({ selector: '[appTip]' })
export class TipDirective {}
`,
    'unused.component.ts': `import { Component } from '@angular/core';
@Component({ selector: 'app-unused', template: '<p>unused</p>' })
export class UnusedComponent {}
`,
  };

  it('draws a calls edge to each component and directive an element is, by the selectors, and none to itself', () => {
    const graph = extract(files);
    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    const rendered = graph.edges
      .filter((edge) => edge.type === 'calls' && edge.meta?.['renders'] !== undefined)
      .map((edge) => `${String(byId.get(edge.from)?.label)} -> ${String(byId.get(edge.to)?.label)} <${String(edge.meta?.['renders'])}>`)
      .sort();
    expect(rendered).toEqual(['PageComponent -> CardComponent <app-card>', 'PageComponent -> TipDirective <div>']);
  });

  it('marks a component whose name the repository writes nowhere else as unreferenced', () => {
    const graph = extract(files);
    const unreferenced = graph.nodes.filter((node) => node.meta?.['unreferenced'] === true).map((node) => node.label);
    expect(unreferenced).toEqual(['UnusedComponent']);
  });
});

describe("a click handing a loop's element to a method that navigates (P370)", () => {
  const files = {
    'app.routes.ts': `import { provideRouter } from '@angular/router';
import { MenuComponent } from './menu.component';
import { SettingsComponent } from './settings.component';
import { ReportsComponent } from './reports.component';
export const config = provideRouter([
  { path: 'menu', component: MenuComponent },
  { path: 'settings', component: SettingsComponent },
  { path: 'reports', component: ReportsComponent },
]);
`,
    'menu.component.ts': `import { Component } from '@angular/core';
import { Router } from '@angular/router';
const ENTRIES = [{ route: '/settings' }, { route: '/reports' }, { route: '/help' }];
@Component({
  selector: 'app-menu',
  template: '@for (entry of entries; track entry.route) { <button (click)="go(entry)">go</button> } <a *ngFor="let link of entries" (click)="open(link.route)">x</a>',
})
export class MenuComponent {
  readonly entries = ENTRIES;
  constructor(private readonly router: Router) {}
  go(item: { route: string }): void { this.router.navigate([item.route]); }
  open(path: string): void { this.router.navigateByUrl(path); }
}
`,
    'settings.component.ts': `import { Component } from '@angular/core';
@Component({ selector: 'app-settings', template: '<p></p>' })
export class SettingsComponent {}
`,
    'reports.component.ts': `import { Component } from '@angular/core';
@Component({ selector: 'app-reports', template: '<p></p>' })
export class ReportsComponent {}
`,
  };

  it("follows the element into the method's parameter, and lands on each entry's screen", () => {
    const graph = extract(files);
    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    const clicks = graph.edges
      .filter((edge) => edge.type === 'triggers' && edge.meta?.['navigates'] !== undefined)
      .map((edge) => `${String(byId.get(edge.from)?.meta?.['handler'])}: ${String(edge.meta?.['navigates'])} -> ${String(byId.get(edge.to)?.label)}`)
      .sort();
    expect(clicks).toEqual([
      'go(entry): /reports -> ReportsComponent',
      'go(entry): /settings -> SettingsComponent',
      'open(link.route): /reports -> ReportsComponent',
      'open(link.route): /settings -> SettingsComponent',
    ]);
    // An entry no route answers is named; the method's own navigation, read at run time, is code and not `:param`.
    const unresolved = rows(graph, 'navigation-unresolved').map((row) => row.symbol).sort();
    expect(unresolved).toContain('MenuComponent (click) -> go navigates to /help');
    expect(unresolved).toContain('MenuComponent.go navigates to [item.route]');
    expect(unresolved.some((symbol) => symbol?.includes(':param') === true)).toBe(false);
  });
});
