# Minimal counter

From this directory, install dependencies and start Vite with Node `^22.18.0 || >=24.0.0`.

```sh
npm install
npm run dev
```

Add one until the counter reaches its goal, then reset it. `props.ts` sets the goal, `handlers.ts` connects buttons to events, and `state.ts` owns the count and the transition to complete. `render.tsx` receives those values through the folder compiler.

```sh
npm run typecheck
npm test
npm run build
```

The Vite plugins resolve folder and framework imports. The package's TypeScript config supplies the corresponding paths and editor plugin. `dbatc types` generates the folder declarations before the type check. The state test drives the same chart with an XState actor in Node.
