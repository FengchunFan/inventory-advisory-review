import { handleApi } from "./routes/api";
import { AnalysisWorkflow } from "./workflow/AnalysisWorkflow";

export { AnalysisWorkflow };

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/")) {
      return handleApi(request, env, url.pathname);
    }

    // Serve Vite-built SPA via Assets binding when available
    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return new Response(
      "Inventory Advisory Review worker is running. Build the UI (`npm run build:ui`) or use Vite dev proxy.",
      { status: 200, headers: { "Content-Type": "text/plain" } },
    );
  },
} satisfies ExportedHandler<Env>;
