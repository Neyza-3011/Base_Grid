/**
 * Resolve the opt-in PostgreSQL integration-test URL only when it points to
 * a disposable local database. These suites create/drop isolated schemas, so
 * a remote or non-test target must fail before any connection is opened.
 */
export function getDisposablePostgresTestUrl(
  value: string | undefined,
): string | undefined {
  if (!value) return undefined;

  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(
      "MIGRATOR_TEST_DATABASE_URL must be a valid PostgreSQL URL for a disposable loopback *_test database.",
    );
  }

  const databaseName = parsed.pathname.replace(/^\//, "");
  const isPostgresProtocol =
    parsed.protocol === "postgres:" || parsed.protocol === "postgresql:";
  const isLoopback = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(
    parsed.hostname,
  );

  if (!isPostgresProtocol || !isLoopback || !databaseName.endsWith("_test")) {
    throw new Error(
      "MIGRATOR_TEST_DATABASE_URL must target a disposable loopback PostgreSQL database whose name ends with _test.",
    );
  }

  return value;
}
