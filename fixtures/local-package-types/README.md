# local-package-types

A workspace of a NestJS API (`apps/api`) and a React storefront (`apps/web`) that
share the types of `packages/contracts`. Nothing in the configuration names that
package: there is no `sharedPackages` (R256).

Its types used to be a name alone, and a contract on one was unchecked. The types
of the packages of a service's own repository are now read with their fields.

What to watch:

- `POST /refunds` has one error, `missing_required reason`: the storefront sends
  an object without the field `Refund` requires.
- `POST /orders` has none. `CreateOrder` is a class with `@IsOptional()` on
  `coupon`. The API's reader reads decorators and the storefront's does not, and
  it is one type in one file for both: `type:@shop/contracts#CreateOrder`, status
  `shared`, with `coupon` optional.
- `POST /reservations` is compared by fields though both ends name an `Item`.
  `catalog.ts` and `stock.ts` each have one, and the two share the id
  `type:@shop/contracts#Item`. The entry has the other under `meta.readings`,
  with the service that has it. `warehouse` is missing, and `price` is extra.
- Three findings in all. With `"types": { "localPackages": false }` there is none,
  and the three requests are `type-kind-unsupported`.
