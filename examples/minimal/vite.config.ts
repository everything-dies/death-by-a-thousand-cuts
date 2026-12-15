import framework, { core } from "@everything-dies/dbatc/plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [core({ root: "src" }), framework({ root: "src" }), react()],
});
