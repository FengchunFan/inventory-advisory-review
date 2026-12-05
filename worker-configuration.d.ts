interface Env {
  DB: D1Database;
  AI: Ai;
  ASSETS: Fetcher;
  ANALYSIS_WORKFLOW: Workflow;
  AI_MODE?: string;
  SESSION_SECURE_COOKIE?: string;
}

interface AnalysisWorkflowParams {
  runId: string;
  caseId: string;
  sessionId: string;
  snapshotRowId: string;
  userQuestion: string;
  retryBriefOnly?: boolean;
}
