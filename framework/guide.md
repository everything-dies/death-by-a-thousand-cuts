# Your first feature

Start with the folder that owns the UI. Add only the files your feature needs.
Import a component by its folder, never by its `render.tsx`. Layers receive their
values through the parameter. Consumers never call or define hooks.

These are complete, reduced examples of the demo's existing patterns. Each file
heading starts with the example name, followed by its path inside `src/`.
Files without imports need none. Each tree lists all files to add for that
example. Existing services remain dependencies, not files to copy into the UI.

The [test](typescript/guide.test.ts) copies these exact code blocks into separate
fixture roots with the existing `rootOf` and `compileRender` helpers. It runs the
Vite plugin, the framework type checker, and the repository's ESLint rules.
[Support fixtures](typescript/fixtures/guide.json) provide the app outlet and
replace transport during these checks. They do not prove requests, permissions, or persistence in a browser.

## Commands

Use Node 24, and install with `npm ci`.

```sh
npm run types
node --test framework/typescript/guide.test.ts
npm run check
npm run dev
```

The examples below use the focused test command with a name filter. `npm run types` writes declarations. The framework's
full type check runs inside `npm run check`; plain `tsc` does not load its plugin.
`npm run test` runs the guide test too.

The e2e fixtures answer only inside Playwright. The dev server reads the real
DummyJSON by default. Do not select `/api` for ordinary development and expect
Playwright fixtures to answer. DummyJSON acknowledges stock writes but does not
retain them; a later read can restore the original stock.

## 1. Read, prepare, translate, render

