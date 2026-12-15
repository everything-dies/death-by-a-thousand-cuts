import type { Plugin } from "vite";

export const RENDER_OBSERVER_SCRIPT =
  '<script id="framework-render-observer">if(!globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__)globalThis.__REACT_DEVTOOLS_GLOBAL_HOOK__={checkDCE(){},inject(r){var i=this.renderers.size+1;this.renderers.set(i,r);return i},isDisabled:false,onCommitFiberRoot(){},onCommitFiberUnmount(){},onPostCommitFiberRoot(){},onScheduleFiberRoot(){},renderers:new Map,setStrictMode(){},supportsFiber:true};</script>';

export const injectRenderObserver = (html: string) => {
  if (
    !html.includes("</head>") ||
    html.includes('id="framework-render-observer"')
  )
    return html;

  return html.replace("</head>", `    ${RENDER_OBSERVER_SCRIPT}\n  </head>`);
};

export default (): Plugin => ({
  name: "framework:render-observer",
  transformIndexHtml: {
    handler: injectRenderObserver,
    order: "pre",
  },
});
