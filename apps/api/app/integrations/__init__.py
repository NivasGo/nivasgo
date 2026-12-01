"""External services behind adapter interfaces: one simulated adapter for development and tests,
real adapters selected by environment variables. Unconfigured or failing services degrade
gracefully (empty result, never an exception to the caller) and record their health in
`integration_events` (see health.py). Secrets come only from the environment."""
