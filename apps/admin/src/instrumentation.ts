// Runs once when the server starts: the environment is checked (packages/web-session/src/env.ts) and a server
// that is misconfigured refuses to start. Variables: deploy/.env.example.
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { envProblems } = await import("@nivasgo/web-session/env");
  const problems = envProblems("admin");
  if (problems.length > 0) {
    console.error(`Refusing to start: ${problems.join("; ")}`);
    process.exit(1);
  }
}
