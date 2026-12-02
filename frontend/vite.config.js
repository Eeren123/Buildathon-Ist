import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { createAnalysisMiddleware } from "./server/analysis-middleware.mjs";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const middleware = createAnalysisMiddleware({
    backendOrigin: env.BACKEND_ORIGIN ?? "http://127.0.0.1:3000",
    apiKey: env.BACKEND_API_KEY,
  });
  const port = Number(env.FRONTEND_PORT ?? 4173);

  return {
    plugins: [
      react(),
      {
        name: "contextio-analyses",
        configureServer(server) {
          server.middlewares.use(middleware);
        },
        configurePreviewServer(server) {
          server.middlewares.use(middleware);
        },
      },
    ],
    server: { port },
    preview: { port },
  };
});
