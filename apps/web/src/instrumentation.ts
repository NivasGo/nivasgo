// Runs once when the server starts. Production and staging refuse to start without the origin secret that
// Cloudflare adds to every request (packages/web-session/src/visitor-ip.ts, docs/runbooks/go-live-config.md).
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { originConfigProblems } = await import("@nivasgo/web-session/visitor-ip");
  const problems = originConfigProblems();
  if (problems.length > 0) {
    console.error(`Refusing to start: ${problems.join("; ")}`);
    process.exit(1);
  }
}