This route reduces the [Stock read](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/routes/stock/async.ts),
[prepared props](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/routes/stock/props.ts),
[Products messages](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/routes/products/i18n.ts),
[style](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/routes/products/style/skins/default/index.ts), and
[placeholder](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/routes/products/placeholder.tsx).
It uses the existing [products service](https://github.com/fernandocamargo/framework-demo/blob/main/src/services/products/index.ts).
The app's `routes.outlet` shows the route at `/inventory`.

```text
components/app/routes/inventory/
  async.ts
  props.ts
  render.tsx
  i18n.ts
  i18n/pt-br.json
  style.ts
  placeholder.tsx
```

#### `read/components/app/routes/inventory/async.ts`

```ts
export default ({
  services: {
    products: { inventory },
  },
}) => inventory();
```

#### `read/components/app/routes/inventory/props.ts`

```ts
export default ({
  routes: {
    data: { length: count },
  },
}) => ({ count });
```

#### `read/components/app/routes/inventory/render.tsx`

```tsx
export default ({ className, count, i18n: { summary, title } }) => (
  <section className={className} aria-labelledby="inventory-title">
    <h2 id="inventory-title">{title}</h2>
    <p>{summary({ count })}</p>
  </section>
);
```

#### `read/components/app/routes/inventory/i18n.ts`

```ts
export default {
  loading: "Reading the inventory…",
  summary: "{count, plural, one {# product} other {# products}}",
  title: "Inventory",
};
```

#### `read/components/app/routes/inventory/i18n/pt-br.json`

```json
{
  "components/app/routes/inventory/loading": "Lendo o estoque…",
  "components/app/routes/inventory/summary": "{count, plural, one {# produto} other {# produtos}}",
  "components/app/routes/inventory/title": "Estoque"
}
```

#### `read/components/app/routes/inventory/style.ts`

```ts
import { css } from "framework";

export default () => css`
  & {
    display: grid;
    gap: 1rem;
  }
`;
```

#### `read/components/app/routes/inventory/placeholder.tsx`

```tsx
export default ({ className, i18n: { loading, title } }) => (
  <section className={className} aria-busy="true">
    <h2>{title}</h2>
    <p>{loading}</p>
  </section>
);
```

`async.ts` owns the read. `routes.data` supplies its answer to `props.ts`.
`props.ts` prepares data, and `render.tsx` reads messages. The placeholder receives
original props, not the result of `props.ts`. The locale session selects messages.
Translation JSON uses full message IDs with the folder path, unlike `i18n.ts`.
An `error.tsx` can provide an in-place retry; see the
[Products error layer](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/routes/products/error.tsx).

Check: `node --test --test-name-pattern="guide: read" framework/typescript/guide.test.ts`.

## 2. Write and show pending

This reduces the [product row](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/routes/products/components/product-row/handlers.ts).
Its [real props](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/routes/products/components/product-row/props.ts)
prepare `id` and `stock.count`. The complete shape below deliberately matches
that handler. A feature with a flat `count` must instead destructure `count`.

```text
components/stock-button/
  types.ts
  props.ts
  async.ts
  handlers.ts
  render.tsx
  i18n.ts
services/products/
  writes.ts
```

#### `write/components/stock-button/types.ts`

```ts
export type Props = { product: { id: number; stock: number } };
```

#### `write/components/stock-button/props.ts`

```ts
export default ({ product: { id, stock } }) => ({
  id,
  stock: { count: stock },
});
```

#### `write/components/stock-button/async.ts`

```ts
export const setStock =
  ({
    services: {
      products: { setStock },
    },
  }) =>
  (id: number, stock: number) =>
    setStock({ id, stock });
```

#### `write/components/stock-button/handlers.ts`

```ts
export const addOne =
  ({ async: { setStock }, id, stock: { count } }) =>
  () =>
    setStock(id, count + 1);
```

#### `write/components/stock-button/render.tsx`

```tsx
export default ({
  handlers: { addOne },
  i18n: { add },
  pending: { addOne: sending },
  stock: { count },
}) => (
  <button aria-busy={sending} disabled={sending} onClick={addOne} type="button">
    {add} ({count})
  </button>
);
```

#### `write/components/stock-button/i18n.ts`

```ts
export default { add: "Add one to stock" };
```

#### `write/services/products/writes.ts`

```ts
import { inventory, setStock } from "./index";

export const writes = () => [
  { operation: setStock, reads: [{ operation: inventory }] },
];
```

A parent passes `<StockButton product={product} />`, using the declared input
shape. The handler returns the operation's promise. The render reads the flag by
handler name. A synchronous handler starts no transition. A folder with
`state.ts` uses its flow's state flags instead of `pending`.

The reduced descriptor invalidates inventory after success or failure. It does
not promise an optimistic update. The demo's
[real writes.ts](https://github.com/fernandocamargo/framework-demo/blob/main/src/services/products/writes.ts) also supplies pure updaters
for its search and detail reads. Consumers never name query keys or store
rollback snapshots. Keep the existing service's other descriptors when adding
one. Write failures reach the existing toast queue.

Check: `node --test --test-name-pattern="guide: write" framework/typescript/guide.test.ts`.

## 3. Read router values in the parameter

The [app frame](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/render.tsx) reads navigation state.
The [paging handlers](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/routes/products/handlers.ts) read
`navigate`. The [detail read](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/routes/products/routes/:id/components/detail/async.ts)
and [catalogue read](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/routes/products/async.ts) read the
address. These files combine those patterns in one small dynamic route at `/:id`.

```text
components/app/routes/:id/
  async.ts
  props.ts
  handlers.ts
  shortcuts.ts
  render.tsx
  i18n.ts
```

#### `router/components/app/routes/:id/async.ts`

```ts
export default ({
  params: { id },
  search: { q = "" },
  services: {
    products: { inventory },
  },
}) => inventory().then(select.bind(undefined, id, q));

export const select = (
  id: string | undefined,
  query: string,
  products: { id: number; stock: number }[],
) => ({ count: products.length, id, query });
```

#### `router/components/app/routes/:id/props.ts`

```ts
export default ({
  routes: {
    data: { count, id, query },
  },
}) => ({
  count,
  id,
  query,
});
```

#### `router/components/app/routes/:id/handlers.ts`

```ts
export const close =
  ({ routes: { navigate } }) =>
  () =>
    navigate("/products");
```

#### `router/components/app/routes/:id/shortcuts.ts`

```ts
export default ({ handlers: { close }, i18n: { close: label } }) => ({
  Escape: { label, run: close },
});
```

#### `router/components/app/routes/:id/render.tsx`

```tsx
import { Link } from "react-router";

export default ({
  count,
  handlers: { close },
  i18n: { close: closeLabel, products },
  id,
  query,
  routes: {
    navigation: { state },
  },
}) => (
  <section aria-busy={state === "idle" ? undefined : true}>
    <p>
      {id}: {query} ({count})
    </p>
    <Link to="/products">{products}</Link>
    <button onClick={close} type="button">
      {closeLabel}
    </button>
  </section>
);
```

#### `router/components/app/routes/:id/i18n.ts`

```ts
export default { close: "Close", products: "Products" };
```

`routes: { navigate }` supplies React Router's navigation function.
`routes: { navigation: { state } }` supplies exactly the state used by JSX.
`params.id` comes from the ancestor `:id` segment. `search.q` is the first query
value, or `undefined`; the default above makes it an empty string.

`framework/destructure-layer-inputs` requires each parameter to reach the last
value read. Do not bind `navigation` and then read `navigation.state` in the body.
The first example destructures the array's `length` as `count`. The router
example destructures the answer's fields because it reads those fields. Do not use a rest binding to request the full injection.

Use `<Link>` or `<Form method="get">` for a person's address choice. A program's
step uses `navigate`. The example's close target is explicit, rather than a
history delta that can leave the app on a direct visit.

The shortcut uses a folder handler and a translated label.
The [catalogue shortcuts](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/routes/products/shortcuts.ts)
also show `focus` and `when`. Widgets can prevent a key before folder shortcuts
receive it. React Aria owns Escape inside the demo's modal shells.

Check: `node --test --test-name-pattern="guide: router" framework/typescript/guide.test.ts`.

## 4. A form belongs in forms/

This reduces the [sign-in form](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/components/session/components/panel/render.tsx),
its [handler](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/components/session/components/panel/handlers.ts), and its
[submit helper](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/components/session/components/panel/helpers/enter.ts).
It uses the existing [auth service](https://github.com/fernandocamargo/framework-demo/blob/main/src/services/auth/index.ts).

```text
components/sign-in/
  forms/sign-in/index.ts
  forms/sign-in/schema.ts
  async.ts
  handlers.ts
  helpers/enter.ts
  render.tsx
  i18n.ts
```

#### `form/components/sign-in/forms/sign-in/index.ts`

```ts
export default { password: "", username: "" };
```

#### `form/components/sign-in/forms/sign-in/schema.ts`

```ts
import { Schema } from "effect";

export default Schema.Struct({
  password: Schema.NonEmptyString,
  username: Schema.NonEmptyString,
});
```

#### `form/components/sign-in/types.ts`

```ts
export type Messages = { cookiesBlocked: string; refused: string };
```

#### `form/components/sign-in/async.ts`

```ts
import type schema from "./forms/sign-in/schema";
import type { Messages } from "./types";

export const signIn =
  ({
    services: {
      auth: { signIn },
    },
  }) =>
  (values: typeof schema.Type, messages: Messages) =>
    signIn(values, messages);
```

#### `form/components/sign-in/helpers/enter.ts`

```ts
import type schema from "../forms/sign-in/schema";
import type { Messages } from "../types";

export const enter = (
  signIn: (values: typeof schema.Type, messages: Messages) => Promise<void>,
  messages: Messages,
  { password, username }: typeof schema.Type,
) => signIn({ password, username: username.trim() }, messages);
```

#### `form/components/sign-in/handlers.ts`

```ts
import { enter } from "./helpers/enter";

export const submit = ({
  async: { signIn },
  forms: {
    signIn: { submit },
  },
  i18n: { cookiesBlocked, refused },
}) => submit(enter.bind(undefined, signIn, { cookiesBlocked, refused }));
```

#### `form/components/sign-in/render.tsx`

```tsx
import { FieldError } from "framework";

export default ({
  forms: {
    signIn: {
      fields: { password: passwordField, username: usernameField },
    },
  },
  handlers: { submit },
  i18n: { password, passwordProblem, signIn, username, usernameProblem },
  pending: { submit: entering },
}) => (
  <form onSubmit={submit} noValidate>
    <label>
      {username}
      <input autoComplete="username" field={usernameField} required />
    </label>
    <FieldError field={usernameField}>{usernameProblem}</FieldError>
    <label>
      {password}
      <input
        autoComplete="current-password"
        field={passwordField}
        type="password"
        required
      />
    </label>
    <FieldError field={passwordField}>{passwordProblem}</FieldError>
    <button aria-busy={entering} disabled={entering} type="submit">
      {signIn}
    </button>
  </form>
);
```

#### `form/components/sign-in/i18n.ts`

```ts
export default {
  cookiesBlocked: "The browser could not establish a session.",
  password: "Password",
  passwordProblem: "Enter your password.",
  refused: "Sign-in failed.",
  signIn: "Sign in",
  username: "Username",
  usernameProblem: "Enter your username.",
};
```

The folder name `sign-in` becomes `forms.signIn`. Defaults declare the fields.
The schema validates submitted values before the callback receives them.
`field` supplies native registration props; do not add `name`, `ref`, `onChange`,
or `onBlur`. `FieldError` displays validation errors. The submit handler returns
the promise, so pending includes validation and the operation.

The operation preserves the demo's credentials and translated failure messages.
The [real auth operation](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/components/session/async.ts)
uses the same call shape. Its service owns cookie handling and boundary validation.

Check: `node --test --test-name-pattern="guide: form" framework/typescript/guide.test.ts`.

## 5. Folder access

This is the [Orders rule](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/routes/orders/acl.ts) and a
reduced [Orders render](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/routes/orders/render.tsx).

```text
components/orders/
  acl.ts
  render.tsx
  i18n.ts
```

#### `access/components/orders/acl.ts`

```ts
export default ({
  acl: {
    grants: { orders },
  },
}) => orders.includes("read");
```

#### `access/components/orders/render.tsx`

```tsx
export default ({ acl: { allowed }, i18n: { refused, title } }) => (
  <section>
    <h2>{title}</h2>
    {!allowed && <p>{refused}</p>}
  </section>
);
```

#### `access/components/orders/i18n.ts`

```ts
export default { refused: "Access refused.", title: "Orders" };
```

`acl.ts` reads the snapshot from `services.auth.permissions`. Other layers read
`acl.allowed`. A folder inherits its parent's decision unless it declares a rule.
The render chooses the refusal UI. Put restricted children inside an `allowed`
condition, as Orders does. Hidden children then start no reads. Server endpoints
must still enforce permissions.

Check: `node --test --test-name-pattern="guide: access" framework/typescript/guide.test.ts`.

## 6. Load a folder when it first shows

The [keyboard launcher](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/components/keyboard/render.tsx)
uses React's `lazy` with a
[named import function](https://github.com/fernandocamargo/framework-demo/blob/main/src/components/app/components/keyboard/helpers/list.ts).
Its `Commands` component owns the open condition and Suspense boundary.
This reduced example uses an address choice and an explicit React boundary.

```text
components/help/
  render.tsx
  i18n.ts
  helpers/panel.ts
  components/panel/render.tsx
```

#### `deferred/components/help/render.tsx`

```tsx
import { lazy, Suspense } from "react";
import { Link } from "react-router";

import { load } from "./helpers/panel";

export const Panel = lazy(load);

export default ({ i18n: { loading, open }, search: { help } }) => (
  <section>
    <Link to="?help=open">{open}</Link>
    {help === "open" && (
      <Suspense fallback={<p>{loading}</p>}>
        <Panel />
      </Suspense>
    )}
  </section>
);
```

#### `deferred/components/help/helpers/panel.ts`

```ts
export const load = () => import("../components/panel");
```

#### `deferred/components/help/components/panel/render.tsx`

```tsx
export default () => <p role="status">?</p>;
```

#### `deferred/components/help/i18n.ts`

```ts
export default { loading: "Loading help…", open: "Open help" };
```

React requests the dynamic import when `Panel` first renders. The declaration
stays outside render. The module loader retains the imported module. There is
no consumer cache, registry, ref, or effect.

Check: `node --test --test-name-pattern="guide: deferred" framework/typescript/guide.test.ts`.

## 7. Repair a consumer hook

Never call a hook in consumer code, including a helper. This rejected fixture
calls React Router directly:

```text
components/frame/render.tsx
```

#### `consumer-hook/components/frame/render.tsx`

```tsx
import { useNavigation } from "react-router";

export default () => <div aria-busy={useNavigation().state !== "idle"} />;
```

`framework/consumer-hook` reports the call. Its repair says:
“Read routes.navigation in the layer's parameter.” Destructure to `state` as
required by `framework/destructure-layer-inputs`. The complete repair is:

#### `repair/components/frame/render.tsx`

```tsx
export default ({
  routes: {
    navigation: { state },
  },
}) => <div aria-busy={state === "idle" ? undefined : true} />;
```

Use the same parameter repair in the layer that needs the value. Do not move the
hook into a helper. For a hook without an existing marker, request a framework
layer or marker rather than adding a consumer hook.

Check: `node --test --test-name-pattern="guide: (consumer-hook|repair)" framework/typescript/guide.test.ts`.
The negative test requires both the build and the type checker to reject the
call with `framework/consumer-hook`. The repair must pass all fixture checks.
